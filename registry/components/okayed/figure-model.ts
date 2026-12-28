// The rosette without a page: how it looks in each mood, how it gets from one to the next, and the lines that makes.
// Nothing here draws. A canvas, an SVG, a terminal and a film each bring a pen (`trace`) and get the same figure.
//
// "worklet" lets React Native run a function on its UI thread (Reanimated); anywhere else it does nothing. There, a
// function only sees what is above it in this file, and only in its body, not in its parameters' defaults. A pen's own
// functions need the same word.
import type { Mode } from "@/components/okayed/swipe-model";

/** Under way, each with a movement of its own, all as soft as low risk. */
export type Working = "loading" | "thinking" | "checking" | "waiting" | "signing" | "working" | "paused";

/** What the figure is doing: something under way, asking at a risk, or how it was answered. */
export type Mood = Working | "low" | "medium" | "high" | "critical" | "allowed" | "always" | "denied" | "expired" | "sealed";

/** Where a line lies in some other shape: the radius, from 0 to 1, of line `share` of a weave (1 or -1) at the angle `t`. */
export type Lie = (weave: number, share: number, t: number) => number;

/** A swipe under way: which answer it's going for, and how far along it is (0 to 1). */
export interface Feel {
  mode: Mode;
  progress: number;
}

export type Rgb = [number, number, number];
export type Point = [number, number];
export type Glyph = "check" | "cross" | "forever";

const TAU = Math.PI * 2;
export const PETALS = 12;
export const THORNS = 18;
/** How fast a wave, a comb or a flow goes round, in radians a second. */
export const SWAY = 2.1;

export const mix = (a: number, b: number, t: number) => {
  "worklet";
  return a + (b - a) * t;
};
export const clamp = (v: number) => {
  "worklet";
  return Math.min(1, Math.max(0, v));
};
export const smooth = (v: number) => {
  "worklet";
  const t = clamp(v);
  return t * t * (3 - 2 * t);
};

/** Along a stroke's points, by length: 0 is its start, 1 its end. */
function along(points: Point[], u: number): Point {
  "worklet";
  const lengths = points.slice(1).map((p, i) => Math.hypot(p[0] - points[i]![0], p[1] - points[i]![1]));
  let left = u * lengths.reduce((a, b) => a + b, 0);
  for (let i = 0; i < lengths.length; i++) {
    if (left <= lengths[i]! || i === lengths.length - 1) {
      const t = clamp(left / lengths[i]!);
      return [mix(points[i]![0], points[i + 1]![0], t), mix(points[i]![1], points[i + 1]![1], t)];
    }
    left -= lengths[i]!;
  }
  return points[0]!;
}

// A check, on a circle of radius 1.
const CHECK: Point[] = [[-0.42, 0.04], [-0.124, 0.336], [0.44, -0.296]];
const ARM = 0.33;
/** How much larger than its place in the logo a mark is drawn, on its own. */
export const GLYPH = 2;

/** Where the angle `t` of a closed line lands once the line has become a check, a cross or an endless loop. */
export function glyphPoint(glyph: Glyph, t: number): Point {
  "worklet";
  const turn = (((t / TAU) % 1) + 1) % 1;
  if (glyph === "check") {
    // Out along the check and back. It starts on the left, where a circle's own left side already is.
    const from = (turn + 0.5) % 1;
    return along(CHECK, 1 - Math.abs(from * 2 - 1));
  }
  if (glyph === "cross") {
    // Out to each corner and back through the middle.
    const reach = Math.abs(Math.cos(2 * (t - Math.PI / 4))) ** 1.5;
    const quarter = Math.PI / 4 + Math.floor((turn * TAU) / (Math.PI / 2)) * (Math.PI / 2);
    return [Math.cos(quarter) * reach * ARM * Math.SQRT2, Math.sin(quarter) * reach * ARM * Math.SQRT2];
  }
  const d = 1 + Math.sin(t) ** 2;
  return [(0.56 * Math.cos(t)) / d, (0.86 * Math.sin(t) * Math.cos(t)) / d];
}

/** The finished mark's own strokes. The lines that gather into it run over each other, so only this has a clean edge. */
export function glyphStrokes(glyph: Glyph): Point[][] {
  "worklet";
  if (glyph === "check") return [CHECK];
  if (glyph === "cross") return [[[-ARM, -ARM], [ARM, ARM]], [[ARM, -ARM], [-ARM, ARM]]];
  return [Array.from({ length: 121 }, (_, k) => glyphPoint(glyph, (k / 120) * TAU))];
}

/** An end icon of your own: what the lines run into in place of okayed's check, cross or loop. Make one with `makeMark`. */
export interface EndMark {
  strokes: Point[][];
  /** How thick it's drawn; 0.2, as the check is, by default. */
  width: number;
  /** Its strokes close on themselves. */
  closed: boolean;
  /** Filled in as it lands. A stroke inside another is a hole. */
  fill: boolean;
  /** Each stroke again, in even steps for the lines to run along. */
  even: Point[][];
}

const EVEN = 240;

/** A mark from its strokes, on a circle of radius 1 with its middle at 0, 0. Keep them within 0.5 of the middle. */
export function makeMark(strokes: Point[][], { width = 0.2, closed = false, fill = false }: { width?: number; closed?: boolean; fill?: boolean } = {}): EndMark {
  "worklet";
  if (!strokes.length || strokes.some((s) => s.length < 2)) throw new Error("a mark needs a stroke, and a stroke two points");
  const whole = strokes.map((s) => (closed ? [...s, s[0]!] : s));
  return { strokes: whole, width, closed, fill, even: whole.map((s) => Array.from({ length: EVEN + 1 }, (_, k) => along(s, k / EVEN))) };
}

/** Where the angle `t` of line number `line` lands on a mark. The lines share its strokes out between them. */
export function markPoint(mark: EndMark, line: number, t: number): Point {
  "worklet";
  const turn = (((t / TAU) % 1) + 1) % 1;
  // Round a closed stroke once; out along an open one and back.
  const u = mark.closed ? turn : 1 - Math.abs(((turn + 0.5) % 1) * 2 - 1);
  return mark.even[line % mark.even.length]![Math.round(u * EVEN)]!;
}

/**
 * An app's own version of the figure. Everything is optional, and what's left out is as okayed draws it. The moods, the
 * swipe and the way lines gather and burst stay the same.
 */
export interface Pattern {
  /** Lines in each of the two weaves. */
  lines?: number;
  /** How many petals; thorns follow, three for every two. */
  petals?: number;
  /** What a petal is: a soft wave, a leaf's tip, a straight side (with 6 petals, a hexagon) or nearly nothing. */
  shape?: "petal" | "leaf" | "straight" | "round";
  /** How deep petals are, how far the lines turn against each other, and its height for its width: 1 each. */
  depth?: number;
  twist?: number;
  squash?: number;
  /** How heavy the lines are, 1 as they are, and what they're drawn with. A brush is heavier toward the edge. */
  weight?: number;
  stroke?: "line" | "dash" | "dot" | "brush";
  /** How fast it moves in each mood, 1 as it does. How fast it answers stays the same. */
  speed?: Partial<Record<Mood, number>>;
  /** End icons by mood. One for a risk shows while it asks. */
  marks?: Partial<Record<Mood, EndMark>>;
}

/** A line's radius at an angle: soft petals, or thorns as `thorn` goes to 1, with a tremble on top. */
export function lineRadius(t: number, phase: number, swell: number, thorn: number, tremble: number, clock: number, petals?: number, thorns?: number, shape: Pattern["shape"] = "petal"): number {
  "worklet";
  const count = petals ?? PETALS;
  const turn = count * t + phase;
  let petal = Math.cos(turn);
  if (shape === "leaf") petal = 1 - 2 * Math.abs(Math.sin(turn / 2));
  else if (shape === "round") petal *= 0.25;
  else if (shape === "straight") {
    // How far out a polygon's side is, from -1 in its middle to 1 at its corners.
    const side = TAU / count;
    const middle = Math.cos(side / 2);
    const a = (((turn / count) % side) + side) % side - side / 2;
    petal = (2 * middle / Math.cos(a) - 1 - middle) / (1 - middle);
  }
  const point = thorn > 0.001 ? 2 * ((1 + Math.cos((thorns ?? THORNS) * t + phase)) / 2) ** 3 - 0.6 : 0;
  const shake = tremble > 0.001 ? tremble * (Math.sin(5 * t + clock * 9) * Math.sin(3 * t - clock * 13)) : 0;
  return 1 + swell * mix(petal, point, thorn) + shake;
}

/** Which of the theme's colours it takes. */
export type FigureTone = "calm" | "danger" | "allow" | "quiet";

export interface Look {
  /** How far petals swell, how pointed they are, how much they shake, how fast the weaves turn. */
  swell: number;
  thorn: number;
  tremble: number;
  spin: number;
  size: number;
  alpha: number;
  tone: FigureTone;
  glyph?: Glyph;
  /** It breathes: how far its inner lines draw in, and how fast (radians a second). */
  breath?: number;
  pace?: number;
  /** A swell that travels round it. */
  wave?: number;
  /** Its lines comb together into one and fan out again. */
  comb?: number;
  /** Its lines set off from the middle, one after another, and fade at the edge. */
  flow?: number;
}

export const LOOKS: Record<Mood, Look> = {
  loading: { swell: 0.16, thorn: 0, tremble: 0, spin: 1.1, size: 0.9, alpha: 1, tone: "calm", breath: 0.16, pace: 2.6 },
  thinking: { swell: 0.1, thorn: 0, tremble: 0, spin: 0.24, size: 0.92, alpha: 0.95, tone: "calm", wave: 1 },
  checking: { swell: 0.09, thorn: 0, tremble: 0, spin: 0.16, size: 0.95, alpha: 0.95, tone: "calm", comb: 1 },
  waiting: { swell: 0.07, thorn: 0, tremble: 0, spin: 0.08, size: 0.96, alpha: 0.85, tone: "calm", breath: 0.42, pace: 1.3 },
  signing: { swell: 0.05, thorn: 0, tremble: 0, spin: 2.8, size: 0.74, alpha: 1, tone: "calm", breath: 0.1, pace: 5.2 },
  working: { swell: 0.075, thorn: 0, tremble: 0, spin: 0.3, size: 1, alpha: 1, tone: "calm", flow: 1 },
  paused: { swell: 0, thorn: 0, tremble: 0, spin: 0, size: 0.86, alpha: 0.6, tone: "quiet" },
  low: { swell: 0.07, thorn: 0, tremble: 0, spin: 0.1, size: 0.96, alpha: 0.8, tone: "calm" },
  medium: { swell: 0.11, thorn: 0, tremble: 0.003, spin: 0.18, size: 0.98, alpha: 0.85, tone: "calm" },
  high: { swell: 0.15, thorn: 0.8, tremble: 0.008, spin: 0.32, size: 0.98, alpha: 0.85, tone: "danger" },
  critical: { swell: 0.19, thorn: 1, tremble: 0.013, spin: 0.45, size: 1, alpha: 0.9, tone: "danger" },
  allowed: { swell: 0.1, thorn: 0, tremble: 0, spin: 0.06, size: 0.92, alpha: 1, tone: "allow", glyph: "check" },
  always: { swell: 0.1, thorn: 0, tremble: 0, spin: 0.06, size: 0.92, alpha: 1, tone: "allow", glyph: "forever" },
  denied: { swell: 0.02, thorn: 0, tremble: 0, spin: 0, size: 0.84, alpha: 0.9, tone: "quiet", glyph: "cross" },
  expired: { swell: 0.02, thorn: 0, tremble: 0, spin: 0, size: 0.8, alpha: 0.45, tone: "quiet" },
  // Its lines come to rest as something else's: a permission's seal (`into`).
  sealed: { swell: 0.08, thorn: 0, tremble: 0, spin: 0, size: 1, alpha: 0.95, tone: "calm" },
};

/** Everything about the figure at one instant. */
export interface Pose {
  mood: Mood;
  swell: number;
  thorn: number;
  tremble: number;
  spin: number;
  size: number;
  alpha: number;
  /** How far its lines have run into the answer's mark, and which mark. */
  form: number;
  glyph: Glyph;
  /** The app's own mark, in place of that one. */
  mark?: EndMark;
  /** The small kick as an answer lands. */
  pulse: number;
  /** Its mark is coming apart into lines again. */
  burst: boolean;
  rgb: Rgb;
  /** How far the weaves have turned, the time for its tremble, and how long it's been there. */
  turn: number;
  clock: number;
  born: number;
  /** Where it is in a breath, from 0 to 1, and how deep that breath is. */
  breath: number;
  depth: number;
  wave: number;
  comb: number;
  flow: number;
  /** How far on its breath and its other movements are, in radians. */
  beat: number;
  sway: number;
  /** How many petals and thorns, when it stands for one permission and so has that seal's own number. */
  petals?: number;
  thorns?: number;
  /** What its lines settle into once it's sealed, and how far they have. */
  into?: Lie;
  set: number;
}

export type Tones = Record<FigureTone, Rgb>;

/** The light theme's colours, for where there's no page to read them from. */
export const LIGHT_TONES: Tones = { calm: [53, 92, 212], danger: [208, 28, 37], allow: [0, 129, 76], quiet: [93, 99, 111] };
/** The dark theme's. */
export const DARK_TONES: Tones = { calm: [105, 147, 250], danger: [250, 104, 101], allow: [69, 191, 130], quiet: [153, 159, 169] };

/** A mood at rest, with nothing before it: for a still picture, or to start from. */
export function poseOf(mood: Mood, tones?: Tones, pattern?: Pattern): Pose {
  "worklet";
  const look = LOOKS[mood];
  const mark = pattern?.marks?.[mood];
  return { ...(mark ? { mark } : {}), mood, swell: look.swell, thorn: look.thorn, tremble: look.tremble, spin: look.spin, size: look.size, alpha: look.alpha, form: look.glyph || mark ? 1 : 0, glyph: look.glyph ?? "check", pulse: 0, burst: false, rgb: [...(tones ?? LIGHT_TONES)[look.tone]], turn: 0, clock: 0, born: 9, breath: 0, depth: look.breath ?? 0, wave: look.wave ?? 0, comb: look.comb ?? 0, flow: look.flow ?? 0, beat: 0, sway: 0, set: mood === "sealed" ? 1 : 0 };
}

/** A pose from which it arrives: smaller, unseen and about to draw itself. */
export function arriving(mood: Mood, tones: Tones, { plain, ink, pattern }: { plain?: boolean; ink?: Rgb; pattern?: Pattern } = {}): Pose {
  "worklet";
  const at = poseOf(mood, tones, pattern);
  return { ...at, size: at.size * 0.7, alpha: 0, form: plain ? 0 : at.form, rgb: [...(ink ?? at.rgb)], born: 0 };
}

export interface Moving {
  mood: Mood;
  from?: Mood;
  feel?: Feel | null;
  busy?: boolean;
  plain?: boolean;
  ink?: Rgb;
  tones: Tones;
  pattern?: Pattern;
}

/** Moves a pose on by `dt` seconds, toward its mood and whatever a swipe is doing. `jump` goes there at once. */
export function advance(at: Pose, p: Moving, dt: number, jump = false): void {
  "worklet";
  // One that starts from another mood shows it for a moment first.
  const target = p.from && at.born < 0.22 && !jump ? p.from : p.mood;
  if (target !== at.mood) {
    at.mood = target;
    // A finished mark that's on its way to something else bursts back into its lines first.
    const next = p.pattern?.marks?.[target];
    at.burst = at.form > 0.3 && (next || at.mark ? next !== at.mark : LOOKS[target].glyph !== at.glyph);
    if (LOOKS[target].glyph || next || at.burst) at.pulse = at.burst ? 2.6 : 1;
  }
  at.born += dt;
  const mood = at.mood;
  const look = LOOKS[mood];
  const near = (from: number, to: number, rate: number) => (jump ? to : mix(from, to, 1 - Math.exp(-rate * dt)));
  const asking = mood === "low" || mood === "medium" || mood === "high" || mood === "critical";
  const feel = asking ? p.feel : null;
  const go = feel ? smooth(feel.progress) : 0;
  const yes = feel && feel.mode !== "deny" ? go : 0;
  const no = feel && feel.mode === "deny" ? go : 0;
  const hold = feel && feel.mode === "deny" ? 0.35 : 0;

  at.swell = near(at.swell, at.burst ? 0.2 : look.swell * (1 - 0.45 * yes - 0.8 * no), 9);
  at.thorn = near(at.thorn, look.thorn * (1 - yes) * (1 - no), 9);
  at.tremble = near(at.tremble, look.tremble * (1 - yes) * (1 - no), 9);
  at.spin = near(at.spin, look.spin * (1 - no) + yes * 0.9 + (p.busy ? 1.6 : 0), 5);
  // A ground that's been answered draws in and goes, as the mark it becomes arrives.
  const gone = !!p.plain && (!!look.glyph || mood === "expired");
  at.size = near(at.size, look.size * (1 - 0.18 * no + 0.03 * yes) * (gone ? 0.55 : 1), gone ? 2.6 : 7);
  at.alpha = near(at.alpha, gone ? 0 : look.alpha, gone ? 3.2 : 5);
  at.pulse = near(at.pulse, 0, 3.4);

  const mark = p.pattern?.marks?.[mood];
  const answered = (!!look.glyph || !!mark) && !p.plain;
  // Answered, it runs to its shape in half a second, faster as it closes; a swipe only pulls at it.
  const goal = answered ? 1 : p.plain ? 0 : yes * yes * 0.3;
  if (jump) at.burst = false;
  if (at.burst) {
    // Out fast, slowing as the lines find their places.
    at.form = Math.max(0, at.form - dt * (0.7 + 3.4 * at.form));
    if (at.form < 0.02) at.burst = false;
  } else {
    if (answered) {
      at.glyph = look.glyph ?? at.glyph;
      at.mark = mark;
    } else if (yes > 0 && at.form < 0.2) {
      at.glyph = feel!.mode === "always" ? "forever" : "check";
      at.mark = p.pattern?.marks?.[feel!.mode === "always" ? "always" : "allowed"];
    }
    at.form = jump ? goal : answered ? Math.min(1, at.form + dt * (0.9 + 2.6 * at.form)) : near(at.form, goal, 10);
  }

  // Out of its lines, not out of a mark: they settle once the mark has come apart.
  const settles = mood === "sealed" && !at.burst;
  at.set = jump ? (settles ? 1 : 0) : settles ? Math.min(1, at.set + dt * 1.7) : Math.max(0, at.set - dt * 4);

  const tone = p.ink ?? p.tones[look.tone];
  const pull = Math.max(yes, no, hold);
  const toward = p.ink ?? p.tones[yes > 0 ? "allow" : "quiet"];
  for (let i = 0; i < 3; i++) at.rgb[i] = near(at.rgb[i]!, mix(tone[i]!, toward[i]!, Math.min(1, pull * 1.6)), 8);

  const run = dt * (p.pattern?.speed?.[mood] ?? 1);
  at.turn += at.spin * run;
  at.clock += run;
  at.depth = near(at.depth, look.breath ?? 0, 6);
  at.wave = near(at.wave, look.wave ?? 0, 5);
  at.comb = near(at.comb, look.comb ?? 0, 5);
  at.flow = near(at.flow, look.flow ?? 0, 5);
  at.beat += (look.pace ?? 0) * run;
  at.sway += SWAY * run;
  at.breath = 0.5 + 0.5 * Math.sin(at.beat);
}

/** What draws: one call to `begin` and one to `end` for each line, with its points between. */
export interface Pen {
  /** `dash` is on and off, as a canvas takes it: only from a pattern with dashes or dots. A pen may ignore it. */
  begin(alpha: number, width: number, dash?: number[]): void;
  /** `lift` goes there without drawing: the start of a line, or of a cross's second stroke. */
  to(x: number, y: number, lift: boolean): void;
  /** `fill` for a mark that's filled in, by the even-odd rule: a stroke inside another is a hole. */
  end(fill?: boolean): void;
}

export interface TraceOptions {
  /** Its centre and radius. */
  x: number;
  y: number;
  r: number;
  /** Lines in each of the two weaves. */
  lines?: number;
  /** Points in each line; by default, enough for its size. */
  points?: number;
  fade?: number;
  /** Leave the answer to a mark elsewhere. */
  plain?: boolean;
  /** Without drawing itself in. */
  whole?: boolean;
  /** Give the pen every line, the ones that can't be seen too, so each keeps its number from one frame to the next. */
  every?: boolean;
  pattern?: Pattern;
}

/** Draws a pose with a pen: its two weaves, then the answer's mark as they arrive in it. */
export function trace(at: Pose, o: TraceOptions, pen: Pen): void {
  "worklet";
  const own = o.pattern;
  const n = o.lines ?? own?.lines ?? 14;
  const petals = at.petals ?? own?.petals;
  const thorns = at.thorns ?? (own?.petals ? Math.round(own.petals * 1.5) : undefined);
  const { depth = 1, twist = 1, squash = 1, weight = 1, stroke: kind = "line" } = own ?? {};
  const points = o.points ?? (o.r > 160 ? 540 : o.r > 90 ? 360 : 192);
  const fade = o.fade ?? 1;
  const r = o.r * at.size * (1 + at.pulse * 0.1);
  // At a small size, fewer lines keep the weave open.
  const crowd = smooth((o.r - 34) / 60);
  // Nearly all apart most of the time, and as one for a moment.
  const combed = 1 - at.comb * (0.5 + 0.5 * Math.cos(at.sway)) ** 2;
  const set = at.into ? smooth(at.set) : 0;
  for (const weave of [1, -1]) {
    for (let i = 0; i < n; i++) {
      const spare = i % 3 !== 0;
      const share = i / n;
      const on = (share + at.sway / TAU) % 1;
      const base = mix(mix(0.62, 1, share) * (1 - at.breath * at.depth * (1 - share)), mix(0.4, 1.06, on), at.flow) * r;
      const fades = mix(1, Math.sin(Math.PI * on) ** 0.7, at.flow);
      const phase = weave * share * Math.PI * combed * twist;
      // Settling, it turns the last bit of the way to where the other shape stands.
      const spun = weave * at.turn * 0.5 * (1 - set);
      // One weave becomes the answer, line after line; the other goes.
      const f = weave > 0 ? clamp(at.form * 1.5 - share * 0.5) ** 1.5 : 0;
      const swell = weave < 0 ? mix(at.swell, 0.1, at.form) : at.swell;
      // Drawn in as it arrives, and quicker when it's small.
      const age = o.r < 40 ? at.born * 4 : at.born;
      const reveal = age < 1.3 && !o.whole ? smooth((age * 1.5 - share * 0.6) / 0.9) : 1;
      const ringed = weave < 0 && !o.plain ? 1 - smooth(at.form * 1.3) : 1;
      const alpha = clamp(at.alpha * fade * ringed * fades * (spare && f < 0.5 ? mix(0.12, 1, crowd) : 1) * mix(0.62, 1, f) * (1 - smooth((f - 0.7) / 0.3)));
      if (!o.every && (alpha < 0.01 || reveal <= 0)) continue;
      const width = (o.r > 90 ? 0.7 : 0.9) * weight * (kind === "brush" ? mix(0.4, 2.6, share) : kind === "dot" ? 1.7 : 1);
      // The lines are whole again by the time they land.
      if (f > 0.35 || kind === "line" || kind === "brush") pen.begin(alpha, width);
      else pen.begin(alpha, width, kind === "dot" ? [0.01, width * 2.2] : [width * 3.2, width * 2.8]);
      const last = Math.round(points * reveal);
      for (let k = 0; k <= last; k++) {
        const t = (k / points) * TAU;
        // The wave lifts the petals on one side and lets them lie on the other.
        const lift = at.wave > 0.001 ? 1 + at.wave * 1.15 * Math.cos(t - weave * at.sway) : 1;
        let rad = base * lineRadius(t, phase, swell * lift * depth, at.thorn, at.tremble, at.clock, petals, thorns, own?.shape);
        if (set > 0) rad = mix(rad, r * at.into!(weave, i / Math.max(1, n - 1), t), set);
        const a = t + spun * (1 - f);
        let x = rad * Math.cos(a);
        let y = rad * Math.sin(a) * mix(squash, 1, set);
        if (f > 0) {
          const [gx, gy] = at.mark ? markPoint(at.mark, i, t) : glyphPoint(at.glyph, t);
          x = mix(x, gx * r * GLYPH, f);
          y = mix(y, gy * r * GLYPH, f);
        }
        pen.to(o.x + x, o.y + y, k === 0);
      }
      pen.end();
    }
  }
  // The mark itself, as the lines arrive: it fills out to its full weight, and is all that's left.
  const solid = o.plain ? 0 : clamp((at.form - 0.5) / 0.5);
  if (solid <= 0 && !o.every) return;
  pen.begin(clamp(at.alpha * 1.2) * fade * smooth(solid * 2), r * GLYPH * (at.mark?.width ?? 0.2) * solid ** 1.5);
  for (const stroke of at.mark?.strokes ?? glyphStrokes(at.glyph)) stroke.forEach(([x, y], k) => pen.to(o.x + x * r * GLYPH, o.y + y * r * GLYPH, k === 0));
  // Filled only once its outline is nearly there.
  if (at.mark?.fill && solid > 0.8) pen.end(true);
  else pen.end();
}
