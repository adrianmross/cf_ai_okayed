// A camera for tests: draws a weave as a phone would see it, from an angle, out of focus, in poor light. Nothing here
// is used to read one. It's slow and plain on purpose, so what it draws owes nothing to the reader's own code.
import { inkOf, weavePaths, type Layout, type Signs } from "../src/layout.ts";

export type Rgb = [number, number, number];

export interface Look {
  ground: Rgb;
  /** The seal's body, its middle and its lines. `null` leaves that part out. */
  fill: Rgb | null;
  hub: Rgb | null;
  ring?: boolean;
  ink: Rgb;
  /** How thick the lines are, with the seal 100 out, and whether they're dashed (on, off). */
  width: number;
  dash?: [number, number];
  /** Petals on the seal's edge and how deep, as the app's own seals have. */
  petals?: number;
  depth?: number;
}

export const LOOKS: Record<string, Look> = {
  seal: { ground: [244, 245, 248], fill: [96, 98, 226], hub: [58, 60, 190], ink: [255, 255, 255], width: 1.1, petals: 10, depth: 0.03 },
  paper: { ground: [250, 249, 245], fill: null, hub: null, ink: [20, 24, 40], width: 1 },
  night: { ground: [12, 14, 22], fill: [24, 30, 52], hub: [40, 52, 96], ink: [150, 180, 255], width: 1 },
  ember: { ground: [255, 247, 240], fill: [226, 88, 52], hub: [150, 40, 30], ink: [255, 232, 180], width: 1.3, petals: 16, depth: 0.05 },
  dashes: { ground: [244, 245, 248], fill: [0, 125, 132], hub: [0, 90, 100], ink: [255, 255, 255], width: 1.2, dash: [5, 2.2] },
};

export interface Shot {
  width: number;
  height: number;
  /** Where the seal's middle is, and how many pixels out it reaches. */
  x: number;
  y: number;
  r: number;
  /** Turned, in radians; tipped away from the camera by `tilt` toward the direction `toward`. */
  turn?: number;
  tilt?: number;
  toward?: number;
  /** A phone's lens is about 1.2 screens' heights from its sensor. */
  focal?: number;
  mirror?: boolean;
  /** Out of focus by this many pixels (a Gaussian's sigma). */
  blur?: number;
  /** Grain, as a deviation out of 255. */
  noise?: number;
  /** Light falling off to one side, 0 to 1, and a glare spot: where, how wide and how strong. */
  shade?: number;
  glare?: { x: number; y: number; r: number; strength: number };
  /** The hand moved while the shutter was open: smeared this many pixels along a direction, in radians. */
  streak?: { by: number; toward: number };
  /**
   * A screen that flickers, seen by a shutter that reads a row at a time: darker bands every so many rows, by up to
   * this share, leaning a little.
   */
  bands?: { every: number; depth: number; lean?: number };
  /**
   * A screen's own grid of pixels against the camera's: a fine lattice, `pitch` pixels apart and turned, that takes
   * up to this share of the light. Near two pixels apart it beats into slow ripples, as it does on a real photo.
   */
  grid?: { pitch: number; turn: number; depth: number };
  /** Less of the light, and a grey veil over what's left, as through a smeared lens: 1 and 0 leave it alone. */
  dim?: number;
  veil?: number;
  /** Something in front of it: a disc of the ground's colour. */
  cover?: { x: number; y: number; r: number };
  seed?: number;
}

export interface Picture {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/** From the seal's own measure (1 out) to pixels: a pinhole camera looking at a tipped disc. */
export function poseOf(s: Shot): (x: number, y: number) => [number, number] {
  const focal = (s.focal ?? 1.2) * s.height;
  const turn = s.turn ?? 0;
  const tilt = s.tilt ?? 0;
  const toward = s.toward ?? 0;
  const far = focal; // The seal's middle is one focal length away, so a flat seal is drawn at its own size.
  return (x0, y0) => {
    const mx = s.mirror ? -x0 : x0;
    let x = (mx * Math.cos(turn) - y0 * Math.sin(turn)) * s.r;
    let y = (mx * Math.sin(turn) + y0 * Math.cos(turn)) * s.r;
    // Tip about the axis across `toward`.
    const c = Math.cos(toward);
    const sn = Math.sin(toward);
    const along = x * c + y * sn;
    const across = -x * sn + y * c;
    const near = along * Math.cos(tilt);
    const z = far + along * Math.sin(tilt);
    x = near * c - across * sn;
    y = near * sn + across * c;
    return [s.x + (x * focal) / z, s.y + (y * focal) / z];
  };
}

function numbers(seed: number): () => number {
  let h = seed | 0;
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** How much of each pixel a closed shape covers: four rows of samples to a pixel, exact along each row. */
function filled(points: [number, number][], w: number, h: number): Float32Array {
  const out = new Float32Array(w * h);
  const sub = 4;
  for (let row = 0; row < h * sub; row++) {
    const y = (row + 0.5) / sub;
    const xs: number[] = [];
    for (let i = 0; i < points.length; i++) {
      const [x1, y1] = points[i]!;
      const [x2, y2] = points[(i + 1) % points.length]!;
      if (y1 <= y === y2 <= y) continue;
      xs.push(x1 + ((y - y1) / (y2 - y1)) * (x2 - x1));
    }
    xs.sort((a, b) => a - b);
    const line = (row / sub) | 0;
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const from = Math.max(0, xs[i]!);
      const to = Math.min(w, xs[i + 1]!);
      for (let x = Math.floor(from); x < to; x++) out[line * w + x]! += (Math.min(to, x + 1) - Math.max(from, x)) / sub;
    }
  }
  return out;
}

/** How much of each pixel a run of strokes covers. */
function stroked(runs: [number, number][][], half: number, w: number, h: number, dash?: [number, number]): Float32Array {
  const out = new Float32Array(w * h);
  for (const run of runs) {
    let walked = 0;
    for (let i = 0; i + 1 < run.length; i++) {
      const [x1, y1] = run[i]!;
      const [x2, y2] = run[i + 1]!;
      const dx = x2 - x1;
      const dy = y2 - y1;
      const len2 = dx * dx + dy * dy;
      const len = Math.sqrt(len2);
      const on = !dash || (walked + len / 2) % (dash[0] + dash[1]) < dash[0];
      walked += len;
      if (!on || !len2) continue;
      const pad = half + 1;
      for (let y = Math.max(0, Math.floor(Math.min(y1, y2) - pad)); y <= Math.min(h - 1, Math.ceil(Math.max(y1, y2) + pad)); y++) {
        for (let x = Math.max(0, Math.floor(Math.min(x1, x2) - pad)); x <= Math.min(w - 1, Math.ceil(Math.max(x1, x2) + pad)); x++) {
          const t = Math.min(1, Math.max(0, ((x + 0.5 - x1) * dx + (y + 0.5 - y1) * dy) / len2));
          const d = Math.hypot(x + 0.5 - x1 - t * dx, y + 0.5 - y1 - t * dy);
          const cover = Math.min(1, Math.max(0, half + 0.5 - d));
          if (cover > out[y * w + x]!) out[y * w + x] = cover;
        }
      }
    }
  }
  return out;
}

function blurred(a: Float32Array, w: number, h: number, sigma: number): Float32Array {
  if (sigma <= 0) return a;
  const reach = Math.ceil(sigma * 3);
  const kernel = Array.from({ length: reach * 2 + 1 }, (_, i) => Math.exp(-((i - reach) ** 2) / (2 * sigma * sigma)));
  const sum = kernel.reduce((p, q) => p + q, 0);
  const pass = (from: Float32Array, step: number, count: number, lines: number, stride: number) => {
    const to = new Float32Array(from.length);
    for (let l = 0; l < lines; l++) {
      for (let i = 0; i < count; i++) {
        let v = 0;
        for (let k = -reach; k <= reach; k++) v += from[l * stride + Math.min(count - 1, Math.max(0, i + k)) * step]! * kernel[k + reach]!;
        to[l * stride + i * step] = v / sum;
      }
    }
    return to;
  };
  return pass(pass(a, 1, w, h, w), w, h, w, 1);
}

/** A plane as a moving hand leaves it: each pixel the mean of those along the way it moved. */
function smeared(a: Float32Array, w: number, h: number, streak: Shot["streak"]): Float32Array {
  if (!streak || streak.by <= 0) return a;
  const steps = Math.max(2, Math.ceil(streak.by * 2));
  const dx = Math.cos(streak.toward);
  const dy = Math.sin(streak.toward);
  const out = new Float32Array(a.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = 0;
      for (let k = 0; k < steps; k++) {
        const t = (k / (steps - 1) - 0.5) * streak.by;
        const px = Math.min(w - 1, Math.max(0, Math.round(x + t * dx)));
        const py = Math.min(h - 1, Math.max(0, Math.round(y + t * dy)));
        v += a[py * w + px]!;
      }
      out[y * w + x] = v / steps;
    }
  }
  return out;
}

/** A picture of a weave, as `shot` sees it, in a `look`. */
export function photograph(layout: Layout, signs: Signs, look: Look, shot: Shot): Picture {
  const { width: w, height: h } = shot;
  const pose = poseOf(shot);
  const at = (p: [number, number]): [number, number] => pose(p[0] / 100, p[1] / 100);
  const circle = (r: number, petals = 0, depth = 0) =>
    Array.from({ length: 720 }, (_, k): [number, number] => {
      const t = (k / 720) * Math.PI * 2;
      const rad = r * (1 + depth * (Math.cos(petals * t) - 1));
      return at([rad * Math.sin(t), -rad * Math.cos(t)]);
    });
  const lines = stroked(weavePaths(layout, signs).map((l) => l.map(at)), (Math.min(look.width, inkOf(layout)) * shot.r) / 200, w, h, look.dash && [(look.dash[0] * shot.r) / 100, (look.dash[1] * shot.r) / 100]);
  const body = look.fill ? filled(circle(100, look.petals, look.depth), w, h) : null;
  const hub = look.hub ? filled(circle(40), w, h) : null;
  // A middle with no fill is still a ring, since that's part of the code. A filled one can have the ring as well.
  const ring = look.hub && !look.ring ? null : stroked([[...circle(40), circle(40)[0]!]], (look.width * shot.r) / 200, w, h);
  const cover = shot.cover ? filled(Array.from({ length: 90 }, (_, k): [number, number] => [shot.cover!.x + shot.cover!.r * Math.cos(k / 14.3239), shot.cover!.y + shot.cover!.r * Math.sin(k / 14.3239)]), w, h) : null;
  const random = numbers(shot.seed ?? 1);
  const data = new Uint8ClampedArray(w * h * 4);
  const planes = [0, 1, 2].map((c) => {
    const plane = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) {
      let v = look.ground[c]!;
      if (body) v += (look.fill![c]! - v) * body[i]!;
      if (hub) v += (look.hub![c]! - v) * hub[i]!;
      if (ring) v += (look.ink[c]! - v) * ring[i]!;
      v += (look.ink[c]! - v) * lines[i]!;
      if (cover) v += (look.ground[c]! - v) * cover[i]!;
      plane[i] = v;
    }
    return blurred(smeared(plane, w, h, shot.streak), w, h, shot.blur ?? 0);
  });
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let light = (1 - (shot.shade ?? 0) * (x / w)) * (shot.dim ?? 1);
      if (shot.bands) light *= 1 - shot.bands.depth * (0.5 + 0.5 * Math.sin((2 * Math.PI * (y + (shot.bands.lean ?? 0) * x)) / shot.bands.every));
      if (shot.grid) {
        const u = (x * Math.cos(shot.grid.turn) + y * Math.sin(shot.grid.turn)) / shot.grid.pitch;
        const v = (-x * Math.sin(shot.grid.turn) + y * Math.cos(shot.grid.turn)) / shot.grid.pitch;
        light *= 1 - shot.grid.depth * (0.5 + 0.25 * Math.cos(2 * Math.PI * u) + 0.25 * Math.cos(2 * Math.PI * v));
      }
      const g = shot.glare ? shot.glare.strength * Math.exp(-((x - shot.glare.x) ** 2 + (y - shot.glare.y) ** 2) / (2 * shot.glare.r ** 2)) : 0;
      // Grain is the same in every colour, near enough, as a sensor's is.
      const grain = shot.noise ? shot.noise * Math.sqrt(-2 * Math.log(random() + 1e-12)) * Math.cos(2 * Math.PI * random()) : 0;
      const veil = (shot.veil ?? 0) * 150;
      for (let c = 0; c < 3; c++) data[i * 4 + c] = (planes[c]![i]! * (1 - (shot.veil ?? 0)) + veil) * light + g * 255 + grain;
      data[i * 4 + 3] = 255;
    }
  }
  return { data, width: w, height: h };
}

/**
 * Part of a picture, made smaller: what a canvas draws when it's asked for a scanner's view. Each new pixel is the
 * average of the old ones it covers.
 */
export function viewed(p: Picture, view: { x: number; y: number; w: number; h: number; by: number }): Picture {
  const width = Math.max(1, Math.round(view.w / view.by));
  const height = Math.max(1, Math.round(view.h / view.by));
  const data = new Uint8ClampedArray(width * height * 4);
  const sx = view.w / width;
  const sy = view.h / height;
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor(view.y + y * sy);
    const y1 = Math.max(y0 + 1, Math.floor(view.y + (y + 1) * sy));
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor(view.x + x * sx);
      const x1 = Math.max(x0 + 1, Math.floor(view.x + (x + 1) * sx));
      let r = 0, g = 0, b = 0, n = 0;
      for (let j = y0; j < y1 && j < p.height; j++) {
        for (let i = x0, at = (j * p.width + x0) * 4; i < x1 && i < p.width; i++, at += 4) {
          r += p.data[at]!;
          g += p.data[at + 1]!;
          b += p.data[at + 2]!;
          n++;
        }
      }
      const at = (y * width + x) * 4;
      data[at] = r / n;
      data[at + 1] = g / n;
      data[at + 2] = b / n;
      data[at + 3] = 255;
    }
  }
  return { data, width, height };
}
