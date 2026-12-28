import { parseRes } from "./resource.ts";
import type { Condition, Unix } from "./types.ts";

/**
 * A rule's conditions ("only if"), as a formula: `amount <= 25 && spent.today <= 60 && weekday`. The language is a
 * small part of CEL (cel.dev): comparisons of named facts, joined with `&&`, `||`, `!` and parentheses. There are no
 * calls, loops or variables, so every formula ends at once and can only answer true, false, or "can't tell". The
 * engine works out the facts it can (the time, the request, what was done before); the caller looks up the rest.
 */

export type FactValue = boolean | number | string | string[];
/** What's known when a condition is checked. A missing fact means nobody could tell, never "no". */
export type Facts = Partial<Record<string, FactValue>>;

export type FactType = "yes/no" | "number" | "text" | "list";
/**
 * Where a fact comes from: the clock and the request itself, okayed's own records, the service acted on, or a check
 * the person added.
 */
export type FactSource = "time" | "request" | "records" | "service" | "check";

export interface FactSpec {
  name: string;
  type: FactType;
  source: FactSource;
  /** How it reads in a sentence: "amount", "checks pass". */
  label: string;
  /** The actions it means something for; any when absent. */
  acts?: string[];
  unit?: "money" | "hour";
  /** The values it can have, when there are only a few. */
  options?: string[];
}

export const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const DAY_NAMES: Record<string, string> = { mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday" };
const PR = ["github.pr.merge", "github.pr.comment"];

/** Every fact a formula may name, besides the person's own checks (`check.<id>`). */
export const FACTS: FactSpec[] = [
  { name: "amount", type: "number", source: "request", label: "amount", acts: ["spend.money"], unit: "money" },
  { name: "spent.today", type: "number", source: "records", label: "spent today, with this", acts: ["spend.money"], unit: "money" },
  { name: "spent.week", type: "number", source: "records", label: "spent in 7 days, with this", acts: ["spend.money"], unit: "money" },
  { name: "checks.pass", type: "yes/no", source: "service", label: "checks pass", acts: ["github.pr.merge"] },
  { name: "pr.author", type: "text", source: "service", label: "author", acts: PR },
  { name: "pr.files", type: "number", source: "service", label: "files changed", acts: PR },
  { name: "pr.lines", type: "number", source: "service", label: "lines changed", acts: PR },
  { name: "pr.approvals", type: "number", source: "service", label: "approving reviews", acts: PR },
  { name: "pr.base", type: "text", source: "service", label: "target branch", acts: PR },
  { name: "pr.labels", type: "list", source: "service", label: "labels", acts: PR },
  { name: "pr.draft", type: "yes/no", source: "service", label: "it's a draft", acts: PR },
  { name: "env", type: "text", source: "request", label: "environment", acts: ["site.deploy"], options: ["production", "staging", "preview"] },
  { name: "times.today", type: "number", source: "records", label: "times today, with this" },
  { name: "times.week", type: "number", source: "records", label: "times in 7 days, with this" },
  { name: "weekday", type: "yes/no", source: "time", label: "it's a weekday" },
  { name: "day", type: "text", source: "time", label: "day", options: DAYS },
  { name: "hour", type: "number", source: "time", label: "hour", unit: "hour" },
];
const BY_NAME = new Map(FACTS.map((f) => [f.name, f]));
const CHECK = /^check\.[a-z][a-z0-9_]{0,31}$/;

export function factSpec(name: string): FactSpec | undefined {
  if (CHECK.test(name)) return { name, type: "yes/no", source: "check", label: `${name.slice(6).replace(/_/g, " ")} says yes` };
  return BY_NAME.get(name);
}

/** The facts a condition on this action can use. */
export function factsFor(act: string): FactSpec[] {
  return FACTS.filter((f) => !f.acts || f.acts.includes(act));
}

// ---------- the formula ----------

export type Op = "==" | "!=" | "<" | "<=" | ">" | ">=";
export type Expr =
  | { all: Expr[] }
  | { any: Expr[] }
  | { not: Expr }
  /** A yes/no fact on its own. */
  | { is: string }
  | { fact: string; op: Op; value: number | string }
  /** `day in ["sat", "sun"]` */
  | { fact: string; oneOf: (number | string)[] }
  /** `"bug" in pr.labels` */
  | { has: string; value: string };

const MAX_LENGTH = 600;
const MAX_TERMS = 30;
const MAX_DEPTH = 8;

type Token = { t: "op" | "name" | "number" | "text"; v: string; at: number };

function tokens(src: string): Token[] {
  const out: Token[] = [];
  const re = /\s+|(&&|\|\||[<>=!]=|[<>!()[\],])|([a-zA-Z_][a-zA-Z0-9_]*(?:\.[a-zA-Z_][a-zA-Z0-9_]*)*)|(-?\d+(?:\.\d+)?)|"([^"\\\n]*)"|'([^'\\\n]*)'/y;
  while (re.lastIndex < src.length) {
    const at = re.lastIndex;
    const m = re.exec(src);
    if (!m) throw new Error(`“${src.slice(at, at + 12)}” isn't something a formula can use`);
    if (m[1]) out.push({ t: "op", v: m[1], at });
    else if (m[2]) out.push({ t: "name", v: m[2], at });
    else if (m[3]) out.push({ t: "number", v: m[3], at });
    else if (m[4] !== undefined || m[5] !== undefined) out.push({ t: "text", v: m[4] ?? m[5]!, at });
  }
  return out;
}

const OPS = new Set(["==", "!=", "<", "<=", ">", ">="]);

/** Reads a formula. Throws with a sentence saying what's wrong: an unknown fact, or a comparison that makes no sense. */
export function parseFormula(src: string): Expr {
  if (typeof src !== "string" || !src.trim()) throw new Error("the formula is empty");
  if (src.length > MAX_LENGTH) throw new Error(`a formula can be at most ${MAX_LENGTH} characters`);
  const ts = tokens(src);
  let i = 0;
  let terms = 0;
  const peek = (v: string) => ts[i]?.t === "op" && ts[i]!.v === v;
  const eat = (v: string) => peek(v) && (i++, true);
  const need = (v: string) => {
    if (!eat(v)) throw new Error(ts[i] ? `expected “${v}” before “${ts[i]!.v}”` : `expected “${v}” at the end`);
  };
  const fact = (name: string): FactSpec => {
    const f = factSpec(name);
    if (!f) throw new Error(`“${name}” isn't a fact okayed knows`);
    return f;
  };
  const literal = (): number | string => {
    const t = ts[i++];
    if (t?.t === "number") return Number(t.v);
    if (t?.t === "text") return t.v;
    throw new Error(t ? `expected a number or "text", not “${t.v}”` : "the formula stops too early");
  };
  const fits = (f: FactSpec, v: number | string) => {
    if (f.type === "number" && typeof v !== "number") throw new Error(`${f.name} is a number, so compare it with one`);
    if (f.type === "text" && typeof v !== "string") throw new Error(`${f.name} is text, so compare it with "text"`);
    if (f.options && !f.options.includes(String(v)) && f.name === "day") throw new Error(`a day is one of ${f.options.join(", ")}`);
  };
  const term = (): Expr => {
    if (++terms > MAX_TERMS) throw new Error(`a formula can compare at most ${MAX_TERMS} things`);
    const t = ts[i];
    if (t?.t === "text") {
      i++;
      if (ts[i]?.v !== "in") throw new Error(`“${t.v}” needs “in” and a list after it`);
      i++;
      const n = ts[i++];
      if (n?.t !== "name" || fact(n.v).type !== "list") throw new Error(`“in” needs a list such as pr.labels`);
      return { has: n.v, value: t.v };
    }
    if (t?.t !== "name") throw new Error(t ? `“${t.v}” isn't expected here` : "the formula stops too early");
    i++;
    const f = fact(t.v);
    const next = ts[i];
    if (next?.t === "name" && next.v === "in") {
      if (f.type !== "number" && f.type !== "text") throw new Error(`${f.name} can't be compared with a list`);
      i++;
      need("[");
      const oneOf: (number | string)[] = [];
      do {
        const v = literal();
        fits(f, v);
        oneOf.push(v);
      } while (eat(","));
      need("]");
      return { fact: f.name, oneOf };
    }
    if (next?.t === "op" && OPS.has(next.v)) {
      i++;
      const op = next.v as Op;
      if (f.type === "yes/no") {
        const b = ts[i++];
        if (b?.t !== "name" || (b.v !== "true" && b.v !== "false") || (op !== "==" && op !== "!=")) throw new Error(`${f.name} is a yes or no, so write ${f.name} or !${f.name}`);
        return (b.v === "true") === (op === "==") ? { is: f.name } : { not: { is: f.name } };
      }
      if (f.type === "list") throw new Error(`${f.name} is a list; write "text" in ${f.name}`);
      const v = literal();
      fits(f, v);
      if (f.type === "text" && op !== "==" && op !== "!=") throw new Error(`${f.name} is text, so use == or !=`);
      return { fact: f.name, op, value: v };
    }
    if (f.type !== "yes/no") throw new Error(`${f.name} needs a comparison, e.g. ${f.type === "number" ? `${f.name} <= 10` : f.type === "list" ? `"text" in ${f.name}` : `${f.name} == "text"`}`);
    return { is: f.name };
  };
  const unary = (depth: number): Expr => {
    if (depth > MAX_DEPTH) throw new Error("the formula is nested too deeply");
    if (eat("!")) return { not: unary(depth + 1) };
    if (eat("(")) {
      const e = or(depth + 1);
      need(")");
      return e;
    }
    return term();
  };
  const chain = (sep: string, key: "all" | "any", one: (d: number) => Expr) => (depth: number): Expr => {
    const items = [one(depth)];
    while (eat(sep)) items.push(one(depth));
    return items.length === 1 ? items[0]! : ({ [key]: items } as Expr);
  };
  const and = chain("&&", "all", unary);
  const or = chain("||", "any", and);
  const e = or(0);
  if (i < ts.length) throw new Error(`“${ts[i]!.v}” isn't expected here; join conditions with && or ||`);
  return e;
}

const lit = (v: number | string) => (typeof v === "number" ? String(v) : `"${v.replace(/["\\\n]/g, "")}"`);

/** A formula written out from its parts; reading it back gives the same parts. */
export function writeFormula(e: Expr): string {
  const inner = (x: Expr, parent: "all" | "any" | "not"): string => {
    const compound = "all" in x || "any" in x;
    const bare = parent === "not" && !("is" in x) && !("not" in x);
    return compound || bare ? `(${writeFormula(x)})` : writeFormula(x);
  };
  if ("all" in e) return e.all.map((x) => inner(x, "all")).join(" && ");
  if ("any" in e) return e.any.map((x) => inner(x, "any")).join(" || ");
  if ("not" in e) return `!${inner(e.not, "not")}`;
  if ("is" in e) return e.is;
  if ("has" in e) return `${lit(e.value)} in ${e.has}`;
  if ("oneOf" in e) return `${e.fact} in [${e.oneOf.map(lit).join(", ")}]`;
  return `${e.fact} ${e.op} ${lit(e.value)}`;
}

/** Every fact a formula names. */
export function factsIn(e: Expr): string[] {
  if ("all" in e) return [...new Set(e.all.flatMap(factsIn))];
  if ("any" in e) return [...new Set(e.any.flatMap(factsIn))];
  if ("not" in e) return factsIn(e.not);
  return ["is" in e ? e.is : "has" in e ? e.has : e.fact];
}

/** True, false, or undefined when the facts that would settle it are missing. */
export function evaluate(e: Expr, facts: Facts): boolean | undefined {
  if ("all" in e || "any" in e) {
    const stop = "any" in e;
    let unknown = false;
    for (const x of "all" in e ? e.all : e.any) {
      const v = evaluate(x, facts);
      if (v === stop) return stop;
      if (v === undefined) unknown = true;
    }
    return unknown ? undefined : !stop;
  }
  if ("not" in e) {
    const v = evaluate(e.not, facts);
    return v === undefined ? undefined : !v;
  }
  // Facts can come from outside, so one of the wrong type counts as missing.
  if ("is" in e) {
    const v = own(facts, e.is);
    return typeof v === "boolean" ? v : undefined;
  }
  if ("has" in e) {
    const v = own(facts, e.has);
    return Array.isArray(v) ? v.includes(e.value) : undefined;
  }
  const v = own(facts, e.fact);
  const numeric = factSpec(e.fact)?.type === "number";
  if (numeric ? typeof v !== "number" || !Number.isFinite(v) : typeof v !== "string") return undefined;
  if ("oneOf" in e) return e.oneOf.includes(v as number | string);
  const x = v as number;
  const y = e.value as number;
  switch (e.op) {
    case "==": return x === y;
    case "!=": return x !== y;
    case "<": return x < y;
    case "<=": return x <= y;
    case ">": return x > y;
    case ">=": return x >= y;
  }
}

const own = (facts: Facts, name: string): FactValue | undefined => (Object.hasOwn(facts, name) ? facts[name] : undefined);

/**
 * What's left of a formula once some facts are settled for good: true, false, or a smaller formula. A permission
 * carries what can still change (the time, a check) and not what was decided when it was issued (the amount).
 */
export function settle(e: Expr, settled: Facts): Expr | boolean {
  if ("all" in e || "any" in e) {
    const stop = "any" in e;
    const rest: Expr[] = [];
    for (const x of "all" in e ? e.all : e.any) {
      const v = settle(x, settled);
      if (v === stop) return stop;
      if (typeof v !== "boolean") rest.push(v);
    }
    if (!rest.length) return !stop;
    return rest.length === 1 ? rest[0]! : stop ? { any: rest } : { all: rest };
  }
  if ("not" in e) {
    const v = settle(e.not, settled);
    return typeof v === "boolean" ? !v : { not: v };
  }
  return evaluate(e, settled) ?? e;
}

// ---------- facts the engine works out itself ----------

const clocks = new Map<string, Intl.DateTimeFormat>();

function clock(tz: string): Intl.DateTimeFormat {
  let f = clocks.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", hour: "2-digit", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit" });
    if (clocks.size > 200) clocks.clear();
    clocks.set(tz, f);
  }
  return f;
}

export function isTimeZone(tz: unknown): tz is string {
  if (typeof tz !== "string" || !tz || tz.length > 64) return false;
  try {
    clock(tz);
    return true;
  } catch {
    return false;
  }
}

function local(at: Unix, tz: string): { date: string; hour: number; day: string } {
  const p = Object.fromEntries(clock(tz).formatToParts(at * 1000).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour), day: p.weekday!.toLowerCase() };
}

export function timeFacts(now: Unix, tz = "UTC"): Facts {
  const { hour, day } = local(now, tz);
  return { hour, day, weekday: day !== "sat" && day !== "sun" };
}

/** What the request itself says. Over several targets, only what's true of all of them. */
export function requestFacts(res: string[]): Facts {
  const parsed = res.map(parseRes);
  const out: Facts = {};
  const same = <T>(values: (T | undefined)[]): T | undefined => (values.length && values.every((v) => v !== undefined && v === values[0]) ? values[0] : undefined);
  const env = same(parsed.map((r) => (r?.kind === "site" ? r.env : undefined)));
  if (env) out.env = env;
  // Amounts are in dollars. In any other currency there's no telling, or 25 of something dearer would pass for $25.
  if (same(parsed.map((r) => (r?.kind === "money" ? r.currency : undefined))) === "USD") {
    out.amount = cents(parsed.reduce((n, r) => n + (r?.kind === "money" ? r.max : 0), 0));
  }
  return out;
}

const cents = (n: number) => Math.round(n * 100) / 100;

/** One permission issued before, for "spent today" and "times today". */
export interface Past {
  at: Unix;
  act: string;
  agent: string;
  /** In dollars. */
  amount?: number;
}

const WEEK = 7 * 86400;

/** What this agent did before, counting this request too: today (in the condition's time zone) and in seven days. */
export function recordFacts(past: Past[], ask: { act: string; agent?: string; facts: Facts }, now: Unix, tz = "UTC"): Facts {
  const today = local(now, tz).date;
  const mine = past.filter((p) => p.act === ask.act && p.agent === ask.agent && p.at <= now && p.at > now - WEEK);
  const todays = mine.filter((p) => local(p.at, tz).date === today);
  const out: Facts = { "times.today": todays.length + 1, "times.week": mine.length + 1 };
  const { amount } = ask.facts;
  if (typeof amount === "number") {
    const sum = (ps: Past[]) => cents(ps.reduce((n, p) => n + (p.amount ?? 0), amount));
    out["spent.today"] = sum(todays);
    out["spent.week"] = sum(mine);
  }
  return out;
}

// ---------- conditions on rules and permissions ----------

/** The formula behind a condition, or null for one that isn't a formula (`before`) or can't be read. */
export function formulaOf(c: Condition): Expr | null {
  if (c.c === "checks.pass") return { is: "checks.pass" };
  if (c.c !== "if" || typeof c.v !== "string") return null;
  try {
    return parseFormula(c.v);
  } catch {
    return null;
  }
}

/** Whether a condition holds. Undefined means it can't be told, which every caller treats as the stricter answer. */
export function conditionHolds(c: Condition, facts: Facts, now: Unix): boolean | undefined {
  if (c.c === "before") return typeof c.v === "number" ? now < c.v : undefined;
  const e = formulaOf(c);
  if (!e || (c.tz !== undefined && !isTimeZone(c.tz))) return undefined;
  // The clock is the engine's to read, whatever the caller says.
  return evaluate(e, { ...facts, ...timeFacts(now, c.tz) });
}

/** Problems with a condition written directly. Empty when it can be checked. */
export function checkCondition(c: unknown): string[] {
  const x = c as Partial<Condition> | null;
  if (!x || typeof x !== "object" || typeof x.c !== "string") return ["a condition needs a name"];
  if (x.tz !== undefined && !isTimeZone(x.tz)) return [`“${String(x.tz)}” isn't a time zone`];
  if (x.c === "checks.pass") return [];
  if (x.c === "before") return typeof x.v === "number" ? [] : ["before needs a time"];
  if (x.c !== "if") return [`“${x.c}” isn't a condition okayed can check`];
  try {
    parseFormula(x.v as string);
    return [];
  } catch (e) {
    return [(e as Error).message];
  }
}

// ---------- in words ----------

const hourWord = (h: number) => (h === 0 || h === 24 ? "midnight" : h === 12 ? "noon" : `${h % 12} ${h < 12 ? "am" : "pm"}`);

function valueWord(f: FactSpec | undefined, v: number | string): string {
  if (f?.unit === "money" && typeof v === "number") return `$${v % 1 ? v.toFixed(2) : v}`;
  if (f?.unit === "hour" && typeof v === "number") return hourWord(v);
  if (f?.name === "day") return DAY_NAMES[v] ?? String(v);
  return String(v);
}

/** `hour >= 8 && hour < 18`, or across midnight `hour >= 22 || hour < 7`, as one span. */
export function hoursOf(e: Expr): { from: number; to: number } | null {
  const pair = "all" in e ? e.all : "any" in e ? e.any : null;
  if (pair?.length !== 2) return null;
  const [a, b] = pair as [Expr, Expr];
  if (!("op" in a) || !("op" in b) || a.fact !== "hour" || b.fact !== "hour" || a.op !== ">=" || b.op !== "<") return null;
  const from = a.value as number;
  const to = b.value as number;
  return "all" in e === from < to ? { from, to } : null;
}

export function hoursExpr(from: number, to: number): Expr {
  const pair: Expr[] = [{ fact: "hour", op: ">=", value: from }, { fact: "hour", op: "<", value: to }];
  return from < to ? { all: pair } : { any: pair };
}

const NUMBER_WORDS: Record<Op, string> = { "==": "is", "!=": "isn't", "<": "is under", "<=": "is at most", ">": "is over", ">=": "is at least" };
/** The same comparisons for hours of the day. */
const HOUR_WORDS: Record<Op, string> = { "==": "in the hour from", "!=": "not in the hour from", "<": "before", "<=": "up to the hour from", ">": "after the hour from", ">=": "from" };

/** "the amount is at most $25 and it's a weekday": what must be true, for cards and rules. */
export function describeExpr(e: Expr): string {
  const span = hoursOf(e);
  if (span) return `it's ${hourWord(span.from)} to ${hourWord(span.to)}`;
  if ("all" in e || "any" in e) {
    const items = groupHours("all" in e ? e.all : e.any, "all" in e ? "all" : "any");
    const word = "all" in e ? " and " : " or ";
    return items.map((x) => (("all" in x || "any" in x) && !hoursOf(x) ? `(${describeExpr(x)})` : describeExpr(x))).join(word);
  }
  if ("not" in e) {
    const x = e.not;
    if ("is" in x) {
      if (x.is === "weekday") return "it's a weekend";
      if (x.is === "checks.pass") return "checks don't pass";
      if (x.is === "pr.draft") return "it isn't a draft";
      if (x.is.startsWith("check.")) return `${x.is.slice(6).replace(/_/g, " ")} says no`;
    }
    return `not (${describeExpr(x)})`;
  }
  if ("is" in e) return factSpec(e.is)?.label ?? e.is;
  if ("has" in e) return `it's labelled ${e.value}`;
  const f = factSpec(e.fact);
  const label = `the ${(f?.label ?? e.fact).replace(", with this", "")}`;
  const subject = f?.source === "records" ? label.slice(4) : label;
  if ("oneOf" in e) return e.fact === "day" ? `it's ${e.oneOf.map((v) => valueWord(f, v)).join(" or ")}` : `${subject} is ${e.oneOf.map((v) => valueWord(f, v)).join(" or ")}`;
  if (e.fact === "hour") return `it's ${HOUR_WORDS[e.op]} ${hourWord(e.value as number)}`;
  if (e.fact === "day") return `it ${e.op === "==" ? "is" : "isn't"} ${valueWord(f, e.value)}`;
  const plural = e.fact === "pr.files" || e.fact === "pr.lines" || e.fact === "pr.approvals" || e.fact.startsWith("times.");
  const verb = plural ? NUMBER_WORDS[e.op].replace(/^isn't/, "aren't").replace(/^is/, "are") : NUMBER_WORDS[e.op];
  return `${subject} ${verb} ${valueWord(f, e.value)}`;
}

/** Puts an `hour >= a`, `hour < b` pair that sits side by side in a list back together as one span. */
export function groupHours(items: Expr[], join: "all" | "any"): Expr[] {
  const out: Expr[] = [];
  for (const x of items) {
    const prev = out.at(-1);
    const pair = prev && ({ [join]: [prev, x] } as Expr);
    if (pair && hoursOf(pair)) out[out.length - 1] = pair;
    else out.push(x);
  }
  return out;
}

export function describeCondition(c: Condition): string {
  if (c.c === "before" && typeof c.v === "number") return `it's before ${new Date(c.v * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
  const e = formulaOf(c);
  return e ? describeExpr(e) : c.c === "if" ? "its formula, which can't be read, holds" : c.c;
}

/** Why a condition didn't hold: the part that failed, with what was found; or the part nobody could check. */
export function whyNot(c: Condition, facts: Facts, now: Unix): string {
  const e = c.tz === undefined || isTimeZone(c.tz) ? formulaOf(c) : null;
  if (!e) return c.c === "before" ? "its cut-off time has passed" : `okayed can't read its condition`;
  const all = { ...facts, ...timeFacts(now, c.tz) };
  const parts = "all" in e ? groupHours(e.all, "all") : [e];
  const failed = parts.find((x) => evaluate(x, all) === false);
  if (failed) {
    const found = "fact" in failed && failed.fact !== "hour" && failed.fact !== "day" ? own(all, failed.fact) : undefined;
    const f = "fact" in failed ? factSpec(failed.fact) : undefined;
    return `it only applies if ${describeExpr(failed)}${typeof found === "number" || typeof found === "string" ? `, and it's ${valueWord(f, found)}` : ""}`;
  }
  const unknown = parts.find((x) => evaluate(x, all) === undefined) ?? e;
  return `okayed couldn't check that ${describeExpr(unknown)}`;
}
