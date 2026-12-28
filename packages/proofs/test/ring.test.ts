import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { publicKeyOf } from "@okayed/grant";
import { describe, expect, it } from "vitest";
import { ringOf, ringSign, ringSize, ringVerify } from "../src/index.ts";

// Five keys. Some have an odd y on the curve and some an even one, so both ways round are signed with.
const SECRETS = ["11", "22", "5e", "7a", "c3"].map((byte) => hexToBytes(byte.repeat(32)));
const KEYS = SECRETS.map(publicKeyOf);
const MESSAGE = sha256(new TextEncoder().encode("someone here allowed it"));

describe("a ring signature", () => {
  it("checks whichever key of the ring signed, at every size", () => {
    for (const size of [2, 3, 5]) {
      const ring = KEYS.slice(0, size);
      for (const secret of SECRETS.slice(0, size)) {
        const sig = ringSign(MESSAGE, ring, secret);
        expect(sig.length).toBe(ringSize(size));
        expect(ringVerify(MESSAGE, ring, sig)).toBe(true);
        // The ring is the same in any order, and with a key named twice.
        expect(ringVerify(MESSAGE, [...ring].reverse().concat(ring[0]!), sig)).toBe(true);
      }
    }
  });

  it("doesn't check for another message, another ring, or with anything changed", () => {
    const ring = KEYS.slice(0, 3);
    const sig = ringSign(MESSAGE, ring, SECRETS[1]!);
    expect(ringVerify(sha256(MESSAGE), ring, sig)).toBe(false);
    expect(ringVerify(MESSAGE, [KEYS[0]!, KEYS[1]!, KEYS[3]!], sig)).toBe(false);
    expect(ringVerify(MESSAGE, KEYS.slice(0, 2), sig)).toBe(false);
    expect(ringVerify(MESSAGE, KEYS.slice(0, 4), sig)).toBe(false);
    for (let at = 0; at < sig.length; at += 7) {
      const changed = Uint8Array.from(sig);
      changed[at]! ^= 1;
      expect(ringVerify(MESSAGE, ring, changed)).toBe(false);
    }
    expect(ringVerify(MESSAGE, ring, sig.subarray(0, sig.length - 1))).toBe(false);
    expect(ringVerify(MESSAGE, ring, new Uint8Array(sig.length))).toBe(false);
    // A number at or above the curve's order isn't another way to write a smaller one.
    const over = Uint8Array.from(sig);
    over.fill(0xff, 32, 64);
    expect(ringVerify(MESSAGE, ring, over)).toBe(false);
  });

  it("can't be made by a key outside the ring", () => {
    expect(() => ringSign(MESSAGE, KEYS.slice(0, 3), SECRETS[4]!)).toThrow(/isn't in the ring/);
    // Signed honestly in its own ring, it's no use in one it isn't in.
    expect(ringVerify(MESSAGE, KEYS.slice(0, 3), ringSign(MESSAGE, [KEYS[0]!, KEYS[1]!, KEYS[4]!], SECRETS[4]!))).toBe(false);
  });

  it("is new every time, so two can't be matched to each other or to a signer", () => {
    const ring = KEYS.slice(0, 3);
    const a = ringSign(MESSAGE, ring, SECRETS[0]!);
    const b = ringSign(MESSAGE, ring, SECRETS[0]!);
    const words = (sig: Uint8Array) => bytesToHex(sig).match(/.{64}/g)!;
    // No 32 bytes of one turn up in the other.
    expect(words(a).filter((word) => words(b).includes(word))).toEqual([]);
  });

  it("takes 2 to 16 real keys", () => {
    expect(() => ringOf([KEYS[0]!])).toThrow(RangeError);
    expect(() => ringOf([KEYS[0]!, KEYS[0]!])).toThrow(RangeError);
    expect(() => ringOf([KEYS[0]!, "zz".repeat(32)])).toThrow();
    expect(() => ringOf([KEYS[0]!, "ff".repeat(32)])).toThrow();
    expect(ringOf([KEYS[1]!.toUpperCase(), KEYS[0]!])).toEqual([KEYS[0]!, KEYS[1]!].sort());
    expect(() => ringSign(new Uint8Array(31), KEYS.slice(0, 2), SECRETS[0]!)).toThrow(RangeError);
  });
});
