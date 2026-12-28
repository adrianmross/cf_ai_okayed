import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import type { GrantBody } from "@okayed/engine";
import type { Grant } from "./grant.ts";
import { jcs } from "./jcs.ts";
import { eventId, verifyEvent, type NostrEvent } from "./nostr.ts";
import { FRESH, statusTemplate, type GrantStatus } from "./pack.ts";

// Experimental. One fact of a permission, shown without the rest of it.
//
// The issuer hashes each field of the grant with a salt of its own, builds a hash tree over the hashes, and signs the
// tree's root inside an ordinary status. The holder shows that status and, for each field it chooses to show, the
// salt, the value, and the hashes beside its way up the tree. A reader hashes its way up and has to arrive at the root
// that was signed. A field that isn't shown stays inside a hash of something salted, which says nothing about it.
// The salted hashes are SD-JWT's (RFC 9901); the tree in place of its list is what keeps a seal short, since one fact
// then costs three hashes and not all eight.
//
// What it doesn't hide: the grant's id, so two seals of one permission can be matched; how many fields there are;
// and how many uses are spent, which every status says.
//
// A hash is cut to 16 bytes. That leaves 128 bits against someone finding another value for a hash that's signed,
// which is what a holder would need. It leaves 64 against an issuer making two values with one hash, and an issuer
// that wanted to lie could sign the lie outright.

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

/** A field to show: where its hash sits among the others, and the hashes beside its way up to the root. */
export interface Shown extends Salted {
  at: number;
  path: string[];
}

/** What a status says about a grant's fields: how many there are, and the root of the tree over their hashes. */
export interface Vouched {
  of: number;
  root: string;
}

const KIND_FACTS = 6;
const SALT = 16;
const HASH = 16;
const STATES = ["active", "used", "expired", "revoked"] as const;
const MOST_USES = 2 ** 14 - 1;
const MOST_FACTS = 64;
/** Kind, the grant's id, the state and uses spent, when, the signature, how many fields there are and how many are shown. */
const HEAD = 1 + 32 + 2 + 4 + 64 + 2;

const cut = (bytes: Uint8Array) => bytesToHex(sha256(bytes).subarray(0, HASH));
/** A leaf and a node are hashed differently, so neither can be passed off as the other. */
const node = (left: string, right: string) => cut(concatBytes(Uint8Array.of(1), hexToBytes(left), hexToBytes(right)));
/** What fills a tree out to a power of two. Nothing hashes to it. */
const EMPTY = cut(utf8ToBytes("okayed/facts/empty"));
const depthOf = (count: number) => Math.ceil(Math.log2(Math.max(1, count)));

/** What stands for a field in the tree. */
export function leafOf({ salt, name, value }: Salted): string {
  return cut(concatBytes(Uint8Array.of(0), utf8ToBytes(jcs([salt, name, value]))));
}

/** Every level of the tree, leaves first. They're sorted, so where one sits says nothing about which field it is. */
function treeOf(salted: Salted[]): string[][] {
  if (salted.length < 1 || salted.length > MOST_FACTS) throw new RangeError(`a tree is over 1 to ${MOST_FACTS} fields`);
  const leaves = salted.map(leafOf).sort();
  if (new Set(leaves).size !== leaves.length) throw new Error("two fields have the same hash: use a new salt for each");
  let level = [...leaves, ...Array<string>((1 << depthOf(leaves.length)) - leaves.length).fill(EMPTY)];
  const levels = [level];
  while (level.length > 1) levels.push((level = level.flatMap((left, i) => (i % 2 ? [] : [node(left, level[i + 1]!)]))));
  return levels;
}

/** The root a fact's hash comes to, up the hashes beside it. */
function rootFrom(leaf: string, at: number, path: string[]): string {
  return path.reduce((hash, beside, level) => ((at >> level) & 1 ? node(beside, hash) : node(hash, beside)), leaf);
}

/** How many fields there are and the root of the tree over them: what's signed to vouch for them. */
export function vouchFor(salted: Salted[]): Vouched {
  return { of: salted.length, root: treeOf(salted).at(-1)![0]! };
}

/** The root that shown facts come to, which has to be the one that was signed. Undefined if they don't agree on one. */
export function rootOf(shown: readonly Shown[], of: number): string | undefined {
  let root: string | undefined;
  for (const f of shown) {
    const comes = rootFrom(leafOf(f), f.at, f.path);
    if (f.at >= of || f.path.length !== depthOf(of) || (root ??= comes) !== comes) return undefined;
  }
  return root;
}

/** Shown facts as a seal carries them: where each sits, its salt, what it says, and the hashes beside its way up. */
export function packShown(shown: readonly Shown[]): Uint8Array {
  return concatBytes(
    ...shown.map((f) => {
      const said = utf8ToBytes(jcs([f.name, f.value]));
      if (said.length >= 2 ** 16) throw new RangeError("a fact this long doesn't fit a seal");
      return concatBytes(Uint8Array.of(f.at), hexToBytes(f.salt), Uint8Array.of(said.length >> 8, said.length & 255), said, ...f.path.map((h) => hexToBytes(h)));
    }),
  );
}

/** `count` shown facts from `bytes`, of a grant with `of` fields. Throws if they aren't there, or more follows them. */
export function unpackShown(bytes: Uint8Array, count: number, of: number): Shown[] {
  if (of < 1 || of > MOST_FACTS || count > of) throw new Error("not a count of facts");
  let at = 0;
  const take = (length: number) => {
    if (bytes.length < at + length) throw new Error("cut short");
    return bytes.subarray(at, (at += length));
  };
  const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false });
  const shown: Shown[] = [];
  for (let i = 0; i < count; i++) {
    const where = take(1)[0]!;
    const salt = bytesToHex(take(SALT));
    const length = (take(1)[0]! << 8) | take(1)[0]!;
    const said: unknown = JSON.parse(text.decode(take(length)));
    if (!Array.isArray(said) || said.length !== 2 || !FACTS.includes(said[0])) throw new Error("not a fact");
    shown.push({ salt, name: said[0] as FactName, value: said[1], at: where, path: Array.from({ length: depthOf(of) }, () => bytesToHex(take(HASH))) });
  }
  if (at !== bytes.length) throw new Error("more than it should hold");
  return shown;
}

/** The fields shown, by name. Undefined if one is there twice. */
export function namedFacts(shown: readonly Shown[]): Partial<Facts> | undefined {
  const facts: Partial<Record<FactName, unknown>> = {};
  for (const f of shown) {
    if (f.name in facts) return undefined;
    facts[f.name] = f.value;
  }
  return facts as Partial<Facts>;
}

/**
 * Every field of a grant with a salt of its own. The issuer keeps these with the grant, or makes the salts again
 * from a secret, and hands out only the ones that are to be shown.
 */
export function saltFacts(g: Grant, salt: (name: FactName) => Uint8Array = () => crypto.getRandomValues(new Uint8Array(SALT))): Salted[] {
  return FACTS.map((name) => {
    const s = salt(name);
    if (s.length !== SALT) throw new RangeError(`a salt is ${SALT} bytes`);
    return { salt: bytesToHex(s), name, value: g[name] };
  });
}

/** A status that also vouches for a grant's fields, to sign as any other: `statusEvent(factStatus(status, salted), key)`. */
export function factStatus(status: GrantStatus, salted: Salted[]): GrantStatus {
  return { ...status, facts: vouchFor(salted) } as GrantStatus;
}

/** The fields to show, each with its way up the tree. The holder needs these and none of the other salts. */
export function showFacts(salted: Salted[], names: readonly FactName[]): Shown[] {
  const levels = treeOf(salted);
  return names.map((name) => {
    const fact = salted.find((f) => f.name === name);
    if (!fact) throw new Error(`there's no ${name} to show`);
    const at = levels[0]!.indexOf(leafOf(fact));
    return { ...fact, at, path: levels.slice(0, -1).map((level, i) => level[(at >> i) ^ 1]!) };
  });
}

const whole = (s: GrantStatus, pubkey: string, sig: string): NostrEvent => {
  const unsigned = { ...statusTemplate(s), pubkey };
  return { ...unsigned, id: eventId(unsigned), sig };
};

/** A signed status and the facts to show with it, as a seal's bytes. Throws if the status doesn't vouch for them. */
export function factsOf(status: NostrEvent, shown: Shown[]): Uint8Array {
  const s = JSON.parse(status.content) as GrantStatus & { facts?: Vouched };
  const state = STATES.indexOf(s.status);
  const vouched = s.facts;
  if (!vouched || !Number.isInteger(vouched.of) || vouched.of < 1 || vouched.of > MOST_FACTS || typeof vouched.root !== "string") throw new Error("this status doesn't vouch for any facts");
  if (state < 0 || !Number.isInteger(s.used) || s.used < 0 || s.used > MOST_USES || !Number.isInteger(s.at) || s.at < 0 || s.at >= 2 ** 32) throw new RangeError("this status doesn't fit a seal");
  if (shown.length > vouched.of) throw new RangeError("more facts than the grant has");
  const head = new Uint8Array(HEAD);
  const view = new DataView(head.buffer);
  head[0] = KIND_FACTS;
  head.set(hexToBytes(s.grant), 1);
  view.setUint16(33, (state << 14) | s.used);
  view.setUint32(35, s.at);
  head.set(hexToBytes(status.sig), 39);
  head[103] = vouched.of;
  head[104] = shown.length;
  // Put back together it has to be the same event, or its signature is for something else.
  const again = { v: 0, grant: s.grant, status: s.status, used: s.used, at: s.at, facts: { of: vouched.of, root: vouched.root } } as GrantStatus;
  if (whole(again, status.pubkey, status.sig).id !== status.id) throw new Error("this status can't be shown without changing it");
  if (shown.length && rootOf(shown, vouched.of) !== vouched.root) throw new Error(`the status doesn't vouch for ${shown.length === 1 ? `this ${shown[0]!.name}` : "these facts"}`);
  // With nothing shown there's no way up the tree to take, so the root goes in as it is.
  return concatBytes(head, shown.length ? packShown(shown) : hexToBytes(vouched.root));
}

interface Read {
  status: GrantStatus;
  of: number;
  sig: string;
  /** With nothing shown, the root as the seal gives it. */
  root?: string;
  shown: Shown[];
}

function readFacts(bytes: Uint8Array): Read {
  if (bytes[0] !== KIND_FACTS || bytes.length < HEAD) throw new Error("too short");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const packed = view.getUint16(33);
  const of = bytes[103]!;
  const count = bytes[104]!;
  const rest = bytes.subarray(HEAD);
  if (!count && rest.length !== HASH) throw new Error("no root");
  return {
    status: { v: 0, grant: bytesToHex(bytes.subarray(1, 33)), status: STATES[packed >> 14]!, used: packed & MOST_USES, at: view.getUint32(35) },
    of,
    sig: bytesToHex(bytes.subarray(39, 103)),
    ...(count ? {} : { root: bytesToHex(rest) }),
    shown: unpackShown(count ? rest : new Uint8Array(0), count, of),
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
  const { status, of, sig, shown } = read;
  const facts = namedFacts(shown);
  if (!facts) return { ok: false, reason: "it shows two values for one field" };
  // Each fact has to come to the same root, and that root has to be the one under the signature.
  const root = shown.length ? rootOf(shown, of) : read.root;
  if (!root) return { ok: false, reason: "it shows something its issuer didn't vouch for" };
  const signed = { ...status, facts: { of, root } } as GrantStatus;
  const issuer = [...trusted].find((key) => verifyEvent(whole(signed, key, sig)));
  if (!issuer) return { ok: false, reason: shown.length ? "it isn't signed by an issuer this reader knows, or it shows something that issuer didn't vouch for" : "it isn't signed by an issuer this reader knows" };
  const common = { ok: true as const, id: status.grant, issuer, shown: facts, hidden: of - shown.length, used: status.used };
  if (status.status !== "active") return { ...common, now: { good: false, reason: status.status } };
  if (typeof facts.exp === "number" && now >= facts.exp) return { ...common, now: { good: false, reason: "expired" } };
  if (Math.abs(now - status.at) > FRESH) return { ...common, now: { good: undefined, reason: "this seal is old" } };
  return { ...common, now: { good: true, at: status.at } };
}
