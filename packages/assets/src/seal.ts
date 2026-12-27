import type { Point } from "@okayed/design/figure";
import { curve } from "./path.ts";

// A pattern of its own for every permission, as every banknote has a number: the permission's id picks how many petals
// the rosette has, how they fold and how tightly it's woven. The same id always draws the same seal. It helps a person
// tell two permissions apart. It proves nothing: the signature does that.

const TAU = Math.PI * 2;

/** Even, repeatable numbers from 0 to 1, from any text (FNV-1a into mulberry32). */
export function numbersFrom(text: string): () => number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

export interface SealShape {
  /** Petals, and the finer ripple across them, a whole number of times as many. */
  petals: number;
  ripple: number;
  swell: number;
  fold: number;
  /** How far each line is turned from the one inside it. */
  twist: number;
  /** Where the hole in the middle ends, from 0 to 1. */
  inner: number;
  lines: number;
}

export function sealShape(id: string): SealShape {
  const next = numbersFrom(id);
  const pick = (from: number, to: number) => from + (to - from) * next();
  const petals = 5 + Math.floor(next() * 12);
  return {
    petals,
    ripple: petals * (2 + Math.floor(next() * 3)),
    swell: pick(0.07, 0.2),
    fold: pick(0.015, 0.075),
    twist: [0.5, 1, 1.5, 2][Math.floor(next() * 4)]!,
    inner: pick(0.22, 0.6),
    lines: 11 + Math.floor(next() * 6),
  };
}

/** The seal's lines, each a closed run of points round (0, 0), none further out than `r`. */
export function sealLines(id: string, r = 100): Point[][] {
  const s = sealShape(id);
  const points = Math.max(180, s.ripple * 10);
  const reach = 1 + s.swell + s.fold;
  const out: Point[][] = [];
  for (const way of [1, -1]) {
    for (let i = 0; i < s.lines; i++) {
      const share = i / (s.lines - 1);
      const base = (r / reach) * (s.inner + (1 - s.inner) * share);
      const phase = way * share * Math.PI * s.twist;
      out.push(Array.from({ length: points + 1 }, (_, k): Point => {
        const t = (k / points) * TAU;
        const rad = base * (1 + s.swell * Math.cos(s.petals * t + phase) + s.fold * Math.cos(s.ripple * t - phase));
        return [rad * Math.sin(t), -rad * Math.cos(t)];
      }));
    }
  }
  return out;
}

/** The seal as one path, for a stroke of your choosing. */
export const sealPath = (id: string, r = 100, places = 1): string => sealLines(id, r).map((line) => curve(line, places)).join("");

/** The same lines laid out straight: a strip `width` long, for the edge of a receipt or a rule between two sections. */
export function ribbonPath(id: string, width: number, height: number, places = 1): string {
  const s = sealShape(id);
  const waves = Math.max(2, Math.round(width / (height * (1.1 + s.swell * 4))));
  const steps = Math.max(24, waves * 24);
  let d = "";
  for (const way of [1, -1]) {
    for (let i = 0; i < s.lines; i++) {
      const phase = way * (i / s.lines) * Math.PI;
      for (let k = 0; k <= steps; k++) {
        const u = k / steps;
        const a = u * waves * TAU;
        const y = (height / 2) * (0.78 * Math.cos(a + phase) + 0.22 * Math.cos((s.ripple / s.petals) * a - phase * s.twist));
        d += `${k ? "L" : "M"}${(u * width).toFixed(places)} ${(height / 2 + y).toFixed(places)}`;
      }
    }
  }
  return d;
}
