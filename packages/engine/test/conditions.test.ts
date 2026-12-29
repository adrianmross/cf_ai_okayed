import { describe, expect, it } from "vitest";
import {
  checkRule, checkUse, conditionHolds, decide, decideAll, describeRule, evaluate, factsNeeded, hoursExpr, isTimeZone, parseFormula, personalLayer, recordFacts, settle, timeFacts, writeFormula,
  type Condition, type Context, type Policy, type Rule,
} from "../src/index.ts";
import { NOW, SHA } from "./fixtures.ts";

// NOW is Wednesday 29 October 2025, 11:00 UTC.
const PR = `github:adrianmross/okayed/pull/182@${SHA}`;
const only = (v: string, tz?: string): Condition => ({ c: "if", v, ...(tz ? { tz } : {}) });
const policy = (...rules: Rule[]): Policy => ({ layers: [personalLayer(rules)] });
const shopper: Context = { agent: "agent:shopper" };
const spend = (max: number, currency = "USD") => `money:card-1/${currency}/${max}`;

describe("formulas", () => {
  it.each([
    "amount <= 25 && spent.today <= 60 && weekday && hour >= 8 && hour < 18",
    'pr.author == "dependabot[bot]" && checks.pass && pr.files < 10',
    '(hour >= 22 || hour < 7) && !weekday',
    'day in ["sat", "sun"] || !(amount > 5)',
    '"safe" in pr.labels && check.on_call',
  ])("read and write back the same: %s", (f) => {
    expect(writeFormula(parseFormula(f))).toBe(f);
  });

  it("give && precedence over ||", () => {
    expect(parseFormula("weekday || checks.pass && pr.draft")).toEqual({ any: [{ is: "weekday" }, { all: [{ is: "checks.pass" }, { is: "pr.draft" }] }] });
  });

  it.each([
    ["", /empty/],
    ["amont <= 5", /“amont” isn't a fact/],
    ["amount", /needs a comparison, e.g. amount <= 10/],
    ['amount <= "5"', /is a number/],
    ["pr.author > 3", /is text/],
    ['pr.author < "a"', /use == or !=/],
    ["weekday == 1", /yes or no/],
    ["amount <= 5 amount <= 6", /join conditions/],
    ["(weekday", /expected “\)” at the end/],
    ["fetch(1)", /isn't a fact/],
    ["amount <= 5; weekday", /isn't something a formula can use/],
    ["constructor", /isn't a fact/],
    ['day == "friday"', /a day is one of/],
    [`${"(".repeat(12)}weekday${")".repeat(12)}`, /nested too deeply/],
    [Array(40).fill("weekday").join(" && "), /at most 30/],
    ["weekday && ".repeat(100), /at most 600/],
  ])("refuse %s", (f, why) => {
    expect(() => parseFormula(f)).toThrow(why);
  });

  it("answer unknown only when a missing fact would change the answer", () => {
    const e = parseFormula("checks.pass && weekday");
    expect(evaluate(e, { weekday: false })).toBe(false);
    expect(evaluate(e, { weekday: true })).toBeUndefined();
    expect(evaluate(parseFormula("checks.pass || weekday"), { weekday: true })).toBe(true);
    expect(evaluate(parseFormula("!checks.pass"), {})).toBeUndefined();
  });

  it("treat a fact of the wrong type as missing", () => {
    expect(evaluate(parseFormula("pr.files < 10"), { "pr.files": "3" })).toBeUndefined();
    expect(evaluate(parseFormula("pr.files < 10"), { "pr.files": NaN })).toBeUndefined();
    expect(evaluate(parseFormula("checks.pass"), { "checks.pass": 1 })).toBeUndefined();
    expect(evaluate(parseFormula('"a" in pr.labels'), { "pr.labels": "abc" })).toBeUndefined();
  });

  it("settle what's known and keep the rest", () => {
    const e = parseFormula("amount <= 25 && weekday && checks.pass");
    expect(settle(e, { amount: 20 })).toEqual(parseFormula("weekday && checks.pass"));
    expect(settle(e, { amount: 30 })).toBe(false);
    expect(settle(parseFormula("amount <= 25"), { amount: 20 })).toBe(true);
  });
});

describe("time", () => {
  it("is in the person's zone, through midnight and daylight saving", () => {
    expect(timeFacts(NOW)).toEqual({ hour: 11, day: "wed", weekday: true });
    expect(timeFacts(NOW, "America/Los_Angeles")).toMatchObject({ hour: 4 });
    expect(timeFacts(Date.UTC(2025, 9, 31, 23, 30) / 1000, "Asia/Tokyo")).toEqual({ hour: 8, day: "sat", weekday: false });
    expect(timeFacts(Date.UTC(2025, 0, 1, 0, 5) / 1000)).toMatchObject({ hour: 0 });
    expect(isTimeZone("Mars/Olympus")).toBe(false);
  });

  it("can't be claimed by the caller", () => {
    expect(conditionHolds(only("hour < 5"), { hour: 1 }, NOW)).toBe(false);
  });

  it("spans midnight", () => {
    const night = writeFormula(hoursExpr(22, 7));
    expect(night).toBe("hour >= 22 || hour < 7");
    expect(conditionHolds(only(night), {}, NOW)).toBe(false);
    expect(conditionHolds(only(night), {}, NOW + 12 * 3600)).toBe(true);
  });
});

describe("an allow rule's conditions", () => {
  const treats: Rule = { id: "treats", effect: "allow", act: "spend.money", agent: "agent:shopper", when: [only("amount <= 25 && spent.today <= 60")] };

  it("allow when they hold, and ask with the reason when they don't", () => {
    const past = [{ at: NOW - 3600, act: "spend.money", agent: "agent:shopper", amount: 30 }];
    expect(decide(policy(treats), "spend.money", spend(25), NOW, { ...shopper, past }).verdict).toBe("allow");
    const over = decide(policy(treats), "spend.money", spend(40), NOW, { ...shopper, past });
    expect(over).toMatchObject({ verdict: "ask", when: [], charges: [] });
    expect(over.reason).toContain("the amount is at most $25, and it's $40");
    const day = decide(policy(treats), "spend.money", spend(25), NOW, { ...shopper, past: [...past, { ...past[0]!, amount: 10 }] });
    expect(day).toMatchObject({ verdict: "ask" });
    expect(day.reason).toContain("spent today is at most $60, and it's $65");
  });

  it("ask when something can't be checked, or block if the rule says so", () => {
    expect(decide(policy(treats), "spend.money", spend(20), NOW, shopper)).toMatchObject({ verdict: "ask" });
    expect(decide(policy({ ...treats, otherwise: "deny" }), "spend.money", spend(20), NOW, shopper)).toMatchObject({ verdict: "deny" });
  });

  it("don't mistake another currency for dollars", () => {
    expect(decide(policy({ ...treats, when: [only("amount <= 25")] }), "spend.money", spend(20, "KWD"), NOW, shopper).verdict).toBe("ask");
  });

  it("add up a request's targets, so splitting a purchase doesn't get under the amount", () => {
    const p = policy({ ...treats, when: [only("amount <= 25")] });
    expect(decideAll(p, "spend.money", [spend(20), "money:card-2/USD/20"], NOW, shopper).verdict).toBe("ask");
    expect(decideAll(p, "spend.money", [spend(10), "money:card-2/USD/10"], NOW, shopper).verdict).toBe("allow");
  });

  it("try the next equal rule when one's conditions don't hold", () => {
    const night: Rule = { ...treats, id: "night", when: [only("amount <= 100 && hour >= 22")] };
    const small: Rule = { ...treats, id: "small", when: [only("amount <= 10")] };
    for (const rules of [[night, small], [small, night]]) {
      expect(decide(policy(...rules), "spend.money", spend(5), NOW, shopper).charges.map((c) => c.key)).toEqual(["small"]);
      expect(decide(policy(...rules), "spend.money", spend(50), NOW, shopper).verdict).toBe("ask");
    }
    expect(decide(policy({ ...night, otherwise: "deny" }, small), "spend.money", spend(5), NOW, shopper).verdict).toBe("deny");
  });

  it("carry what can still change, and not what's settled", () => {
    const r: Rule = { id: "m", effect: "allow", act: "spend.money", when: [only("amount <= 25 && weekday && hour < 18", "Europe/London")] };
    expect(decide(policy(r), "spend.money", spend(20), NOW, shopper).when).toEqual([only("weekday && hour < 18", "Europe/London")]);
    expect(decide(policy({ ...r, when: [only("amount <= 25")] }), "spend.money", spend(20), NOW, shopper).when).toEqual([]);
  });
});

describe("a block or ask rule's conditions", () => {
  const fridays: Rule = { id: "fri", effect: "deny", act: "site.deploy", res: "site:*/production", when: [only('day == "fri"')] };
  const deploys: Rule = { id: "ok", effect: "allow", act: "site.deploy", res: "site:*/production" };
  const prod = "site:example.com/production";

  it("apply when they hold and step aside when they don't", () => {
    expect(decide(policy(fridays, deploys), "site.deploy", prod, NOW).verdict).toBe("allow");
    expect(decide(policy(fridays, deploys), "site.deploy", prod, NOW + 2 * 86400).verdict).toBe("deny");
  });

  it("still apply when they can't be checked", () => {
    const frozen: Rule = { ...fridays, when: [only("check.freeze")] };
    expect(decide(policy(frozen, deploys), "site.deploy", prod, NOW).verdict).toBe("deny");
    expect(decide(policy(frozen, deploys), "site.deploy", prod, NOW, { facts: { "check.freeze": false } }).verdict).toBe("allow");
  });
});

describe("what to look up", () => {
  it("is only what matching rules name and the engine can't work out", () => {
    const p = policy(
      { id: "a", effect: "allow", act: "github.pr.merge", when: [only("checks.pass && pr.files < 10 && weekday && times.today < 5")] },
      { id: "b", effect: "allow", act: "spend.money", when: [only("check.budget_ok")] },
    );
    expect(factsNeeded(p, "github.pr.merge", [PR], NOW)).toEqual(["checks.pass", "pr.files"]);
    expect(factsNeeded(p, "site.deploy", ["site:example.com/staging"], NOW)).toEqual([]);
  });

  it("counts only this agent's own past, in its own day", () => {
    const at = (h: number, agent = "agent:a") => ({ at: NOW - h * 3600, act: "site.deploy", agent });
    const f = recordFacts([at(1), at(12), at(1, "agent:b"), at(24 * 8)], { act: "site.deploy", agent: "agent:a", facts: {} }, NOW);
    expect(f).toEqual({ "times.today": 2, "times.week": 3 });
  });
});

describe("using a permission", () => {
  const g = { v: 0, id: "x", aud: "agent:a", act: "github.pr.merge", res: [PR], when: [only("checks.pass && hour < 12")], nbf: NOW - 10, exp: NOW + 7200, uses: 1, risk: "high" as const };
  const state = { revoked: false, used: 0, issuedAt: NOW - 10 };
  const use = { aud: "agent:a", act: "github.pr.merge", res: PR, now: NOW };

  it("checks its conditions again", () => {
    expect(checkUse(g, use, state, { "checks.pass": true }).ok).toBe(true);
    expect(checkUse(g, use, state, {})).toMatchObject({ ok: false, code: "condition_unknown" });
    expect(checkUse(g, use, state, { "checks.pass": false })).toMatchObject({ ok: false, code: "condition_failed" });
    expect(checkUse(g, { ...use, now: NOW + 3600 }, state, { "checks.pass": true })).toMatchObject({ ok: false, code: "condition_failed" });
  });

  it("refuses a formula it can't read", () => {
    expect(checkUse({ ...g, when: [only("moon.full")] }, use, state, {})).toMatchObject({ ok: false, code: "condition_unknown" });
    expect(checkUse({ ...g, when: [only("weekday", "Nowhere/Else")] }, use, state, {})).toMatchObject({ ok: false, code: "condition_unknown" });
  });
});

describe("rules written directly", () => {
  const base = { id: "a", effect: "allow", act: "spend.money" };
  it("are refused with the reason when a condition or a look is wrong", () => {
    expect(checkRule({ ...base, when: [only("amount <= 5")], otherwise: "deny", look: { name: "Small treats", color: "amber", icon: "coffee" } })).toEqual([]);
    expect(checkRule({ ...base, when: [only("amont <= 5")] })[0]).toMatch(/isn't a fact/);
    expect(checkRule({ ...base, when: [{ c: "moon" }] })[0]).toMatch(/isn't a condition/);
    expect(checkRule({ ...base, when: [only("weekday", "Mars/Olympus")] })[0]).toMatch(/time zone/);
    expect(checkRule({ ...base, otherwise: "allow" })[0]).toMatch(/otherwise/);
    expect(checkRule({ ...base, look: { name: "x".repeat(41) } })[0]).toMatch(/40 characters/);
    expect(checkRule({ ...base, look: { icon: "<svg>" } })[0]).toMatch(/look.icon/);
  });

  it("read as sentences", () => {
    const say = (v: string, extra: Partial<Rule> = {}) => describeRule({ id: "a", effect: "allow", act: "spend.money", when: [only(v)], ...extra }, NOW);
    expect(say("amount <= 25 && spent.today <= 60 && weekday && hour >= 8 && hour < 18")).toBe(
      "Allow spending money, only if the amount is at most $25 and spent today is at most $60 and it's a weekday and it's 8 am to 6 pm",
    );
    expect(say("amount < 5 && (hour >= 22 || hour < 7)", { otherwise: "deny" })).toBe("Allow spending money, only if the amount is under $5 and it's 10 pm to 7 am, otherwise block");
    expect(describeRule({ id: "a", effect: "allow", act: "github.pr.merge", when: [only('pr.author == "dependabot[bot]" && pr.files < 10 && checks.pass && !check.freeze')] }, NOW)).toBe(
      "Allow merging pull requests, only if the author is dependabot[bot] and the files changed are under 10 and checks pass and freeze says no",
    );
  });
});

describe("rules that ask or block sometimes", () => {
  const FRIDAY = Date.UTC(2026, 11, 25, 12) / 1000;
  const allow = { id: "staging", effect: "allow" as const, act: "site.deploy", res: "site:*/staging" };
  const layer = (...rules: Rule[]) => ({ layers: [{ name: "you", default: "ask" as const, rules }] });
  const say = (rules: Rule[], now: number, facts = {}) => decide(layer(...rules), "site.deploy", "site:a.com/staging", now, { facts }).verdict;

  it("aren't got around by a narrower rule that allows, while they hold", () => {
    const friday: Rule = { id: "friday", effect: "deny", act: "site.deploy", when: [{ c: "if", v: 'day == "fri"' }] };
    const quiet: Rule = { id: "quiet", effect: "ask", act: "*", when: [{ c: "if", v: "hour >= 11 && hour < 13" }] };
    expect(say([allow, friday], FRIDAY)).toBe("deny");
    expect(say([allow, friday], FRIDAY - 86400)).toBe("allow");
    expect(say([allow, quiet], FRIDAY)).toBe("ask");
    expect(say([allow, quiet], FRIDAY + 4 * 3600)).toBe("allow");
    expect(say([friday, quiet, allow], FRIDAY)).toBe("deny");
  });

  it("hold when they can't be checked, and leave plain rules to go by how narrow they are", () => {
    expect(say([allow, { id: "x", effect: "deny", act: "*", when: [{ c: "if", v: "!check.oncall" }] }], FRIDAY)).toBe("deny");
    expect(say([allow, { id: "x", effect: "deny", act: "*", when: [{ c: "if", v: "!check.oncall" }] }], FRIDAY, { "check.oncall": true })).toBe("allow");
    expect(say([allow, { id: "x", effect: "deny", act: "*" }], FRIDAY)).toBe("allow");
  });

  it("can only ask about facts that every action they cover has", () => {
    const rule = (act: string, v: string) => checkRule({ id: "r", effect: "deny", act, when: [{ c: "if", v }] });
    expect(rule("*", "amount > 100")).toEqual(["amount only works in a rule for spend.money"]);
    expect(rule("github.*", 'pr.author == "x"')).toHaveLength(1);
    expect(rule("spend.money", "amount > 100 && weekday")).toEqual([]);
    expect(rule("*", "weekday")).toEqual([]);
  });
});
