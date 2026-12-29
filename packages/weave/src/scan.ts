import { Gather } from "./fountain.ts";
import { readFrame } from "./frame.ts";
import { layoutOf } from "./layout.ts";
import { readWeave, type Picture, type ReadOptions, type Reading } from "./read.ts";

// A camera's pictures, one after another, until a message is whole. A still seal is done in one good picture. A
// moving seal gives a piece at a time, in whatever order the camera catches them. A seal that was found in one
// picture is followed into the next instead of being looked for again, read or not; and a still seal that no one
// picture shows well enough is read from several added together.

export interface Seen {
  /** What this picture was read as, if a seal was in it. It has a `frame` when its lines were read. */
  reading?: Reading;
  /** How much of the message is in, from 0 to 1. */
  progress: number;
  /** The message, once every piece is in. It stays until `reset`. */
  message?: Uint8Array;
}

/** A seal that's lost for this many pictures is looked for afresh. */
const LOST = 4;
/** Pictures added together are started over after this many: by then the first are of something else. */
const ADDED = 12;

export class Scanner {
  private gather = new Gather();
  private last: Reading | undefined;
  private missed = 0;
  /** Pictures since one was read. */
  private unread = LOST + 1;
  /** The last weave read was one of several. */
  private moving = false;
  /** What unread pictures of one seal made of its bits, added up, and how many of them. */
  private sum: { of: string; soft: Float32Array; count: number } | undefined;
  private options: ReadOptions;

  constructor(options: ReadOptions = {}) {
    this.options = options;
  }

  /** Looks at one picture. Give it each camera frame as it comes; a second or so of them is usually enough. */
  see(picture: Picture): Seen {
    // Followed while it's there, and looked for afresh only briefly while it was read a moment ago. A moving seal
    // can't be read while it changes, a few times a second: it's waited out where it is, not looked for again.
    const stay = this.moving && this.unread < LOST;
    const reading = readWeave(picture, { ...this.options, last: this.last, stay, tries: this.unread <= LOST ? 3 : this.options.tries });
    if (stay && reading && !reading.frame) {
      // Its lines were between two weaves, which says nothing true of where it lies: the last good pose is kept.
      this.unread++;
      return { reading, progress: this.gather.progress, message: this.gather.message };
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
    }
    return { reading, progress: this.gather.progress, message: this.gather.message };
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

  /** Forgets what it has, to read another seal. */
  reset(): void {
    this.gather = new Gather();
    this.last = undefined;
    this.missed = 0;
    this.unread = LOST + 1;
    this.moving = false;
    this.sum = undefined;
  }
}
