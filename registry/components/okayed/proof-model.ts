// A permission's seal with a proof in it. Its edge, colour and icon are its seal's (seal-model.ts). Where the engraving
// was, its lines are a weave: okayed's code for a camera (@okayed/weave), in which each line leans out or in along its
// way round. They are the same lines the figure asked with, and `proofLie` is where they come to rest.
//
// What can change without a camera minding: every colour, filled or only lines, the edge's shape, the icon, how heavy
// the lines are, dashes, and the cut (rings, a lattice, a flower, or an app's own). What can't: the plain circle round
// the middle, and where the lines run inside the edge.
import { between, CUTS, HUB, inkOf, layoutOf, OUTER, PROFILES, roomOf, signsAt, streamOf, weaveLie, weavePaths, type Cut, type Layout, type Mending, type Signs } from "@/lib/okayed/weave";
import type { Lie, Point } from "@/components/okayed/figure-model";
import { sealEdge, sealShape, type SealOf, type SealShape } from "@/components/okayed/seal-model";

/** Read from a phone at arm's length, from close by, and from closer and sharper still: 40, 79, 133 and 239 bytes in a still seal. */
export type ProofSize = "open" | "even" | "fine" | "dense";

export interface ProofOf extends SealOf {
  /** What the lines say: `markOf`, `stampOf` or `grantProof` from @okayed/grant, or any bytes of an app's own. */
  bytes: Uint8Array;
  /** The coarsest of open, even and fine that holds the bytes in a still seal, unless said. Bytes too long for those make a seal that moves. */
  size?: ProofSize;
  /**
   * How much of the seal is spent on mending what a camera misreads: a third unless said. `light` spends a fifth and
   * holds a fifth more, for a seal shown large on a clean screen.
   */
  mending?: Mending;
  /** One of okayed's by name, or an app's own, which its scanner then has to be given too. */
  cut?: "rings" | "lattice" | "flower" | Cut;
  /** A round edge, for a seal that isn't a permission's: a reader's challenge. */
  plain?: boolean;
}

export interface ProofModel {
  shape: SealShape;
  layout: Layout;
  /** The seal's edge, 1 at its furthest out. */
  edge: Point[];
  /** How much smaller the weave is drawn than the seal, so its lines stay inside the edge's petals or thorns. */
  reach: number;
  /** The middle's radius, with the seal 1 out: a plain circle, which a reader finds the seal by. */
  hub: number;
  /** How many weaves hold the bytes when none is missed. One is a seal that keeps still. */
  pieces: number;
  /** Weave number `n`: which way each cell of each line leans. */
  signs(n: number): Signs;
}

/**
 * A kind of proof has a cut of its own, so a person can tell them apart: a mark, a stamp, the whole grant, an answer
 * (a stamp for one reader), and a reader's challenge.
 */
const BY_KIND = ["lattice", "rings", "flower", "lattice", "flower", "rings"] as const;
/** Sizes a seal takes by itself. `dense` needs the camera close and sharp, so it has to be asked for. */
const SIZES: readonly ProofSize[] = ["open", "even", "fine"];

export function proofModel({ bytes, size, cut, plain, mending, ...of }: ProofOf): ProofModel {
  const named = typeof cut === "object" ? cut : CUTS.find((c) => c.name === (cut ?? BY_KIND[bytes[0]! < BY_KIND.length ? bytes[0]! : 0]))!;
  const fits = (name: ProofSize) => bytes.length <= roomOf(layoutOf(PROFILES.find((p) => p.name === name)!, named), mending).whole;
  // The coarsest size it fits in, since coarser reads from further off. What fits in none moves, in the size that
  // a camera reads a moving seal fastest in without needing to be close.
  const profile = PROFILES.find((p) => p.name === (size ?? SIZES.find(fits) ?? "even"))!;
  const layout = layoutOf(profile, named);
  const shape = plain ? { ...sealShape(of), thorn: 0, swell: 0 } : sealShape(of);
  const edge = sealEdge(shape, 1);
  const inside = Math.min(...edge.map(([x, y]) => Math.hypot(x, y)));
  const reach = (inside - 0.022) / OUTER;
  const stream = streamOf(layout, bytes, mending);
  const kept = new Map<number, Signs>();
  return {
    shape,
    layout,
    edge,
    reach,
    hub: HUB * reach,
    pieces: stream.pieces,
    signs(n) {
      const at = stream.pieces === 1 ? 0 : n;
      let signs = kept.get(at);
      if (!signs) {
        // A moving seal only ever needs this one and the next.
        if (kept.size > 3) kept.clear();
        kept.set(at, (signs = signsAt(layout, stream, at, mending)));
      }
      return signs;
    },
  };
}

/**
 * A moving seal holds each weave still for this long, in seconds, then takes this long to become the next: nine
 * weaves a second. A camera's pictures come a thirtieth of a second apart, so each weave is still in two of them.
 */
export const PROOF_HOLD = 0.07;
export const PROOF_CHANGE = 0.04;

/** The leans to draw `seconds` in: a weave held, or part of the way to the next. A still seal's never change. */
export function proofAt(m: ProofModel, seconds: number): ArrayLike<number>[] {
  if (m.pieces === 1) return m.signs(0);
  const each = PROOF_HOLD + PROOF_CHANGE;
  const n = Math.floor(seconds / each);
  const into = seconds - n * each - PROOF_HOLD;
  if (into <= 0) return m.signs(n);
  const u = into / PROOF_CHANGE;
  return between(m.signs(n), m.signs(n + 1), u * u * (3 - 2 * u));
}

/** How thick to draw the lines, with the seal 100 out: thinner in the finer sizes. */
export function proofInk(m: ProofModel): number {
  return inkOf(m.layout) * m.reach;
}

/** The lines as closed runs of points, with the seal `r` out. */
export function proofLines(m: ProofModel, signs: ArrayLike<number>[], r = 100, steps = 10): Point[][] {
  return weavePaths(m.layout, signs, r * m.reach, steps);
}

/** Where the figure's lines settle (`into`). The figure needs `m.layout.profile.lines` lines in each weave. */
export function proofLie(m: ProofModel, signs: ArrayLike<number>[]): Lie {
  const lie = weaveLie(m.layout, signs);
  return (weave, share, t) => m.reach * lie(weave, share, t);
}
