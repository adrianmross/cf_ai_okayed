import { schnorr, secp256k1 } from "@noble/curves/secp256k1.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";

export interface UnsignedEvent {
  kind: number;
  pubkey: string;
  created_at: number;
  tags: string[][];
  content: string;
}

export type EventTemplate = Omit<UnsignedEvent, "pubkey">;

export interface NostrEvent extends UnsignedEvent {
  id: string;
  sig: string;
}

const HEX32 = /^[0-9a-f]{64}$/;
const HEX64 = /^[0-9a-f]{128}$/;

/**
 * The secret key for the same x-only public key read as a compressed `02…` one, which is how a `did:key` writes it.
 * Libraries that sign with plain ECDSA (ES256K), such as UCAN's, need this one.
 */
export function evenSecret(secretKey: Uint8Array): Uint8Array {
  if (secp256k1.getPublicKey(secretKey, true)[0] === 0x02) return secretKey;
  const n = secp256k1.Point.Fn.ORDER;
  return hexToBytes((n - BigInt(`0x${bytesToHex(secretKey)}`)).toString(16).padStart(64, "0"));
}

/** ECDSA over the message's SHA-256 (ES256K), low S, 64 bytes, by the key's even form. */
export function signEs256k(message: Uint8Array, secretKey: Uint8Array): Uint8Array {
  return secp256k1.sign(message, evenSecret(secretKey));
}

/** Whether this is a usable BIP-340 public key: 32 bytes in lowercase hex, naming a point on the curve. */
export function isPublicKey(s: unknown): s is string {
  if (typeof s !== "string" || !HEX32.test(s)) return false;
  try {
    schnorr.utils.lift_x(BigInt(`0x${s}`));
    return true;
  } catch {
    return false;
  }
}

/** NIP-01 event id: sha256 of `[0, pubkey, created_at, kind, tags, content]`. */
export function eventId(e: UnsignedEvent): string {
  return bytesToHex(sha256(utf8ToBytes(JSON.stringify([0, e.pubkey, e.created_at, e.kind, e.tags, e.content]))));
}

export function publicKeyOf(secretKey: Uint8Array): string {
  return bytesToHex(schnorr.getPublicKey(secretKey));
}

export function signEvent(e: EventTemplate, secretKey: Uint8Array, auxRand?: Uint8Array): NostrEvent {
  const unsigned: UnsignedEvent = { ...e, pubkey: publicKeyOf(secretKey) };
  const id = eventId(unsigned);
  const sig = bytesToHex(schnorr.sign(hexToBytes(id), secretKey, auxRand));
  return { ...unsigned, id, sig };
}

/** Checks shape, id and signature. Never throws. */
export function verifyEvent(e: unknown): e is NostrEvent {
  try {
    if (!e || typeof e !== "object") return false;
    const x = e as NostrEvent;
    if (!Number.isInteger(x.kind) || !Number.isInteger(x.created_at) || typeof x.content !== "string") return false;
    if (!HEX32.test(x.pubkey) || !HEX32.test(x.id) || !HEX64.test(x.sig)) return false;
    if (!Array.isArray(x.tags) || !x.tags.every((t) => Array.isArray(t) && t.every((s) => typeof s === "string"))) return false;
    if (eventId(x) !== x.id) return false;
    return schnorr.verify(hexToBytes(x.sig), hexToBytes(x.id), hexToBytes(x.pubkey));
  } catch {
    return false;
  }
}

export function tag(e: { tags: string[][] }, name: string): string | undefined {
  return e.tags.find((t) => t[0] === name)?.[1];
}
