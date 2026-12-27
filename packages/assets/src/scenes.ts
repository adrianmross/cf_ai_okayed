import { advance, DARK_TONES, LIGHT_TONES, LOOKS, mix, PETALS, poseOf, SWAY, type FigureTone, type Mood, type Pose, type Tones } from "@okayed/design/figure";

/** Between the two themes' colours, to read on light and on dark, for a file that can't follow the theme. */
export const BOTH_TONES = Object.fromEntries((Object.keys(LIGHT_TONES) as FigureTone[]).map((k) => [k, LIGHT_TONES[k].map((v, i) => mix(v, DARK_TONES[k][i]!, 0.35))])) as Tones;

/** Moods that go round for as long as they're needed. */
export const LOOPS = ["loading", "thinking", "checking", "waiting", "signing", "working", "low", "medium", "high", "critical"] as const satisfies Mood[];
export type Loop = (typeof LOOPS)[number];

/** An answer arriving: what it was asking as, and what it became. */
export const ANSWERS = [
  { name: "loading-to-allowed", from: "loading", to: "allowed" },
  { name: "low-to-allowed", from: "low", to: "allowed" },
  { name: "low-to-always", from: "low", to: "always" },
  { name: "high-to-allowed", from: "high", to: "allowed" },
  { name: "high-to-denied", from: "high", to: "denied" },
] as const satisfies { name: string; from: Mood; to: Mood }[];
export type Answer = (typeof ANSWERS)[number];

/** How far round brings a loop back onto itself. Thorns and petals only meet every sixth of a turn. */
export const repeat = (mood: Loop) => (LOOKS[mood].thorn > 0 ? 60 : 30);

/** How long a loop takes to go round, at the mood's own speed. */
export const period = (mood: Loop) => (repeat(mood) * Math.PI) / 180 / (LOOKS[mood].spin * 0.5);

/** What else a loop does while it turns, and how long one round of it takes, in seconds. */
export function movement(mood: Loop): { kind: "breath" | "wave" | "comb" | "flow"; seconds: number } | undefined {
  const { breath, pace, wave, comb, flow } = LOOKS[mood];
  if (breath && pace) return { kind: "breath", seconds: (Math.PI * 2) / pace };
  const kind = wave ? "wave" : comb ? "comb" : flow ? "flow" : undefined;
  return kind && { kind, seconds: (Math.PI * 2) / SWAY };
}

export interface Shift { scale: number; turn: number; alpha: number }

/**
 * One line of the first weave during its loop's movement, `u` from 0 to 1, against how it's drawn at rest: how much
 * larger, how far turned (degrees) and how clear. A wave changes a line's shape instead, so it has its own poses.
 */
export function shiftOf(mood: Loop, share: number, u: number): Shift {
  const look = LOOKS[mood];
  const kind = movement(mood)?.kind;
  const beat = 0.5 - 0.5 * Math.cos(u * Math.PI * 2);
  if (kind === "breath") return { scale: 1 - look.breath! * (1 - share) * beat, turn: 0, alpha: 1 };
  // A petal's phase is the same as turning it, so combing the lines together is turning each back by its own.
  if (kind === "comb") return { scale: 1, turn: (share * 180 * (1 - beat) ** 2) / PETALS, alpha: 1 };
  if (kind === "flow") {
    const on = (share + u) % 1;
    return { scale: mix(0.4, 1.06, on) / mix(0.62, 1, share), turn: 0, alpha: Math.sin(Math.PI * on) ** 0.7 };
  }
  return { scale: 1, turn: 0, alpha: 1 };
}

/** The pose a loop's lines are drawn in, `u` of the way through its movement if that changes their shape. */
export function loopPose(mood: Loop, u = 0, tones?: Tones): Pose {
  const wave = movement(mood)?.kind === "wave";
  return { ...poseOf(mood, tones), depth: 0, comb: 0, flow: 0, wave: wave ? LOOKS[mood].wave! : 0, sway: wave ? u * Math.PI * 2 : 0 };
}

export const HOLD = 0.35;
/** From asking to a finished mark, with a moment of asking first. */
export const ANSWER_SECONDS = 1.35;

/** An answer arriving, as poses at the given times. It's played at 120 steps a second, whatever is asked for. */
export function answerPoses({ from, to }: Pick<Answer, "from" | "to">, times: number[], tones: Tones): Pose[] {
  // It's the answer's mark from the first frame, unseen, so the mark has the same points all the way.
  const at = { ...poseOf(from, tones), glyph: poseOf(to).glyph };
  const out: Pose[] = [];
  const dt = 1 / 120;
  let t = 0;
  for (const until of times) {
    while (t < until - 1e-6) {
      advance(at, { mood: t < HOLD ? from : to, tones }, dt);
      t += dt;
    }
    out.push({ ...at, rgb: [...at.rgb] });
  }
  return out;
}
