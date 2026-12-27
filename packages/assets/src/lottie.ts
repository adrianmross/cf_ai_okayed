import { LOOKS, type Point, type Rgb, type Tones } from "@okayed/design/figure";
import { handles, strokesOf } from "./path.ts";
import { ANSWER_SECONDS, answerPoses, BOTH_TONES, loopPose, movement, period, repeat, shiftOf, type Answer, type Loop } from "./scenes.ts";

// Lottie plays the same file in iOS, Android, React Native, Flutter and the web. Its JSON has short names: `ks` holds
// values, `a: 1` says they move, and each entry of `k` is a time `t` and a value `s`.

const FPS = 60;
const SIZE = 240;
const SPOT = { x: 0, y: 0, r: SIZE / 2.76 };
const round = (v: number) => Math.round(v * 10) / 10;
const colour = (c: Rgb) => [...c.map((v) => Math.round((v / 255) * 1000) / 1000), 1];

type Json = Record<string, unknown>;

/** A value that moves in straight steps between the given times, in frames. Unmoving, it's just the value. */
function moving(times: number[], values: number[][]): Json {
  if (values.every((v) => v.join() === values[0]!.join())) return { a: 0, k: values[0]!.length === 1 ? values[0]![0] : values[0] };
  const ease = { i: { x: [1], y: [1] }, o: { x: [0], y: [0] } };
  return { a: 1, k: times.map((t, i) => ({ t: round(t), s: values[i], ...(i < times.length - 1 ? ease : {}) })) };
}

const flat = (p: Point[]) => p.map(([x, y]) => [round(x), round(y)]);
/** A closed line as a smooth shape. */
function smoothShape(points: Point[]): Json {
  const { v, i, o } = handles(points);
  return { c: true, v: flat(v), i: flat(i), o: flat(o) };
}
/** Straight from point to point. */
function plainShape(points: Point[], closed: boolean): Json {
  const v = closed ? points.slice(0, -1) : points;
  const none = v.map(() => [0, 0]);
  return { c: closed, v: flat(v), i: none, o: none };
}

const still = (k: number | number[]): Json => ({ a: 0, k });
const place = (r: Json = still(0), s: Json = still([100, 100])): Json => ({ ty: "tr", p: still([0, 0]), a: still([0, 0]), s, r, o: still(100) });
const stroke = (c: Json, w: Json, o: Json): Json => ({ ty: "st", c, o, w, lc: 2, lj: 2 });

function file(name: string, frames: number, layers: Json[][]): string {
  return `${JSON.stringify({
    v: "5.9.0", fr: FPS, ip: 0, op: frames, w: SIZE, h: SIZE, nm: name, ddd: 0, assets: [],
    layers: layers.map((shapes, i) => ({ ddd: 0, ind: i + 1, ty: 4, nm: `${name} ${i + 1}`, sr: 1, ao: 0, bm: 0, st: 0, ip: 0, op: frames, ks: { o: still(100), r: still(0), p: still([SIZE / 2, SIZE / 2, 0]), a: still([0, 0, 0]), s: still([100, 100, 100]) }, shapes })),
  })}\n`;
}

/** A mood that goes round without a seam. */
export function loopLottie(mood: Loop, tones: Tones = BOTH_TONES, lines = 12): string {
  const look = LOOKS[mood];
  const move = movement(mood);
  // Two things to bring round together: it plays the movement as often as it takes to fit at least one turn.
  const rounds = move ? Math.max(1, Math.round((period(mood) * Math.max(1, Math.round(5.2 / period(mood)))) / move.seconds)) : 1;
  const seconds = move ? move.seconds * rounds : period(mood);
  const turns = Math.max(1, Math.round(seconds / period(mood)));
  const frames = Math.round(seconds * FPS);
  const points = look.thorn ? 216 : 96;
  const all = strokesOf(loopPose(mood), { ...SPOT, lines, points });
  const count = (move?.kind === "wave" ? 8 : 12) * rounds;
  const beats = Array.from({ length: count + 1 }, (_, k) => k / count);
  const times = beats.map((b) => b * frames);
  const waves = move?.kind === "wave" ? beats.map((b) => strokesOf(loopPose(mood, (b * rounds) % 1), { ...SPOT, lines, points: 72 })) : [];
  const weave = (from: number, way: number): Json[] => [
    {
      ty: "gr", nm: "weave", it: [
        ...all.slice(from, from + lines).map((s, i): Json => {
          const shifts = beats.map((b) => shiftOf(mood, i / lines, (b * rounds) % 1));
          const line = place(moving(times, shifts.map((v) => [round(way * v.turn)])), moving(times, shifts.map((v) => [round(v.scale * 100), round(v.scale * 100)])));
          return {
            ty: "gr", nm: "line", it: [
              { ty: "sh", ks: waves.length ? shapes(times, waves.map((w) => plainShape(w[from + i]!.runs[0]!, true))) : { a: 0, k: smoothShape(s.runs[0]!) } },
              { ...line, o: moving(times, shifts.map((v) => [round(v.alpha * 100)])) },
            ],
          };
        }),
        stroke(still(colour(tones[look.tone])), still(0.9), still(look.alpha * 100)),
        place(moving([0, frames], [[0], [way * turns * repeat(mood)]])),
      ],
    },
  ];
  return file(`okayed ${mood}`, frames, [weave(0, 1), weave(lines, -1)]);
}

/** A shape that changes in straight steps. */
const shapes = (times: number[], all: Json[]): Json => ({ a: 1, k: all.map((s, i) => ({ t: round(times[i]!), s: [s], ...(i < all.length - 1 ? { i: { x: 1, y: 1 }, o: { x: 0, y: 0 } } : {}) })) });

/** An answer arriving. It plays once and ends on the finished mark. */
export function answerLottie(answer: Answer, tones: Tones = BOTH_TONES, lines = 9): string {
  const STEPS = 17;
  const seconds = Array.from({ length: STEPS }, (_, k) => (k / (STEPS - 1)) * ANSWER_SECONDS);
  const times = seconds.map((t) => t * FPS);
  const poses = answerPoses(answer, seconds, tones);
  const drawn = poses.map((p) => strokesOf(p, { ...SPOT, lines, points: LOOKS[answer.from].thorn ? 108 : 72, every: true }));
  const tint = moving(times, poses.map((p) => colour(p.rgb)));
  const shapes = drawn[0]!.flatMap((_, i): Json[] => {
    const line = drawn.map((d) => d[i]!);
    const mark = i === lines * 2;
    // A line is only spelled out while it can be seen.
    const until = Math.max(1, ...line.flatMap((s, k) => (s.alpha > 0.005 ? [k] : [])));
    const from = mark ? Math.max(0, line.findIndex((s) => s.alpha > 0.005) - 1) : 0;
    const ease = { i: { x: 1, y: 1 }, o: { x: 0, y: 0 } };
    const look = () => stroke(tint, moving(times, line.map((s) => [Math.round(s.width * 100) / 100])), moving(times, line.map((s) => [round(s.alpha * 100)])));
    return line[0]!.runs.map((run, r): Json => {
      const closed = !mark && run.length > 60;
      const keys = line.slice(from, until + 1).map((s, k, all) => ({ t: round(times[from + k]!), s: [plainShape(s.runs[r]!, closed)], ...(k < all.length - 1 ? ease : {}) }));
      return { ty: "gr", nm: mark ? "mark" : "line", it: [{ ty: "sh", ks: { a: 1, k: keys } }, look(), place()] };
    });
  });
  return file(`okayed ${answer.name}`, Math.round(ANSWER_SECONDS * FPS) + 30, [shapes]);
}
