import { FACTS, factsFor, parseFormula, writeFormula, type Condition } from "@okayed/engine";
import { describe, expect, it } from "vitest";
import { conditionsProblem, daysExpr, daysOf, exampleFacts, factChoices, factsToTry, firstRow, keepFor, readConditions, rowFact, rowHolds, writeConditions, writeText } from "../src/okayed/condition-model";
import { LOOK_COLORS, LOOK_ICONS, lookOf, searchIcons } from "../src/okayed/looks";

const TZ = "America/New_York";
const cond = (v: string, tz?: string): Condition => ({ c: "if", v, ...(tz ? { tz } : {}) });
const rows = (v: string) => readConditions([cond(v, TZ)]).rows.map(writeFormula);

describe("conditions as a list", () => {
  it("reads rows and writes the same conditions back", () => {
    for (const v of ["amount <= 25 && spent.today <= 60 && weekday && hour >= 8 && hour < 18", 'env == "staging" || weekday', "hour >= 22 || hour < 7", 'pr.author == "a" && !pr.draft', "weekday || (hour >= 9 && hour < 12)"]) {
      const when = [cond(v, TZ)];
      expect(writeConditions(readConditions(when), TZ)[0]!.v).toBe(v);
    }
    expect(rows("weekday && hour >= 8 && hour < 18")).toHaveLength(2);
    expect(readConditions([cond("hour >= 22 || hour < 7", TZ)])).toMatchObject({ join: "all", rows: [{ any: expect.any(Array) }] });
    expect(readConditions([cond("weekday || amount < 5", TZ)]).join).toBe("any");
  });

  it("keeps the short form of “checks pass”, and joins several conditions into one list", () => {
    expect(writeConditions(readConditions([{ c: "checks.pass" }]), TZ)).toEqual([{ c: "checks.pass" }]);
    const two = readConditions([{ c: "checks.pass" }, cond("pr.files <= 3")]);
    expect(two.rows).toHaveLength(2);
    expect(writeConditions(two, TZ)).toEqual([cond("checks.pass && pr.files <= 3")]);
    expect(writeConditions({ ...two, rows: [] }, TZ)).toEqual([]);
  });

  it("puts a time zone only on what depends on one, and never changes one that's there", () => {
    expect(writeConditions({ join: "all", rows: [firstRow("hour")], kept: [] }, TZ)[0]!.tz).toBe(TZ);
    expect(writeConditions({ join: "all", rows: [firstRow("amount")], kept: [] }, TZ)[0]!.tz).toBeUndefined();
    expect(readConditions([cond("hour < 9")]).tz).toBe("UTC");
    const mixed = readConditions([cond("weekday", TZ), cond("hour < 9", "Asia/Tokyo"), { c: "before", v: 1 }]);
    expect(mixed.kept).toEqual([cond("hour < 9", "Asia/Tokyo"), { c: "before", v: 1 }]);
    expect(writeConditions(mixed, TZ)).toEqual([cond("weekday", TZ), ...mixed.kept]);
  });

  it("keeps a half-written formula, and says what's wrong with it", () => {
    const when = writeText("amount <= ", [], TZ);
    expect(readConditions(when)).toMatchObject({ rows: [], text: "amount <= ", problem: expect.any(String) });
    expect(conditionsProblem(when)).toBeTruthy();
    expect(conditionsProblem(writeText("amount <= 5", [], TZ))).toBeNull();
    expect(writeText("  ", [], TZ)).toEqual([]);
    expect(conditionsProblem([cond('pr.author == ""')])).toBe("fill in the author");
  });

  it("has a row to start from for every fact, that it can edit and save", () => {
    for (const act of ["spend.money", "github.pr.merge", "site.deploy", "*"]) {
      for (const f of factChoices(act)) {
        const e = firstRow(f.name);
        expect(rowFact(e)?.name).toBe(f.name);
        expect(rowFact(parseFormula(writeFormula(e)))?.name).toBe(f.name);
      }
    }
    expect(factChoices("*").length).toBeLessThan(FACTS.length);
    expect(rowFact(parseFormula("!(amount < 5 && weekday)"))).toBeNull();
  });

  it("reads and writes days", () => {
    for (const d of [["mon"], ["sat", "sun"], ["mon", "tue", "wed", "thu", "fri"], ["mon", "fri"]]) expect(daysOf(daysExpr(d))).toEqual(d);
    expect(daysOf(parseFormula('day != "fri"'))).toHaveLength(6);
  });

  it("drops conditions about another action", () => {
    expect(keepFor([cond("checks.pass && weekday", TZ)], "spend.money")).toEqual([cond("weekday", TZ)]);
    expect(keepFor([{ c: "checks.pass" }], "spend.money")).toEqual([]);
    expect(factsFor("spend.money").some((f) => f.name === "checks.pass")).toBe(false);
  });

  it("starts “Try it” from facts that fit, which a person can change or take away", () => {
    for (const v of ["amount <= 25", "amount < 25", "pr.approvals > 1", "!pr.draft", 'pr.author != "x"', '"bug" in pr.labels', 'env in ["staging", "preview"]', "!(pr.files > 3)", "check.oncall"]) {
      const e = parseFormula(v);
      expect(rowHolds(e, exampleFacts(e), 0)).toBe(true);
    }
    const when = [cond("amount <= 25 && checks.pass")];
    expect(factsToTry(when, { amount: 40, "checks.pass": null }).facts).toEqual({ amount: 40 });
  });
});

describe("looks", () => {
  it("offers ten colours, and icons people can find", () => {
    expect(Object.keys(LOOK_COLORS)).toHaveLength(10);
    for (const name of [...Object.keys(LOOK_COLORS), ...Object.keys(LOOK_ICONS)]) expect(name).toMatch(/^[a-z0-9-]{1,32}$/);
    expect(searchIcons("shop")).toContain("cart");
    expect(searchIcons("zzz")).toEqual([]);
  });

  it("falls back to the action's own look, for names it doesn't know too", () => {
    const own = lookOf("spend.money");
    expect(lookOf("spend.money", { color: "constructor", icon: "nope" })).toEqual(own);
    expect(lookOf("spend.money", { color: "pink" })).toEqual({ icon: own.icon, tone: "pink" });
  });
});
