import { describe, expect, it } from "vitest";
import { advance, LIGHT_TONES, poseOf, trace, type Mood, type Point } from "../src/okayed/figure-model";
import { SEAL_MIDDLE, sealEdge, sealLie, sealRing, sealShape, sealWeave } from "../src/okayed/seal-model";

const merge = (pr: number) => ({ act: "github.pr.merge", res: ["repo:adrianmross/okayed", `pr:${pr}`] });

/** How far out each point of a line is. */
const out = (line: Point[]) => line.map(([x, y]) => Math.hypot(x, y));

describe("a permission's seal", () => {
  it("is the same for the same action on the same target, and its own for any other", () => {
    expect(sealShape(merge(182))).toEqual(sealShape(merge(182)));
    const many = Array.from({ length: 5000 }, (_, i) => JSON.stringify(sealShape(merge(i))));
    expect(new Set(many).size).toBe(many.length);
    // Where one target ends and the next begins matters too.
    expect(sealShape({ act: "a", res: ["b", "c"] })).not.toEqual(sealShape({ act: "a", res: ["bc"] }));
  });

  it("has petals for everyday things and thorns for high risk", () => {
    for (let i = 0; i < 200; i++) {
      expect(sealShape({ ...merge(i), risk: "medium" }).thorn).toBe(0);
      expect(sealShape({ ...merge(i), risk: "high" }).thorn).toBeGreaterThan(0.5);
      expect(sealShape({ ...merge(i), risk: "high" }).petals).toBeGreaterThanOrEqual(14);
      expect(sealShape({ ...merge(i), risk: "low" }).petals).toBeLessThanOrEqual(14);
    }
  });

  it("closes, stays inside its circle, and leaves its middle clear, for any words", () => {
    for (const res of [[], [""], ["🦊"], ["x".repeat(500)], ...Array.from({ length: 40 }, (_, i) => [`pr:${i}`])]) {
      for (const risk of ["low", "high"] as const) {
        const shape = sealShape({ act: "a", res, risk });
        const weave = sealWeave(shape, 50);
        for (const line of [sealEdge(shape, 50), ...weave]) {
          expect(Math.max(...out(line))).toBeLessThanOrEqual(50.001);
          expect(Math.hypot(line[0]![0] - line.at(-1)![0], line[0]![1] - line.at(-1)![1])).toBeLessThan(1e-6);
        }
        for (const line of weave) expect(Math.min(...out(line))).toBeGreaterThan(50 * SEAL_MIDDLE);
      }
    }
  });

  it("counts its uses down, and a rule's never run out", () => {
    expect(sealRing({ used: 0, uses: 1 })).toEqual({ left: 1, pieces: 1 });
    expect(sealRing({ used: 2, uses: 5 })).toEqual({ left: 0.6, pieces: 5 });
    expect(sealRing({ used: 10, uses: 40 })).toEqual({ left: 0.75, pieces: 1 });
    expect(sealRing({ used: 9, uses: 5 }).left).toBe(0);
    expect(sealRing({ used: 1000, uses: null })).toEqual({ left: 1, pieces: 1 });
  });
});

describe("one answer becoming another", () => {
  /** How many of its lines can be seen, and how far its mark has formed. */
  const seen = (at: ReturnType<typeof poseOf>) => {
    let lines = 0;
    trace(at, { x: 0, y: 0, r: 60, lines: 9, whole: true }, { begin: (alpha) => { if (alpha > 0.1) lines++; }, to() {}, end() {} });
    return lines;
  };
  it.each([["allowed", "always"], ["always", "denied"], ["denied", "allowed"], ["allowed", "high"]] satisfies [Mood, Mood][])("%s bursts into lines before it's %s", (from, to) => {
    const at = poseOf(from);
    expect(seen(at)).toBeLessThanOrEqual(2);
    let most = 0;
    let least = 1;
    let changedMark = 1;
    for (let t = 0; t < 2; t += 1 / 60) {
      const was = at.glyph;
      advance(at, { mood: to, tones: LIGHT_TONES }, 1 / 60);
      most = Math.max(most, seen(at));
      least = Math.min(least, at.form);
      if (at.glyph !== was) changedMark = at.form;
    }
    expect(least).toBeLessThan(0.02);
    expect(most).toBeGreaterThanOrEqual(12);
    if (to !== "high") {
      // It's never seen as half of one mark and half of the other.
      expect(changedMark).toBeLessThan(0.05);
      expect(at.form).toBe(1);
    }
  });

  it("changes at once when it holds still", () => {
    const at = poseOf("allowed");
    advance(at, { mood: "denied", tones: LIGHT_TONES }, 0, true);
    expect([at.form, at.glyph]).toEqual([1, "cross"]);
  });
});

describe("a check becoming its seal", () => {
  it("bursts into lines first, and those end where the engraving is", () => {
    const shape = sealShape({ ...merge(182), risk: "high" });
    const at = { ...poseOf("allowed"), petals: shape.petals, thorns: shape.petals, into: sealLie(shape) };
    for (let t = 0; t < 0.2; t += 1 / 60) advance(at, { mood: "sealed", tones: LIGHT_TONES }, 1 / 60);
    // Still coming apart: nothing settles until there's no mark left.
    expect(at.set).toBe(0);
    for (let t = 0; t < 1.6; t += 1 / 60) advance(at, { mood: "sealed", tones: LIGHT_TONES }, 1 / 60);
    expect(at.form).toBeCloseTo(0);
    expect(at.set).toBe(1);
    const lines: Point[][] = [];
    trace({ ...at, size: 1, pulse: 0 }, { x: 0, y: 0, r: 100, lines: 7, whole: true }, { begin: () => lines.push([]), to: (x, y) => lines.at(-1)!.push([x, y]), end() {} });
    const engraved = sealWeave(shape, 100, 7);
    expect(lines).toHaveLength(engraved.length);
    lines.forEach((line, i) => {
      const [far, near] = [Math.max(...out(line)), Math.min(...out(line))];
      expect(Math.abs(far - Math.max(...out(engraved[i]!)))).toBeLessThan(0.5);
      expect(Math.abs(near - Math.min(...out(engraved[i]!)))).toBeLessThan(0.5);
    });
  });
});
