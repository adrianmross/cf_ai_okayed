import { schnorr, secp256k1 } from "@noble/curves/secp256k1.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes, hexToBytes } from "@noble/hashes/utils.js";

// Experimental, and reviewed by nobody outside. Don't rest anything real on it yet.
//
// A ring signature shows that one of a group's keys signed a message, and nothing about which. This is the Schnorr
// kind from Abe, Ohkubo and Suzuki (2002), over the curve and the 32-byte keys okayed already signs with (BIP-340).
// It's a zero-knowledge proof in the plain sense: a reader ends up sure that the signer holds one of the keys, and
// knows no more about which than before. It needs no setup and no other curve, and it's 32 bytes for each key in the
// group and 32 more.
//
// How it works. A Schnorr proof for one key is a commitment R, a challenge c that's a hash of R, and an answer s with
// s·G + c·P = R. Whoever can pick c before R can fake it without the key: pick s, work R out. A ring chains one such
// proof per key, each one's challenge the hash of the one before it. The signer fakes every proof but its own, in
// order round the ring, and closes the ring with its key, which is the one challenge it couldn't choose. A reader
// walks the ring and has to come back to the challenge it set out from. Every answer is a random number either way,
// so nothing tells the real one from the faked.
//
// What it doesn't do: stop one member signing twice (two signatures can't be matched, even to each other), or say
// anything once the group is one key.

const Point = secp256k1.Point;
const Fn = Point.Fn;
const G = Point.BASE;
type Dot = InstanceType<typeof Point>;
const KEY = /^[0-9a-f]{64}$/;

/** A ring is this many keys at most, so its signature still fits a seal that moves for a few seconds. */
export const MOST_KEYS = 16;

/** A group's keys as everyone orders them: sorted, each once. Throws unless it's 2 to 16 keys okayed could sign with. */
export function ringOf(keys: Iterable<string>): string[] {
  const ring = [...new Set([...keys].map((key) => key.toLowerCase()))].sort();
  if (ring.length < 2 || ring.length > MOST_KEYS) throw new RangeError(`a ring is 2 to ${MOST_KEYS} keys`);
  for (const key of ring) {
    if (!KEY.test(key)) throw new Error("a key is 32 bytes in hex");
    lift(key);
  }
  return ring;
}

/** How long a ring's signature is, in bytes. */
export const ringSize = (keys: number) => 32 * (keys + 1);

const lift = (key: string): Dot => schnorr.utils.lift_x(BigInt(`0x${key}`));
const scalar = (bytes: Uint8Array) => Fn.create(BigInt(`0x${bytesToHex(bytes)}`));
const named = (ring: readonly string[]) => sha256(concatBytes(...ring.map((key) => hexToBytes(key))));
/** The challenge that follows the proof at `at`: a hash of the ring, the message, the place and that proof's commitment. */
const follow = (ring: Uint8Array, message: Uint8Array, at: number, commitment: Dot) =>
  scalar(schnorr.utils.taggedHash("okayed/ring/challenge", ring, message, Uint8Array.of(at), commitment.toBytes(true)));
/** s·G + c·P, where s and c are in the signature for anyone to read. */
const commitment = (s: bigint, c: bigint, key: Dot) => G.multiplyUnsafe(s).add(key.multiplyUnsafe(c));

/**
 * Signs a 32-byte message as one of the ring, with the secret key of one of its keys. Throws if the key isn't in it.
 * `random` is for tests. Never sign with numbers anyone could guess: they give the key away.
 */
export function ringSign(message: Uint8Array, keys: Iterable<string>, secretKey: Uint8Array, random: () => Uint8Array = () => secp256k1.utils.randomSecretKey()): Uint8Array {
  if (message.length !== 32) throw new RangeError("a message is 32 bytes: hash it first");
  const ring = ringOf(keys);
  const count = ring.length;
  let x = Fn.fromBytes(secretKey);
  const mine = G.multiply(x);
  // A 32-byte key stands for the point with an even y, so the secret is turned round to match, as BIP-340 has it.
  if (mine.toAffine().y & 1n) x = Fn.neg(x);
  const own = ring.indexOf(bytesToHex(mine.toBytes(true).subarray(1)));
  if (own < 0) throw new Error("this key isn't in the ring");
  const points = ring.map(lift);
  const name = named(ring);
  const c = Array<bigint>(count).fill(0n);
  const s = Array<bigint>(count).fill(0n);
  // The one number that has to stay secret. The key and the message are hashed in with the random bytes, so a weak
  // source of them alone doesn't give the key away.
  const alpha = scalar(schnorr.utils.taggedHash("okayed/ring/nonce", Fn.toBytes(x), name, message, random()));
  if (alpha === 0n) throw new Error("try again");
  c[(own + 1) % count] = follow(name, message, own, G.multiply(alpha));
  for (let step = 1; step < count; step++) {
    const at = (own + step) % count;
    s[at] = Fn.fromBytes(random());
    c[(at + 1) % count] = follow(name, message, at, commitment(s[at]!, c[at]!, points[at]!));
  }
  s[own] = Fn.sub(alpha, Fn.mul(c[own]!, x));
  return concatBytes(Fn.toBytes(c[0]!), ...s.map((one) => Fn.toBytes(one)));
}

/** Whether one of the ring's keys signed the message. Never throws. */
export function ringVerify(message: Uint8Array, keys: Iterable<string>, signature: Uint8Array): boolean {
  try {
    const ring = ringOf(keys);
    if (message.length !== 32 || signature.length !== ringSize(ring.length)) return false;
    const name = named(ring);
    // Each number has to be below the curve's order, or one signature could be written two ways.
    const first = Fn.fromBytes(signature.subarray(0, 32));
    let c = first;
    ring.forEach((key, at) => {
      const s = Fn.fromBytes(signature.subarray(32 * (at + 1), 32 * (at + 2)));
      c = follow(name, message, at, commitment(s, c, lift(key)));
    });
    return c === first;
  } catch {
    return false;
  }
}
