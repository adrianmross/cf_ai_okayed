import { mend, protect } from "./gf.ts";
import type { Layout } from "./layout.ts";

// One still weave's worth of bytes: a short header, what it carries, and Reed-Solomon parity, scrambled so that no line
// is ever plain and laid along the lines a byte at a time.

/** About a third of a weave is parity: it reads with a sixth of its bytes wrong, or a third of them out of sight. */
const PARITY = 0.34;
const VERSION = 1;
/** Parity never spent on mending: four bytes, so one picture in billions that isn't a weave reads as one. */
const SPARE = 4;

export interface Room {
  /** Bytes in a weave, how many of them are parity, and how many are left to carry something. */
  bytes: number;
  parity: number;
  whole: number;
  part: number;
}

/** How much a layout's weave carries: `whole` when a message fits in one, `part` when it's one of several. */
export function roomOf(layout: Layout): Room {
  const bytes = Math.min(255, layout.bits >> 3);
  const parity = 2 * Math.round((bytes * PARITY) / 2);
  return { bytes, parity, whole: bytes - parity - 4, part: bytes - parity - 6 };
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
export function frameBits(layout: Layout, frame: Frame): Uint8Array {
  const room = roomOf(layout);
  const data = new Uint8Array(room.bytes - room.parity);
  const most = frame.kind === "whole" ? room.whole : room.part;
  if (frame.body.length > most) throw new RangeError(`a ${layout.profile.name} weave carries ${most} bytes, not ${frame.body.length}`);
  data[0] = (VERSION << 4) | (frame.kind === "whole" ? 0 : 1);
  data[1] = frame.check >> 8;
  data[2] = frame.check & 255;
  if (frame.kind === "whole") {
    data[3] = frame.body.length;
    data.set(frame.body, 4);
  } else {
    data[3] = frame.of;
    data[4] = frame.mix >> 8;
    data[5] = frame.mix & 255;
    data.set(frame.body, 6);
  }
  const block = scramble(protect(data, room.parity));
  const bits = new Uint8Array(layout.bits);
  for (let i = 0; i < room.bytes * 8; i++) bits[i] = (block[i >> 3]! >> (7 - (i & 7))) & 1;
  // What's left over after the last whole byte still has to lean one way or the other.
  for (let i = room.bytes * 8; i < layout.bits; i++) bits[i] = (i * 7) & 1;
  return bits;
}

/**
 * A frame from what a reader made of a weave: for each bit, how sure it is that the line leans out (above 0) or in
 * (below). The bytes it was least sure of are tried as unseen first.
 */
export function readFrame(layout: Layout, soft: ArrayLike<number>): { frame: Frame; fixed: number } | undefined {
  const room = roomOf(layout);
  const block = new Uint8Array(room.bytes);
  const sure = new Float64Array(room.bytes).fill(Infinity);
  let all = 0;
  for (let i = 0; i < room.bytes * 8; i++) {
    const v = soft[i]!;
    if (v > 0) block[i >> 3]! |= 128 >> (i & 7);
    sure[i >> 3] = Math.min(sure[i >> 3]!, Math.abs(v));
    all += Math.abs(v);
  }
  const plain = scramble(block);
  const typical = all / (room.bytes * 8);
  const doubtful = [...sure.keys()].sort((a, b) => sure[a]! - sure[b]!);
  // First as it is, then with the bytes that hold a bit it could barely tell taken as unseen.
  const tries = [0, 0.12, 0.25, 0.4].map((under) => doubtful.filter((i) => sure[i]! < under * typical).slice(0, room.parity - SPARE));
  let seen = -1;
  for (const unsure of tries) {
    if (unsure.length === seen) continue;
    seen = unsure.length;
    const got = mend(plain, room.parity, unsure, SPARE);
    if (!got) continue;
    const d = got.data;
    if (d[0]! >> 4 !== VERSION) return undefined;
    const check = (d[1]! << 8) | d[2]!;
    if ((d[0]! & 15) === 0) {
      if (d[3]! > room.whole) return undefined;
      const body = d.slice(4, 4 + d[3]!);
      return check16(body) === check ? { frame: { kind: "whole", check, body }, fixed: got.fixed } : undefined;
    }
    if ((d[0]! & 15) !== 1 || d[3]! < 2) return undefined;
    return { frame: { kind: "part", check, of: d[3]!, mix: (d[4]! << 8) | d[5]!, body: d.slice(6, 6 + room.part) }, fixed: got.fixed };
  }
  return undefined;
}
