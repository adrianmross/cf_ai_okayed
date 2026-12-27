import { advance, DARK_TONES, LIGHT_TONES, LOOKS, mix, poseOf, type FigureTone, type Mood, type Pose, type Tones } from "@okayed/design/figure";

/** Between the two themes' colours, to read on light and on dark, for a file that can't follow the theme. */
export const BOTH_TONES = Object.fromEntries((Object.keys(LIGHT_TONES) as FigureTone[]).map((k) => [k, LIGHT_TONES[k].map((v, i) => mix(v, DARK_TONES[k][i]!, 0.35))])) as Tones;

/** Moods that go round for as long as they're needed. */
export const LOOPS = ["loading", "low", "medium", "high", "critical"] as const satisfies Mood[];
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

/** One in-and-out while it loads, in seconds. */
export const BREATH = (Math.PI * 2) / 2.6;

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
