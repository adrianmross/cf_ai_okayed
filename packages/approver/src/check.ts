import { CATALOG, allowsFor, describeRule, doesNotAllowFor, maxRisk, riskOf, sentenceFor, type Condition, type GrantDraft, type Risk, type Rule } from "@okayed/engine";
import { jcs, sha256Hex } from "@okayed/grant";
import type { ApprovalBinding, PushedApproval } from "./protocol.ts";

/** A request the app has checked, in words made from the draft it would sign. */
export interface CheckedApproval {
  ok: true;
  card: string;
  binding: ApprovalBinding;
  exp: number;
  /** A one-time permission, or rules that stay. */
  what: { kind: "grant"; draft: GrantDraft } | { kind: "rules"; rules: Rule[]; texts: string[] };
  /** Our own wording of the draft. Show this one. */
  sentence: string;
  allows: string[];
  doesNot: string[];
  /** Parts of the draft the sentence leaves out, so nothing is signed unseen. Show them too. */
  also: string[];
  risk: Risk;
  /** okayed's wording, when it isn't ours: a newer okayed, or an action this app doesn't know. Not checked. */
  okayedSays?: string;
  /** The agent's reason. A claim, not part of what's signed. */
  why?: string;
  /** What the action sends, and what to call it. Without `text`, nobody has seen it. Not part of what's signed. */
  content?: { name: string; text?: string };
}

export type ApprovalCheck = CheckedApproval | { ok: false; card?: string; reason: string };

const GRANT_FIELDS = new Set(["aud", "act", "res", "when", "nbf", "exp", "uses", "risk", "from", "key"]);
const RULE_FIELDS = new Set(["id", "effect", "act", "res", "agent", "maxTtl", "maxUses", "from", "until", "budget", "when", "note"]);
const RISKS = new Set(["low", "medium", "high", "critical"]);
const HEX = /^[0-9a-f]{64}$/;

const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
/** One line of visible characters: nothing that could reorder or hide part of what's shown. */
const isPlain = (x: unknown): x is string => typeof x === "string" && x.length > 0 && !/[\p{C}\p{Zl}\p{Zp}]/u.test(x);
const isTime = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0 && x < 1e11;
const isConditions = (x: unknown): x is Condition[] => Array.isArray(x) && x.every((c) => isObject(c) && isPlain(c.c));

function isGrant(d: unknown): d is GrantDraft {
  if (!isObject(d) || !isPlain(d.aud) || !isPlain(d.act)) return false;
  if (d.key !== undefined && !(typeof d.key === "string" && HEX.test(d.key))) return false;
  if (!Array.isArray(d.res) || !d.res.length || !d.res.every(isPlain) || !isConditions(d.when)) return false;
  return isTime(d.nbf) && isTime(d.exp) && d.exp > d.nbf && isTime(d.uses) && d.uses >= 1 && RISKS.has(d.risk as string);
}

function isRule(r: unknown): r is Rule {
  if (!isObject(r) || !isPlain(r.act) || !["allow", "ask", "deny"].includes(r.effect as string)) return false;
  if (![r.res, r.agent].every((x) => x === undefined || isPlain(x))) return false;
  if (![r.maxTtl, r.maxUses, r.from, r.until].every((x) => x === undefined || isTime(x))) return false;
  if (r.budget !== undefined && !(isObject(r.budget) && [r.budget.uses, r.budget.risk].every((x) => x === undefined || isTime(x)))) return false;
  return r.when === undefined || isConditions(r.when);
}

function contentOf(x: unknown): Pick<CheckedApproval, "content"> {
  if (x === undefined || x === null) return {};
  if (!isObject(x)) return { content: { name: "content" } };
  return { content: { name: isPlain(x.name) ? x.name : "content", ...(typeof x.text === "string" && x.text ? { text: x.text } : {}) } };
}

/** Members we don't know, as written. */
function unknownIn(o: object, known: Set<string>): string[] {
  return Object.entries(o).filter(([k, v]) => !known.has(k) && v !== undefined).map(([k, v]) => `${k}: ${jcs(v)}`);
}

const utc = (t: number) => `${new Date(t * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC`;

/** Conditions a sentence may leave out: any but `checks.pass` alone, which it always says. */
function conditionsIn(when: Condition[] = []): string[] {
  return when.flatMap((c) => {
    if (jcs(c) === '{"c":"checks.pass"}') return [];
    if (c.c === "before" && isTime(c.v) && Object.keys(c).length === 2) return [`only before ${utc(c.v)}`];
    return [`only if ${jcs(c)}`];
  });
}

/** A rule's exact dates. Its sentence says "for 2 weeks", counted from `at`, which isn't signed. */
function datesIn(r: Rule): string[] {
  return [...(r.from !== undefined ? [`starts ${utc(r.from)}`] : []), ...(r.until !== undefined ? [`ends ${utc(r.until)}`] : [])];
}

/**
 * Checks one inbox item before showing it: the draft is there, it hashes to what would be signed, and it can be put
 * in words. The words come from the draft, never from okayed's sentence.
 */
export function checkApproval(item: unknown, now: number): ApprovalCheck {
  if (!isObject(item) || item.v !== 0 || typeof item.card !== "string") return { ok: false, reason: "This isn't a request this app can read." };
  const p = item as unknown as PushedApproval;
  const no = (reason: string): ApprovalCheck => ({ ok: false, card: p.card, reason });
  const b = p.binding as unknown;
  if (!isObject(b) || b.v !== 0 || b.card !== p.card || typeof b.draft !== "string" || !HEX.test(b.draft) || !isPlain(b.nonce) || Object.keys(b).length !== 4) {
    return no("This isn't a request this app can read.");
  }
  if (!isTime(p.exp) || p.exp <= now) return no("This request has expired.");
  if (p.draft === undefined) return no("okayed didn't send the full request, so this app can't check it.");
  let hash: string;
  try {
    hash = sha256Hex(jcs(p.draft));
  } catch {
    return no("This isn't a request this app can read.");
  }
  if (hash !== b.draft) return no("The request doesn't match what you'd be signing.");

  const common = { ok: true as const, card: p.card, binding: { ...p.binding }, exp: p.exp, ...(typeof p.why === "string" && p.why ? { why: p.why } : {}), ...contentOf(p.content) };
  const theirs = (ours: string) => (typeof p.sentence === "string" && p.sentence !== ours ? { okayedSays: p.sentence } : {});
  const draft: unknown = p.draft;

  if (isGrant(draft)) {
    const sentence = sentenceFor(draft);
    return {
      ...common,
      what: { kind: "grant", draft },
      sentence,
      allows: allowsFor(draft),
      doesNot: doesNotAllowFor(draft),
      also: [...conditionsIn(draft.when), ...(draft.key ? [`only for requests signed with the agent's key ${draft.key.slice(0, 8)}…`] : []), ...unknownIn(draft, GRANT_FIELDS)],
      // okayed may call it riskier than we would, never less.
      risk: Object.hasOwn(CATALOG, draft.act) ? maxRisk(draft.risk, riskOf(draft.act, draft.res)) : draft.risk,
      ...theirs(sentence),
    };
  }
  if (Array.isArray(draft) && draft.length && draft.every(isRule)) {
    const at = isTime(p.at) ? p.at : now;
    const texts = draft.map((r) => describeRule(r, at));
    const sentence = `Change your rules: ${texts.join("; ")}.`;
    return {
      ...common,
      what: { kind: "rules", rules: draft, texts },
      sentence,
      allows: texts.filter((_, i) => draft[i]!.effect === "allow"),
      doesNot: texts.filter((_, i) => draft[i]!.effect !== "allow"),
      also: draft.flatMap((r) => [...datesIn(r), ...conditionsIn(r.when), ...unknownIn(r, RULE_FIELDS)]),
      risk: draft.some((r) => r.effect === "allow") ? "high" : "low",
      ...theirs(sentence),
    };
  }
  return no("This isn't a request this app can read.");
}
