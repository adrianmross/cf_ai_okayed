import { Gather } from "./fountain.ts";
import { readWeave, type Picture, type ReadOptions, type Reading } from "./read.ts";

// A camera's pictures, one after another, until a message is whole. A still seal is done in one. A moving seal gives
// a piece at a time, in whatever order the camera catches them, and a seal that was found in one picture is followed
// into the next instead of being looked for again.

export interface Seen {
  /** What this picture was read as, if a seal was in it. It has a `frame` when its lines were read. */
  reading?: Reading;
  /** How much of the message is in, from 0 to 1. */
  progress: number;
  /** The message, once every piece is in. It stays until `reset`. */
  message?: Uint8Array;
}

export class Scanner {
  private gather = new Gather();
  private last: Reading | undefined;
  private missed = 0;
  private options: ReadOptions;

  constructor(options: ReadOptions = {}) {
    this.options = options;
  }

  /** Looks at one picture. Give it each camera frame as it comes; a second or so of them is usually enough. */
  see(picture: Picture): Seen {
    // Followed while it's there. Lost for a few pictures, it's looked for afresh.
    const reading = readWeave(picture, { ...this.options, last: this.last, tries: this.last ? 3 : this.options.tries });
    if (reading?.frame) {
      this.last = reading;
      this.missed = 0;
      this.gather.add(reading.frame);
    } else if (++this.missed > 4) this.last = undefined;
    return { reading, progress: this.gather.progress, message: this.gather.message };
  }

  /** Forgets what it has, to read another seal. */
  reset(): void {
    this.gather = new Gather();
    this.last = undefined;
    this.missed = 0;
  }
}
