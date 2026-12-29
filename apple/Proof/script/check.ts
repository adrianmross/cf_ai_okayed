import "./around.ts";
import "@okayed/grant/pq";
import {
  alsoSign,
  bytesToHex,
  checkFacts,
  checkProof,
  checkRest,
  hexToBytes,
  KIND,
  newChallenge,
  openGrantEvent,
  packRest,
  readRest,
  statusEvent,
  verifyEvent,
  type Challenge,
  type Grant,
  type NostrEvent,
  type ProofCheck,
  type RestCheck,
} from "@okayed/grant";
import { checkGroup, checkUnlinked } from "@okayed/proofs";
import { GROUP, ISSUER, KEY, PERMISSIONS, UNLINKED_ISSUER } from "../../../apps/scan/src/data.ts";

// What the iPhone app asks, answered by the same code the web and the service use. Everything goes in and out as text:
// bytes as hex, and an answer as JSON that Swift decodes (Proof.swift). The permissions and keys are the trial site's,
// which anyone can read, so the app proves nothing about a real one.

export type Verdict = "good" | "named" | "old" | "bad";

export interface Answer {
  verdict: Verdict;
  headline: string;
  /** What it allows, when the proof says. */
  act?: string;
  title?: string;
  where?: string;
  lines: Line[];
}
interface Line {
  mark: "yes" | "no" | "none";
  text: string;
}

const WHY: Record<string, string> = { revoked: "Taken back", expired: "Run out", used: "Used up" };
const NAMES: Record<string, string> = { p256: "P-256", "falcon-512": "Falcon-512", "ml-dsa-44": "ML-DSA-44" };
const TITLES: Record<string, string> = { "github.read": "Read a repository", "github.pr.comment": "Comment on a pull request", "github.pr.merge": "Merge a pull request", "site.deploy": "Deploy a site", "spend.money": "Spend money" };
const yes = (text: string): Line => ({ mark: "yes", text });
const no = (text: string): Line => ({ mark: "no", text });
const note = (text: string): Line => ({ mark: "none", text });
const sentence = (s: string) => `${s[0]!.toUpperCase()}${s.slice(1)}`;

function allows(g: Grant): Pick<Answer, "act" | "title" | "where"> {
  const ours = PERMISSIONS.find((p) => p.grant.id === g.id);
  return { act: g.act, title: ours?.title ?? TITLES[g.act] ?? g.act, where: ours?.where ?? g.res.join(", ") };
}

/** A signature by a key this phone doesn't know proves nothing, so it's bad. */
function said(c: ProofCheck): Answer {
  if (!c.ok) {
    if (/challenge/.test(c.reason)) return { verdict: "bad", headline: "Not an answer to you", lines: [no("You asked first, and this is to someone else or no one")] };
    return { verdict: "bad", headline: /issuer/.test(c.reason) ? "Not its issuer's signature" : "Not a seal okayed made", lines: [] };
  }
  if (!c.found) return { verdict: "named", headline: "Named, not proved", lines: [note("This phone doesn't hold that permission")] };
  const lines = [c.known ? yes("Signed by okayed") : no("Signed by a key this phone doesn't know")];
  if (c.passkey.ok) lines.push(yes("Approved with a passkey"));
  if (c.approver.ok) lines.push(note("Approved in an app this phone hasn't met"));
  if (c.kind === "answer") lines.push(yes("Signed just now, for you"));
  if (c.now.good) lines.push(yes(`${c.now.left} ${c.now.left === 1 ? "use" : "uses"} left`));
  else if (c.now.good === undefined) lines.push(c.kind === "mark" ? note("A mark doesn't say if it's still good") : no("Signed over a minute ago. It may be a picture."));
  const about = allows(c.grant);
  if (!c.known) return { verdict: "bad", headline: "Signed by a stranger", ...about, lines };
  if (c.now.good) return { verdict: "good", headline: "Still good", ...about, lines };
  if (c.now.good === false) return { verdict: "bad", headline: WHY[c.now.reason] ?? "No longer good", ...about, lines };
  return c.kind === "mark" ? { verdict: "named", headline: "Named, not proved", ...about, lines } : { verdict: "old", headline: "Too old to go by", ...about, lines };
}

function behind(c: RestCheck, bytes: number): Answer {
  if (!c.ok) return { verdict: "bad", headline: "Not good", lines: [no(sentence(c.reason))] };
  const out = said(c);
  const more = c.also.algs.filter((a) => a !== "bip340").map((a) => NAMES[a] ?? a);
  // This phone wasn't told the issuer's other keys, so it can say that they sign and not whose they are.
  if (more.length) out.lines.push(note(`Also signed with ${more.join(", ")}`));
  out.lines.push(note(`${bytes.toLocaleString("en")} bytes`));
  return out;
}

type Facts = ReturnType<typeof checkFacts> | ReturnType<typeof checkGroup> | Awaited<ReturnType<typeof checkUnlinked>>;
function shown(f: Facts): Answer {
  if (!f.ok) {
    if (/challenge|reader set none/.test(f.reason)) return { verdict: "bad", headline: "Not an answer to you", lines: [no("You asked first, and this is to someone else or no one")] };
    return { verdict: "bad", headline: /group/.test(f.reason) ? "Not from this group" : "Not what okayed signed", lines: [] };
  }
  const { act, res } = f.shown;
  const lines = [yes("group" in f ? `Signed by one of ${f.group} you know` : "Signed by okayed")];
  if ("group" in f) lines.push(note("It doesn't say which"));
  if ("answered" in f) lines.push(f.answered ? yes("Made just now, for you") : note("Can't be matched with another showing"));
  if (f.hidden) lines.push(note(`${f.hidden} other details kept back`));
  if (f.now.good === undefined) lines.push(no("Signed over a minute ago. It may be a picture."));
  const verdict = f.now.good ? "good" : f.now.good === false ? "bad" : "old";
  return {
    verdict,
    headline: f.now.good ? "Still good" : f.now.good === false ? (WHY[f.now.reason] ?? "No longer good") : "Too old to go by",
    ...(typeof act === "string" ? { act, title: TITLES[act] ?? act } : {}),
    ...(Array.isArray(res) ? { where: res.join(", ") } : {}),
    lines,
  };
}

const seconds = () => Math.floor(Date.now() / 1000);

/** Everything a seal's bytes show. Kinds 9 and 10 point at something else, and the app sees to those. */
async function check(hex: string, code?: string): Promise<Answer> {
  const bytes = hexToBytes(hex);
  const now = seconds();
  const challenge: Challenge | undefined = code ? (JSON.parse(code) as Challenge) : undefined;
  if (bytes[0] === 8) return shown(await checkUnlinked(bytes, { now, trusted: [await UNLINKED_ISSUER], ...(challenge ? { challenge } : {}) }));
  if (!challenge && bytes[0] === 6) return shown(checkFacts(bytes, { now, trusted: [ISSUER] }));
  if (!challenge && bytes[0] === 7) return shown(checkGroup(bytes, { now, ring: GROUP }));
  if (bytes[0] === 5) return { verdict: "named", headline: "A reader's question", lines: [note("Its answer is a seal, not this")] };
  return said(checkProof(bytes, { now, trusted: [ISSUER], held: PERMISSIONS.map((p) => p.event), ...(challenge ? { challenge } : {}) }));
}

/** What came another way: the rest as hex, the status and the presence events as JSON. */
function checkBehind(rest: string, status?: string, present?: string): Answer {
  const bytes = hexToBytes(rest);
  const out = behind(checkRest({ rest: bytes, ...(status ? { status: JSON.parse(status) as NostrEvent } : {}) }, { now: seconds(), trusted: [ISSUER] }), bytes.length);
  if (!present) return out;
  // The meeting's text in it was matched already. Whose key signed it is this side's to see, as packages/link does.
  const here = JSON.parse(present) as unknown;
  const open = openGrantEvent(readRest(bytes).event);
  const approver = open.ok && open.grant.assurance.method === "approver" ? (open.grant.assurance.proof as { approver?: string } | undefined)?.approver : undefined;
  if (verifyEvent(here) && here.kind === KIND.presence && here.pubkey === approver) out.lines.push(yes("The device that approved it is here"));
  else return { ...out, verdict: "bad", headline: "Not good", lines: [...out.lines, no("The other phone isn't the one that approved this")] };
  return out;
}

/** Each packed once: its random bytes make its seal, and the seal on show has to stay the one it opens. */
const packed = new Map<string, string>();

/** The trial permissions with everything behind their seals, signed just now, for this phone to show another. */
async function offers(): Promise<{ id: string; act: string; title: string; where: string; rest: string; status: string }[]> {
  return Promise.all(
    PERMISSIONS.map(async (p) => {
      if (!packed.has(p.grant.id)) packed.set(p.grant.id, bytesToHex(packRest(await alsoSign(p.event, []))));
      return {
        id: p.grant.id,
        act: p.grant.act,
        title: p.title,
        where: p.where,
        rest: packed.get(p.grant.id)!,
        status: JSON.stringify(statusEvent({ v: 0, grant: p.grant.id, status: "active", used: 1, at: seconds() }, KEY)),
      };
    }),
  );
}

const calls: Record<string, (...args: string[]) => unknown> = { check, checkBehind, offers, challenge: () => newChallenge() };

/** The one door in: which call, what it's given, and where the answer goes, as JSON, or the error in words. */
(globalThis as unknown as Record<string, unknown>).ask = (call: string, args: string[], done: (json: string) => void, failed: (why: string) => void): void => {
  Promise.resolve()
    .then(() => calls[call]!(...args))
    .then((answer) => done(JSON.stringify(answer)))
    .catch((e: unknown) => failed(e instanceof Error ? e.message : "it couldn't be checked"));
};
