import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { assets } from "../src/build.ts";
import { codePath, sealArt, sealCodeArt, somePermissions } from "../src/seal.ts";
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

describe("the loops", () => {
  it("all end where they began", () => {
    for (const [path, content] of all) {
      if (!path.startsWith("lottie/") || path.includes("-to-")) continue;
      const ends = [...(content as string).matchAll(/"k":(\[\{"t":.*?\}\])/g)].length;
      expect(ends, path).toBeGreaterThan(0);
      const walk = (v: unknown): void => {
        if (Array.isArray(v)) return v.forEach(walk);
        if (!v || typeof v !== "object") return;
        const o = v as { a?: number; k?: { s: unknown }[]; nm?: string };
        if (o.a === 1 && Array.isArray(o.k)) {
          const [from, to] = [JSON.stringify(o.k[0]!.s), JSON.stringify(o.k.at(-1)!.s)];
          // The whole weave turns on to where a petal takes the last one's place.
          if (from !== to) expect(Math.abs((o.k.at(-1)!.s as number[])[0]!) % 30, path).toBe(0);
        }
        Object.values(v).forEach(walk);
      };
      walk(JSON.parse(content as string));
    }
  });
});

describe("a permission's seal", () => {
  it("is its own for each permission, and says what's left of it", () => {
    const some = somePermissions(60);
    expect(new Set(some.map((s) => sealArt(s))).size).toBe(some.length);
    const five = { act: "github.pr.comment", res: ["pr:1"], uses: 5 };
    expect(new Set([sealArt(five), sealArt({ ...five, used: 1 }), sealArt({ ...five, uses: null }), sealArt({ ...five, status: "used" }), sealArt({ ...five, status: "revoked" })]).size).toBe(5);
  });
});

describe("a seal with a code", () => {
  it("draws every dot of it, so a reader gets the text back", async () => {
    const text = `HTTPS://OKAYED.EXAMPLE/#${"0AZ$*+-./:".repeat(70)}`;
    const { d, size } = codePath(text);
    const room = 4;
    const scale = 4;
    const wide = (size + room * 2) * scale;
    const data = new Uint8Array(wide * wide * 3).fill(255);
    for (const [, x, y, w] of d.matchAll(/M(\d+) (\d+)h(\d+)v1/g)) {
      for (let py = 0; py < scale; py++) for (let px = 0; px < Number(w) * scale; px++) data.fill(0, ((Number(y) + room) * scale + py) * wide * 3 + ((Number(x) + room) * scale + px) * 3, ((Number(y) + room) * scale + py) * wide * 3 + ((Number(x) + room) * scale + px + 1) * 3);
    }
    const { default: decodeQR } = await import("qr/decode.js");
    expect(decodeQR({ width: wide, height: wide, data })).toBe(text);
    expect(sealCodeArt(somePermissions(1)[0]!, text)).toContain(d);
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

  it("always is a small swell, then a larger one, and then it's left ringing", () => {
    const s = render("always", 8000);
    const loud = (from: number, to: number) => Math.sqrt(s.slice(from * 8000, to * 8000).reduce((n, v) => n + v * v, 0) / ((to - from) * 8000));
    const [small, dip, large, end, late] = [loud(0.3, 0.45), loud(0.58, 0.68), loud(1.05, 1.2), loud(1.5, 1.7), loud(2.4, 2.6)];
    expect(small).toBeGreaterThan(dip * 1.1);
    expect(large).toBeGreaterThan(small * 1.7);
    expect(end).toBeGreaterThan(late);
    expect(late).toBeGreaterThan(0.01);
  });

  it.each(CUE_NAMES)("%s is a pattern phones accept", (cue) => {
    const { timings, amplitudes } = waveform(cue);
    expect(timings.length).toBe(amplitudes.length);
    expect(timings.slice(1).every((t) => Number.isInteger(t) && t > 0)).toBe(true);
    expect(amplitudes.every((a) => a >= 0 && a <= 255)).toBe(true);
    const times = JSON.parse(ahap(cue)).Pattern.filter((p: { Event?: object }) => p.Event).map((p: { Event: { Time: number } }) => p.Event.Time);
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });
});
