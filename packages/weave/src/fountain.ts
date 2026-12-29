import { check16, frameBits, roomOf, type Frame, type Mending } from "./frame.ts";
import { signsOf, type Layout, type Signs } from "./layout.ts";

// A message longer than one weave holds goes out as an endless run of weaves. The first few are its pieces in order;
// every one after is several pieces mixed together (XOR). A reader keeps whatever it catches, in any order, and has
// the message as soon as what it has caught pins every piece down: usually one or two weaves more than there are
// pieces, whichever were missed. This is a random linear fountain code; QR's animated cousins use the same idea.

/** The longest message: 255 pieces. */
export const MOST = 255;

/** Which pieces weave number `mix` of a message in `of` pieces is made from. */
export function piecesOf(mix: number, of: number): number[] {
  if (mix < of) return [mix];
  // Each piece is in or out with even odds, from a run of numbers anyone can make again from `mix`.
  let h = (Math.imul(mix + 1, 0x9e3779b1) ^ Math.imul(of, 0x85ebca6b)) | 1;
  const out: number[] = [];
  for (let i = 0; i < of; i++) {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    if ((h >>> 15) & 1) out.push(i);
  }
  return out.length ? out : [mix % of];
}

export interface Stream {
  /** How many weaves hold the whole message when none is missed. */
  pieces: number;
  /** Weave number `n`, for as long as anyone is looking: 0, 1, 2 and on, round past 65535. */
  frame(n: number): Frame;
}

/** A message as weaves. One that fits is a single weave, which every `frame(n)` is. */
export function streamOf(layout: Layout, message: Uint8Array, mending: Mending = "full"): Stream {
  const room = roomOf(layout, mending);
  const check = check16(message);
  if (message.length <= room.whole) return { pieces: 1, frame: () => ({ kind: "whole", check, body: message }) };
  // Its length goes first, since the last piece is filled out.
  const all = new Uint8Array(message.length + 2);
  all[0] = message.length >> 8;
  all[1] = message.length & 255;
  all.set(message, 2);
  const of = Math.ceil(all.length / room.part);
  if (of > MOST || message.length > 65535) throw new RangeError("too long for a weave of this size");
  const piece = (i: number) => {
    const out = new Uint8Array(room.part);
    out.set(all.subarray(i * room.part, (i + 1) * room.part));
    return out;
  };
  return {
    pieces: of,
    frame(n) {
      const mix = n % 65536;
      const body = new Uint8Array(room.part);
      for (const i of piecesOf(mix, of)) piece(i).forEach((b, k) => (body[k]! ^= b));
      return { kind: "part", check, of, mix, body };
    },
  };
}

/** Weave number `n` of a stream as the leans to draw. */
export function signsAt(layout: Layout, stream: Stream, n: number, mending: Mending = "full"): Signs {
  return signsOf(layout, frameBits(layout, stream.frame(n), mending));
}

/** Gathers weaves as they're read, in any order, until the message is whole. */
export class Gather {
  /** Rows already reduced against each other: each has one piece no other row has. */
  private rows: { has: Uint8Array; body: Uint8Array; lead: number }[] = [];
  private of = 0;
  private check = -1;
  private seen = new Set<number>();
  message: Uint8Array | undefined;

  /** How far along, from 0 to 1. */
  get progress(): number {
    return this.message ? 1 : this.of ? this.rows.length / this.of : 0;
  }

  /** Takes a frame. Returns the message once it's whole. A frame from another message starts over. */
  add(frame: Frame): Uint8Array | undefined {
    if (frame.kind === "whole") return (this.message = frame.body);
    if (frame.check !== this.check || frame.of !== this.of) {
      this.rows = [];
      this.seen.clear();
      this.message = undefined;
      this.check = frame.check;
      this.of = frame.of;
    }
    if (this.message || this.seen.has(frame.mix)) return this.message;
    this.seen.add(frame.mix);
    const has = new Uint8Array(this.of);
    for (const i of piecesOf(frame.mix, this.of)) has[i] = 1;
    const body = frame.body.slice();
    // Take out of it every piece some row already leads with.
    for (const row of this.rows) if (has[row.lead]) this.take(has, body, row);
    const lead = has.indexOf(1);
    if (lead < 0) return undefined;
    const mine = { has, body, lead };
    for (const row of this.rows) if (row.has[lead]) this.take(row.has, row.body, mine);
    this.rows.push(mine);
    if (this.rows.length < this.of) return undefined;
    const size = body.length;
    const all = new Uint8Array(this.of * size);
    for (const row of this.rows) all.set(row.body, row.lead * size);
    const length = (all[0]! << 8) | all[1]!;
    if (length > all.length - 2) return this.fail();
    const message = all.slice(2, 2 + length);
    if (check16(message) !== this.check) return this.fail();
    return (this.message = message);
  }

  private take(has: Uint8Array, body: Uint8Array, from: { has: Uint8Array; body: Uint8Array }): void {
    for (let i = 0; i < has.length; i++) has[i]! ^= from.has[i]!;
    for (let i = 0; i < body.length; i++) body[i]! ^= from.body[i]!;
  }

  /** A weave was read wrong and passed its own check, which is rare: forget it all and gather again. */
  private fail(): undefined {
    this.rows = [];
    this.seen.clear();
    return undefined;
  }
}
