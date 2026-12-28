import { clamp, mix, smooth, type Mood } from "@okayed/design/figure";
import { Dots } from "./braille.ts";

// The figure unrolled into one line. Its petals become a wave and its thorns become spikes, and each state moves as it
// does in the round one. Everything here is a pure function of time, so any tool can play it.

const TAU = Math.PI * 2;

export type Answered = "allowed" | "always" | "denied" | "expired";
export type Asking = Exclude<Mood, Answered | "sealed">;

export const MARKS: Record<Answered, string> = { allowed: "✓", always: "∞", denied: "✕", expired: "–" };
/** How long each answer takes to arrive, in seconds. */
export const ARRIVES: Record<Answered, number> = { allowed: 0.6, always: 2, denied: 0.6, expired: 0.5 };

const hump = (x: number, middle: number, width: number) => Math.exp(-(((x - middle) / width) ** 2));

interface Wave {
  /** Height at `x` (0 to 1 along the line) and time `t`, from -1 to 1. */
  at: (x: number, t: number, waves: number) => number;
  /** Whether the dot at column `k` shows. */
  shows?: (k: number, t: number) => boolean;
  /** How long until it's back where it was, for `waves` whole waves. */
  loop: number;
}

const petals = (x: number, waves: number, turn: number) => Math.sin((x * waves - turn) * TAU);
const thorns = (x: number, waves: number, turn: number) => {
  const u = (((x * waves - turn) % 1) + 1) % 1;
  return 1.9 * Math.max(0, 1 - Math.abs(u - 0.5) * 4.2) - 0.9;
};

const WAVES: Record<Asking, Wave> = {
  loading: { loop: 1.2, at: (x, t, w) => petals(x, w, t / 1.2) },
  // One swell goes along a quiet line.
  thinking: { loop: 1.8, at: (x, t) => 1 - 2.1 * hump(x, mix(-0.25, 1.25, (t / 1.8) % 1), 0.13) },
  // It combs flat and fans out again.
  checking: { loop: 2, at: (x, t, w) => petals(x, w * 1.5, 0) * Math.cos((t / 2) * TAU) },
  // A long, slow breath.
  waiting: { loop: 3.6, at: (x, t, w) => petals(x, w, t / 3.6) * (0.35 + 0.65 * (0.5 - 0.5 * Math.cos((t / 3.6) * TAU))) },
  signing: { loop: 0.4, at: (x, t, w) => 0.6 * petals(x, w * 2, t / 0.4) },
  // Short dashes set off, one after another.
  working: { loop: 0.8, at: (x, _, w) => 0.45 * petals(x, w / 2, 0), shows: (k, t) => ((k - Math.floor((t / 0.8) * 8)) % 8 + 8) % 8 < 5 },
  paused: { loop: 1, at: () => 0.2, shows: (k) => k % 3 === 0 },
  low: { loop: 2, at: (x, t, w) => petals(x, w, t / 2) },
  medium: { loop: 1.4, at: (x, t, w) => petals(x, w * 1.25, t / 1.4) },
  high: { loop: 0.8, at: (x, t, w) => thorns(x, w, t / 0.8) },
  critical: { loop: 0.5, at: (x, t, w) => thorns(x, w * 2, t / 0.5) },
};

/** How long a state takes to come round again, in seconds. */
export const loopOf = (mood: Asking): number => WAVES[mood].loop;

export interface LineOptions {
  /** Characters across. One or two draw a small ring instead, for where there's no room for a wave. */
  cells?: number;
  /** Whole waves along the line: a permission's own number of them, if you like. */
  waves?: number;
}

/** A small ring, for one or two characters: a gap or two goes round it. */
function ring(mood: Asking, t: number, cells: number): string {
  const dots = new Dots(cells, 1);
  const round: [number, number][] = cells === 1 ? [[0, 0], [1, 0], [1, 1], [1, 2], [1, 3], [0, 3], [0, 2], [0, 1]] : [[1, 0], [2, 0], [3, 1], [3, 2], [2, 3], [1, 3], [0, 2], [0, 1]];
  const at = Math.floor(((t / WAVES[mood].loop) % 1) * 8 + 1e-6);
  const beat = 0.5 - 0.5 * Math.cos((t / WAVES[mood].loop) * TAU);
  round.forEach(([x, y], i) => {
    const from = (i - at + 16) % 8;
    const lit = {
      loading: from < 6, thinking: from < 3, checking: from % 4 < 2, waiting: i < 1 + Math.round(beat * 7), signing: from < 4, working: from % 4 < 3,
      paused: i % 2 === 0, low: from < 7, medium: from % 4 !== 0, high: from % 2 === 0, critical: from % 2 === 0,
    }[mood];
    if (lit) dots.set(x, y);
  });
  return dots.toLines()[0]!;
}

/** Draws heights along a line, joined up so a steep part has no holes. */
function draw(cells: number, height: (x: number, k: number) => number | null): string {
  const dots = new Dots(cells, 1);
  let last: number | null = null;
  for (let k = 0; k < dots.width; k++) {
    const v = height(k / dots.width, k);
    // Halfway between two dots always goes the same way, whatever the last decimal says.
    const y = v === null ? null : Math.round(1.5 - 1.5 * Math.max(-1, Math.min(1, v)) - 1e-6);
    if (y !== null) {
      const from: number = last ?? y;
      for (let j = Math.min(from, y) + 1; j < Math.max(from, y); j++) dots.set(k, j);
      dots.set(k, y);
    }
    last = y;
  }
  return dots.toLines()[0]!;
}

/** A state as one line of braille, `t` seconds in. */
export function line(mood: Asking, t: number, { cells = 8, waves = 2 }: LineOptions = {}): string {
  if (cells <= 2) return ring(mood, t, cells);
  const wave = WAVES[mood];
  // Up is up: a swell stands above its line.
  const turned = mood === "thinking" ? -1 : 1;
  return draw(cells, (x, k) => (wave.shows && !wave.shows(k, t) ? null : turned * wave.at(x, t, waves)));
}

/**
 * An answer arriving, `u` from 0 to 1: the wave runs back along the line into its mark. Always takes its time: a small
 * swell, a large one, then the loop. Padded, so what's written after it stays where it is.
 */
export function answerLine(answer: Answered, u: number, from: Asking, t: number, { cells = 8, waves = 2 }: LineOptions = {}): string {
  const mark = MARKS[answer].padEnd(cells);
  if (u >= 1 || cells <= 2) return u >= 1 ? mark : ring(from, t, cells);
  const was = WAVES[from];
  if (answer === "always") {
    if (u < 0.78) {
      const small = Math.sin(Math.PI * clamp(u / 0.32));
      const large = Math.sin(Math.PI * clamp((u - 0.26) / 0.52));
      const calm = 1 - smooth(u / 0.16);
      return draw(cells, (x) => (calm > 0.05 && small < 0.35 ? was.at(x, t, waves) * calm - (1 - calm) : -1 + 1.1 * small * hump(x, 0.22, 0.13) + 2.1 * large * hump(x, 0.62, 0.2)));
    }
  }
  const gone = answer === "always" ? (u - 0.78) / 0.22 : u;
  const calm = answer === "always" ? 0 : 1 - smooth(gone / 0.45);
  const end = 1 - smooth((gone - 0.3) / 0.7);
  return draw(cells, (x) => {
    // A no breaks in the middle first.
    if (answer === "denied" && Math.abs(x - end / 2) < 0.14 * smooth((gone - 0.2) / 0.3)) return null;
    return x > end ? null : was.at(x, t, waves) * calm - (answer === "always" ? 1 : 0);
  });
}

export interface Spinner {
  /** Milliseconds for each frame. */
  interval: number;
  frames: string[];
}

/** A state as frames that repeat, in the shape cli-spinners and ora use. */
export function spinner(mood: Asking, options: LineOptions = {}): Spinner {
  const small = (options.cells ?? 8) <= 2;
  const seconds = loopOf(mood);
  const count = small ? 8 : Math.max(8, Math.round((seconds * 1000) / 60));
  const frames = Array.from({ length: count }, (_, i) => line(mood, (i / count) * seconds, options));
  if (frames.every((f) => f === frames[0])) return { interval: 1000, frames: [frames[0]!] };
  return { interval: Math.round((seconds * 1000) / count), frames };
}

export const ASKING = Object.keys(WAVES) as Asking[];
