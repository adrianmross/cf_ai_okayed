import { concatBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { block, half, mac, open, pad, same, seal, unpad, ZERO } from "./aes.ts";
import type { CardKeys } from "./keys.ts";
import { linkFor } from "./link.ts";

// Talking to an NTAG 424 DNA. Everything here is a generator that yields a command and is given the chip's answer, so
// whoever is near the chip only carries bytes back and forth. The phone is that, and never learns a key (talk.ts).
// The commands are from NXP's AN12196, whose worked examples are in test/chip.test.ts.

export type Talk<T> = Generator<Uint8Array, T, Uint8Array>;
export type Random = (length: number) => Uint8Array;

/** The chip said no, or something that isn't a chip answered. */
export class ChipError extends Error {}

const u16 = (n: number) => Uint8Array.of(n & 255, n >> 8);
const LABEL = Uint8Array.of(0, 1, 0, 0x80);
const IN = Uint8Array.of(0xa5, 0x5a);
const OUT = Uint8Array.of(0x5a, 0xa5);

function status(answer: Uint8Array): number {
  if (answer.length < 2) throw new ChipError("the card didn't answer");
  return (answer.at(-2)! << 8) | answer.at(-1)!;
}

/** One of the chip's own commands, wrapped as ISO 7816 has it. */
const wrap = (cmd: number, data: Uint8Array) => concatBytes(Uint8Array.of(0x90, cmd, 0, 0), data.length ? concatBytes(Uint8Array.of(data.length), data) : data, Uint8Array.of(0));

export interface Session {
  id: Uint8Array;
  enc: Uint8Array;
  mac: Uint8Array;
  count: number;
}

export function sessionKeys(key: Uint8Array, a: Uint8Array, b: Uint8Array): { enc: Uint8Array; mac: Uint8Array } {
  const mixed = concatBytes(a.subarray(0, 2), a.subarray(2, 8).map((x, i) => x ^ b[i]!), b.subarray(6), a.subarray(8));
  return { enc: mac(key, concatBytes(IN, LABEL, mixed)), mac: mac(key, concatBytes(OUT, LABEL, mixed)) };
}

/** Selects the chip's application. Anything but this kind of card stops here. */
export function* select(): Talk<void> {
  if (status(yield Uint8Array.of(0, 0xa4, 4, 0, 7, 0xd2, 0x76, 0, 0, 0x85, 1, 1, 0)) !== 0x9000) throw new ChipError("this isn't a card okayed can use: it has to be an NTAG 424 DNA");
}

/**
 * Proves each to the other that it has the key, with numbers picked just now on both sides. Undefined if the chip has
 * another key. A recording of an earlier one is no use, which a tapped link can't say of itself.
 */
export function* authenticate(number: number, key: Uint8Array, random: Random): Talk<Session | undefined> {
  const first = yield wrap(0x71, Uint8Array.of(number, 0));
  if (status(first) !== 0x91af || first.length !== 18) throw new ChipError("the card wouldn't start a check");
  const b = open(key, ZERO, first.slice(0, 16));
  const a = random(16);
  const second = yield wrap(0xaf, seal(key, ZERO, concatBytes(a, b.subarray(1), b.subarray(0, 1))));
  if (status(second) === 0x91ae) return undefined;
  if (status(second) !== 0x9100 || second.length !== 34) throw new ChipError("the card stopped the check");
  const said = open(key, ZERO, second.slice(0, 32));
  if (!same(said.subarray(4, 20), concatBytes(a.subarray(1), a.subarray(0, 1)))) return undefined;
  return { id: said.slice(0, 4), ...sessionKeys(key, a, b), count: 0 };
}

const iv = (s: Session, way: Uint8Array) => block(s.enc, concatBytes(way, s.id, u16(s.count), new Uint8Array(8)));

/** A command inside a session: `data` encrypted, a MAC over all of it, and the answer's MAC checked. */
export function* command(s: Session, cmd: number, head: Uint8Array, data?: Uint8Array, last = false): Talk<Uint8Array> {
  const locked = data ? seal(s.enc, iv(s, IN), pad(data)) : new Uint8Array(0);
  const signed = half(mac(s.mac, concatBytes(Uint8Array.of(cmd), u16(s.count), s.id, head, locked)));
  const answer = yield wrap(cmd, concatBytes(head, locked, signed));
  if (status(answer) !== 0x9100) throw new ChipError(`the card refused (${status(answer).toString(16)})`);
  s.count++;
  // Changing the key a session was opened with ends it, and that answer has no MAC.
  if (last) return new Uint8Array(0);
  const body = answer.slice(0, -10);
  if (answer.length < 10 || !same(answer.slice(-10, -2), half(mac(s.mac, concatBytes(Uint8Array.of(0), u16(s.count), s.id, body))))) throw new ChipError("someone changed what the card said");
  return body;
}

export function* chipNumber(s: Session): Talk<Uint8Array> {
  const said = yield* command(s, 0x51, new Uint8Array(0));
  return unpad(open(s.enc, iv(s, OUT), said));
}

/** CRC-32 without its last step, least byte first: how the chip checks that a new key arrived whole. */
export function crc32(bytes: Uint8Array): Uint8Array {
  let crc = 0xffffffff;
  for (const b of bytes) {
    crc ^= b;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return Uint8Array.from({ length: 4 }, (_, i) => (crc >>> (8 * i)) & 255);
}

/** Changes one of a new chip's keys, which are all zeros. The session has to be open with key 0. */
export function* changeKey(s: Session, number: number, key: Uint8Array): Talk<void> {
  const data = number === 0 ? concatBytes(key, Uint8Array.of(1)) : concatBytes(key, Uint8Array.of(1), crc32(key));
  yield* command(s, 0xc4, Uint8Array.of(number), data, number === 0);
}

/** The file a phone reads: its length, then one link. */
export function linkFile(link: string): Uint8Array {
  const rest = utf8ToBytes(link.slice("https://".length));
  const record = concatBytes(Uint8Array.of(0xd1, 1, rest.length + 1, 0x55, 4), rest);
  return concatBytes(Uint8Array.of(0, record.length), record);
}

/** Where in that file the chip writes, and with which keys: 2 hides, 1 signs, and only 0 can change the file again. */
export function linkSettings(link: string): Uint8Array {
  const at = 7 + link.length - "https://".length - 48;
  const offset = (n: number) => Uint8Array.of(n & 255, n >> 8, 0);
  return concatBytes(Uint8Array.of(0x40, 0x00, 0xe0, 0xc1, 0xf1, 0x21), offset(at), offset(at + 32), offset(at + 32));
}

/**
 * Makes a blank card one of okayed's. `uid` is the number the phone read, and the chip has to agree with it. A card
 * pulled away halfway can be done again: whatever was finished is left as it is.
 */
export function* setUp({ uid, keys, page }: { uid: Uint8Array; keys: CardKeys; page: string }, random: Random): Talk<Uint8Array> {
  const link = linkFor(page);
  const file = linkFile(link);
  yield* select();
  // The file is open to anyone on a new chip, so it's written before there's a session.
  if (status(yield Uint8Array.of(0, 0xa4, 0, 0x0c, 2, 0xe1, 4)) !== 0x9000) throw new ChipError("the card has no file for a link");
  const wrote = status(yield concatBytes(Uint8Array.of(0, 0xd6, 0, 0, file.length), file));
  if (wrote !== 0x9000 && wrote !== 0x6982) throw new ChipError("the link couldn't be written");
  const blank = yield* authenticate(0, ZERO, random);
  const s = blank ?? (yield* authenticate(0, keys.master, random));
  if (!s) throw new ChipError("this card belongs to something else");
  if (!same(yield* chipNumber(s), uid)) throw new ChipError("the card changed on the way");
  if (!blank) return uid;
  for (const [number, key] of [[1, keys.link], [2, keys.hide]] as const) {
    const version = yield* command(s, 0x64, Uint8Array.of(number));
    if (version[0] === 0) yield* changeKey(s, number, key);
  }
  if (wrote === 0x9000) yield* command(s, 0x5f, Uint8Array.of(2), linkSettings(link));
  yield* changeKey(s, 0, keys.master);
  return uid;
}

/** Whether the card with this key is there now, and not only a link it once gave. */
export function* isThere(link: Uint8Array, random: Random): Talk<boolean> {
  yield* select();
  return !!(yield* authenticate(1, link, random));
}
