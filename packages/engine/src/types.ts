/** Unix time in seconds. The engine never reads a clock; callers pass `now`. */
export type Unix = number;

export type Risk = "low" | "medium" | "high" | "critical";
export type Effect = "allow" | "ask" | "deny";

export interface Condition {
  /** `if` is a formula in `v` (conditions.ts); `checks.pass` and `before` came first and still work. */
  c: string;
  v?: string | number;
  /** The time zone a formula's days and hours are in. UTC when absent. */
  tz?: string;
}

/**
 * A standing policy: what an agent may do repeatedly, and within which bounds. Every use under an `allow` rule is
 * still issued as its own exact, once-only grant; the rule only decides whether that grant needs the person.
 */
export interface Rule {
  id: string;
  effect: Effect;
  /** Action pattern: `*` matches any run of characters, e.g. `github.*`. */
  act: string;
  /** Resource pattern: `*` matches one segment, `**` the rest. Omitted means any. */
  res?: string;
  /** Agent pattern, e.g. `agent:assistant`. Omitted means any of the person's agents. */
  agent?: string;
  /** Longest life of each grant issued under this rule, seconds. */
  maxTtl?: number;
  /** Most uses of each grant issued under this rule. */
  maxUses?: number;
  /** The rule applies from this time (inclusive)… */
  from?: Unix;
  /** …until this time (exclusive). Together, its horizon. */
  until?: Unix;
  /** Totals across every grant this rule auto-approves. Once spent, the next one asks the person. */
  budget?: Budget;
  /**
   * When the rule applies. An `allow` rule needs every one to hold, both when the agent asks and when the permission is
   * used, so each grant carries those that can still change. An `ask` or `deny` rule is skipped only when one is known
   * not to hold: what can't be checked never loosens anything.
   */
  when?: Condition[];
  /** What an `allow` rule does when a condition doesn't hold or can't be checked. Asks by default. */
  otherwise?: "ask" | "deny";
  note?: string;
  /** How the person's library shows it. Decides nothing, and is never on an approval card. */
  look?: Look;
}

/** A rule's own name, colour and icon, by the names the design system knows them. */
export interface Look {
  name?: string;
  color?: string;
  icon?: string;
}

export interface Budget {
  /** How many grants it may auto-approve in all. */
  uses?: number;
  /** How much risk it may spend in all; each action costs `riskCost` of its risk. */
  risk?: number;
}

/** What each rule (by id) and shared budget (by `budget:<id>`) has spent. Kept by the caller; the engine only reads it. */
export type Usage = Record<string, { uses: number; risk: number }>;

export interface Layer {
  name: string;
  /** What the layer says when none of its rules match. The top layer should deny. */
  default: Effect | "abstain";
  rules: Rule[];
}

export interface Policy {
  layers: Layer[];
  /** Shared budgets: pools that span every policy matching their scope. None by default. */
  budgets?: SharedBudget[];
}

/**
 * A budget shared across policies. With no scope it is global; with `act: "github.pr.merge"` it covers every merge;
 * with an agent, everything that agent does. Draws count auto-approvals, or with `counts: "all"` your own okays too.
 */
export interface SharedBudget extends Budget {
  id: string;
  scope?: { act?: string; res?: string; agent?: string };
  counts?: "auto" | "all";
  /** The pool stops applying at this time; a fresh one can replace it. */
  until?: Unix;
  note?: string;
}

/** What an agent asked for. */
export interface Request {
  id: string;
  aud: string;
  act: string;
  res: string[];
  why: string;
  at: Unix;
  exp: Unix;
}

/** What the caller knows about the person's world, used to bind words to exact targets. */
export interface Targets {
  /** `owner/repo`, lowercase. */
  repos: string[];
  prs: { repo: string; number: number; head?: string }[];
  sites: { host: string; envs: string[] }[];
  agents: string[];
  /**
   * Known resources of registered types and the names people call them, e.g.
   * `{ res: "slack:acme/releases", names: ["#releases", "releases"] }`, so words bind to exact targets.
   */
  named?: { res: string; names: string[] }[];
}

export interface GrantDraft {
  aud: string;
  act: string;
  res: string[];
  when: Condition[];
  nbf: Unix;
  exp: Unix;
  uses: number;
  risk: Risk;
  from: { utterance: string; request: string | null };
  /** The agent's public key. A use of the grant must then come with a request this key signed. */
  key?: string;
}

/** One thing that was asked for and not granted, with the reason. */
export interface Beyond {
  field: "request" | "act" | "res" | "ttl" | "uses" | "when" | "aud" | "effect" | "until";
  asked: string;
  granted?: string;
  why: string;
}

export const EMPTY_TARGETS: Targets = { repos: [], prs: [], sites: [], agents: [] };
