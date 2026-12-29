import { Gather } from "./fountain.ts";
import { readFrame } from "./frame.ts";
import { INNER, layoutOf, OUTER } from "./layout.ts";
import { placed, reachOf, readWeave, type Picture, type ReadOptions, type Reading } from "./read.ts";

// A camera's pictures, one after another, until a message is whole. A still seal is done in one good picture. A
// moving seal gives a piece at a time, in whatever order the camera catches them. A seal that was found in one
// picture is followed into the next instead of being looked for again, read or not; and a still seal that no one
// picture shows well enough is read from several added together.
//
// A camera's picture is far larger than finding a seal needs, and a seal is a small part of it. So the scanner says
// what it wants to be shown next (`view`): the whole picture made small until a seal is found, then only the part the
// seal is in, as sharp as the camera has it. Reading costs the same then whatever the camera's size.

/** Part of a camera's picture, and how many times smaller it's drawn. */
export interface View {
  /** The part's corner and size, in the camera's pixels. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** 1 or more: the picture given to `see` is `w / by` across. */
  by: number;
}

export interface Seen {
  /**
   * What this picture was read as, if a seal was in it, placed in the camera's whole picture. It has a `frame` when
   * its lines were read. While a moving seal changes from one weave to the next, it's where the seal was last read.
   */
  reading?: Reading;
  /** How much of the message is in, from 0 to 1. */
  progress: number;
  /** The message, once every piece is in. It stays until `reset`. */
  message?: Uint8Array;
  /** What would help when nothing was read: the seal nearer the camera, all of it in the picture, a steadier hand, or more light. */
  hint?: "closer" | "centre" | "steady" | "light";
}

/** A seal that's lost for this many pictures is looked for afresh. */
const LOST = 4;
/** Pictures added together are started over after this many: by then the first are of something else. */
const ADDED = 12;
/** The whole picture is looked through no larger than this on its longer side. Finding a seal needs little detail. */
const WHOLE = 720;
/** A part of the picture is read no larger than this on a side, and no finer than this many pixels to a line's gap. */
const PART = 1024;
const GAP = 8;
/** A seal that reaches less than this share of the picture's shorter side is too far off to promise anything. */
const FAR = 0.14;
/** A picture with nothing like a seal in it, whose brightness averages under this out of 255, is too dark to tell. */
const DARK = 25;
/**
 * For a camera that can zoom. A seal that reaches less than `SMALL` of the picture's shorter side is worth bringing
 * nearer, to `FILLS`; one that reaches more than `SPILLS` has its outer lines at the picture's edge or past it.
 */
const SMALL = 0.3;
const FILLS = 0.38;
const SPILLS = 0.48;
/** No more of a change than this at once: a seal that's small in the picture is only roughly measured. */
const STEP = 2.5;
/** Room left round a seal when it's brought nearer, as a share of its reach. */
const ROUND = 1.15;

/** All of a camera's picture, small enough to find a seal in quickly: what a scanner asks for until it has found one. */
export function wholeView(width: number, height: number): View {
  return { x: 0, y: 0, w: width, h: height, by: Math.max(1, Math.max(width, height) / WHOLE) };
}

/**
 * How much a camera's own zoom should change for a seal it found and couldn't read: over 1 to bring a small one
 * nearer, under 1 for one that spills past the picture, and 1 to leave it be. Zoom grows a picture about its middle,
 * so a seal off to one side can only come so near before it leaves the picture.
 */
export function zoomFor(reading: Reading, width: number, height: number): number {
  const r = reachOf(reading.pose);
  const side = Math.min(width, height);
  if (r > SPILLS * side) return Math.max(1 / STEP, (FILLS * side) / r);
  if (r >= SMALL * side) return 1;
  const x = Math.abs(reading.pose[2] - width / 2);
  const y = Math.abs(reading.pose[5] - height / 2);
  const by = Math.min(STEP, (FILLS * side) / r, width / 2 / (x + r * ROUND), height / 2 / (y + r * ROUND));
  // A little nearer isn't worth losing a moment's pictures to the change.
  return by > 1.25 ? by : 1;
}

export class Scanner {
  private gather = new Gather();
  /** Where a seal was last found, in the camera's picture. */
  private last: Reading | undefined;
  /** Where the small picture showed something like a seal that it couldn't read: looked at sharp next. */
  private near: { x: number; y: number; r: number } | undefined;
  private missed = 0;
  /** Pictures in a row with nothing like a seal in them. */
  private blank = 0;
  /** Pictures since one was read. */
  private unread = LOST + 1;
  /** The last weave read was one of several. */
  private moving = false;
  /** What unread pictures of one seal made of its bits, added up, and how many of them. */
  private sum: { of: string; soft: Float32Array; count: number } | undefined;
  /** The camera's picture, as `view` was last told it. */
  private width = 0;
  private height = 0;
  private options: ReadOptions;

  constructor(options: ReadOptions = {}) {
    this.options = options;
  }

  /**
   * What to show `see` next, of a camera picture this size: draw that part, `by` times smaller, and pass both. A
   * canvas does it in one `drawImage`, without the page ever reading the whole picture.
   */
  view(width: number, height: number): View {
    this.width = width;
    this.height = height;
    const at = this.last ? { x: this.last.pose[2], y: this.last.pose[5], r: reachOf(this.last.pose) } : this.near;
    if (at) {
      const half = at.r * 1.5;
      const x = Math.max(0, Math.floor(at.x - half));
      const y = Math.max(0, Math.floor(at.y - half));
      const w = Math.min(width, Math.ceil(at.x + half)) - x;
      const h = Math.min(height, Math.ceil(at.y + half)) - y;
      if (w >= 48 && h >= 48) {
        // No sharper than its lines need, when it's known which lines they are.
        const gap = this.last ? ((OUTER - INNER) / (this.last.profile.lines * 2)) * at.r : 0;
        return { x, y, w, h, by: Math.max(1, Math.max(w, h) / PART, gap / GAP) };
      }
    }
    // Nothing yet. A seal held far off is too small to make out in the whole picture made small, and the person is
    // pointing the camera at it: so between looks at the whole picture, the middle is looked at sharper, and then
    // the very middle as sharp as the camera has it.
    const all = wholeView(width, height);
    const side = Math.min(width, height);
    const turn = this.blank % 3;
    const across = turn === 1 ? side : Math.min(side, WHOLE);
    const by = Math.max(1, across / WHOLE);
    if (turn === 0 || by > all.by / 1.3) return all;
    return { x: Math.floor((width - across) / 2), y: Math.floor((height - across) / 2), w: across, h: across, by };
  }

  /**
   * Looks at one picture: the part of the camera's picture that `view` asked for, or all of it if no view is given.
   * Give it each camera frame as it comes; a second or so of them is usually enough.
   */
  see(picture: Picture, view: View = { x: 0, y: 0, w: picture.width, h: picture.height, by: 1 }): Seen {
    const by = view.w / picture.width;
    const shown = (r: Reading): Reading => ({ ...r, pose: placed(placed(r.pose, 1, -view.x, -view.y), 1 / by) });
    const whole = (r: Reading): Reading => ({ ...r, pose: placed(r.pose, by, view.x, view.y) });
    const here = (n: { x: number; y: number; r: number } | undefined) => n && { x: (n.x - view.x) / by, y: (n.y - view.y) / by, r: n.r / by };
    // Followed while it's there, and looked for afresh only briefly while it was read a moment ago. A moving seal
    // can't be read while it changes, a few times a second: it's waited out where it is, not looked for again.
    const stay = this.moving && this.unread < LOST;
    const near = this.last ? undefined : here(this.near ?? this.options.near);
    // A picture made small is given up on sooner: what it can't read in a few tries, the sharp part will.
    const small = !this.last && !this.near && by > 1.2;
    const found = readWeave(picture, { ...this.options, near, last: this.last && shown(this.last), stay, tries: this.unread <= LOST || small ? 3 : this.options.tries });
    const reading = found && whole(found);
    const looked = this.near;
    this.near = undefined;
    this.blank = reading ? 0 : this.blank + 1;
    const seen = (): Seen => ({ reading, progress: this.gather.progress, message: this.gather.message, hint: reading?.frame ? undefined : this.hint(picture, view, reading) });
    // A moving seal between two weaves is being read well enough: there's nothing to tell the person, and it's shown
    // where it was last read.
    const kept = (): Seen => ({ reading: this.last && { ...this.last, frame: undefined, fixed: undefined }, progress: this.gather.progress, message: this.gather.message });
    if (stay && reading && !reading.frame) {
      // Its lines were between two weaves, which says nothing true of where it lies: the last good pose is kept.
      this.unread++;
      return kept();
    }
    if (reading && !reading.frame && reading.match > 0.5) this.add(reading);
    if (reading?.frame) {
      this.last = reading;
      this.missed = 0;
      this.unread = 0;
      this.sum = undefined;
      this.moving = reading.frame.kind === "part";
      this.gather.add(reading.frame);
    } else {
      this.unread++;
      // Found and not read: it's most likely there in the next picture too.
      if (reading && reading.match > 0.5) {
        this.last = reading;
        this.missed = 0;
      } else if (++this.missed > LOST) {
        this.last = undefined;
        this.sum = undefined;
      }
      // Something like a seal in a picture made small, that fits no size of weave the small picture can show: its
      // lines may be too fine for it. The same place is looked at sharp next, once.
      if (reading && !this.last && !looked && by > 1.2) this.near = { x: reading.pose[2], y: reading.pose[5], r: reachOf(reading.pose) };
    }
    return stay && this.last && !reading?.frame ? kept() : seen();
  }

  private hint(picture: Picture, view: View, reading: Reading | undefined): Seen["hint"] {
    // Every so many pixels is plenty to tell a dark picture from a light one.
    let sum = 0;
    let count = 0;
    for (let i = 0; i < picture.data.length; i += 4 * 61) {
      sum += 0.299 * picture.data[i]! + 0.587 * picture.data[i + 1]! + 0.114 * picture.data[i + 2]!;
      count++;
    }
    if (!reading) return count && sum / count < DARK ? "light" : undefined;
    const width = this.width || view.w;
    const height = this.height || view.h;
    const [x, y, r] = [reading.pose[2], reading.pose[5], reachOf(reading.pose)];
    if (reading.match <= 0.5 && !this.near) {
      // Hardly a seal, in a picture as sharp as the camera has it: if it is one, it's too far off to tell.
      return view.w / picture.width <= 1.2 && r < FAR * Math.min(width, height) ? "closer" : undefined;
    }
    // Part of it is past the picture's edge, and no steadier hand will bring that back.
    if (x - r < 0 || y - r < 0 || x + r > width || y + r > height) return "centre";
    return r < FAR * Math.min(width, height) ? "closer" : "steady";
  }

  /**
   * A picture that found a seal and couldn't read it, added to the others like it. A still seal says the same in
   * each, so what one picture is unsure of the rest settle. A moving seal says something else each time and adds up
   * to nothing, which its check then refuses; a piece of a moving seal has no check of its own, so only a whole
   * message is taken this way.
   */
  private add(reading: Reading): void {
    const of = `${reading.profile.name}/${reading.cut.name}`;
    if (this.sum?.of !== of || this.sum.count >= ADDED) this.sum = { of, soft: new Float32Array(reading.soft.length), count: 0 };
    const { soft } = this.sum;
    // The better the picture, the more it counts.
    for (let i = 0; i < soft.length; i++) soft[i]! += reading.soft[i]! * reading.match;
    if (++this.sum.count < 2) return;
    const got = readFrame(layoutOf(reading.profile, reading.cut), soft);
    if (got?.frame.kind !== "whole") return;
    reading.frame = got.frame;
    reading.fixed = got.fixed;
  }

  /**
   * The camera's picture is of somewhere else now, as when its zoom changed: the seal is looked for afresh. What was
   * read of it is kept.
   */
  moved(): void {
    this.last = undefined;
    this.near = undefined;
    this.missed = 0;
    this.blank = 0;
    this.unread = LOST + 1;
    this.sum = undefined;
  }

  /** Forgets what it has, to read another seal. */
  reset(): void {
    this.gather = new Gather();
    this.last = undefined;
    this.near = undefined;
    this.missed = 0;
    this.blank = 0;
    this.unread = LOST + 1;
    this.moving = false;
    this.sum = undefined;
  }
}
