/**
 * The rules of swipe to decide (`swipe-decide.tsx`), pure so they can be tested and reused by any renderer. All
 * coordinates are the control's own: its top left is 0, 0.
 *
 * - Pressed anywhere on the track, the knob comes to the finger and stays under it. Let go: on a card with Always, a
 *   swipe decides past `COMMIT_AT` of the travel; every other swipe is full length, the knob within `END_SLOP` of the
 *   far end. Either way the finger must have swiped `MIN_SWIPE` toward it, so a press near the end is never an answer.
 *   Short of that, the knob goes home and nothing is done.
 * - A tap is never an answer. A tap on Deny arms the left swipe; another tap, or `ARMED_MS` with nothing done, goes
 *   back to Allow.
 * - A hold (Always or Deny, held `HOLD_MS`) is one motion. Its spans pop up as chips between the pills and the track;
 *   a chip is picked only once the finger rests on it `DWELL_MS`, never by passing over it, and the pick stays until
 *   another is rested on. Then the finger goes on up into the track, anywhere, takes the knob, and swipes: right for Always
 *   (which needs a span), left for Deny (where a span is optional: none denies once, one blocks requests
 *   like this for that long). Lifted anywhere short of that: nothing is done.
 * - A hold needn't be waited for: a press that sets off at once is one already (`pressTurns`), and from Deny straight to
 *   the left it's the swipe itself. Allow and Always gain no shorter way from this.
 *
 * "worklet" lets React Native run a function on its UI thread (Reanimated); anywhere else it does nothing. There, a
 * function only sees what is above it in this file.
 */

export type Rect = { x: number; y: number; w: number; h: number };
/** What the track answers: Allow, Always for a span, or the other answer (Deny, Not now). */
export type Mode = "allow" | "always" | "deny";

export const KNOB = 44;
export const PAD = 4;
/** How long Always or Deny is held before its chips show and the finger may slide. */
export const HOLD_MS = 250;
/** Past this share of the knob's travel, a swipe on a card with Always decides. */
export const COMMIT_AT = 0.85;
/** How near the far end the knob must come for a full-length swipe. */
export const END_SLOP = 12;
/** The least a finger must swipe toward an answer to give it, wherever on the track it started. */
export const MIN_SWIPE = 48;
/** How long a tapped Deny stays armed with nothing done. */
export const ARMED_MS = 6000;
/** How long the finger rests on a chip before it is picked. */
export const DWELL_MS = 180;
/** How far a finger may drift and still be resting. */
export const REST_SLOP = 8;
/** How far above the track a sliding finger still counts as on it. */
const OVERSHOOT = 40;
/** A span's chip, and the gap between two. */
export const CHIP_W = 48;
export const CHIP_H = 34;
export const CHIP_GAP = 6;
/** How far outside the track a finger still counts as on it. */
const SLOP = 8;

export function inside(r: Rect, x: number, y: number, slop = 0): boolean {
  "worklet";
  return x >= r.x - slop && x <= r.x + r.w + slop && y >= r.y - slop && y <= r.y + r.h + slop;
}

/** How far the knob can travel in a track `w` wide. */
export function knobMax(w: number): number {
  "worklet";
  return Math.max(0, w - KNOB - PAD * 2);
}

/** Where the knob sits with the finger at `x`: centred under it, inside the track. */
export function knobAt(track: Rect, x: number): number {
  "worklet";
  return Math.max(0, Math.min(knobMax(track.w), x - track.x - PAD - KNOB / 2));
}

export function commits(knob: number, max: number): boolean {
  "worklet";
  return max > 0 && knob >= max * COMMIT_AT;
}

/** Where a swipe counts from: the point furthest back it has been, so going back and swiping again counts in full. */
export function swipeFrom(from: number, knob: number, left: boolean): number {
  "worklet";
  return left ? Math.max(from, knob) : Math.min(from, knob);
}

/**
 * The knob let go at `knob`, having swiped `from` there (`swipeFrom`), with its home at `home` (0, or `max` for a left
 * swipe): whether that decides, and where the knob goes. `full`: only the far end decides; otherwise past `COMMIT_AT`.
 * Short of it, or swiped less than `MIN_SWIPE`: home, nothing done.
 */
export function letGo(knob: number, max: number, home: number, full: boolean, from = home): { done: boolean; to: number } {
  "worklet";
  const left = home > 0;
  const reach = left ? max - knob : knob;
  const done = max > 0 && Math.abs(knob - from) >= MIN_SWIPE && (full ? reach >= max - END_SLOP : commits(reach, max));
  return { done, to: done ? (left ? 0 : max) : home };
}

/** A tap on Deny: arms the left swipe or, armed, goes back to Allow. Never an answer. */
export function tapBack(mode: Mode): Mode {
  "worklet";
  return mode === "deny" ? "allow" : "deny";
}

/** How far a press moves before it's going somewhere, and no longer a tap. */
export const PRESS_SLOP = 8;

/**
 * A press on a pill that has moved by `dx`, `dy` before its hold was due. "rest": still a tap or a hold to come. "hold":
 * the hold, begun early. "swipe": Deny, already swiping left. "away": neither yet, but it may still turn.
 */
export function pressTurns(kind: "always" | "deny", dx: number, dy: number): "rest" | "hold" | "swipe" | "away" {
  "worklet";
  if (Math.hypot(dx, dy) <= PRESS_SLOP) return "rest";
  const sideways = Math.abs(dx) >= Math.abs(dy);
  if (kind === "deny" && sideways && dx < 0) return "swipe";
  if (!sideways && dy < 0) return "hold";
  return kind === "always" && sideways ? "hold" : "away";
}

/** A row of `n` chips centred on `cx`, `cy` (over the pill that was held), kept inside the track's width. */
export function chipsOf(track: Rect, n: number, cx: number, cy: number): Rect[] {
  "worklet";
  const w = n * CHIP_W + Math.max(0, n - 1) * CHIP_GAP;
  const x0 = Math.max(track.x, Math.min(track.x + track.w - w, cx - w / 2));
  return Array.from({ length: n }, (_, i) => ({ x: x0 + i * (CHIP_W + CHIP_GAP), y: cy - CHIP_H / 2, w: CHIP_W, h: CHIP_H }));
}

/** Which chip is under the finger, or -1. */
export function chipAt(chips: Rect[], x: number, y: number): number {
  "worklet";
  // Sideways slop of half the gap, so a finger crossing between two never drops off; none up or down, so a finger
  // resting on the pill under them is on none.
  const s = CHIP_GAP / 2;
  return chips.findIndex((b) => x >= b.x - s && x <= b.x + b.w + s && y >= b.y && y <= b.y + b.h);
}

/** The finger has slid up onto the track, or a little past it: anywhere along it, where it takes the knob. */
export function grabs(track: Rect, x: number, y: number): boolean {
  "worklet";
  return inside({ ...track, y: track.y - OVERSHOOT, h: track.h + OVERSHOOT }, x, y, SLOP);
}

/**
 * A hold under way: which, the span picked (-1: none yet), the chip under the finger, since when (ms) and where it has
 * rested there, whether the finger has the knob, where the knob is, and where its swipe counts from.
 */
export type Hold = { kind: "always" | "deny"; picked: number; over: number; since: number; at: readonly [number, number]; grabbed: boolean; knob: number; from: number };

export function holdStart(kind: Hold["kind"], spans: number): Hold {
  "worklet";
  // Always with one span has nothing to choose: it's picked. Deny needs no span at all.
  return { kind, picked: kind === "always" && spans === 1 ? 0 : -1, over: -1, since: 0, at: [0, 0], grabbed: false, knob: 0, from: 0 };
}

/** Where the knob waits as a hold starts: home for Always, the track's end for Deny. */
export function holdHome(kind: Hold["kind"], max: number): number {
  "worklet";
  return kind === "deny" ? max : 0;
}

/** The finger takes the knob where it is, without going up into the track: a swipe left straight from Deny. */
export function holdGrab(h: Hold, x: number, track: Rect): Hold {
  "worklet";
  const knob = knobAt(track, x);
  return { ...h, grabbed: true, knob, from: knob };
}

/** Time `t` (ms) passing with the finger where it was: the chip under it is picked once it has rested there. */
export function holdDwell(h: Hold, t: number): Hold {
  "worklet";
  if (h.grabbed || h.over < 0 || h.over === h.picked || t - h.since < DWELL_MS) return h;
  return { ...h, picked: h.over };
}

/** The finger moved to `x`, `y` at time `t` (ms) during a hold. */
export function holdMove(h: Hold, x: number, y: number, track: Rect, chips: Rect[], t: number): Hold {
  "worklet";
  const deny = h.kind === "deny";
  const knob = knobAt(track, x);
  if (h.grabbed) return { ...h, knob, from: swipeFrom(h.from, knob, deny) };
  const over = chipAt(chips, x, y);
  // A finger on its way across a chip, however slowly, isn't resting on it.
  const resting = over === h.over && Math.hypot(x - h.at[0], y - h.at[1]) <= REST_SLOP;
  const next = resting ? holdDwell(h, t) : { ...h, over, since: t, at: [x, y] as const };
  // Off the chips and up into the track (with a span picked, for Always): the finger takes the knob.
  if (over < 0 && (deny || next.picked >= 0) && grabs(track, x, y)) return { ...next, grabbed: true, knob, from: knob };
  return { ...next, knob: holdHome(h.kind, knobMax(track.w)) };
}

/** The finger lifted: whether the hold decides. Anything short of a swipe with the knob is a change of mind. */
export function holdCommits(h: Hold, max: number): boolean {
  "worklet";
  if (!h.grabbed || (h.kind === "always" && h.picked < 0)) return false;
  return letGo(h.knob, max, holdHome(h.kind, max), false, h.from).done;
}
