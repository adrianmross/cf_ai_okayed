import { readFrame, type Frame } from "./frame.ts";
import { bearing, CUTS, HUB, INNER, layoutOf, OUTER, PROFILES, type Cut, type Layout, type Profile } from "./layout.ts";

// Reads a weave out of a picture: finds a seal, works out how it's lying in front of the camera, and for each cell of
// each line measures whether the line runs where "out" would put it or where "in" would. It knows nothing of colours,
// fills, edges or icons: only that there are fine lines, lighter or darker than what's under them, round a middle.

const TAU = Math.PI * 2;

export interface Picture {
  /** Red, green, blue and alpha for each pixel, row by row, as a canvas gives them. */
  data: ArrayLike<number>;
  width: number;
  height: number;
}

/** From the seal's own measure (1 out, y down) to the picture's pixels: [a, b, x, c, d, y, g, h]. */
export type Pose = [number, number, number, number, number, number, number, number];

export interface Reading {
  profile: Profile;
  cut: Cut;
  pose: Pose;
  /** The picture is a mirror's, or a front camera's. */
  mirrored: boolean;
  /** Lines darker than what's under them. */
  dark: boolean;
  /** Which of the picture's colours the lines were read in: 0 for all together, then red, green and blue. */
  colour: number;
  /** How well the bearing line matched, from 0 to 1. Above about 0.5 there's a weave here, read or not. */
  match: number;
  /** For each bit, how sure: above 0 the line leans out. Add these up over several pictures of a still weave. */
  soft: Float32Array;
  frame?: Frame;
  /** Bytes it had to mend. */
  fixed?: number;
}

export interface ReadOptions {
  profiles?: readonly Profile[];
  cuts?: readonly Cut[];
  /** Roughly where it is, if the person lined it up with a ring on the screen: its middle and how far out it reaches. */
  near?: { x: number; y: number; r: number };
  /** `soft` from earlier pictures of the same still weave, to add this one's to. */
  with?: Float32Array;
  /** What the last picture from the same camera was read as: looked for there first, which is much quicker. */
  last?: Reading;
  /**
   * With `last`: if the seal is still about where it was and can't be read, leave it at that instead of looking for
   * it all over again. For a moving seal, which is unreadable for a moment each time it changes.
   */
  stay?: boolean;
  /** How many places and ways to try in full before giving up: 8 unless said. */
  tries?: number;
  /**
   * Milliseconds to spend on this picture, for a camera: once that's gone it's left for the next one. What's being
   * tried is finished first, so a slow device still gets somewhere.
   */
  within?: number;
}

// ---------- pictures ----------

interface Plane {
  v: Float32Array;
  w: number;
  h: number;
}

/**
 * A picture's brightness: all its colours together (0), or its red, green or blue alone (1 to 3). White lines on
 * yellow hardly differ in brightness and differ a great deal in blue.
 */
function plane(p: Picture, colour: number): Plane {
  const v = new Float32Array(p.width * p.height);
  const d = p.data;
  if (colour) for (let i = 0, j = colour - 1; i < v.length; i++, j += 4) v[i] = d[j]!;
  else for (let i = 0, j = 0; i < v.length; i++, j += 4) v[i] = 0.299 * d[j]! + 0.587 * d[j + 1]! + 0.114 * d[j + 2]!;
  return { v, w: p.width, h: p.height };
}

/** The same four, each pixel the average of `by` by `by` of the picture's. */
function small(p: Picture, by: number): Plane[] {
  const w = Math.floor(p.width / by);
  const h = Math.floor(p.height / by);
  const out = [0, 1, 2, 3].map((): Plane => ({ v: new Float32Array(w * h), w, h }));
  const d = p.data;
  const each = 1 / (by * by);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0;
      for (let j = 0; j < by; j++) {
        for (let i = 0, at = ((y * by + j) * p.width + x * by) * 4; i < by; i++, at += 4) {
          r += d[at]!;
          g += d[at + 1]!;
          b += d[at + 2]!;
        }
      }
      const k = y * w + x;
      out[0]!.v[k] = (0.299 * r + 0.587 * g + 0.114 * b) * each;
      out[1]!.v[k] = r * each;
      out[2]!.v[k] = g * each;
      out[3]!.v[k] = b * each;
    }
  }
  return out;
}

/** Smaller by a whole number, each pixel the average of those it covers. */
function shrunk(p: Plane, by: number): Plane {
  if (by <= 1) return p;
  const w = Math.floor(p.w / by);
  const h = Math.floor(p.h / by);
  const v = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let j = 0; j < by; j++) for (let i = 0; i < by; i++) s += p.v[(y * by + j) * p.w + x * by + i]!;
      v[y * w + x] = s / (by * by);
    }
  }
  return { v, w, h };
}

/** Part of a picture: `w` by `h` pixels from (`x0`, `y0`). */
function part(p: Plane, x0: number, y0: number, w: number, h: number): Plane {
  const v = new Float32Array(w * h);
  for (let y = 0; y < h; y++) v.set(p.v.subarray((y0 + y) * p.w + x0, (y0 + y) * p.w + x0 + w), y * w);
  return { v, w, h };
}

/**
 * Larger by `up`, which needn't be whole. Each new pixel lies on a curve through the four old ones nearest it, across
 * and then down, so a line a pixel or two wide keeps its place between pixels instead of being smeared over them.
 */
function enlarged(p: Plane, up: number): Plane {
  if (up === 1) return p;
  // For each new pixel along a side: the four old ones it's made from, and how much of each.
  const taps = (n: number, to: number) => {
    const at = new Int32Array(to * 4);
    const share = new Float32Array(to * 4);
    for (let j = 0; j < to; j++) {
      const x = (j + 0.5) / up - 0.5;
      const i = Math.floor(x);
      const t = x - i;
      share.set([(((2 - t) * t - 1) * t) / 2, ((3 * t - 5) * t * t) / 2 + 1, (((4 - 3 * t) * t + 1) * t) / 2, ((t - 1) * t * t) / 2], j * 4);
      for (let k = 0; k < 4; k++) at[j * 4 + k] = Math.max(0, Math.min(n - 1, i - 1 + k));
    }
    return { at, share };
  };
  const w = Math.round(p.w * up);
  const h = Math.round(p.h * up);
  const across = taps(p.w, w);
  const wide = new Float32Array(w * p.h);
  for (let y = 0; y < p.h; y++) {
    const row = y * p.w;
    const { at, share } = across;
    for (let x = 0, k = 0; x < w; x++, k += 4) {
      wide[y * w + x] = share[k]! * p.v[row + at[k]!]! + share[k + 1]! * p.v[row + at[k + 1]!]! + share[k + 2]! * p.v[row + at[k + 2]!]! + share[k + 3]! * p.v[row + at[k + 3]!]!;
    }
  }
  const down = taps(p.h, h);
  const v = new Float32Array(w * h);
  for (let y = 0, k = 0; y < h; y++, k += 4) {
    const [r0, r1, r2, r3] = [down.at[k]! * w, down.at[k + 1]! * w, down.at[k + 2]! * w, down.at[k + 3]! * w];
    const [s0, s1, s2, s3] = [down.share[k]!, down.share[k + 1]!, down.share[k + 2]!, down.share[k + 3]!];
    for (let x = 0; x < w; x++) v[y * w + x] = s0 * wide[r0 + x]! + s1 * wide[r1 + x]! + s2 * wide[r2 + x]! + s3 * wide[r3 + x]!;
  }
  return { v, w, h };
}

/** A box blur, `times` over: near enough a Gaussian of deviation sqrt(times * ((2 * reach + 1)^2 - 1) / 12). */
function soften(p: Plane, reach: number, times = 3): Plane {
  if (reach < 1) return p;
  const { w, h } = p;
  // Each pixel is the average of those up to `reach` either side, first across and then down. A sum is kept and
  // moved along, one pixel in and one out, a row at a time both ways: down a column at a time is far slower.
  const mid = new Float32Array(w * h);
  const turn = [new Float32Array(w * h), times > 1 ? new Float32Array(w * h) : undefined];
  const col = new Float64Array(w);
  let from = p.v;
  for (let t = 0; t < times; t++) {
    for (let y = 0; y < h; y++) {
      const row = y * w;
      let a = 0;
      let b = Math.min(w, reach + 1);
      let sum = 0;
      for (let i = 0; i < b; i++) sum += from[row + i]!;
      for (let x = 0; x < w; x++) {
        mid[row + x] = sum / (b - a);
        if (x + 1 + reach < w) sum += from[row + b++]!;
        if (x - reach >= 0) sum -= from[row + a++]!;
      }
    }
    const to = turn[t & 1]!;
    let a = 0;
    let b = Math.min(h, reach + 1);
    col.fill(0);
    for (let i = 0; i < b; i++) for (let x = 0, row = i * w; x < w; x++) col[x]! += mid[row + x]!;
    for (let y = 0; y < h; y++) {
      const row = y * w;
      const each = 1 / (b - a);
      for (let x = 0; x < w; x++) to[row + x] = col[x]! * each;
      if (y + 1 + reach < h) for (let x = 0, add = b++ * w; x < w; x++) col[x]! += mid[add + x]!;
      if (y - reach >= 0) for (let x = 0, drop = a++ * w; x < w; x++) col[x]! -= mid[drop + x]!;
    }
    from = to;
  }
  return { v: from, w, h };
}

/** The value between pixels. Off the picture is 0. */
function sample(p: Plane, x: number, y: number): number {
  const fx = x - 0.5;
  const fy = y - 0.5;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  if (x0 < 0 || y0 < 0 || x0 >= p.w - 1 || y0 >= p.h - 1) return 0;
  const tx = fx - x0;
  const ty = fy - y0;
  const i = y0 * p.w + x0;
  const v = p.v;
  return (v[i]! * (1 - tx) + v[i + 1]! * tx) * (1 - ty) + (v[i + p.w]! * (1 - tx) + v[i + p.w + 1]! * tx) * ty;
}

// ---------- where a seal might be ----------

interface Guess {
  x: number;
  y: number;
  /** A matrix that takes the seal's unit circle to the picture, up to a turn. */
  a: number;
  b: number;
  c: number;
  d: number;
  weight: number;
  /** Which of the picture's colours its lines show best in: 0 for all together. */
  colour: number;
}

/**
 * Places that are busy with fine detail in the shape of a ring. A weave's lines fill a band evenly, so the band's
 * middle and its spread in each direction say where the seal is and how it's tipped, whatever else it's drawn with.
 */
function guesses(p: Picture, near?: ReadOptions["near"]): Guess[] {
  const by = Math.max(1, Math.round(Math.max(p.width, p.height) / 240));
  const all = small(p, by);
  const { w, h } = all[0]!;
  // How busy, in each colour: the difference from a slightly softer picture, squared and spread.
  const reach = Math.max(2, Math.round(Math.min(w, h) / 60));
  const busy = all.map((s) => {
    const smooth = soften(s, 2, 2);
    const fine: Plane = { v: new Float32Array(w * h), w, h };
    for (let i = 0; i < fine.v.length; i++) fine.v[i] = (s.v[i]! - smooth.v[i]!) ** 2;
    return soften(fine, reach, 2).v;
  });
  // A place is as busy as its busiest colour.
  const spread = new Float32Array(w * h);
  let top = 0;
  for (let i = 0; i < spread.length; i++) {
    const v = Math.max(busy[0]![i]!, busy[1]![i]!, busy[2]![i]!, busy[3]![i]!);
    spread[i] = v;
    if (v > top) top = v;
  }
  const out: Guess[] = [];
  const seen = new Uint8Array(w * h);
  const stack: number[] = [];
  // A screen that flickers, a screen's own grid of pixels and heavy grain are busy all over a picture, and about as
  // busy everywhere: left in, the whole picture is one patch and the seal isn't found in it. So where the quiet parts
  // of a picture aren't quiet, only what stands clear of them counts. The floor is what the quietest quarter reaches
  // and a margin over it, since a seal that's all in the picture can't fill three quarters of it.
  const order = Float32Array.from(spread).sort();
  const quarter = order[order.length >> 2]!;
  const floor = quarter + 6 * (quarter - order[order.length >> 3]!);
  const plain = floor > top * 0.01 ? spread.slice() : undefined;
  if (plain) {
    top -= floor;
    for (let i = 0; i < spread.length; i++) spread[i] = Math.max(0, spread[i]! - floor);
  }
  // Print beside a seal can be far busier than the seal, so the bar is lowered step by step.
  const look = () => {
    for (const share of [0.3, 0.15, 0.07, 0.03]) {
      seen.fill(0);
      for (let start = 0; start < spread.length; start++) {
        if (seen[start] || spread[start]! < top * share) continue;
        // One patch of busy pixels, and its middle and spread.
        let n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
        stack.push(start);
        seen[start] = 1;
        while (stack.length) {
          const i = stack.pop()!;
          const x = i % w;
          const y = (i / w) | 0;
          n++;
          sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
          for (const j of [i - 1, i + 1, i - w, i + w]) {
            if (j < 0 || j >= spread.length || seen[j] || spread[j]! < top * share) continue;
            if ((j === i - 1 && x === 0) || (j === i + 1 && x === w - 1)) continue;
            seen[j] = 1;
            stack.push(j);
          }
        }
        if (n < 60) continue;
        const mx = sx / n;
        const my = sy / n;
        const vxx = sxx / n - mx * mx;
        const vyy = syy / n - my * my;
        const vxy = sxy / n - mx * my;
        // A band from 0.44 to 0.935 out has this much spread each way when it's 1 out: (a^2 + b^2) / 4.
        const unit = (0.44 ** 2 + 0.935 ** 2) / 4;
        // The matrix whose square is the spread, over that.
        const t = vxx + vyy;
        const det = Math.sqrt(Math.max(1e-9, vxx * vyy - vxy * vxy));
        const k = Math.sqrt(t + 2 * det) * Math.sqrt(unit);
        const a = ((vxx + det) / k) * by;
        const b = (vxy / k) * by;
        const d = ((vyy + det) / k) * by;
        // A ring covers this much of the disc it spans; a streak or a scatter doesn't.
        const area = n * by * by;
        const ring = Math.PI * (a * d - b * b) * (0.96 ** 2 - 0.41 ** 2);
        const fit = area / ring;
        if (fit < 0.55 || fit > 1.6) continue;
        const x = (mx + 0.5) * by;
        const y = (my + 0.5) * by;
        const r = Math.sqrt(a * d - b * b);
        const close = near ? Math.exp(-((x - near.x) ** 2 + (y - near.y) ** 2) / (2 * (near.r * 0.5) ** 2)) : 1;
        if (out.some((o) => Math.hypot(o.x - x, o.y - y) < r * 0.1 && Math.abs(Math.sqrt(o.a * o.d - o.b * o.b) / r - 1) < 0.08)) continue;
        // Which colour its lines show best in, going by the band the lines are in: the seal's edge against the page
        // is busy too, and says nothing about them. All colours together unless one alone is much better, since one
        // colour's grain is rougher.
        const each = [0, 0, 0, 0];
        const inv = (by * by) / (a * d - b * b);
        const out0 = Math.ceil((Math.max(a, d) / by) * 0.75);
        for (let j = Math.max(0, Math.floor(my - out0)); j <= Math.min(h - 1, my + out0); j++) {
          for (let i = Math.max(0, Math.floor(mx - out0)); i <= Math.min(w - 1, mx + out0); i++) {
            const at = Math.hypot(((d / by) * (i - mx) - (b / by) * (j - my)) * inv, ((a / by) * (j - my) - (b / by) * (i - mx)) * inv);
            if (at > 0.42 && at < 0.66) for (let c = 0; c < 4; c++) each[c]! += busy[c]![j * w + i]!;
          }
        }
        let colour = 0;
        for (let c = 1; c < 4; c++) if (each[c]! > each[colour]! * (colour ? 1 : 1.6)) colour = c;
        out.push({ x, y, a, b, c: b, d, weight: n * close * (1 - Math.abs(Math.log(fit))), colour });
      }
    }
  };
  look();
  // Nothing stood clear of the floor: as it was, then, in case the floor was the seal's own.
  if (plain && !out.length) {
    spread.set(plain);
    top += floor;
    look();
  }
  if (near) out.push({ x: near.x, y: near.y, a: near.r, b: 0, c: 0, d: near.r, weight: 0, colour: 0 });
  return out.sort((p, q) => q.weight - p.weight).slice(0, 6);
}

// ---------- how a weave's cells lie ----------

/** Points a reader looks at in each cell, where "out" and "in" are furthest apart. */
const LOOKS = [0.26, 0.38, 0.5, 0.62, 0.74];

interface Model {
  layout: Layout;
  /** For every line, cell and look: the seal's own x and y of the line leaning out, then leaning in. */
  points: Float32Array;
  weights: Float32Array;
}

const models = new Map<string, Model>();
function modelOf(profile: Profile, cut: Cut): Model {
  const key = `${profile.name}/${cut.name}`;
  let m = models.get(key);
  if (m) return m;
  const layout = layoutOf(profile, cut);
  const points = new Float32Array(layout.lines.length * layout.cells * LOOKS.length * 4);
  const weights = new Float32Array(LOOKS.length);
  LOOKS.forEach((f, i) => (weights[i] = Math.sin(Math.PI * f) ** 2));
  let i = 0;
  for (const line of layout.lines) {
    for (let k = 0; k < layout.cells; k++) {
      for (const f of LOOKS) {
        const t = line.from + ((k + f) / layout.cells) * TAU;
        const mid = line.base + layout.swing * Math.cos(layout.cut.petals * t + line.phase);
        const lean = layout.lean * Math.sin(Math.PI * f) ** 2;
        for (const r of [mid + lean, mid - lean]) {
          points[i++] = r * Math.sin(t);
          points[i++] = -r * Math.cos(t);
        }
      }
    }
  }
  models.set(key, (m = { layout, points, weights }));
  return m;
}

/**
 * For each cell of each line, how much more there is of a line where "out" would be than where "in" would be
 * (`lean`), and how much line there is in the better of the two (`found`).
 */
function measure(m: Model, ridge: Plane, pose: Pose, scale: number, lean: Float32Array, lines = m.layout.lines.length, every = 1, both?: { dark: number }): number {
  const [a, b, x0, c, d, y0, g, h] = pose;
  const looks = LOOKS.length;
  const cells = m.layout.cells;
  const p = m.points;
  let found = 0;
  let least = 0;
  for (let j = 0; j < lines; j++) {
    for (let k = 0; k < cells; k += every) {
      let i = (j * cells + k) * looks * 4;
      let out = 0;
      let inn = 0;
      for (let l = 0; l < looks; l++) {
        const wt = m.weights[l]!;
        let z = 1 + g * p[i]! + h * p[i + 1]!;
        out += wt * sample(ridge, ((a * p[i]! + b * p[i + 1]! + x0) / z) * scale, ((c * p[i]! + d * p[i + 1]! + y0) / z) * scale);
        z = 1 + g * p[i + 2]! + h * p[i + 3]!;
        inn += wt * sample(ridge, ((a * p[i + 2]! + b * p[i + 3]! + x0) / z) * scale, ((c * p[i + 2]! + d * p[i + 3]! + y0) / z) * scale);
        i += 4;
      }
      lean[j * cells + k] = out - inn;
      found += Math.max(out, inn);
      least += Math.min(out, inn);
    }
  }
  // Dark lines are light ones with the picture turned over, so what they'd have found comes at no cost.
  if (both) both.dark = -least;
  return found;
}

/** Tries small changes to a pose, one number at a time, keeping what finds more line; then smaller ones. */
function settle(score: (p: Pose) => number, start: Pose, steps: number[], rounds: number): { pose: Pose; score: number } {
  let pose = start.slice() as Pose;
  let best = score(pose);
  const step = steps.slice();
  for (let round = 0; round < rounds; round++) {
    let moved = false;
    for (let i = 0; i < 8; i++) {
      if (!step[i]) continue;
      for (const way of [1, -1]) {
        const next = pose.slice() as Pose;
        next[i]! += way * step[i]!;
        const s = score(next);
        if (s > best) {
          best = s;
          pose = next;
          moved = true;
          break;
        }
      }
    }
    if (!moved) for (let i = 0; i < 8; i++) step[i]! *= 0.5;
  }
  return { pose, score: best };
}

const turned = (p: Pose, by: number): Pose => {
  const c = Math.cos(by);
  const s = Math.sin(by);
  // The seal turned first, then placed as before.
  return [p[0] * c + p[1] * s, -p[0] * s + p[1] * c, p[2], p[3] * c + p[4] * s, -p[3] * s + p[4] * c, p[5], p[6] * c + p[7] * s, -p[6] * s + p[7] * c];
};


// ---------- the middle's edge ----------

/**
 * The middle of a seal is a plain circle, drawn as a ring or as the edge of something filled: the one thing in a weave
 * that isn't bits. In a picture it's an ellipse, and an ellipse says where the seal is, how large and how tipped, to
 * within a pixel. This follows edges round the guess's middle, keeps the ones that close on themselves smoothly, and
 * fits an ellipse to each. A line of the weave wobbles too much to be followed; a ring inside the middle is, and is
 * told apart later by trying it.
 */
function hubs(g: Plane, guess: Guess): Pose[] {
  const r = Math.sqrt(Math.abs(guess.a * guess.d - guess.b * guess.c));
  // Only round the guess, where the edge can be. A small seal is made larger first: its middle's edge and its first
  // line are a pixel or two apart, and softened they'd be one edge.
  const x0 = Math.max(0, Math.floor(guess.x - r * 1.2));
  const y0 = Math.max(0, Math.floor(guess.y - r * 1.2));
  const x1 = Math.min(g.w, Math.ceil(guess.x + r * 1.2));
  const y1 = Math.min(g.h, Math.ceil(guess.y + r * 1.2));
  if (x1 - x0 < 16 || y1 - y0 < 16) return [];
  const up = r < 140 ? Math.min(3, Math.ceil(320 / r) / 2) : 1;
  const by = Math.max(1, Math.floor(r / 180));
  const small = soften(up > 1 ? enlarged(part(g, x0, y0, x1 - x0, y1 - y0), up) : shrunk(part(g, x0, y0, x1 - x0, y1 - y0), by), 1, 2);
  const { w, h } = small;
  // The guess as it lies in that part, and what's found there as it lies in the picture.
  guess = { ...guess, x: (guess.x - x0) * up, y: (guess.y - y0) * up, a: guess.a * up, b: guess.b * up, c: guess.c * up, d: guess.d * up };
  const back = (e: Ellipse): Ellipse => ({ x: e.x / up + x0, y: e.y / up + y0, a: e.a / up, b: e.b / up, d: e.d / up, rough: e.rough });
  const edge: Plane = { v: new Float32Array(w * h), w, h };
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      // Per pixel of the picture, whatever size this part was made.
      edge.v[i] = Math.hypot(small.v[i + 1]! - small.v[i - 1]!, small.v[i + w]! - small.v[i - w]!) * up;
    }
  }
  // Roughly first, from a middle that may be well off; then again from the middle of what that found, where a circle
  // round it is the same distance out all the way and can be followed closely.
  // Both ways: heading-led for a middle that's well off, and plainly for a grainy picture, where an edge wanders
  // from ray to ray and has no heading worth following.
  const rough = [...rings(edge, by, guess, 0.1, 0.62, 0.014, 0.45), ...rings(edge, by, guess, 0.2, 0.62, 0.02, 0.45, false)];
  // The smoothest first: grain and icons make tracks too, and rougher ones.
  rough.sort((p, q) => p.rough - q.rough);
  const out: Pose[] = [];
  const centres: Guess[] = [];
  for (const e of rough) {
    if (centres.some((c) => Math.hypot(c.x - e.x, c.y - e.y) < r * up * 0.012)) continue;
    // The same middle and tip, at the guess's size.
    const grow = (r * up) / Math.sqrt(e.a * e.d - e.b * e.b);
    centres.push({ x: e.x, y: e.y, a: e.a * grow, b: e.b * grow, c: e.b * grow, d: e.d * grow, weight: 0, colour: guess.colour });
  }
  for (const centre of centres.slice(0, 4)) {
    for (const seen of rings(edge, by, centre, 0.2, 0.62, 0.006, 0.7, false)) {
      if (seen.rough > 0.012) continue;
      const e = back(seen);
      // The ellipse is the circle 0.4 out; the whole seal is that much larger.
      const pose: Pose = [e.a / HUB, e.b / HUB, e.x, e.b / HUB, e.d / HUB, e.y, 0, 0];
      const size = Math.sqrt(e.a * e.d - e.b * e.b);
      if (out.some((o) => Math.hypot(o[2] - e.x, o[5] - e.y) < size * 0.02 && Math.abs(Math.sqrt(o[0] * o[4] - o[1] * o[3]) * HUB - size) < size * 0.012)) continue;
      out.push(pose);
    }
  }
  // The middle's edge is inside everything else that goes round; a line of the weave that passed for an edge isn't.
  const size = (p: Pose) => Math.sqrt(Math.abs(p[0] * p[4] - p[1] * p[3]));
  out.sort((p, q) => size(p) - size(q));
  // A middle drawn as a ring has two edges, one each side of the line, a few pixels apart and round the same point.
  // The circle is the line's own middle, so that goes in ahead of the pair. The first line of the weave is further
  // out than that, however small the seal.
  const found: Pose[] = [];
  const paired = new Set<Pose>();
  for (let i = 0; i < out.length; i++) {
    const p = out[i]!;
    if (paired.has(p)) continue;
    const q = out.slice(i + 1).find((o) => !paired.has(o) && (size(o) - size(p)) * HUB <= Math.max(5.3 * by, 0.026 * size(p)) && Math.hypot(o[2] - p[2], o[5] - p[5]) <= Math.max(0.6 * by, size(p) * HUB * 0.008));
    if (q) {
      paired.add(q);
      found.push(p.map((v, k) => (v + q[k]!) / 2) as Pose, p, q);
    } else found.push(p);
  }
  return found.slice(0, 5);
}

interface Ellipse {
  x: number;
  y: number;
  a: number;
  b: number;
  d: number;
  rough: number;
}

/** Edges that go all the way round a guess's middle, each as the ellipse nearest it. */
function rings(edge: Plane, by: number, guess: Guess, from: number, to: number, near: number, share: number, steer = true): Ellipse[] {
  const r = Math.sqrt(Math.abs(guess.a * guess.d - guess.b * guess.c));
  const rays = 120;
  const step = 0.5 / (r / by);
  const count = Math.ceil((to - from) / step);
  // Every edge each ray crosses, as how far out, with the guess's seal 1 out.
  const peaks: { at: number; x: number; y: number; strength: number }[][] = [];
  let strongest = 0;
  const profile = new Float32Array(count);
  for (let i = 0; i < rays; i++) {
    const t = (i / rays) * TAU;
    const dx = (guess.a * Math.sin(t) - guess.b * Math.cos(t)) / by;
    const dy = (guess.c * Math.sin(t) - guess.d * Math.cos(t)) / by;
    for (let k = 0; k < count; k++) profile[k] = sample(edge, guess.x / by + dx * (from + k * step), guess.y / by + dy * (from + k * step));
    const found: (typeof peaks)[number] = [];
    for (let k = 1; k < count - 1; k++) {
      const v = profile[k]!;
      if (v <= profile[k - 1]! || v < profile[k + 1]!) continue;
      // Between samples: the top of the curve through three of them.
      const bend = profile[k - 1]! - 2 * v + profile[k + 1]!;
      const at = from + (k + (bend ? (0.5 * (profile[k - 1]! - profile[k + 1]!)) / bend : 0)) * step;
      found.push({ at, x: (guess.x / by + dx * at) * by, y: (guess.y / by + dy * at) * by, strength: v });
      if (v > strongest) strongest = v;
    }
    peaks.push(found);
  }
  for (let i = 0; i < rays; i++) peaks[i] = peaks[i]!.filter((p) => p.strength > strongest * 0.04 && p.strength > 0.6);

  const out: Ellipse[] = [];
  const used = new Set<object>();
  for (const begin of [0, rays >> 2, rays >> 1, (rays * 3) >> 2]) {
    for (const first of peaks[begin]!) {
      if (used.has(first)) continue;
      const track = [first];
      let last = first.at;
      let missed = 0;
      // Seen from a middle that's off, a circle comes nearer and goes further as the rays go round, steadily: it's
      // looked for where it was heading, so the edge beside it isn't taken for it where they run close.
      let heading = 0;
      // An edge is about as strong all the way round, which a stray mark beside it isn't.
      let usual = first.strength;
      for (let n = 1; n < rays; n++) {
        const due = last + heading * (1 + missed);
        let next: (typeof track)[number] | undefined;
        for (const p of peaks[(begin + n) % rays]!) {
          if (p.strength < usual * 0.4 || p.strength > usual * 2.5 || Math.abs(p.at - due) >= near * (1 + 0.5 * missed)) continue;
          if (!next || Math.abs(p.at - due) < Math.abs(next.at - due)) next = p;
        }
        if (!next) {
          if (++missed > 8) break;
          continue;
        }
        // Believed a little at a time: grain moves an edge about from one ray to the next.
        if (steer) heading += ((next.at - last) / (1 + missed) - heading) * 0.3;
        missed = 0;
        last = next.at;
        usual += (next.strength - usual) * 0.2;
        track.push(next);
      }
      if (track.length < rays * share) continue;
      const fit = most(track, guess.x, guess.y, r, rays * share);
      if (!fit || fit.rough > 0.03) continue;
      track.forEach((p) => used.add(p));
      out.push(fit);
    }
  }
  return out;
}

/**
 * The ellipse through most of a track. A track can stray onto the edge beside it for a stretch, so it's fitted, and
 * fitted again without the points that lie furthest off. At least `least` points have to be left.
 */
function most(points: { x: number; y: number }[], x0: number, y0: number, size: number, least: number): Ellipse | undefined {
  const fit = ellipse(points, x0, y0, size);
  if (!fit) return undefined;
  const inv = 1 / (fit.a * fit.d - fit.b * fit.b);
  const off = points.map((p) => {
    const x = p.x - fit.x;
    const y = p.y - fit.y;
    return Math.abs(Math.hypot((fit.d * x - fit.b * y) * inv, (fit.a * y - fit.b * x) * inv) - 1);
  });
  const usual = off.slice().sort((p, q) => p - q)[off.length >> 1]!;
  const kept = points.filter((_, i) => off[i]! <= Math.max(0.003, usual * 2.5));
  if (kept.length === points.length) return fit;
  return kept.length >= least ? ellipse(kept, x0, y0, size) : undefined;
}

/** The ellipse nearest some points, as its middle and the matrix that takes a unit circle to it, and how rough the fit. */
function ellipse(points: { x: number; y: number }[], x0: number, y0: number, size: number): Ellipse | undefined {
  // A x^2 + B xy + C y^2 + D x + E y = 1, in the guess's own measure so the sums stay small.
  const n = 5;
  const m = new Float64Array(n * n);
  const v = new Float64Array(n);
  for (const p of points) {
    const x = (p.x - x0) / size;
    const y = (p.y - y0) / size;
    const row = [x * x, x * y, y * y, x, y];
    for (let i = 0; i < n; i++) {
      v[i]! += row[i]!;
      for (let j = 0; j < n; j++) m[i * n + j]! += row[i]! * row[j]!;
    }
  }
  for (let i = 0; i < n; i++) {
    let top = i;
    for (let k = i + 1; k < n; k++) if (Math.abs(m[k * n + i]!) > Math.abs(m[top * n + i]!)) top = k;
    if (Math.abs(m[top * n + i]!) < 1e-12) return undefined;
    for (let j = 0; j < n; j++) [m[i * n + j], m[top * n + j]] = [m[top * n + j]!, m[i * n + j]!];
    [v[i], v[top]] = [v[top]!, v[i]!];
    for (let k = i + 1; k < n; k++) {
      const f = m[k * n + i]! / m[i * n + i]!;
      for (let j = i; j < n; j++) m[k * n + j]! -= f * m[i * n + j]!;
      v[k]! -= f * v[i]!;
    }
  }
  for (let i = n - 1; i >= 0; i--) {
    for (let j = i + 1; j < n; j++) v[i]! -= m[i * n + j]! * v[j]!;
    v[i]! /= m[i * n + i]!;
  }
  const [A, B, C, D, E] = v as unknown as [number, number, number, number, number];
  const det = 4 * A * C - B * B;
  if (det <= 0 || A <= 0) return undefined;
  const cx = (B * E - 2 * C * D) / det;
  const cy = (B * D - 2 * A * E) / det;
  // About its middle it reads A x^2 + B xy + C y^2 = k.
  const k = 1 + A * cx * cx + B * cx * cy + C * cy * cy;
  if (k <= 0) return undefined;
  // The matrix whose square is k times the inverse of [A B/2; B/2 C].
  const sxx = (k * C) / (det / 4);
  const syy = (k * A) / (det / 4);
  const sxy = (-k * B) / 2 / (det / 4);
  const root = Math.sqrt(Math.max(0, sxx * syy - sxy * sxy));
  const sum = Math.sqrt(sxx + syy + 2 * root);
  const a = (sxx + root) / sum;
  const b = sxy / sum;
  const d = (syy + root) / sum;
  // How far the points are from it, as a share of its size.
  const inv = 1 / (a * d - b * b);
  let rough = 0;
  for (const p of points) {
    const x = (p.x - x0) / size - cx;
    const y = (p.y - y0) / size - cy;
    rough += (Math.hypot((d * x - b * y) * inv, (a * y - b * x) * inv) - 1) ** 2;
  }
  return { x: x0 + cx * size, y: y0 + cy * size, a: a * size, b: b * size, d: d * size, rough: Math.sqrt(rough / points.length) };
}

/**
 * How the seal lies, from its middle's edge as it was seen, how much smaller its far side looks (`g` across, `h` down),
 * how it's turned and how much larger it is than the edge says. Whatever those are, the edge stays where it was seen.
 */
function posed(hub: { x: number; y: number; a: number; b: number; d: number }, g: number, h: number, turn: number, size: number): Pose {
  // A circle 0.4 out, seen with its far side smaller, is this ellipse: A x^2 + B xy + C y^2 + D x + E y = rho^2.
  const rho = HUB * HUB;
  const A = 1 - rho * g * g;
  const B = -2 * rho * g * h;
  const C = 1 - rho * h * h;
  const D = 2 * rho * g;
  const E = 2 * rho * h;
  const det = 4 * A * C - B * B;
  const cx = (B * E - 2 * C * D) / det;
  const cy = (B * D - 2 * A * E) / det;
  const k = A * cx * cx + B * cx * cy + C * cy * cy + rho;
  // The matrix that takes a unit circle to it, and that matrix undone.
  const sxx = (k * C) / (det / 4);
  const syy = (k * A) / (det / 4);
  const sxy = (-k * B) / 2 / (det / 4);
  const root = Math.sqrt(sxx * syy - sxy * sxy);
  const sum = Math.sqrt(sxx + syy + 2 * root);
  const pa = (sxx + root) / sum;
  const pb = sxy / sum;
  const pd = (syy + root) / sum;
  const inv = 1 / (pa * pd - pb * pb);
  const ia = pd * inv;
  const ib = -pb * inv;
  const id = pa * inv;
  // Turned, then laid on the ellipse that was seen.
  const c = Math.cos(turn) * size;
  const s = Math.sin(turn) * size;
  const ra = c * ia + s * ib;
  const rb = c * ib + s * id;
  const rc = -s * ia + c * ib;
  const rd = -s * ib + c * id;
  const la = hub.a * ra + hub.b * rc;
  const lb = hub.a * rb + hub.b * rd;
  const lc = hub.b * ra + hub.d * rc;
  const ld = hub.b * rb + hub.d * rd;
  const tx = hub.x - (la * cx + lb * cy);
  const ty = hub.y - (lc * cx + ld * cy);
  return [la + tx * g, lb + tx * h, tx, lc + ty * g, ld + ty * h, ty, g, h];
}

// ---------- reading ----------

/** The part of a picture a seal is in, at a size that suits its lines, with only its lines left in it. */
interface Ground {
  ridge: Plane;
  /** A pixel of the picture is this many of the ground's, and the ground's corner is here in the picture. */
  scale: number;
  x0: number;
  y0: number;
  /** The corner across from that one, and how far the coarser blur reached: what another seal would need the same. */
  x1: number;
  y1: number;
  reach: number;
  /** How strong a line is. */
  strength: number;
  /** The same with light and dark changed over, for lines darker than their ground. */
  readonly other: Plane;
}

/** Lines nearer each other than this many pixels of the picture aren't looked for: there's nothing of them to read. */
const CLOSEST = 2.2;

/** A pose in a picture as the same pose in a ground cut from it, and back. */
const within = (p: Pose, g: Ground, back = false): Pose => {
  const dx = back ? g.x0 : -g.x0;
  const dy = back ? g.y0 : -g.y0;
  return [p[0] + dx * p[6], p[1] + dx * p[7], p[2] + dx, p[3] + dy * p[6], p[4] + dy * p[7], p[5] + dy, p[6], p[7]];
};

function groundOf(g: Plane, start: Pose, layout: Layout, kept: Ground[], out = 1.3): Ground | undefined {
  const r = Math.sqrt(Math.abs(start[0] * start[4] - start[1] * start[3]));
  if (layout.gap * r < CLOSEST) return undefined;
  // One ground does for every cut of a profile, and for a seal a little larger or smaller: making one is most of the
  // work of a look, and the same middle is tried many ways. So its size goes by the profile and by steps of a tenth.
  const gapPx = ((OUTER - INNER) / layout.lines.length) * 1.1 ** Math.round(Math.log(r) / Math.log(1.1));
  // Work at a size where the lines are about seven pixels apart. Larger only costs time, so a large seal is made
  // smaller, by a whole number and then a little larger again. Smaller, a line leans by a pixel or two, and the steps
  // from here on look at whole pixels: so a small seal is made larger first.
  const by = gapPx < 9 ? 1 : Math.ceil(gapPx / 7);
  const up = gapPx < 6 ? Math.min(3, Math.ceil(13 / gapPx) / 2) : gapPx < 9 ? 1 : (7 * by) / gapPx;
  const scale = up / by;
  const reach = Math.max(2, Math.round(gapPx * scale * 0.45));
  const edge = (out: number) => [Math.max(0, Math.floor(start[2] - r * out)), Math.max(0, Math.floor(start[5] - r * out)), Math.min(g.w, Math.ceil(start[2] + r * out)), Math.min(g.h, Math.ceil(start[5] + r * out))] as const;
  const need = edge(out);
  let ground = kept.find((k) => k.scale === scale && k.reach === reach && k.x0 <= need[0] && k.y0 <= need[1] && k.x1 >= need[2] && k.y1 >= need[3]);
  if (ground) return ground;
  // A little more than this one needs, so the next one near it fits inside.
  const [x0, y0, x1, y1] = edge(out * 1.09);
  if (x1 - x0 < 16 * by || y1 - y0 < 16 * by) return undefined;
  const small = enlarged(shrunk(part(g, x0, y0, x1 - x0, y1 - y0), by), up);
  const { w, h } = small;
  // Lines stand out from what's a little wider than they are: a fine blur less a coarser one.
  const fine = soften(small, 1, 1);
  const coarse = soften(small, reach, 3);
  const ridge: Plane = { v: new Float32Array(w * h), w, h };
  let power = 0;
  for (let i = 0; i < ridge.v.length; i++) {
    ridge.v[i] = fine.v[i]! - coarse.v[i]!;
    power += ridge.v[i]! ** 2;
  }
  let other: Plane | undefined;
  ground = {
    ridge, scale, x0, y0, x1, y1, reach,
    strength: Math.sqrt(power / ridge.v.length),
    // Made when it's first asked for: most seals' lines are light, and those never ask.
    get other() {
      return (other ??= { v: ridge.v.map((v) => -v), w, h });
    },
  };
  kept.push(ground);
  return ground;
}

type At = [number, number, number, number];
type Hub = { x: number; y: number; a: number; b: number; d: number };

interface Start {
  m: Model;
  ground: Ground;
  /** Whether this start takes the lines to be darker than what's under them. */
  dark: boolean;
  hub: Hub;
  at: At;
  score: number;
  /** How well the inner lines fit, in a measure that's the same for every way a weave is laid out. */
  quality: number;
}

/** How many ways a seal is turned within one cell when its lines are first looked for. */
const TURNS = 6;

/** Far sides to try: square on and nearly, then every way a hand might tip it. */
const NEAR: readonly (readonly [number, number])[] = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]];
const WIDE: readonly (readonly [number, number])[] = [-2, -1, 0, 1, 2].flatMap((gi) => [-2, -1, 0, 1, 2].filter((hi) => gi * gi + hi * hi <= 5).map((hi) => [gi, hi] as const));

/**
 * The middle's edge gives the seal's place, size and tip as far as an ellipse can, which leaves three things open: how
 * it's turned, and how much smaller its far side looks, in two directions. Its lines repeat every cell (or every
 * petal, when they swing), so that's as far as it needs turning to find them. This tries those coarsely against the
 * inner lines, which are nearest the edge and move least with the far side, with the lines taken as light and as
 * dark, and returns the best few of each, best first.
 */
function begin(g: Plane, start: Pose, profile: Profile, cut: Cut, kept: Ground[], far = WIDE, dark?: boolean, only = false): Start[] {
  const m = modelOf(profile, cut);
  const { layout } = m;
  const count = layout.lines.length;
  const inner = Math.max(4, count >> 2);
  // `only` is for telling sizes and cuts apart, which the inner lines do: the ground needn't reach past them.
  const ground = groundOf(g, start, layout, kept, only ? (layout.lines[inner - 1]!.base + layout.swing + 3 * layout.gap) * 1.1 : undefined);
  if (!ground || ground.strength < 0.4) return [];
  const hub: Hub = { x: start[2] - ground.x0, y: start[5] - ground.y0, a: start[0] * HUB, b: start[1] * HUB, d: start[4] * HUB };
  // A sixth of a cell at a time: `follow` takes it from there. Every other cell is plenty to tell a fit from none.
  const period = TAU / (cut.swing ? cut.petals : layout.cells);
  const turns = Math.round((period / (TAU / layout.cells)) * TURNS);
  const every = 2;
  const lean = new Float32Array(count * layout.cells);
  const looks = m.weights.reduce((sum, w) => sum + w, 0);
  const full = (inner * Math.ceil(layout.cells / every) * looks * ground.strength);
  const light: Start[] = [];
  const darker: Start[] = [];
  const other = { dark: 0 };
  for (const [gi, hi] of far) {
    let top: Start | undefined;
    let under: Start | undefined;
    for (let t = 0; t < turns; t++) {
      const at: At = [gi * 0.09, hi * 0.09, (t / turns) * period, 1];
      const score = measure(m, ground.ridge, posed(hub, at[0], at[1], at[2], at[3]), ground.scale, lean, inner, every, other);
      if (!top || score > top.score) top = { m, ground, dark: false, hub, at, score, quality: score / full };
      if (!under || other.dark > under.score) under = { m, ground, dark: true, hub, at, score: other.dark, quality: other.dark / full };
    }
    light.push(top!);
    darker.push(under!);
  }
  const out: Start[] = [];
  if (dark !== true) out.push(...light.sort((p, q) => q.score - p.score).slice(0, 3));
  if (dark !== false) out.push(...darker.sort((p, q) => q.score - p.score).slice(0, 3));
  return out.filter((t) => t.score > 0).sort((p, q) => q.quality - p.quality);
}

/**
 * From a coarse start to the pose itself: finer, taking lines in from the middle outward so each new one starts out
 * close to where it's looked for, with the middle's edge staying where it was seen. Then everything at once, a little
 * at a time, in case the edge itself was seen a little off.
 */
function follow(start: Start): Pose {
  const { m, ground, hub } = start;
  const ridge = start.dark ? ground.other : ground.ridge;
  const { layout } = m;
  const { scale } = ground;
  const count = layout.lines.length;
  const lean = new Float32Array(count * layout.cells);
  const at = start.at.slice() as At;
  const from = Math.max(4, count >> 2);
  const by = count > 14 ? 2 : 1;
  for (let lines = from; ; lines = Math.min(count, lines + by)) {
    const far = layout.lines[lines - 1]!.base;
    const steps = [(0.3 * layout.gap) / far ** 2, (0.3 * layout.gap) / far ** 2, (0.3 * layout.gap) / far, 0.2 * layout.gap];
    // Every other cell is enough to steer by until the last lines are in.
    const every = lines === count ? 1 : 2;
    let top = measure(m, ridge, posed(hub, at[0], at[1], at[2], at[3]), scale, lean, lines, every);
    for (let round = 0; round < (lines === count ? 10 : 4); round++) {
      let moved = false;
      for (let i = 0; i < 4; i++) {
        for (const way of [1, -1]) {
          const next = at.slice() as At;
          next[i]! += way * steps[i]!;
          const score = measure(m, ridge, posed(hub, next[0], next[1], next[2], next[3]), scale, lean, lines, every);
          if (score > top) {
            top = score;
            at[i] = next[i]!;
            moved = true;
            break;
          }
        }
      }
      if (!moved) for (let i = 0; i < 4; i++) steps[i]! *= 0.5;
    }
    if (lines === count) break;
  }
  return polish(m, ground, ridge, posed(hub, at[0], at[1], at[2], at[3]), 0.12, 10);
}

/**
 * The pose a moment after one that was read: the hand has moved the camera a little. Slides, turns, grows and tips the
 * old pose to find the lines again, inner ones first as `follow` does, since a line too far out fits its neighbour's
 * place as well as its own.
 */
function chase(m: Model, ground: Ground, ridge: Plane, from: Pose): Pose {
  const { layout } = m;
  const { scale } = ground;
  const count = layout.lines.length;
  const lean = new Float32Array(count * layout.cells);
  const r = Math.sqrt(Math.abs(from[0] * from[4] - from[1] * from[3]));
  // Slid across and down, turned, grown, and its far side made smaller across and down.
  const at = [0, 0, 0, 1, 0, 0];
  const moved = (v: number[]): Pose => {
    const t = turned(from, v[2]!);
    const g = t[6] * v[3]! + v[4]!;
    const h = t[7] * v[3]! + v[5]!;
    return [t[0] * v[3]! + v[0]! * g, t[1] * v[3]! + v[0]! * h, t[2] + v[0]!, t[3] * v[3]! + v[1]! * g, t[4] * v[3]! + v[1]! * h, t[5] + v[1]!, g, h];
  };
  const first = Math.max(4, count >> 2);
  const by = count > 14 ? 2 : 1;
  for (let lines = first; ; lines = Math.min(count, lines + by)) {
    const far = layout.lines[lines - 1]!.base;
    const px = 0.3 * layout.gap * r;
    const steps = [px, px, (0.3 * layout.gap) / far, 0.2 * layout.gap, (0.3 * layout.gap) / far ** 2, (0.3 * layout.gap) / far ** 2];
    // Every other cell is enough to steer by until the last lines are in.
    const every = lines === count ? 1 : 2;
    let top = measure(m, ridge, moved(at), scale, lean, lines, every);
    for (let round = 0; round < (lines === first ? 8 : lines === count ? 6 : 3); round++) {
      let better = false;
      for (let i = 0; i < 6; i++) {
        for (const way of [1, -1]) {
          const next = at.slice();
          next[i]! += way * steps[i]!;
          const score = measure(m, ridge, moved(next), scale, lean, lines, every);
          if (score > top) {
            top = score;
            at[i] = next[i]!;
            better = true;
            break;
          }
        }
      }
      if (!better) for (let i = 0; i < 6; i++) steps[i]! *= 0.5;
    }
    if (lines === count) break;
  }
  return polish(m, ground, ridge, moved(at), 0.12, 8);
}

/**
 * The old pose slid to wherever, within a gap any way, most line is found. Taking small steps from where it was stops
 * short when the hand moved half a gap or more, because part of the way there fits worse than not moving at all.
 */
function slid(m: Model, ground: Ground, ridge: Plane, from: Pose): Pose {
  const lean = new Float32Array(m.layout.lines.length * m.layout.cells);
  const r = Math.sqrt(Math.abs(from[0] * from[4] - from[1] * from[3]));
  const step = m.layout.gap * r * 0.25;
  const moved = (dx: number, dy: number): Pose => [from[0] + dx * from[6], from[1] + dx * from[7], from[2] + dx, from[3] + dy * from[6], from[4] + dy * from[7], from[5] + dy, from[6], from[7]];
  let top = { score: -Infinity, pose: from };
  for (let i = -4; i <= 4; i++) {
    for (let j = -4; j <= 4; j++) {
      const pose = moved(i * step, j * step);
      const score = measure(m, ridge, pose, ground.scale, lean, m.layout.lines.length, 2);
      if (score > top.score) top = { score, pose };
    }
  }
  return top.pose;
}

function polish(m: Model, ground: Ground, ridge: Plane, pose: Pose, step: number, rounds: number, every = 1): Pose {
  const lean = new Float32Array(m.layout.lines.length * m.layout.cells);
  const r = Math.sqrt(Math.abs(pose[0] * pose[4] - pose[1] * pose[3]));
  const px = m.layout.gap * r * step;
  const far = px / r;
  return settle((p) => measure(m, ridge, p, ground.scale, lean, m.layout.lines.length, every), pose, [px, px, px, px, px, px, far * 0.5, far * 0.5], rounds).pose;
}

interface Try {
  reading: Reading;
  score: number;
}

/** A bearing line that matches this well is a seal that's still there, whatever its other lines are doing. */
const STAYED = 0.35;

/** What a pose makes of the picture: which cell is first, whether it's a mirror's picture, and the bits. */
function finish(m: Model, ground: Ground, under: boolean, fit: Pose, opts: ReadOptions): Try {
  const { layout } = m;
  const ridge = under ? ground.other : ground.ridge;
  const cells = layout.cells;
  const lean = new Float32Array(layout.lines.length * cells);
  const score = (p: Pose) => measure(m, ridge, p, ground.scale, lean);
  // The innermost line says, by matching its known bits.
  const known = bearing(cells);
  const match = (back: boolean) => {
    let total = 0;
    for (let k = 0; k < cells; k++) total += Math.abs(lean[k]!);
    let top = { shift: 0, value: 0 };
    for (let shift = 0; shift < cells; shift++) {
      let v = 0;
      for (let k = 0; k < cells; k++) v += lean[back ? (shift - k + cells) % cells : (k + shift) % cells]! * known[k]!;
      // Dark lines read as light ones leaning the other way, every one of them: the sign of the match says which.
      if (Math.abs(v) > Math.abs(top.value)) top = { shift, value: v };
    }
    return { shift: top.shift, value: total ? Math.abs(top.value) / total : 0, inverse: top.value < 0 };
  };
  score(fit);
  let found = match(false);
  const other = match(true);
  let mirrored = false;
  let pose = turned(fit, (found.shift / cells) * TAU);
  if (other.value > found.value) {
    // Seen in a mirror, its cells run the other way round. Laid out mirrored, they're where they should be again.
    found = other;
    mirrored = true;
    const first = layout.lines[0]!.from;
    const flip: Pose = [-fit[0], fit[1], fit[2], -fit[3], fit[4], fit[5], -fit[6], fit[7]];
    // Cell `shift` read backward from there is cell 0: turn the mirrored seal so its first cell lies on it.
    pose = polish(m, ground, ridge, turned(flip, -(((other.shift + 1) / cells) * TAU + 2 * first)), 0.06, 8);
  }
  score(pose);
  if (found.inverse) for (let i = 0; i < lean.length; i++) lean[i] = -lean[i]!;
  let again = 0;
  let total = 0;
  for (let k = 0; k < cells; k++) {
    again += lean[k]! * known[k]!;
    total += Math.abs(lean[k]!);
  }
  const soft = new Float32Array(layout.bits);
  // Even out how strongly each picture speaks, so several can be added.
  let typical = 0;
  for (let i = cells; i < lean.length; i++) typical += Math.abs(lean[i]!);
  typical = typical / (lean.length - cells) || 1;
  for (let i = 0; i < layout.bits; i++) soft[i] = lean[cells + i]! / typical + (opts.with?.[i] ?? 0);
  const reading: Reading = { profile: layout.profile, cut: layout.cut, pose: within(pose, ground, true), mirrored, dark: found.inverse !== under, colour: 0, match: total ? Math.max(0, again / total) : 0, soft };
  const got = reading.match > 0.35 ? readFrame(layout, soft) : undefined;
  if (got) {
    reading.frame = got.frame;
    reading.fixed = got.fixed;
  }
  return { reading, score: reading.match + (got ? 1 : 0) };
}

/**
 * Looks for a weave in a picture. Returns what it made of the best place it found, with a `frame` if it could read
 * one, or nothing if no place looked like a weave at all.
 */
export function readWeave(picture: Picture, opts: ReadOptions = {}): Reading | undefined {
  // The picture in each colour it's needed in, and the grounds cut from each, made once.
  const planes: (Plane | undefined)[] = [];
  const kept: Ground[][] = [[], [], [], []];
  const seenIn = (colour: number) => (planes[colour] ??= plane(picture, colour));
  const until = opts.within === undefined ? Infinity : Date.now() + opts.within;
  let best: Try | undefined;
  const take = (t: Try, colour: number) => {
    t.reading.colour = colour;
    if (!best || t.score > best.score) best = t;
    return !!t.reading.frame;
  };
  // Where it was a moment ago, it most likely still is.
  if (opts.last) {
    const last = opts.last;
    const m = modelOf(last.profile, last.cut);
    const ground = groundOf(seenIn(last.colour), last.pose, m.layout, kept[last.colour]!);
    if (ground) {
      const ridge = last.dark ? ground.other : ground.ridge;
      // A mirror's picture was read with its seal turned over; turned back, it's a pose like any other.
      const p = last.pose;
      const pose = within(last.mirrored ? [-p[0], p[1], p[2], -p[3], p[4], p[5], -p[6], p[7]] : p, ground);
      // A hand seldom moves far between two pictures. So it's looked for close by first, steering by every other
      // cell, which is quick; only when that reads nothing is it chased from the inner lines out.
      if (take(finish(m, ground, last.dark, polish(m, ground, ridge, pose, 0.25, 6, 2), opts), last.colour)) return best!.reading;
      // Moved half a gap or so: found again by sliding the old pose about, which costs a tenth of a fresh look.
      if (take(finish(m, ground, last.dark, polish(m, ground, ridge, slid(m, ground, ridge, pose), 0.12, 8), opts), last.colour)) return best!.reading;
      // Still there and not readable: a moving seal between two weaves, most likely. The next picture is the cure.
      if (opts.stay && best!.reading.match > STAYED) return best!.reading;
      if (take(finish(m, ground, last.dark, chase(m, ground, ridge, pose), opts), last.colour)) return best!.reading;
      if (opts.stay && best!.reading.match > STAYED) return best!.reading;
    }
  }
  let tries = 0;
  for (const guess of guesses(picture, opts.near)) {
    const g = seenIn(guess.colour);
    const grounds = kept[guess.colour]!;
    // The middle's edge is looked for in all colours together first: a middle may differ from the body in brightness
    // and not at all in the one colour the lines show best in.
    let middles = hubs(seenIn(0), guess);
    if (!middles.length && guess.colour) middles = hubs(g, guess);
    for (const hub of middles) {
      // Which size it is, which way it's laid out, and light or dark: the inner lines say well enough to try the
      // likeliest first, and they're all that's looked at until then, in a ground just large enough to hold them.
      const likely: Start[] = [];
      for (const profile of opts.profiles ?? PROFILES) for (const cut of opts.cuts ?? CUTS) likely.push(...begin(g, hub, profile, cut, grounds, NEAR, undefined, true));
      likely.sort((p, q) => q.quality - p.quality);
      const seen = new Set<string>();
      for (const one of likely) {
        const key = `${one.m.layout.profile.name}/${one.m.layout.cut.name}/${one.dark}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (seen.size > 3) break;
        for (const start of begin(g, hub, one.m.layout.profile, one.m.layout.cut, grounds, WIDE, one.dark).slice(0, 2)) {
          if (take(finish(start.m, start.ground, start.dark, follow(start), opts), guess.colour)) return best!.reading;
          if (++tries >= (opts.tries ?? 8) || Date.now() > until) return best?.reading;
        }
      }
    }
  }
  return best?.reading;
}

/** A pose in a picture as the same pose once the picture is made `by` times larger and then moved by (`dx`, `dy`). */
export function placed(p: Pose, by: number, dx = 0, dy = 0): Pose {
  const [a, b, x, c, d, y] = [p[0] * by, p[1] * by, p[2] * by, p[3] * by, p[4] * by, p[5] * by];
  return [a + dx * p[6], b + dx * p[7], x + dx, c + dy * p[6], d + dy * p[7], y + dy, p[6], p[7]];
}

/**
 * How many pixels out a pose's seal reaches, measured at its middle. A tipped seal's pose bends with distance from
 * the picture's corner, so the middle's own place is taken out first.
 */
export function reachOf(p: Pose): number {
  return Math.sqrt(Math.abs((p[0] - p[2] * p[6]) * (p[4] - p[5] * p[7]) - (p[1] - p[2] * p[7]) * (p[3] - p[5] * p[6])));
}

/** Where the middle's edge is in a picture, for drawing over what was found: points round it. */
export function hubOf(pose: Pose, steps = 48): [number, number][] {
  return Array.from({ length: steps }, (_, k) => {
    const t = (k / steps) * TAU;
    const x = HUB * Math.sin(t);
    const y = -HUB * Math.cos(t);
    const z = 1 + pose[6] * x + pose[7] * y;
    return [(pose[0] * x + pose[1] * y + pose[2]) / z, (pose[3] * x + pose[4] * y + pose[5]) / z];
  });
}
