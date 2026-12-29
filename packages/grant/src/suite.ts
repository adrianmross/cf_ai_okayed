import { ed25519 } from "@noble/curves/ed25519.js";
import { p256 } from "@noble/curves/nist.js";
import { schnorr } from "@noble/curves/secp256k1.js";

// The ways okayed can sign. A grant is a Nostr event, and a Nostr event is signed with BIP-340, so that one is always
// there and it's the only one a seal's stamp has room for. The others sign the same event beside it (also.ts): a key
// a phone's or a server's hardware can hold, and one a quantum computer isn't known to break.
//
// A suite is a name, the sizes of its keys and signatures, and three functions. Nothing else in okayed knows which
// curve or lattice is underneath, so a new one is added here and nowhere else.

export interface Suite {
  /** How it's written in a signature and a key record. Lower case, and never reused for something else. */
  name: string;
  /** Bytes of a secret key, or of the seed one is made from. */
  secretBytes: number;
  keyBytes: number;
  /** Bytes of a signature, or 0 where it varies. */
  sigBytes: number;
  publicKey(secret: Uint8Array): Uint8Array;
  sign(message: Uint8Array, secret: Uint8Array): Uint8Array;
  /** Never throws. */
  verify(sig: Uint8Array, message: Uint8Array, key: Uint8Array): boolean;
}

const safely = (check: () => boolean): boolean => {
  try {
    return check();
  } catch {
    return false;
  }
};

/** BIP-340 Schnorr on secp256k1: a Nostr event's own signature, over SHA-256 of the message. */
export const bip340: Suite = {
  name: "bip340",
  secretBytes: 32,
  keyBytes: 32,
  sigBytes: 64,
  publicKey: (secret) => schnorr.getPublicKey(secret),
  sign: (message, secret) => schnorr.sign(message, secret),
  verify: (sig, message, key) => safely(() => schnorr.verify(sig, message, key)),
};

/** Ed25519 (RFC 8032), as JOSE's EdDSA, most KMSs and WebCrypto have it. */
export const ed: Suite = {
  name: "ed25519",
  secretBytes: 32,
  keyBytes: 32,
  sigBytes: 64,
  publicKey: (secret) => ed25519.getPublicKey(secret),
  sign: (message, secret) => ed25519.sign(message, secret),
  verify: (sig, message, key) => safely(() => sig.length === 64 && key.length === 32 && ed25519.verify(sig, message, key)),
};

/**
 * ECDSA on P-256 with SHA-256, as JOSE's ES256: the one a Secure Enclave, a StrongBox, a TPM, a passkey and every
 * cloud HSM can hold. A key is the 33-byte compressed point and a signature is r and s, 32 bytes each. Hardware
 * doesn't keep s low, so either half is taken.
 */
export const es256: Suite = {
  name: "p256",
  secretBytes: 32,
  keyBytes: 33,
  sigBytes: 64,
  publicKey: (secret) => p256.getPublicKey(secret, true),
  sign: (message, secret) => p256.sign(message, secret),
  verify: (sig, message, key) => safely(() => sig.length === 64 && key.length === 33 && p256.verify(sig, message, key, { lowS: false })),
};

const SUITES = new Map<string, Suite>();

/** Adds a way to sign. A name can't be given a second meaning. */
export function addSuite(suite: Suite): Suite {
  const have = SUITES.get(suite.name);
  if (have && have !== suite) throw new Error(`there's already a suite called ${suite.name}`);
  if (!/^[a-z0-9][a-z0-9-]{1,30}$/.test(suite.name)) throw new TypeError("a suite's name is lower-case letters, digits and dashes");
  SUITES.set(suite.name, suite);
  return suite;
}

[bip340, ed, es256].forEach(addSuite);

export function suiteOf(name: string): Suite | undefined {
  return SUITES.get(name);
}

/** The names this build can check, in the order they were added. */
export function suites(): string[] {
  return [...SUITES.keys()];
}
