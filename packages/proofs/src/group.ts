import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { FRESH, jcs, namedFacts, packShown, rootOf, showFacts, unpackShown, vouchFor, type FactName, type Facts, type Salted, type Shown, type Vouched } from "@okayed/grant";
import { ringOf, ringSign, ringSize, ringVerify } from "./ring.ts";

// Experimental. A seal that says: someone in this group holds a permission that's good right now, and here is part
// of what it allows. It doesn't say who.
//
// It's a seal of facts (packages/grant/src/facts.ts) signed by a ring in place of one issuer. The reader brings the
// group's keys, which it knew already, and learns that one of them vouched. The permission's id is left out, since
// with it a reader could go and ask each member's okayed whose it is.
//
// okayed's service can't make one yet: its signer signs events with one key and doesn't hand that key out.

const KIND_GROUP = 7;
const STATES = ["active", "used", "expired", "revoked"] as const;
type State = (typeof STATES)[number];
/** Kind, how it stands, when, how many fields and how many shown, and how many keys the ring had. */
const HEAD = 1 + 1 + 4 + 2 + 1;
const HASH = 16;

/** What the ring signs: how the permission stands, when that was said, and the root over its fields. */
const said = (status: State, at: number, facts: Vouched) => sha256(utf8ToBytes(`okayed/group/v0\n${jcs({ at, facts: { of: facts.of, root: facts.root }, status, v: 0 })}`));

/**
 * A seal's bytes from one of the group: the permission's standing now, signed so that it could be any of them, and
 * the fields to show. `salted` is every field with its salt (`saltFacts`), which the signer keeps to itself.
 */
export function groupSeal(keys: Iterable<string>, secretKey: Uint8Array, stands: { status: State; at: number }, salted: Salted[], show: readonly FactName[]): Uint8Array {
  const ring = ringOf(keys);
  const facts = vouchFor(salted);
  const shown = showFacts(salted, show);
  if (!Number.isInteger(stands.at) || stands.at < 0 || stands.at >= 2 ** 32 || !STATES.includes(stands.status)) throw new RangeError("this standing doesn't fit a seal");
  const head = new Uint8Array(HEAD);
  head[0] = KIND_GROUP;
  head[1] = STATES.indexOf(stands.status);
  new DataView(head.buffer).setUint32(2, stands.at);
  head[6] = facts.of;
  head[7] = shown.length;
  head[8] = ring.length;
  return concatBytes(head, ringSign(said(stands.status, stands.at, facts), ring, secretKey), shown.length ? packShown(shown) : hexToBytes(facts.root));
}

export type GroupCheck =
  | { ok: false; reason: string }
  | {
      ok: true;
      /** How many keys it could have been. */
      group: number;
      shown: Partial<Facts>;
      /** How many of the permission's fields were kept back. */
      hidden: number;
      now: { good: true; at: number } | { good: false; reason: string } | { good: undefined; reason: string };
    };

/** What a group's seal shows to a reader that knows the group's keys. Nothing in the result says which key signed. */
export function checkGroup(bytes: Uint8Array, { now, ring: keys }: { now: number; ring: Iterable<string> }): GroupCheck {
  let ring: string[];
  let shown: Shown[];
  let root: string | undefined;
  try {
    ring = ringOf(keys);
    if (bytes[0] !== KIND_GROUP || bytes.length < HEAD) throw new Error("too short");
    const rest = bytes.subarray(HEAD + ringSize(bytes[8]!));
    if (!bytes[7] && rest.length !== HASH) throw new Error("no root");
    shown = unpackShown(bytes[7] ? rest : new Uint8Array(0), bytes[7]!, bytes[6]!);
    root = bytes[7] ? rootOf(shown, bytes[6]!) : bytesToHex(rest);
  } catch (e) {
    return { ok: false, reason: `not a group's seal (${e instanceof Error ? e.message : "unreadable"})` };
  }
  const status = STATES[bytes[1]!];
  const at = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(2);
  const of = bytes[6]!;
  if (!status) return { ok: false, reason: "not a group's seal (no such standing)" };
  if (bytes[8] !== ring.length) return { ok: false, reason: `it was signed for a group of ${bytes[8]}, and this reader knows one of ${ring.length}` };
  const facts = namedFacts(shown);
  if (!facts) return { ok: false, reason: "it shows two values for one field" };
  if (!root) return { ok: false, reason: "it shows something nobody vouched for" };
  if (!ringVerify(said(status, at, { of, root }), ring, bytes.subarray(HEAD, HEAD + ringSize(ring.length)))) return { ok: false, reason: "nobody in this group signed it, or what it shows was changed" };
  const common = { ok: true as const, group: ring.length, shown: facts, hidden: of - shown.length };
  if (status !== "active") return { ...common, now: { good: false, reason: status } };
  if (typeof facts.exp === "number" && now >= facts.exp) return { ...common, now: { good: false, reason: "expired" } };
  if (Math.abs(now - at) > FRESH) return { ...common, now: { good: undefined, reason: "this seal is old" } };
  return { ...common, now: { good: true, at } };
}
