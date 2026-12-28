// A permission's seal: one mark that says what was allowed. Everything about it means something, so it can be read:
//
//   its colour and icon   what kind of action
//   petals or thorns      everyday or high risk
//   how many, and the weave   which exact action on which exact target: the same thing always has the same seal
//   the ring round the icon   how many of its uses are left; a rule's ring is a chain that never runs out
//   filled or only lines  still good, or done with
//
// It helps a person recognize a permission. It proves nothing: the signature does that.
//
// Its functions are worklets, as figure-model.ts's are, so its lines can settle into a seal in React Native too.
import type { Risk } from "@/lib/okayed/engine";
import type { Lie, Point } from "@/components/okayed/figure-model";

const TAU = Math.PI * 2;

export interface SealOf {
  /** The action and its exact targets, as in the grant. */
  act: string;
  res: readonly string[];
  risk?: Risk;
}

export interface SealShape {
  /** Petals, or thorns when it's high risk. */
  petals: number;
  thorn: number;
  swell: number;
  /** The engraving: a finer ripple across the petals, a whole number of times as many, and how the lines twist. */
  ripple: number;
  fold: number;
  twist: number;
}

/** Even, repeatable numbers from 0 to 1, from any text (FNV-1a into mulberry32). */
export function numbersFrom(text: string): () => number {
  "worklet";
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

export function sealShape({ act, res, risk = "low" }: SealOf): SealShape {
  "worklet";
  const next = numbersFrom(JSON.stringify([act, ...res]));
  const pick = (from: number, to: number) => from + (to - from) * next();
  const sharp = risk === "high" || risk === "critical";
  const petals = sharp ? 14 + Math.floor(next() * 7) : 8 + Math.floor(next() * 7);
  return {
    petals,
    thorn: sharp ? 0.9 : 0,
    swell: sharp ? pick(0.09, 0.12) : pick(0.045, 0.08),
    ripple: petals * (1 + Math.floor(next() * 3)),
    fold: pick(0.03, 0.085),
    twist: [1, 2, 3][Math.floor(next() * 3)]!,
  };
}

/** Its radius at an angle, where 1 is as far out as it goes. */
function edgeAt(s: SealShape, t: number, turn = 0): number {
  "worklet";
  // The figure's own petals and thorns, at this seal's own number of them.
  const a = s.petals * t + turn;
  const petal = Math.cos(a);
  const thorn = 2 * ((1 + Math.cos(a)) / 2) ** 3 - 0.6;
  const reach = 1 + s.swell * (s.thorn > 0 ? s.thorn * 1.4 + (1 - s.thorn) : 1);
  return (1 + s.swell * (petal + (thorn - petal) * s.thorn)) / reach;
}

const ring = (points: number, at: (t: number) => number): Point[] => {
  "worklet";
  return Array.from({ length: points + 1 }, (_, k) => {
    const t = (k / points) * TAU;
    return [at(t) * Math.sin(t), -at(t) * Math.cos(t)];
  });
};

/** Its outline, a closed run of points round (0, 0) no further out than `r`. */
export function sealEdge(s: SealShape, r = 100): Point[] {
  "worklet";
  return ring(s.petals * 24, (t) => r * edgeAt(s, t));
}

/** Where the engraving ends and the middle begins, for the icon and the ring of uses. */
export const SEAL_MIDDLE = 0.5;

/** How far out one engraved line is at an angle: `share` is 0 for the innermost and 1 for the outermost of its weave. */
function lineAt(s: SealShape, way: number, share: number, t: number): number {
  "worklet";
  const base = SEAL_MIDDLE + 0.13 + (0.94 - SEAL_MIDDLE - 0.13) * share;
  // The outer lines follow the edge; further in, they're this permission's own.
  const own = s.fold * (1 - share) ** 0.6;
  return base * (1 + (edgeAt(s, t) - 1) * share + own * Math.cos(s.ripple * t + way * (share * Math.PI * s.twist + 0.6)));
}

/** The engraving as somewhere for the figure's lines to settle (`into`). The figure counts its angles from the right. */
export function sealLie(s: SealShape): Lie {
  "worklet";
  return (way, share, t) => {
    "worklet";
    return lineAt(s, way, share, t + Math.PI / 2);
  };
}

/** The lines engraved between the middle and the edge: two weaves, `lines` in each. */
export function sealWeave(s: SealShape, r = 100, lines = 7): Point[][] {
  "worklet";
  const out: Point[][] = [];
  for (const way of [1, -1]) {
    for (let i = 0; i < lines; i++) {
      const share = i / Math.max(1, lines - 1);
      out.push(ring(s.ripple * 12, (t) => r * lineAt(s, way, share, t)));
    }
  }
  return out;
}

export type SealStatus = "active" | "used" | "expired" | "revoked";

/** The ring of uses: how much of it is lit, from 0 to 1, and in how many pieces it's cut. A rule's has no end. */
export function sealRing({ used, uses }: { used: number; uses: number | null }): { left: number; pieces: number } {
  "worklet";
  if (uses === null) return { left: 1, pieces: 1 };
  // More than a dozen pieces can't be counted by eye, so it's one arc that shrinks.
  return { left: Math.max(0, Math.min(1, (uses - used) / Math.max(1, uses))), pieces: uses > 1 && uses <= 12 ? uses : 1 };
}

/** The chain round a rule's icon: two strands that cross, `r` out on average. */
export function sealChain(r: number): Point[][] {
  "worklet";
  return [1, -1].map((way) => ring(144, (t) => r + 5 * way * Math.sin(6 * t)));
}

/** A run of points as an SVG path. */
export function pathOf(points: readonly Point[], closed = true, places = 1): string {
  "worklet";
  const n = (v: number) => String(Number(v.toFixed(places)));
  const all = closed ? points.slice(0, -1) : points;
  return `M${all.map(([x, y]) => `${n(x)} ${n(y)}`).join("L")}${closed ? "Z" : ""}`;
}
