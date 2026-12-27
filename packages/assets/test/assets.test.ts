import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { assets } from "../src/build.ts";
import { sealLines, sealPath, sealShape } from "../src/seal.ts";
import { ahap, CUE_NAMES, render, waveform } from "../src/sound.ts";

const all = assets();

describe("the committed files", () => {
  it("are what `pnpm assets` writes", () => {
    const stale = [...all].filter(([path, content]) => {
      const file = readFileSync(new URL(`../files/${path}`, import.meta.url));
      return !file.equals(Buffer.from(content as string));
    });
    expect(stale.map(([path]) => path)).toEqual([]);
  });

  it("have no broken numbers", () => {
    for (const [path, content] of all) if (typeof content === "string") expect(content, path).not.toMatch(/NaN|undefined|Infinity|null/);
  });

  it("give every frame of a moving line the same points, or it couldn't move between them", () => {
    for (const [path, content] of all) {
      if (!path.startsWith("svg/") || typeof content !== "string") continue;
      for (const [, values] of content.matchAll(/attributeName="d"[^>]* values="([^"]+)"/g)) {
        const shapes = new Set(values!.split(";").map((d) => d.replace(/[-\d.]+/g, "0")));
        expect(shapes.size, path).toBe(1);
      }
    }
  });
});

describe("the Lottie files", () => {
  it("end on the whole mark: two strokes for a cross, one for a check", () => {
    const marks = (name: string) => JSON.parse(all.get(`lottie/${name}.json`) as string).layers[0].shapes.filter((s: { nm: string }) => s.nm === "mark").length;
    expect(marks("high-to-denied")).toBe(2);
    expect(marks("high-to-allowed")).toBe(1);
  });
});

describe("a permission's seal", () => {
  it("is the same for the same id, and its own for each", () => {
    expect(sealPath("grant_1")).toBe(sealPath("grant_1"));
    const many = Array.from({ length: 5000 }, (_, i) => JSON.stringify(sealShape(`grant_${i}`)));
    expect(new Set(many).size).toBe(many.length);
  });

  it("stays inside its circle and closes, for any id", () => {
    for (const id of ["", "a", "🦊", "x".repeat(500), ...Array.from({ length: 60 }, (_, i) => `grant_${i}`)]) {
      expect(sealShape(id).ripple % sealShape(id).petals).toBe(0);
      for (const line of sealLines(id, 50)) {
        for (const [x, y] of line) expect(Math.hypot(x, y)).toBeLessThanOrEqual(50.001);
        expect(Math.hypot(line[0]![0] - line.at(-1)![0], line[0]![1] - line.at(-1)![1])).toBeLessThan(1e-6);
      }
    }
  });
});

describe("sound and touch", () => {
  it.each(CUE_NAMES)("%s is heard, never clips, and ends in silence", (cue) => {
    const s = render(cue, 8000);
    const peak = s.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    expect(peak).toBeGreaterThan(0.2);
    expect(peak).toBeLessThanOrEqual(0.701);
    expect(Math.abs(s.at(-1)!)).toBeLessThan(0.001);
  });

  it.each(CUE_NAMES)("%s is a pattern phones accept", (cue) => {
    const { timings, amplitudes } = waveform(cue);
    expect(timings.length).toBe(amplitudes.length);
    expect(timings.slice(1).every((t) => Number.isInteger(t) && t > 0)).toBe(true);
    expect(amplitudes.every((a) => a >= 0 && a <= 255)).toBe(true);
    const times = JSON.parse(ahap(cue)).Pattern.map((p: { Event: { Time: number } }) => p.Event.Time);
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });
});
