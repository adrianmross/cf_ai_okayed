/// <reference path="./bbs-signatures.d.ts" />
import * as bbs from "@digitalbazaar/bbs-signatures";
import { concatBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { challengeFor, FACTS, FRESH, jcs, type Challenge, type FactName, type Facts } from "@okayed/grant";

// Experimental. Part of a permission in a seal that can't be matched with another seal of the same permission.
//
// A seal of facts carries its issuer's signature, which is the same bytes every time it's shown, so two readers who
// compare notes know they saw one permission. Here the issuer signs the fields with a BBS signature and the holder
// never shows it. For each showing it makes a proof from it: that it holds this issuer's signature over these fields,
// with the ones it chose in the open. Every proof is made with new random numbers, and two of them have nothing in
// common but what they show. A field that's kept back needs no salt, since the proof says nothing about it at all.
//
// What can still tie two seals together: what they show; the issuer's key (where one issuer signs for one person,
// the key is that person); and the minute the issuer signed in, which is why the time is rounded. A reader also sees
// how many fields there are and which places the shown ones hold.
//
// The proof can be made for one reader's challenge, so it can't be filmed and shown to another. A seal of facts
// can't do that without going back to the issuer.
//
// BBS is an IETF draft (draft-irtf-cfrg-bbs-signatures), not an RFC yet, on the curve BLS12-381. That isn't the curve
// okayed signs with, so an issuer needs a second key for it, and okayed's service doesn't make these.

const SUITE = "BLS12-381-SHA-256";
const KIND_UNLINKED = 8;
const STATES = ["active", "used", "expired", "revoked"] as const;
type State = (typeof STATES)[number];
/** Set in the standing's byte when the proof was made for a reader's challenge. */
const ANSWERS = 0x80;
/** The issuer's time is rounded down to this many seconds, so everything it signs in a minute says the same time. */
const STEP = 60;
/** Kind, how it stands, when, how many fields and how many shown. */
const HEAD = 1 + 1 + 4 + 2;
/** A BBS proof with nothing kept back, and what each field kept back adds. */
const PROOF = 272;
const KEPT = 32;

export interface UnlinkedKey {
  secretKey: Uint8Array;
  /** 96 bytes. A reader that trusts this issuer knows it. */
  publicKey: Uint8Array;
}

/** A key for signing these. With a seed of 32 bytes or more it's the same key every time. */
export const unlinkedKey = (seed?: Uint8Array): Promise<UnlinkedKey> => bbs.generateKeyPair({ ciphersuite: SUITE, ...(seed ? { seed } : {}) });

/** What the issuer hands the holder, who shows none of it as it is. */
export interface Vouching {
  status: State;
  at: number;
  fields: Uint8Array[];
  signature: Uint8Array;
  publicKey: Uint8Array;
}

/** What's signed beside the fields, and shown with every proof: how the permission stands and the minute that was said. */
const header = (status: State, at: number) => utf8ToBytes(`okayed/unlinked/v0\n${jcs({ at, status })}`);
const asked = (to: string | undefined) => (to === undefined ? new Uint8Array(0) : utf8ToBytes(`okayed/unlinked/for\n${to}`));

/** The issuer's part: a signature over a grant's fields and how it stands now. 80 bytes, and the holder keeps it. */
export async function vouchUnlinked(key: UnlinkedKey, g: Facts, stands: { status: State; at: number }): Promise<Vouching> {
  if (!Number.isInteger(stands.at) || stands.at < 0 || stands.at >= 2 ** 32 || !STATES.includes(stands.status)) throw new RangeError("this standing doesn't fit a seal");
  const at = stands.at - (stands.at % STEP);
  const fields = FACTS.map((name) => utf8ToBytes(jcs([name, g[name]])));
  const signature = await bbs.sign({ ...key, header: header(stands.status, at), messages: fields, ciphersuite: SUITE });
  return { status: stands.status, at, fields, signature, publicKey: key.publicKey };
}

/**
 * The holder's part: a seal's bytes that show the chosen fields and prove the rest are signed too. Make one for each
 * showing. With a challenge it's good for the reader that set it and nobody else.
 */
export async function unlinkedSeal(v: Vouching, show: readonly FactName[], challenge?: Challenge): Promise<Uint8Array> {
  const open = [...new Set(show.map((name) => FACTS.indexOf(name)))].sort((a, b) => a - b);
  if (open.some((i) => i < 0)) throw new Error("there's no such field to show");
  const proof = await bbs.deriveProof({
    publicKey: v.publicKey,
    signature: v.signature,
    header: header(v.status, v.at),
    messages: v.fields,
    presentationHeader: asked(challenge && challengeFor(challenge)),
    disclosedMessageIndexes: open,
    ciphersuite: SUITE,
  });
  const head = new Uint8Array(HEAD);
  head[0] = KIND_UNLINKED;
  head[1] = STATES.indexOf(v.status) | (challenge ? ANSWERS : 0);
  new DataView(head.buffer).setUint32(2, v.at);
  head[6] = v.fields.length;
  head[7] = open.length;
  const shown = open.flatMap((i) => [Uint8Array.of(i, v.fields[i]!.length >> 8, v.fields[i]!.length & 255), v.fields[i]!]);
  return concatBytes(head, ...shown, proof);
}

export type UnlinkedCheck =
  | { ok: false; reason: string }
  | {
      ok: true;
      shown: Partial<Facts>;
      /** How many of the permission's fields were kept back. */
      hidden: number;
      /** Whether it was made for this reader's challenge, and whether for the challenge with the reader's name. */
      answered: boolean;
      named: boolean;
      now: { good: true; at: number } | { good: false; reason: string } | { good: undefined; reason: string };
    };

/** What one of these seals shows to a reader that knows its issuer's key. Give the challenge this reader set, if it set one. */
export async function checkUnlinked(bytes: Uint8Array, { now, trusted, challenge }: { now: number; trusted: Iterable<Uint8Array>; challenge?: Challenge }): Promise<UnlinkedCheck> {
  const open: number[] = [];
  const messages: Uint8Array[] = [];
  const shown: Partial<Record<FactName, unknown>> = {};
  let proof: Uint8Array;
  try {
    if (bytes[0] !== KIND_UNLINKED || bytes.length < HEAD + PROOF) throw new Error("too short");
    if (bytes[6] !== FACTS.length || bytes[7]! > FACTS.length) throw new Error("not a permission's fields");
    let at = HEAD;
    for (let n = 0; n < bytes[7]!; n++) {
      const i = bytes[at]!;
      const length = (bytes[at + 1]! << 8) | bytes[at + 2]!;
      const message = bytes.subarray(at + 3, at + 3 + length);
      if (message.length !== length || i >= FACTS.length || i <= (open.at(-1) ?? -1)) throw new Error("fields out of place");
      const [name, value] = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(message)) as [FactName, unknown];
      if (name !== FACTS[i]) throw new Error("a field in another's place");
      open.push(i);
      messages.push(message);
      shown[name] = value;
      at += 3 + length;
    }
    proof = bytes.subarray(at);
    if (proof.length !== PROOF + KEPT * (FACTS.length - open.length)) throw new Error("the proof is the wrong length");
  } catch (e) {
    return { ok: false, reason: `not an unlinked seal (${e instanceof Error ? e.message : "unreadable"})` };
  }
  const status = STATES[bytes[1]! & ~ANSWERS];
  const at = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(2);
  const answers = !!(bytes[1]! & ANSWERS);
  if (!status) return { ok: false, reason: "not an unlinked seal (no such standing)" };
  if (challenge && !answers) return { ok: false, reason: "it doesn't answer this reader's challenge" };
  if (answers && !challenge) return { ok: false, reason: "it answers a challenge, and this reader set none" };

  // An answer is to the challenge with the reader's name, as its seal gave it, or to the code alone, as someone typed it.
  const to = challenge ? [...new Set([challengeFor(challenge), challengeFor({ code: challenge.code })])] : [undefined];
  let named: boolean | undefined;
  for (const publicKey of trusted) {
    for (const [n, one] of to.entries()) {
      const good = await bbs
        .verifyProof({ publicKey, proof, header: header(status, at), presentationHeader: asked(one), disclosedMessages: messages, disclosedMessageIndexes: open, ciphersuite: SUITE })
        .catch(() => false);
      if (good) named = !!challenge?.who && n === 0;
      if (good) break;
    }
    if (named !== undefined) break;
  }
  if (named === undefined) return { ok: false, reason: answers ? "it isn't from an issuer this reader knows, it was changed, or it answers another challenge" : "it isn't from an issuer this reader knows, or it was changed" };

  const common = { ok: true as const, shown: shown as Partial<Facts>, hidden: FACTS.length - open.length, answered: answers, named };
  if (status !== "active") return { ...common, now: { good: false, reason: status } };
  if (typeof shown.exp === "number" && now >= shown.exp) return { ...common, now: { good: false, reason: "expired" } };
  // The issuer's time was rounded down by up to a minute, so one of these is old a minute later than a stamp is.
  if (now - at > FRESH + STEP || at - now > FRESH) return { ...common, now: { good: undefined, reason: "this seal is old" } };
  return { ...common, now: { good: true, at } };
}
