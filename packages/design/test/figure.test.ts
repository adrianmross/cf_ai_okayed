import { describe, expect, it } from "vitest";
import { glyphPoint, lineRadius, moodOf, type Glyph } from "../src/okayed/index.ts";

const TAU = Math.PI * 2;
const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(1e-6);

describe("the living rosette", () => {
  it.each<Glyph>(["check", "cross", "forever"])("closes a %s without a jump, inside its circle", (glyph) => {
    const [x0, y0] = glyphPoint(glyph, 0);
    const [x1, y1] = glyphPoint(glyph, TAU);
    near(x0, x1);
    near(y0, y1);
    let last = glyphPoint(glyph, 0);
    for (let i = 1; i <= 288; i++) {
      const at = glyphPoint(glyph, (i / 288) * TAU);
      expect(Math.hypot(at[0], at[1])).toBeLessThan(0.7);
      expect(Math.hypot(at[0] - last[0], at[1] - last[1])).toBeLessThan(0.08);
      last = at;
    }
  });

  it("runs a check from its left end, through its corner, to its top right", () => {
    const [left, right] = [glyphPoint("check", Math.PI), glyphPoint("check", 0)];
    near(left[0], -0.42);
    near(left[1], 0.04);
    near(right[0], 0.44);
    near(right[1], -0.296);
    const lowest = Math.max(...Array.from({ length: 288 }, (_, i) => glyphPoint("check", (i / 288) * TAU)[1]));
    expect(lowest).toBeGreaterThan(0.3);
  });

  it("closes a line whatever its petals, thorns and tremble", () => {
    near(lineRadius(0, 0.4, 0.2, 0.6, 0.02, 3), lineRadius(TAU, 0.4, 0.2, 0.6, 0.02, 3));
  });

  it("starts in the request's risk and ends in its answer", () => {
    expect(moodOf("pending", "high")).toBe("high");
    expect(moodOf("approving", "low")).toBe("low");
    expect(moodOf("approved", "high")).toBe("allowed");
    expect(moodOf("approved", "high", true)).toBe("always");
    expect(moodOf("denied", "low")).toBe("denied");
    expect(moodOf("expired", "low")).toBe("expired");
  });
});
