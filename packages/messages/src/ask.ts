import { CATALOG, humanDuration, labelRes, parseRes, riskAtLeast, type Risk } from "@okayed/engine";

/** A request for permission, in words. Any app can fill one in; `askFrom` does it for okayed's own requests. */
export interface Ask {
  /** Names the request to whatever handles a press of "Don't allow". */
  id: string;
  /** Who asks: "Assistant". */
  agent: string;
  /** "Deploy example.com to production?" */
  question: string;
  /** What it means, when that needs saying: "This goes live to everyone who visits example.com." */
  warning?: string;
  /** The agent's reason, in its own words. It's shown in quotes, as a claim. */
  reason?: string;
  /** How far a yes goes: "Once, within 30 minutes". */
  limits?: string;
  /** Marks it as high risk, in words. */
  high?: boolean;
  /** Several things in one message, a line each. They're answered one by one, so there's no "Don't allow" for all. */
  items?: string[];
  /** Where it's answered. Allowing happens there, with a passkey, and never in the message. */
  url: string;
}

/**
 * How much a message gives away. "full" says everything; "short" is the question and any warning; "private" says only
 * that something waits, for a lock screen or a room with other people in it.
 */
export type Detail = "full" | "short" | "private";
export type Outcome = "allowed" | "denied" | "expired";

export interface Options {
  detail?: Detail;
  /** Once it's answered: send this in the message's place, so no old button is left to press. */
  outcome?: Outcome;
}

/** The words every message is made from. */
export interface Words {
  /** "Assistant asks", or what became of it. */
  title: string;
  /** What it's about, in one line. */
  line: string;
  warning?: string;
  reason?: string;
  limits?: string;
  items: string[];
  /** Whether to colour it as high risk. A private message doesn't. */
  high: boolean;
  /** Whether a yes or no is still wanted. */
  open: boolean;
  /** Whether "Don't allow" can be offered. */
  deny: boolean;
}

export const REVIEW = "Review";
export const DENY = "Don't allow";
/** How many of several are listed: more would be cut off somewhere. */
const MOST = 10;
const OUTCOMES: Record<Outcome, string> = { allowed: "Allowed", denied: "Not allowed", expired: "Expired" };

/**
 * Text from an agent, made safe to show: no control characters (a terminal obeys them) and none that reorder or hide
 * letters, on one line, and no longer than `max`.
 */
export function clean(text: string, max = 300): string {
  const line = text.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").replace(/[\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, "").replace(/ {2,}/g, " ").trim();
  const letters = [...line];
  return letters.length > max ? `${letters.slice(0, max - 1).join("").trimEnd()}…` : line;
}

/** The address a message leads to. Anything but a web address is refused, since a message makes it a button. */
export function linkOf(ask: Ask): string {
  const url = new URL(ask.url);
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("An ask's url must be a web address.");
  return url.href;
}

export function wordsOf(ask: Ask, { detail = "full", outcome }: Options = {}): Words {
  const agent = clean(ask.agent, 40);
  const hidden = detail === "private";
  const full = detail === "full";
  const all = ask.items ?? [];
  const items = all.slice(0, MOST).map((i) => clean(i, 120));
  if (all.length > MOST) items.push(`and ${all.length - MOST} more`);
  const question = clean(ask.question, 140);
  if (outcome) {
    return { title: OUTCOMES[outcome], line: hidden ? `${agent}'s request` : question.replace(/\?$/, ""), items: [], high: false, open: false, deny: false };
  }
  return {
    title: hidden ? "okayed" : `${agent} asks`,
    line: hidden ? `${agent} needs your okay` : question,
    ...(!hidden && (ask.warning || ask.high) ? { warning: [ask.high && "High risk.", ask.warning && clean(ask.warning, 200)].filter(Boolean).join(" ") } : {}),
    ...(full && ask.reason ? { reason: clean(ask.reason) } : {}),
    ...(full && ask.limits ? { limits: clean(ask.limits, 100) } : {}),
    items: hidden ? [] : items,
    high: !hidden && !!ask.high,
    open: true,
    deny: !items.length,
  };
}

/** What okayed knows about a request that waits. */
export interface Request {
  id: string;
  agent: string;
  act: string;
  res: string[];
  uses: number;
  /** How long a yes lasts, in seconds. */
  ttl: number;
  risk: Risk;
  why?: string;
  /** What a payment is for. */
  buying?: string;
  url: string;
}

const capital = (s: string) => s.slice(0, 1).toUpperCase() + s.slice(1);

/** The question in a few words, from exactly what would be allowed: "Merge PR #182 in adrianmross/okayed?" */
export function questionOf(act: string, res: string[], buying?: string): string {
  const places = res.map(parseRes);
  const money = places.find((r) => r?.kind === "money");
  if (money?.kind === "money") return `Pay ${amount(money.max, money.currency)}${buying ? ` for ${buying}` : ""}?`;
  const targets = places.map((r, i) => {
    if (r?.kind === "github.pr") return `PR #${r.number} in ${r.owner}/${r.repo}`;
    if (r?.kind === "site") return `${r.host} to ${r.env}`;
    return labelRes(res[i]!);
  });
  return `${capital(CATALOG[act]?.verb ?? act)} ${targets.join(" and ")}?`;
}

function amount(max: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(max);
  } catch {
    return `${max} ${currency}`;
  }
}

/** One of okayed's own requests, in words. */
export function askFrom(r: Request): Ask {
  const site = r.res.map(parseRes).find((x) => x?.kind === "site");
  const high = riskAtLeast(r.risk, "high") && r.act !== "spend.money";
  return {
    id: r.id,
    agent: capital(r.agent.replace(/^agent:/, "")),
    question: questionOf(r.act, r.res, r.buying),
    high,
    ...(high && r.act === "site.deploy" && site?.kind === "site" ? { warning: `This goes live to everyone who visits ${site.host}.` } : {}),
    ...(r.why ? { reason: r.why } : {}),
    limits: `${r.uses === 1 ? "Once" : `Up to ${r.uses} times`}, within ${humanDuration(r.ttl)}`,
    url: r.url,
  };
}

/** Everything that waits, as one message instead of one each. */
export function several(asks: Ask[], url: string): Ask {
  const agents = [...new Set(asks.map((a) => a.agent))];
  return {
    id: asks.map((a) => a.id).join(","),
    agent: agents.length === 1 ? agents[0]! : `${agents.length} agents`,
    question: `Okay ${asks.length} things?`,
    ...(asks.some((a) => a.high) ? { high: true } : {}),
    items: asks.map((a) => a.question.replace(/\?$/, "")),
    url,
  };
}
