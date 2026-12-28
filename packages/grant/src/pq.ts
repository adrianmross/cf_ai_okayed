import { falcon512padded } from "@noble/post-quantum/falcon.js";
import { ml_dsa44 } from "@noble/post-quantum/ml-dsa.js";
import { addSuite, type Suite } from "./suite.ts";

// Kept out of the package's front door, so that a verifier that doesn't want a lattice library doesn't load one:
// `import "@okayed/grant/pq"` adds the suite, and from then on it's signed and checked like any other.

const KEYS = new WeakMap<Uint8Array, ReturnType<typeof ml_dsa44.keygen>>();
const pair = (seed: Uint8Array) => {
  let keys = KEYS.get(seed);
  if (!keys) KEYS.set(seed, (keys = ml_dsa44.keygen(seed)));
  return keys;
};

/**
 * ML-DSA-44 (FIPS 204), the smallest of NIST's lattice signatures. A secret is the 32-byte seed the key pair is made
 * from. Its signature is 2,420 bytes and its key 1,312, which is why it signs beside BIP-340 and never inside a seal.
 */
export const mlDsa44: Suite = addSuite({
  name: "ml-dsa-44",
  secretBytes: 32,
  keyBytes: 1312,
  sigBytes: 2420,
  publicKey: (seed) => pair(seed).publicKey,
  sign: (message, seed) => ml_dsa44.sign(message, pair(seed).secretKey),
  verify: (sig, message, key) => {
    try {
      return sig.length === 2420 && key.length === 1312 && ml_dsa44.verify(sig, message, key);
    } catch {
      return false;
    }
  },
});

const FALCON = new WeakMap<Uint8Array, ReturnType<typeof falcon512padded.keygen>>();
const falcon = (seed: Uint8Array) => {
  let keys = FALCON.get(seed);
  if (!keys) FALCON.set(seed, (keys = falcon512padded.keygen(seed)));
  return keys;
};

/**
 * Falcon-512, padded to one length: another lattice signature, at 666 bytes with an 897-byte key, under half of
 * ML-DSA-44's. Experimental. NIST's standard for it (FN-DSA, FIPS 206) isn't out, and what it says may not match this,
 * so it would then come in under a name of its own. Signing works in floating point, which is hard to do in constant
 * time: don't sign with it where somebody can time the machine. Checking has no secret to leak.
 */
export const falcon512: Suite = addSuite({
  name: "falcon-512",
  secretBytes: 48,
  keyBytes: 897,
  sigBytes: 666,
  publicKey: (seed) => falcon(seed).publicKey,
  sign: (message, seed) => falcon512padded.sign(message, falcon(seed).secretKey),
  verify: (sig, message, key) => {
    try {
      return sig.length === 666 && key.length === 897 && falcon512padded.verify(sig, message, key);
    } catch {
      return false;
    }
  },
});
