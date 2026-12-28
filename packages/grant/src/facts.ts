import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import type { GrantBody } from "@okayed/engine";
import type { Grant } from "./grant.ts";
import { jcs } from "./jcs.ts";
import { eventId, verifyEvent, type NostrEvent } from "./nostr.ts";
import { FRESH, statusTemplate, type GrantStatus } from "./pack.ts";

// Experimental, and not in the app. One fact of a permission, shown without the rest of it.
//
// The issuer hashes each field of the grant with a salt of its own and signs the list of hashes inside an ordinary
// status. The holder shows that status and, for each field it chooses to show, the salt and the value. A reader
// hashes those and finds them in the list. A field that isn't shown stays a hash of something salted, which says
// nothing about it. This is how SD-JWT does it (RFC 9901), with okayed's status event in place of a JWT.
//
// What it doesn't hide: the grant's id, so two seals of one permission can be matched; how many fields there are;
// and how many uses are spent, which every status says.
//
// A hash is cut to 16 bytes, so that eight of them fit a seal that moves for a second or two. That leaves 128 bits
// against someone finding another value for a hash that's signed, which is what a holder would need. It leaves 64
// against an issuer making two values with one hash, and an issuer that wanted to lie could sign the lie outright.

/** The fields that can be shown one at a time. */
export const FACTS = ["aud", "act", "res", "when", "nbf", "exp", "uses", "risk"] as const;
export type FactName = (typeof FACTS)[number];
export type Facts = Pick<GrantBody, FactName>;

/** A field with the salt that hides it until it's shown. The salt is 16 random bytes, in hex. */
export interface Salted {
  salt: string;
  name: FactName;
  value: unknown;
}

const KIND_FACTS = 6;
const SALT = 16;
const LEAF = 16;
const STATES = ["active", "used", "expired", "revoked"] as const;
const MOST_USES = 2 ** 14 - 1;
/** Kind, the grant's id, the state and uses spent, when, the signature, and how many hashes follow. */
const HEAD = 1 + 32 + 2 + 4 + 64 + 1;

/** What the issuer signs in place of a field. */
export function leafOf({ salt, name, value }: Salted): string {
  return bytesToHex(sha256(utf8ToBytes(jcs([salt, name, value]))).subarray(0, LEAF));
}

/**
 * Every field of a grant with a salt of its own. The issuer keeps these with the grant, or makes the salts again
 * from a secret, and hands them to nobody but the holder.
 */
export function saltFacts(g: Grant, salt: (name: FactName) => Uint8Array = () => crypto.getRandomValues(new Uint8Array(SALT))): Salted[] {
  return FACTS.map((name) => {
    const s = salt(name);
    if (s.length !== SALT) throw new RangeError(`a salt is ${SALT} bytes`);
    return { salt: bytesToHex(s), name, value: g[name] };
  });
}

/**
 * A status that also vouches for a grant's fields, to sign as any other: `statusEvent(factStatus(status, salted), key)`.
 * The hashes are sorted, so their order says nothing about which field is which.
 */
export function factStatus(status: GrantStatus, salted: Salted[]): GrantStatus {
  return { ...status, facts: salted.map(leafOf).sort() } as GrantStatus;
}

const whole = (s: GrantStatus, pubkey: string, sig: string): NostrEvent => {
  const unsigned = { ...statusTemplate(s), pubkey };
  return { ...unsigned, id: eventId(unsigned), sig };
};

/** A signed status and the facts to show with it, as a seal's bytes. Throws if the status doesn't vouch for them. */
export function factsOf(status: NostrEvent, shown: Salted[]): Uint8Array {
  const s = JSON.parse(status.content) as GrantStatus & { facts?: string[] };
  const state = STATES.indexOf(s.status);
  if (!Array.isArray(s.facts) || s.facts.length > 255) throw new Error("this status doesn't vouch for any facts");
  if (state < 0 || !Number.isInteger(s.used) || s.used < 0 || s.used > MOST_USES || !Number.isInteger(s.at) || s.at < 0 || s.at >= 2 ** 32) throw new RangeError("this status doesn't fit a seal");
  const head = new Uint8Array(HEAD);
  const view = new DataView(head.buffer);
  head[0] = KIND_FACTS;
  head.set(hexToBytes(s.grant), 1);
  view.setUint16(33, (state << 14) | s.used);
  view.setUint32(35, s.at);
  head.set(hexToBytes(status.sig), 39);
  head[HEAD - 1] = s.facts.length;
  // Put back together it has to be the same event, or its signature is for something else.
  const again = { v: 0, grant: s.grant, status: s.status, used: s.used, at: s.at, facts: s.facts } as GrantStatus;
  if (whole(again, status.pubkey, status.sig).id !== status.id) throw new Error("this status can't be shown without changing it");
  const parts = shown.map((f) => {
    if (!s.facts!.includes(leafOf(f))) throw new Error(`the status doesn't vouch for this ${f.name}`);
    const said = utf8ToBytes(jcs([f.name, f.value]));
    if (said.length >= 2 ** 16) throw new RangeError("a fact this long doesn't fit a seal");
    return concatBytes(hexToBytes(f.salt), Uint8Array.of(said.length >> 8, said.length & 255), said);
  });
  return concatBytes(head, ...s.facts.map((leaf) => hexToBytes(leaf)), ...parts);
}

interface Read {
  status: GrantStatus & { facts: string[] };
  sig: string;
  shown: Salted[];
}

function readFacts(bytes: Uint8Array): Read {
  if (bytes[0] !== KIND_FACTS || bytes.length < HEAD) throw new Error("too short");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const packed = view.getUint16(33);
  const count = bytes[HEAD - 1]!;
  let at = HEAD + count * LEAF;
  if (bytes.length < at) throw new Error("cut short");
  const facts = Array.from({ length: count }, (_, i) => bytesToHex(bytes.subarray(HEAD + i * LEAF, HEAD + (i + 1) * LEAF)));
  const shown: Salted[] = [];
  const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false });
  while (at < bytes.length) {
    if (bytes.length < at + SALT + 2) throw new Error("cut short");
    const salt = bytesToHex(bytes.subarray(at, at + SALT));
    const length = view.getUint16(at + SALT);
    at += SALT + 2;
    if (bytes.length < at + length) throw new Error("cut short");
    const said: unknown = JSON.parse(text.decode(bytes.subarray(at, at + length)));
    at += length;
    if (!Array.isArray(said) || said.length !== 2 || !FACTS.includes(said[0])) throw new Error("not a fact");
    shown.push({ salt, name: said[0] as FactName, value: said[1] });
  }
  return {
    status: { v: 0, grant: bytesToHex(bytes.subarray(1, 33)), status: STATES[packed >> 14]!, used: packed & MOST_USES, at: view.getUint32(35), facts },
    sig: bytesToHex(bytes.subarray(39, 103)),
    shown,
  };
}

export type FactsCheck =
  | { ok: false; reason: string }
  | {
      ok: true;
      /** The permission's id. The reader sees no more of it than `shown`. */
      id: string;
      /** Whose signature it is: one of the keys the reader already knew. */
      issuer: string;
      shown: Partial<Facts>;
      /** How many of its fields were kept back. */
      hidden: number;
      used: number;
      /** As `checkProof` has it. A seal doesn't say when the permission runs out unless `exp` is shown. */
      now: { good: true; at: number } | { good: false; reason: string } | { good: undefined; reason: string };
    };

/**
 * What a seal of facts shows: that an issuer the reader knows vouched, at a moment, for a permission with these
 * fields. Unlike `checkProof` it can't name a signer the reader doesn't know, since the seal doesn't carry the key.
 */
export function checkFacts(bytes: Uint8Array, { now, trusted }: { now: number; trusted: Iterable<string> }): FactsCheck {
  let read: Read;
  try {
    read = readFacts(bytes);
  } catch (e) {
    return { ok: false, reason: `not a seal of facts (${e instanceof Error ? e.message : "unreadable"})` };
  }
  const { status, sig, shown } = read;
  if (new Set(status.facts).size !== status.facts.length) return { ok: false, reason: "a hash is listed twice" };
  const issuer = [...trusted].find((key) => verifyEvent(whole(status, key, sig)));
  if (!issuer) return { ok: false, reason: "it isn't signed by an issuer this reader knows" };
  const facts: Partial<Record<FactName, unknown>> = {};
  for (const f of shown) {
    if (f.name in facts) return { ok: false, reason: `it shows two values for ${f.name}` };
    if (!status.facts.includes(leafOf(f))) return { ok: false, reason: "it shows something its issuer didn't vouch for" };
    facts[f.name] = f.value;
  }
  const common = { ok: true as const, id: status.grant, issuer, shown: facts as Partial<Facts>, hidden: status.facts.length - shown.length, used: status.used };
  if (status.status !== "active") return { ...common, now: { good: false, reason: status.status } };
  if (typeof facts.exp === "number" && now >= facts.exp) return { ...common, now: { good: false, reason: "expired" } };
  if (Math.abs(now - status.at) > FRESH) return { ...common, now: { good: undefined, reason: "this seal is old" } };
  return { ...common, now: { good: true, at: status.at } };
}
