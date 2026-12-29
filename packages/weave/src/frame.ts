import { mend, protect } from "./gf.ts";
import type { Layout } from "./layout.ts";

// One still weave's worth of bytes: a short header, what it carries, and Reed-Solomon parity, scrambled so that no line
// is ever plain and laid along the lines a byte at a time. A weave of more than 255 bytes is several blocks, each with
// its own parity, a byte from each in turn, so a smudge costs every block a little and none of them a lot.

/**
 * How much of a weave is parity. `full` is about a third: it reads with a sixth of its bytes wrong, or a third of them
 * out of sight. `light` is a fifth, for a seal shown large on a clean screen, and carries a fifth more.
 */
const PARITY = { full: 0.34, light: 0.2 } as const;
export type Mending = keyof typeof PARITY;
export const MENDINGS = Object.keys(PARITY) as Mending[];
const VERSION = 1;
/** Parity never spent on mending: four bytes a block, so one picture in billions that isn't a weave reads as one. */
const SPARE = 4;

export interface Room {
  /** Bytes in a weave, how many of them are parity, and how many are left to carry something. */
  bytes: number;
  parity: number;
  whole: number;
  part: number;
  /** How many blocks its bytes are in. */
  blocks: number;
}

/** How much a layout's weave carries: `whole` when a message fits in one, `part` when it's one of several. */
export function roomOf(layout: Layout, mending: Mending = "full"): Room {
  const all = layout.bits >> 3;
  const blocks = Math.ceil(all / 255);
  const each = Math.floor(all / blocks);
  const parity = 2 * Math.round((each * PARITY[mending]) / 2) * blocks;
  const bytes = each * blocks;
  // A whole message's length takes a second byte once a weave can hold more than 255.
  return { bytes, parity, blocks, whole: bytes - parity - (blocks > 1 ? 5 : 4), part: bytes - parity - 6 };
}

/** A check on a message, to tell its weaves from another message's and a mended message from a wrong one. */
export function check16(bytes: Uint8Array): number {
  let c = 0xffff;
  for (const b of bytes) {
    c ^= b << 8;
    for (let i = 0; i < 8; i++) c = c & 0x8000 ? ((c << 1) ^ 0x1021) & 0xffff : (c << 1) & 0xffff;
  }
  return c;
}

/** The same every time, and nothing like a message: xorshift, a byte at a time. */
function scramble(bytes: Uint8Array): Uint8Array {
  let h = 0x9e3779b9;
  return bytes.map((b) => {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    return b ^ (h >>> 11);
  });
}

export type Frame =
  | { kind: "whole"; check: number; body: Uint8Array }
  /** One of `of` pieces, or a mix of some of them: which, `mix` says (see fountain.ts). */
  | { kind: "part"; check: number; of: number; mix: number; body: Uint8Array };

/** A frame as the bits of one weave. */
export function frameBits(layout: Layout, frame: Frame, mending: Mending = "full"): Uint8Array {
  const room = roomOf(layout, mending);
  const data = new Uint8Array(room.bytes - room.parity);
  const most = frame.kind === "whole" ? room.whole : room.part;
  if (frame.body.length > most) throw new RangeError(`a ${layout.profile.name} weave carries ${most} bytes, not ${frame.body.length}`);
  data[0] = (VERSION << 4) | (frame.kind === "whole" ? 0 : 1);
  data[1] = frame.check >> 8;
  data[2] = frame.check & 255;
  if (frame.kind === "whole") {
    const wide = room.blocks > 1;
    if (wide) data[3] = frame.body.length >> 8;
    data[wide ? 4 : 3] = frame.body.length & 255;
    data.set(frame.body, wide ? 5 : 4);
  } else {
    data[3] = frame.of;
    data[4] = frame.mix >> 8;
    data[5] = frame.mix & 255;
    data.set(frame.body, 6);
  }
  // Each block's share of the data, with its parity after it; then a byte from each block in turn.
  const each = room.bytes / room.blocks;
  const held = data.length / room.blocks;
  const block = new Uint8Array(room.bytes);
  for (let b = 0; b < room.blocks; b++) {
    const one = protect(data.subarray(b * held, (b + 1) * held), room.parity / room.blocks);
    for (let k = 0; k < each; k++) block[k * room.blocks + b] = one[k]!;
  }
  const mixed = scramble(block);
  const bits = new Uint8Array(layout.bits);
  for (let i = 0; i < room.bytes * 8; i++) bits[i] = (mixed[i >> 3]! >> (7 - (i & 7))) & 1;
  // What's left over after the last whole byte still has to lean one way or the other.
  for (let i = room.bytes * 8; i < layout.bits; i++) bits[i] = (i * 7) & 1;
  return bits;
}

/**
 * A frame from what a reader made of a weave: for each bit, how sure it is that the line leans out (above 0) or in
 * (below). The bytes it was least sure of are tried as unseen first. A weave doesn't say how much of it is parity:
 * it's tried as `full`, which mends more, and then as `light`.
 */
export function readFrame(layout: Layout, soft: ArrayLike<number>): { frame: Frame; fixed: number; mending: Mending } | undefined {
  const bytes = roomOf(layout).bytes;
  const block = new Uint8Array(bytes);
  const sure = new Float64Array(bytes).fill(Infinity);
  let all = 0;
  for (let i = 0; i < bytes * 8; i++) {
    const v = soft[i]!;
    if (v > 0) block[i >> 3]! |= 128 >> (i & 7);
    sure[i >> 3] = Math.min(sure[i >> 3]!, Math.abs(v));
    all += Math.abs(v);
  }
  const plain = scramble(block);
  const typical = all / (bytes * 8);
  for (const mending of MENDINGS) {
    const room = roomOf(layout, mending);
    const got = mended(room, plain, sure, typical);
    if (!got) continue;
    const d = got.data;
    if (d[0]! >> 4 !== VERSION) continue;
    const check = (d[1]! << 8) | d[2]!;
    if ((d[0]! & 15) === 0) {
      const wide = room.blocks > 1;
      const length = wide ? (d[3]! << 8) | d[4]! : d[3]!;
      if (length > room.whole) continue;
      const body = d.slice(wide ? 5 : 4, (wide ? 5 : 4) + length);
      if (check16(body) === check) return { frame: { kind: "whole", check, body }, fixed: got.fixed, mending };
      continue;
    }
    if ((d[0]! & 15) !== 1 || d[3]! < 2) continue;
    return { frame: { kind: "part", check, of: d[3]!, mix: (d[4]! << 8) | d[5]!, body: d.slice(6, 6 + room.part) }, fixed: got.fixed, mending };
  }
  return undefined;
}

/** Every block of a weave mended, or nothing: first as it is, then with the bytes it could barely tell taken as unseen. */
function mended(room: Room, plain: Uint8Array, sure: Float64Array, typical: number): { data: Uint8Array; fixed: number } | undefined {
  const each = room.bytes / room.blocks;
  const parity = room.parity / room.blocks;
  const data = new Uint8Array(room.bytes - room.parity);
  let fixed = 0;
  for (let b = 0; b < room.blocks; b++) {
    const one = new Uint8Array(each);
    const doubt = new Float64Array(each);
    for (let k = 0; k < each; k++) {
      one[k] = plain[k * room.blocks + b]!;
      doubt[k] = sure[k * room.blocks + b]!;
    }
    const doubtful = [...doubt.keys()].sort((p, q) => doubt[p]! - doubt[q]!);
    let got: { data: Uint8Array; fixed: number } | undefined;
    let seen = -1;
    for (const under of [0, 0.12, 0.25, 0.4]) {
      const unsure = doubtful.filter((i) => doubt[i]! < under * typical).slice(0, parity - SPARE);
      if (unsure.length === seen) continue;
      seen = unsure.length;
      if ((got = mend(one, parity, unsure, SPARE))) break;
    }
    if (!got) return undefined;
    data.set(got.data, b * (each - parity));
    fixed += got.fixed;
  }
  return { data, fixed };
}
