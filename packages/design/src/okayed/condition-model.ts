import { checkCondition, DAYS, describeCondition, evaluate, factsFor, factSpec, factsIn, formulaOf, groupHours, hoursExpr, hoursOf, parseFormula, timeFacts, writeFormula, type Condition, type Expr, type Facts, type FactSpec, type FactValue } from "@okayed/engine";

/**
 * A rule's conditions as the editor shows them: rows joined by "all" or "any", and the same thing as a formula. The
 * rule's `when` is the only copy; rows are read from it and written back, so the list and the formula can't disagree.
 */
export interface ConditionList {
  join: "all" | "any";
  rows: Expr[];
  /** The formula as written, or as the rows write it. */
  text: string;
  tz?: string;
  /** What's wrong with the formula, when it can't be read. The rows are empty then. */
  problem?: string;
  /** Conditions with no row of their own: a cut-off date, or a formula in another time zone. */
  kept: Condition[];
}

/** Facts whose answer depends on where the person is: the clock, and what counts as today. */
export const usesClock = (e: Expr) => factsIn(e).some((n) => ["time", "records"].includes(factSpec(n)?.source ?? ""));

const zoneOf = (c: Condition) => {
  const e = formulaOf(c);
  return e && !usesClock(e) ? undefined : (c.tz ?? "UTC");
};

export function readConditions(when: Condition[] | undefined): ConditionList {
  const all = when ?? [];
  const mine = all.filter((c) => c.c === "if" || c.c === "checks.pass");
  const lead = mine.map(zoneOf).find((z) => z !== undefined);
  const here = mine.filter((c) => zoneOf(c) === undefined || zoneOf(c) === lead);
  const kept = all.filter((c) => !here.includes(c));
  const tz = lead === undefined ? {} : { tz: lead };
  const bad = here.find((c) => !formulaOf(c));
  if (bad) return { join: "all", rows: [], text: String(bad.v ?? ""), ...tz, problem: checkCondition(bad)[0] ?? "this formula can't be read", kept: [...kept, ...here.filter((c) => c !== bad)] };
  const parts = here.map((c) => formulaOf(c)!);
  const e: Expr | null = parts.length === 0 ? null : parts.length === 1 ? parts[0]! : { all: parts.flatMap((p) => ("all" in p ? p.all : [p])) };
  const text = here.length === 1 && here[0]!.c === "if" ? String(here[0]!.v) : e ? writeFormula(e) : "";
  if (!e) return { join: "all", rows: [], text, ...tz, kept };
  // "10 pm to 7 am" is an `||` inside, but one row.
  if ("any" in e && !hoursOf(e)) return { join: "any", rows: groupHours(e.any, "any"), text, ...tz, kept };
  return { join: "all", rows: "all" in e ? groupHours(e.all, "all") : [e], text, ...tz, kept };
}

const withZone = (e: Expr | null, tz: string): { tz?: string } => (e && !usesClock(e) ? {} : { tz });

/** The rule's `when` for these rows. `tz` is the time zone the person means by "9 am" and "today". */
export function writeConditions(list: Pick<ConditionList, "join" | "rows" | "kept">, tz: string): Condition[] {
  const parts = list.join === "all" ? list.rows.flatMap((x) => ("all" in x ? x.all : [x])) : list.rows;
  if (!parts.length) return list.kept;
  const e: Expr = parts.length === 1 ? parts[0]! : list.join === "all" ? { all: parts } : { any: parts };
  if ("is" in e && e.is === "checks.pass") return [{ c: "checks.pass" }, ...list.kept];
  return [{ c: "if", v: writeFormula(e), ...withZone(e, tz) }, ...list.kept];
}

/** The rule's `when` for a formula typed by hand, kept exactly as typed even while it's half written. */
export function writeText(text: string, kept: Condition[], tz: string): Condition[] {
  if (!text.trim()) return kept;
  let e: Expr | null = null;
  try {
    e = parseFormula(text);
  } catch {
    // Kept as it is: the editor shows what's wrong and won't save it.
  }
  return [{ c: "if", v: text, ...withZone(e, tz) }, ...kept];
}

/** What stops these conditions from being saved, in a sentence, or null. */
export function conditionsProblem(when: Condition[] | undefined): string | null {
  const c = when?.find((x) => checkCondition(x).length);
  if (c) return checkCondition(c)[0]!;
  const blank = (e: Expr): string | null => {
    if ("all" in e || "any" in e) return ("all" in e ? e.all : e.any).map(blank).find(Boolean) ?? null;
    if ("not" in e) return blank(e.not);
    if ("is" in e) return null;
    const values = "oneOf" in e ? e.oneOf : [e.value];
    const name = "has" in e ? e.has : e.fact;
    return values.some((v) => v === "") ? `fill in the ${factSpec(name)?.label ?? name}` : null;
  };
  for (const x of when ?? []) {
    const e = formulaOf(x);
    const b = e && blank(e);
    if (b) return b;
  }
  return null;
}

/** Drops conditions about another action: a merge's checks mean nothing for a payment. */
export function keepFor(when: Condition[] | undefined, act: string): Condition[] | undefined {
  const list = readConditions(when);
  if (list.problem) return when;
  const fits = new Set(factsFor(act).map((f) => f.name));
  const rows = list.rows.filter((x) => factsIn(x).every((n) => fits.has(n) || n.startsWith("check.")));
  return rows.length === list.rows.length ? when : writeConditions({ ...list, rows }, list.tz ?? "UTC");
}

// ---------- one row ----------

const WEEKDAYS = DAYS.slice(0, 5);

/** The days a row allows, or null when it isn't about days. */
export function daysOf(e: Expr): string[] | null {
  if ("is" in e) return e.is === "weekday" ? WEEKDAYS : null;
  if ("not" in e) return "is" in e.not && e.not.is === "weekday" ? DAYS.slice(5) : null;
  if (!("fact" in e) || e.fact !== "day") return null;
  if ("oneOf" in e) return DAYS.filter((d) => e.oneOf.includes(d));
  return e.op === "==" ? [String(e.value)] : e.op === "!=" ? DAYS.filter((d) => d !== e.value) : null;
}

export function daysExpr(days: string[]): Expr {
  const on = DAYS.filter((d) => days.includes(d));
  if (on.join() === WEEKDAYS.join()) return { is: "weekday" };
  if (on.join() === "sat,sun") return { not: { is: "weekday" } };
  return on.length === 1 ? { fact: "day", op: "==", value: on[0]! } : { fact: "day", oneOf: on };
}

/** The fact a row is about, when it's one the list can edit; null for anything more detailed, which reads as a sentence. */
export function rowFact(e: Expr): FactSpec | null {
  if (hoursOf(e)) return factSpec("hour")!;
  if (daysOf(e)) return factSpec("day")!;
  if ("not" in e) return "is" in e.not || "has" in e.not ? factSpec("is" in e.not ? e.not.is : e.not.has)! : null;
  if ("is" in e) return factSpec(e.is)!;
  if ("has" in e) return factSpec(e.has)!;
  if (!("fact" in e) || e.fact === "hour" || e.fact === "day") return null;
  const f = factSpec(e.fact)!;
  return "oneOf" in e && f.type === "number" ? null : f;
}

const FIRST: Record<string, Expr> = {
  amount: { fact: "amount", op: "<=", value: 25 },
  "spent.today": { fact: "spent.today", op: "<=", value: 60 },
  "spent.week": { fact: "spent.week", op: "<=", value: 200 },
  "pr.author": { fact: "pr.author", op: "==", value: "" },
  "pr.files": { fact: "pr.files", op: "<=", value: 10 },
  "pr.lines": { fact: "pr.lines", op: "<=", value: 200 },
  "pr.approvals": { fact: "pr.approvals", op: ">=", value: 1 },
  "pr.base": { fact: "pr.base", op: "==", value: "main" },
  "pr.labels": { has: "pr.labels", value: "" },
  "pr.draft": { not: { is: "pr.draft" } },
  env: { fact: "env", op: "==", value: "staging" },
  "times.today": { fact: "times.today", op: "<=", value: 5 },
  "times.week": { fact: "times.week", op: "<=", value: 20 },
  day: { is: "weekday" },
  hour: hoursExpr(9, 17),
};

/** What a new row about a fact starts as. */
export const firstRow = (name: string): Expr => FIRST[name] ?? { is: name };

/** Facts to choose from for an action. "A weekday" is one of the choices under day, not a fact of its own. */
export const factChoices = (act: string): FactSpec[] => factsFor(act).filter((f) => f.name !== "weekday");

// ---------- trying it ----------

/** Facts that would make a formula true, where one comparison settles it: what "Try it" starts from. */
export function exampleFacts(e: Expr, yes = true): Facts {
  if ("all" in e || "any" in e) {
    const out: Facts = {};
    for (const x of "all" in e ? e.all : e.any) for (const [k, v] of Object.entries(exampleFacts(x, yes))) if (!(k in out)) out[k] = v;
    return out;
  }
  if ("not" in e) return exampleFacts(e.not, !yes);
  if ("is" in e) return factSpec(e.is)?.source === "time" ? {} : { [e.is]: yes };
  if ("has" in e) return { [e.has]: yes ? [e.value] : [] };
  const f = factSpec(e.fact);
  if (f?.source === "time") return {};
  const other = (v: string) => f?.options?.find((x) => x !== v) ?? "someone-else";
  if ("oneOf" in e) return { [e.fact]: yes ? e.oneOf[0]! : typeof e.oneOf[0] === "number" ? Math.max(...(e.oneOf as number[])) + 1 : other(String(e.oneOf[0])) };
  if (typeof e.value === "string") return { [e.fact]: (e.op === "==") === yes ? e.value : other(e.value) };
  const n = e.value;
  const at = { "==": n, "!=": n + 1, "<": n - 1, "<=": n, ">": n + 1, ">=": n }[e.op];
  const past = { "==": n + 1, "!=": n, "<": n, "<=": n + 1, ">": n, ">=": n - 1 }[e.op];
  return { [e.fact]: Math.max(0, yes ? at : past) };
}

export interface TryFact {
  spec: FactSpec;
  value: FactValue | undefined;
}

/** The facts a rule asks about that a person can play with, each with an example. The clock is moved separately. */
export function factsToTry(when: Condition[] | undefined, set: Record<string, FactValue | null>): { list: TryFact[]; facts: Facts } {
  const example: Facts = {};
  for (const c of when ?? []) {
    const e = formulaOf(c);
    if (e) for (const [k, v] of Object.entries(exampleFacts(e))) if (!(k in example)) example[k] = v;
  }
  const list = Object.entries(example).map(([name, v]) => ({ spec: factSpec(name)!, value: name in set ? (set[name] ?? undefined) : v }));
  return { list, facts: Object.fromEntries(list.filter((x) => x.value !== undefined).map((x) => [x.spec.name, x.value!])) };
}

/** Whether a row holds: true, false, or undefined when that can't be told. */
export const rowHolds = (e: Expr, facts: Facts, now: number, tz?: string) => evaluate(e, { ...facts, ...timeFacts(now, tz) });

export const keptText = (c: Condition) => describeCondition(c) + (c.tz ? ` (${c.tz})` : "");
