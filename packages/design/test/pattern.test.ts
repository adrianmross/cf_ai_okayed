import { describe, expect, it } from "vitest";
import { LIGHT_TONES, advance, makeMark, markPoint, poseOf, trace, type EndMark, type Moving, type Pattern, type Point } from "../src/okayed/figure-model.ts";

const TAU = Math.PI * 2;
const HEART = makeMark([Array.from({ length: 60 }, (_, k): Point => {
  const t = (k / 60) * TAU;
  return [0.42 * Math.sin(t) ** 3, -0.028 * (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t))];
})], { closed: true, fill: true, width: 0.05 });
const BARS = makeMark([[[-0.23, -0.14], [-0.23, 0.14]], [[0.23, -0.14], [0.23, 0.14]]]);

/** Every call a pen gets. */
function drawn(at: ReturnType<typeof poseOf>, pattern?: Pattern) {
  const lines: { alpha: number; width: number; dash?: number[]; fill?: boolean; points: Point[] }[] = [];
  trace(at, { x: 0, y: 0, r: 100, points: 72, whole: true, pattern }, {
    begin: (alpha, width, dash) => lines.push({ alpha, width, dash, points: [] }),
    to: (x, y) => lines.at(-1)!.points.push([x, y]),
    end: (fill) => (lines.at(-1)!.fill = fill),
  });
  return lines;
}
const run = (at: ReturnType<typeof poseOf>, p: Omit<Moving, "tones">, seconds: number) => {
  for (let i = 0; i < seconds * 60; i++) advance(at, { ...p, tones: LIGHT_TONES }, 1 / 60);
};

describe("a pattern of an app's own", () => {
  it("draws okayed's figure when it says nothing", () => {
    for (const mood of ["loading", "low", "high", "allowed", "denied"] as const) expect(drawn(poseOf(mood, LIGHT_TONES, {}), {})).toEqual(drawn(poseOf(mood)));
  });

  it.each<[string, EndMark]>([["a closed mark", HEART], ["an open one", BARS]])("runs lines along %s without a jump", (_, mark) => {
    for (const line of [0, 1]) {
      let last = markPoint(mark, line, 0);
      for (let i = 1; i <= 288; i++) {
        const at = markPoint(mark, line, (i / 288) * TAU);
        expect(Math.hypot(at[0] - last[0], at[1] - last[1])).toBeLessThan(0.05);
        last = at;
      }
      expect(last).toEqual(markPoint(mark, line, 0));
    }
  });

  it("shares a mark's strokes out between the lines", () => {
    expect(markPoint(BARS, 0, 1)[0]).toBeLessThan(0);
    expect(markPoint(BARS, 1, 1)[0]).toBeGreaterThan(0);
    expect(markPoint(BARS, 2, 1)).toEqual(markPoint(BARS, 0, 1));
  });

  it("ends in its own mark, filled, and bursts out of it before the next", () => {
    const pattern: Pattern = { marks: { allowed: HEART } };
    const at = poseOf("low");
    run(at, { mood: "allowed", pattern }, 2);
    expect(at.mark).toBe(HEART);
    expect(at.form).toBe(1);
    expect(drawn(at, pattern).at(-1)).toMatchObject({ fill: true });
    run(at, { mood: "denied", pattern }, 0.1);
    expect(at.burst).toBe(true);
    expect(at.mark).toBe(HEART);
    run(at, { mood: "denied", pattern }, 2);
    expect(at.mark).toBeUndefined();
    expect(at.glyph).toBe("cross");
  });

  it("can show a mark while it asks", () => {
    const pattern: Pattern = { marks: { low: BARS } };
    expect(drawn(poseOf("low", LIGHT_TONES, pattern), pattern)).toHaveLength(1);
  });

  it("closes its lines whatever their shape, and keeps to its count, squash and dashes", () => {
    for (const shape of ["petal", "leaf", "straight", "round"] as const) {
      const lines = drawn(poseOf("low"), { shape, lines: 5, petals: 6, squash: 0.5, stroke: "dash", depth: 2 });
      expect(lines).toHaveLength(10);
      for (const { points, dash } of lines) {
        expect(dash).toHaveLength(2);
        expect(Math.hypot(points[0]![0] - points.at(-1)![0], points[0]![1] - points.at(-1)![1])).toBeLessThan(1e-6);
        expect(Math.max(...points.map((p) => p[1]))).toBeLessThan(65);
      }
    }
  });

  it("moves faster in the moods it says, and only those", () => {
    const [a, b] = [poseOf("high"), poseOf("high")];
    run(a, { mood: "high" }, 1);
    run(b, { mood: "high", pattern: { speed: { high: 3 } } }, 1);
    expect(b.turn / a.turn).toBeCloseTo(3);
    const c = poseOf("low");
    const d = poseOf("low");
    run(c, { mood: "low" }, 1);
    run(d, { mood: "low", pattern: { speed: { high: 3 } } }, 1);
    expect(d).toEqual(c);
  });

  it("refuses a mark with nothing to draw", () => {
    expect(() => makeMark([])).toThrow();
    expect(() => makeMark([[[0, 0]]])).toThrow();
  });
});
