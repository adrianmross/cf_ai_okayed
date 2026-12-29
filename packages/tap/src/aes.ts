import { cbc, cmac, ecb } from "@noble/ciphers/aes.js";
import { concatBytes } from "@noble/hashes/utils.js";

// AES-128 as the chip uses it: no padding of its own, and a CMAC cut to every second byte.

const RAW = { disablePadding: true } as const;
export const ZERO = new Uint8Array(16);

export const mac = (key: Uint8Array, message: Uint8Array): Uint8Array => cmac(message, key);
/** The chip sends the 2nd, 4th, ... 16th byte of a CMAC. */
export const half = (full: Uint8Array): Uint8Array => full.filter((_, i) => i % 2 === 1);
export const block = (key: Uint8Array, one: Uint8Array): Uint8Array => ecb(key, RAW).encrypt(one);
export const seal = (key: Uint8Array, iv: Uint8Array, bytes: Uint8Array): Uint8Array => cbc(key, iv, RAW).encrypt(bytes);
export const open = (key: Uint8Array, iv: Uint8Array, bytes: Uint8Array): Uint8Array => cbc(key, iv, RAW).decrypt(bytes);

/** A 1 bit, then zeros to the end of the block. Always at least one byte. */
export const pad = (bytes: Uint8Array): Uint8Array => concatBytes(bytes, Uint8Array.of(0x80), new Uint8Array(15 - (bytes.length % 16)));
export function unpad(bytes: Uint8Array): Uint8Array {
  const end = bytes.lastIndexOf(0x80);
  if (end < 0 || bytes.subarray(end + 1).some((b) => b)) throw new Error("the chip's answer is malformed");
  return bytes.slice(0, end);
}

/** The same time whichever byte differs. */
export function same(a: Uint8Array, b: Uint8Array): boolean {
  let off = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) off |= a[i]! ^ (b[i] ?? 0);
  return off === 0;
}
