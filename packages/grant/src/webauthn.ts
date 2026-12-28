import { p256 } from "@noble/curves/nist.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { utf8ToBytes } from "@noble/hashes/utils.js";
import { fromB64, toB64 } from "./also.ts";
import { addSuite, type Suite } from "./suite.ts";

// A passkey as one of the keys that can sign beside an event (also.ts). A passkey never signs a message as it is: the
// browser asks it to sign its own data and a hash of some JSON, and our message goes into that JSON as the challenge.
// So a signature here is those three parts together. It says more than a plain one: the phone looked at a face or a
// fingerprint, or took its passcode, before this very signature.

/** What a browser returns for a passkey's signature, each part base64url. */
export interface Assertion {
  authenticatorData: string;
  clientDataJSON: string;
  signature: string;
}

/** What to give WebAuthn as the challenge for a message. */
export const assertionChallenge = (message: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(sha256(message));

export function packAssertion(a: Assertion): Uint8Array {
  return utf8ToBytes(JSON.stringify({ authenticatorData: a.authenticatorData, clientDataJSON: a.clientDataJSON, signature: a.signature }));
}

/** Throws if it isn't one. */
export function readAssertion(sig: Uint8Array): { authenticatorData: Uint8Array; clientDataJSON: Uint8Array; signature: Uint8Array; origin: string; type: string; challenge: string } {
  const text = (b: Uint8Array) => new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(b);
  const a = JSON.parse(text(sig)) as Assertion;
  const clientDataJSON = fromB64(a.clientDataJSON);
  const { origin, type, challenge } = JSON.parse(text(clientDataJSON)) as Record<string, unknown>;
  if (typeof origin !== "string" || typeof type !== "string" || typeof challenge !== "string") throw new Error("not a passkey's signature");
  return { authenticatorData: fromB64(a.authenticatorData), clientDataJSON, signature: fromB64(a.signature), origin, type, challenge };
}

const PRESENT = 0x01;
const VERIFIED = 0x04;

function verify(sig: Uint8Array, message: Uint8Array, key: Uint8Array): boolean {
  try {
    const a = readAssertion(sig);
    if (key.length !== 33 || a.type !== "webauthn.get" || a.challenge !== toB64(assertionChallenge(message))) return false;
    const flags = a.authenticatorData[32];
    if (a.authenticatorData.length < 37 || flags === undefined || (flags & (PRESENT | VERIFIED)) !== (PRESENT | VERIFIED)) return false;
    const signed = new Uint8Array([...a.authenticatorData, ...sha256(a.clientDataJSON)]);
    return p256.verify(a.signature, signed, key, { lowS: false, format: "der" });
  } catch {
    return false;
  }
}

/**
 * A passkey's ECDSA signature on P-256. The key is the 33-byte compressed point. `verify` insists that the phone
 * checked it was the person. Which site the passkey belongs to is for whoever pinned the key to compare.
 */
export const webauthnP256: Suite = addSuite({
  name: "webauthn-p256",
  secretBytes: 32,
  keyBytes: 33,
  // It varies: the browser's JSON is part of it.
  sigBytes: 0,
  publicKey: (secret) => p256.getPublicKey(secret, true),
  sign: () => {
    throw new Error("only a browser can sign with a passkey");
  },
  verify,
});

/** Whether this is a P-256 public key as `also` writes one: the 33-byte point, base64url, in its only spelling. */
export function isP256Key(key: string): boolean {
  try {
    const bytes = fromB64(key);
    return bytes.length === 33 && toB64(p256.Point.fromBytes(bytes).toBytes(true)) === key;
  } catch {
    return false;
  }
}
