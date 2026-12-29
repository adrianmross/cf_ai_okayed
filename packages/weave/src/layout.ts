// Where the lines of a weave run. A weave is okayed's code for a camera: the figure's own lines, two sets of closed
// curves round a middle, and nothing else. Each line is cut into cells along its way round, and in each cell it leans
// out or in: that's a bit. Nothing here draws or reads; a pen and a reader both ask this file where a line is.
//
// Every function is a worklet, as figure-model.ts's are, so the figure's lines can settle into a weave in React Native.

const TAU = Math.PI * 2;

/** How much a weave holds: more lines and shorter cells hold more and need a closer or sharper look. */
export interface Profile {
  name: string;
  /** Lines in each of the two sets. The figure that settles into it needs as many. */
  lines: number;
  /** Cells round each line. */
  cells: number;
}

/**
 * Read from a phone at arm's length, and from a phone held close or a sharp print. The two after those hold nearly
 * two and three times as much as `even`, and each needs a picture that much sharper: a seal that fills the camera's
 * view, in focus. A size finer still (20 lines a set, 120 cells) was tried and read half the time on clean pictures.
 */
export const PROFILES: readonly Profile[] = [
  { name: "open", lines: 6, cells: 48 },
  { name: "even", lines: 9, cells: 60 },
  { name: "fine", lines: 12, cells: 72 },
  { name: "dense", lines: 16, cells: 96 },
];

/** What the lines do besides carry bits: how far they swing round how many petals, and whether the two sets cross. */
export interface Cut {
  name: string;
  /** In gaps between lines. */
  swing: number;
  petals: number;
  cross: boolean;
}

/** Rings that never touch, the figure's own crossing weave, and petals inside petals. */
export const CUTS: readonly Cut[] = [
  { name: "rings", swing: 0, petals: 12, cross: false },
  { name: "lattice", swing: 2, petals: 12, cross: true },
  { name: "flower", swing: 1.6, petals: 12, cross: false },
];

/** The middle's edge, and where the lines begin and end, with the whole seal 1 out. */
export const HUB = 0.4;
export const INNER = 0.44;
export const OUTER = 0.935;
/**
 * How far a line leans for a bit, as a share of the gap to the next line. Neighbours' cells are half a cell apart, so
 * where one leans most the other doesn't lean, and they stay clear of each other. More reads better and looks worse:
 * past half a gap the lines turn to zigzags.
 */
const LEAN = 0.44;

/**
 * How thick a line is drawn at most, with the seal 100 out. The open size's lines are as thick as the figure's; in
 * finer sizes a line is two fifths of the gap to the next, so two that lean together still show light between them.
 */
export function inkOf(layout: Layout): number {
  "worklet";
  return Math.min(1.15, 42 * layout.gap);
}

export interface Line {
  /** Which set it's in, and which of that set, counted outward. */
  weave: 1 | -1;
  index: number;
  /** Its radius without its swing or its bits, where in its swing it starts, and the angle its first cell begins at. */
  base: number;
  phase: number;
  from: number;
  /** Its first cell among all the weave's bits, or -1 for the line a reader finds its bearings by. */
  first: number;
}

export interface Layout {
  profile: Profile;
  cut: Cut;
  gap: number;
  lean: number;
  swing: number;
  cells: number;
  /** Innermost first; the two sets alternate. */
  lines: Line[];
  /** How many bits the lines hold, the bearing line's not among them. */
  bits: number;
}

export function layoutOf(profile: Profile, cut: Cut): Layout {
  "worklet";
  const count = profile.lines * 2;
  // Room for the first and last lines' own swing and lean.
  const gap = (OUTER - INNER) / (count - 1 + 2 * (cut.swing + LEAN));
  const lean = gap * LEAN;
  const swing = gap * cut.swing;
  const lines: Line[] = [];
  for (let j = 0; j < count; j++) {
    const weave = j % 2 === 0 ? 1 : -1;
    lines.push({
      weave,
      index: j >> 1,
      base: INNER + swing + lean + j * gap,
      phase: weave < 0 && cut.cross ? Math.PI : 0,
      from: weave < 0 ? Math.PI / profile.cells : 0,
      first: j === 0 ? -1 : (j - 1) * profile.cells,
    });
  }
  return { profile, cut, gap, lean, swing, cells: profile.cells, lines, bits: (count - 1) * profile.cells };
}

/** Bearings for the profiles' numbers of cells, as hex: found by search to be unlike themselves turned or mirrored. */
const BEARINGS: Record<number, string> = {
  48: "1690cddf3e8a",
  60: "de9b871fd8a6498",
  72: "270fc05d73e537ddeb",
  96: "6470ccba4b5be0539d07742b",
};

/**
 * The bits of the line a reader finds its bearings by, as 1 and -1: always the same for a number of cells, and unlike
 * themselves turned, mirrored or both.
 */
export function bearing(cells: number): Int8Array {
  "worklet";
  const out = new Int8Array(cells);
  const known = BEARINGS[cells];
  let h = 0x2545f491 ^ cells;
  for (let k = 0; k < cells; k++) {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    const bit = known ? (parseInt(known[k >> 2]!, 16) >> (3 - (k & 3))) & 1 : (h >>> 9) & 1;
    out[k] = bit ? 1 : -1;
  }
  return out;
}

/** How far through its lean a line is at an angle, from 0 at a cell's ends to 1 in its middle, and which cell. */
export function cellAt(layout: Layout, line: Line, t: number): { cell: number; lean: number } {
  "worklet";
  const u = (((((t - line.from) / TAU) % 1) + 1) % 1) * layout.cells;
  const cell = Math.min(layout.cells - 1, Math.floor(u));
  const s = Math.sin(Math.PI * (u - cell));
  return { cell, lean: s * s };
}

/** A line's radius at an angle counted from the top, clockwise. `sign` is its cells' leans: 1 out, -1 in, or between. */
export function radiusAt(layout: Layout, line: Line, t: number, sign: ArrayLike<number>): number {
  "worklet";
  const at = cellAt(layout, line, t);
  return line.base + layout.swing * Math.cos(layout.cut.petals * t + line.phase) + layout.lean * at.lean * sign[at.cell]!;
}

/** A weave to draw: for each line, innermost first, how each of its cells leans. */
export type Signs = Int8Array[];

/** Bits, as 0 and 1 or as bytes' bits from the top one down, laid along the lines. Bits it has no room for are an error. */
export function signsOf(layout: Layout, bits: ArrayLike<number>): Signs {
  "worklet";
  if (bits.length !== layout.bits) throw new RangeError(`this weave holds ${layout.bits} bits, not ${bits.length}`);
  const signs: Signs = [];
  for (const line of layout.lines) {
    if (line.first < 0) {
      signs.push(bearing(layout.cells));
      continue;
    }
    const out = new Int8Array(layout.cells);
    for (let k = 0; k < layout.cells; k++) out[k] = bits[line.first + k] ? 1 : -1;
    signs.push(out);
  }
  return signs;
}

/** Part of the way from one weave to the next, for a seal that moves: 0 is `from` and 1 is `to`. */
export function between(from: ArrayLike<number>[], to: ArrayLike<number>[], amount: number): Float32Array[] {
  "worklet";
  const out: Float32Array[] = [];
  for (let j = 0; j < from.length; j++) {
    const line = new Float32Array(from[j]!.length);
    for (let k = 0; k < line.length; k++) line[k] = from[j]![k]! + (to[j]![k]! - from[j]![k]!) * amount;
    out.push(line);
  }
  return out;
}

/**
 * The weave as somewhere for the figure's lines to settle (`into`, in figure-model.ts), so the lines that asked become
 * the lines that prove. The figure counts its angles from the right, and needs `layout.profile.lines` lines.
 * `signs` may be between two weaves, for one that moves.
 */
export function weaveLie(layout: Layout, signs: ArrayLike<number>[]): (weave: number, share: number, t: number) => number {
  "worklet";
  const per = layout.profile.lines;
  return (weave, share, t) => {
    "worklet";
    const j = Math.round(share * (per - 1)) * 2 + (weave > 0 ? 0 : 1);
    return radiusAt(layout, layout.lines[j]!, t + Math.PI / 2, signs[j]!);
  };
}

/** The lines as closed runs of points round (0, 0), `r` out for the whole seal. */
export function weavePaths(layout: Layout, signs: ArrayLike<number>[], r = 100, steps = 12): [number, number][][] {
  "worklet";
  const n = layout.cells * steps;
  const paths: [number, number][][] = [];
  for (let j = 0; j < layout.lines.length; j++) {
    const out: [number, number][] = [];
    for (let k = 0; k <= n; k++) {
      const t = (k / n) * TAU;
      const rad = r * radiusAt(layout, layout.lines[j]!, t, signs[j]!);
      out.push([rad * Math.sin(t), -rad * Math.cos(t)]);
    }
    paths.push(out);
  }
  return paths;
}
