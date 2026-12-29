import type { Rule } from "@okayed/engine";
import { describe, expect, it } from "vitest";
import { POSTURES, moveTo, postureOf } from "../src/okayed/posture-model";

const [ask, cautious, balanced] = [0, 1, 2];
const mine: Rule = { id: "r-1", effect: "allow", act: "github.pr.merge", res: "github:me/app/**" };
const rulesAt = (i: number) => POSTURES[i]!.rules;

describe("the posture slider", () => {
  it("knows each preset", () => {
    for (const i of [ask, cautious, balanced]) expect(postureOf(rulesAt(i))).toEqual({ at: i, own: 0, partial: false });
  });

  it("keeps rules the person wrote at every stop, and back", () => {
    let rules = [...rulesAt(balanced), mine];
    for (const i of [ask, cautious, balanced]) {
      rules = moveTo(rules, i);
      expect(rules).toContainEqual(mine);
      expect(postureOf(rules)).toEqual({ at: i, own: 1, partial: false });
    }
    expect(rules).toHaveLength(rulesAt(balanced).length + 1);
  });

  it("keeps a preset's rule the person changed, once", () => {
    const changed: Rule = { ...rulesAt(balanced)[2]!, effect: "ask" };
    const rules = rulesAt(balanced).map((r) => (r.id === changed.id ? changed : r));
    expect(postureOf(rules)).toEqual({ at: balanced, own: 1, partial: false });
    expect(moveTo(rules, ask)).toEqual([changed]);
    expect(moveTo(moveTo(rules, ask), balanced).filter((r) => r.id === changed.id)).toEqual([changed]);
  });

  it("says when some of the preset's rules were removed", () => {
    expect(postureOf(rulesAt(balanced).slice(1))).toEqual({ at: balanced, own: 0, partial: true });
  });

  it("matches a rule whose fields come back in another order", () => {
    const flipped = rulesAt(balanced).map((r) => Object.fromEntries(Object.entries(r).reverse()) as unknown as Rule);
    expect(postureOf(flipped)).toEqual({ at: balanced, own: 0, partial: false });
  });
});
