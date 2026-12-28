import { bytesToHex, concatBytes, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { openGrantEvent, sha256Hex, type Grant } from "./grant.ts";
import { jcs } from "./jcs.ts";
import { KIND } from "./kinds.ts";
import { eventId, verifyEvent, type NostrEvent } from "./nostr.ts";
import { checkCode, checkPasskey, FRESH, openStatus, packGrant, statusTemplate, unpackGrant, type CodeCheck, type GrantStatus } from "./pack.ts";

// What a seal's lines say. A still seal holds a few dozen bytes and a moving one as many as it's given time for, so
// there are several things to put in one. Each says more than the one before:
//
//   mark    33 bytes   which permission this is, exactly: its id, which is a hash of every word of it
//   stamp   79 bytes   the start of that id, and its issuer's signature that it was still good at a moment
//   grant   300 and up the signed permission itself, with the stamp: checked with nothing else in hand
//   answer  79 bytes   a stamp signed for one reader, who asked with a challenge. The grant can follow it
//
// A mark, a stamp and an answer point at a permission the reader holds already or goes and fetches, unless the grant
// follows. Nothing is signed for a seal that isn't signed anyway: a stamp's signature is the status event's own, an
// answer's is a status event's with the reader's challenge in it, and a grant's is the grant event's.
//
// A fifth kind of seal isn't a proof. It's the reader's challenge, for the device that answers to read (below).

const KINDS = ["mark", "stamp", "grant", "answer"] as const;
export type ProofKind = (typeof KINDS)[number];
const CHALLENGE = 5;
/** Single facts of a permission, without the rest (facts.ts). */
const FACTS_KIND = 6;

/** In the order pack.ts writes them. Only ever add to the end. */
const STATES = ["active", "used", "expired", "revoked"] as const;

/** How much of a grant's id a stamp has room for, in bytes. Enough to find it by; the signature is over all of it. */
const START = 8;
/** A stamp counts uses in fourteen bits. */
const MOST_USES = 2 ** 14 - 1;
/** A stamp's length, and an answer's before any grant that follows it. */
const STAMP = 15 + 64;
const ANSWER = 4;

export type SealProof =
  | { kind: "mark"; grant: string }
  | { kind: "stamp"; grant: string; status: GrantStatus["status"]; used: number; at: number; sig: string }
  | { kind: "grant"; event: NostrEvent; status?: NostrEvent }
  /** `event` is the grant, when it came along. */
  | { kind: "answer"; grant: string; status: GrantStatus["status"]; used: number; at: number; sig: string; event?: NostrEvent };

/** A grant's id as a seal's bytes. */
export function markOf(grant: Grant | string): Uint8Array {
  const id = typeof grant === "string" ? grant : grant.id;
  if (!/^[0-9a-f]{64}$/.test(id)) throw new TypeError("not a grant's id");
  return concatBytes(Uint8Array.of(1), hexToBytes(id));
}

/** A status event's few facts and its signature, after the byte that says which kind of seal it is. */
function stamped(kind: number, status: NostrEvent): Uint8Array {
  const s = JSON.parse(status.content) as GrantStatus & { for?: string };
  const state = STATES.indexOf(s.status);
  if (state < 0 || !Number.isInteger(s.used) || s.used < 0 || s.used > MOST_USES || !Number.isInteger(s.at) || s.at < 0 || s.at >= 2 ** 32) throw new RangeError("this status doesn't fit a stamp");
  const out = new Uint8Array(STAMP);
  out[0] = kind;
  out.set(hexToBytes(s.grant).subarray(0, START), 1);
  const view = new DataView(out.buffer);
  view.setUint16(9, (state << 14) | s.used);
  view.setUint32(11, s.at);
  out.set(hexToBytes(status.sig), 15);
  // Put back together it has to be the same event, or its signature is for something else.
  if (kind === ANSWER && typeof s.for !== "string") throw new Error("this status doesn't answer a challenge");
  const again = { v: 0, grant: s.grant, status: s.status, used: s.used, at: s.at, ...(kind === ANSWER ? { for: s.for } : {}) } as GrantStatus;
  if (whole(statusTemplate(again), status.pubkey, status.sig).id !== status.id) throw new Error("this status can't be stamped without changing it");
  return out;
}

/** What a grant's issuer said about it, as a seal's bytes. Throws if it isn't a status okayed could have signed. */
export function stampOf(status: NostrEvent): Uint8Array {
  return stamped(2, status);
}

/** A signed grant, and what its issuer last said about it, as a seal's bytes. Too long for a still seal. */
export function grantProof(event: NostrEvent, status?: NostrEvent): Uint8Array {
  return concatBytes(Uint8Array.of(3), packGrant(event, status));
}

// ---------- asked and answered ----------
//
// A stamp shows that a permission was good a moment ago. It doesn't show that the screen it's on is its holder's: a
// stamp filmed in one place and shown in another, live, is as fresh there. So a reader that cares asks first. It shows
// a challenge, a few random characters, as a small seal or as eight letters to type. The holder's okayed signs a
// status with those characters in it, and that's the answer. Nobody could have filmed it before the reader asked.
//
// One thing it can't stop: someone standing between the two, who passes the challenge on to the holder as their own
// and the answer back. So a challenge can carry who's asking, which is signed with the rest, and the holder's device
// shows it before it answers. The name is whatever the reader calls itself; a person has to find it plausible.

/** What a reader asks with: eight characters nobody could guess, and what the reader calls itself. */
export interface Challenge {
  code: string;
  who?: string;
}

/** Crockford's alphabet: no I, L, O or U, so a code reads the same aloud or typed in a hurry. */
const LETTERS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/** A name is at most this many bytes, so a challenge fits the smallest still seal. */
const MOST_WHO = 34;

const nameOf = (who: string | undefined): string | undefined => {
  const name = who?.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (name && utf8ToBytes(name).length > MOST_WHO) throw new RangeError(`a reader's name is at most ${MOST_WHO} bytes`);
  return name || undefined;
};

const letters = (five: Uint8Array): string => {
  let n = 0n;
  for (const b of five) n = (n << 8n) | BigInt(b);
  let out = "";
  for (let i = 0; i < 8; i++) out = LETTERS[Number((n >> BigInt(5 * i)) & 31n)] + out;
  return out;
};

/** A code as typed or read aloud: any case, spaces and dashes anywhere, O for 0, I or L for 1. Throws if it isn't one. */
function codeOf(typed: string): string {
  const code = typed.toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  if (code.length !== 8 || [...code].some((c) => !LETTERS.includes(c))) throw new Error("a challenge is eight letters and digits");
  return code;
}

/** A new challenge. Make one for each seal that's checked, and don't use it twice. */
export function newChallenge(who?: string, random: (bytes: Uint8Array) => Uint8Array = (b) => crypto.getRandomValues(b)): Challenge {
  const name = nameOf(who);
  return { code: letters(random(new Uint8Array(5))), ...(name ? { who: name } : {}) };
}

/** A challenge as a seal's bytes, for the reader to show and the holder's device to read. */
export function challengeSeal(c: Challenge): Uint8Array {
  const code = codeOf(c.code);
  let n = 0n;
  for (const ch of code) n = (n << 5n) | BigInt(LETTERS.indexOf(ch));
  const five = Uint8Array.from({ length: 5 }, (_, i) => Number((n >> BigInt(8 * (4 - i))) & 255n));
  return concatBytes(Uint8Array.of(CHALLENGE), five, utf8ToBytes(nameOf(c.who) ?? ""));
}

/** A challenge from its seal's bytes, or from the eight characters someone typed. Throws if it's neither. */
export function readChallenge(from: Uint8Array | string): Challenge {
  if (typeof from === "string") return { code: codeOf(from) };
  if (from[0] !== CHALLENGE || from.length < 6 || from.length > 6 + MOST_WHO) throw new Error("not a challenge");
  const who = nameOf(new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(from.subarray(6)));
  return { code: letters(from.subarray(1, 6)), ...(who ? { who } : {}) };
}

/** What a status says it's for, when it answers a challenge. */
export function challengeFor(c: Challenge): string {
  const who = nameOf(c.who);
  return who ? `${codeOf(c.code)} ${who}` : codeOf(c.code);
}

/** A status that answers a challenge, to sign as any other: `statusEvent(answerTo(status, challenge), key)`. */
export function answerTo(status: GrantStatus, c: Challenge): GrantStatus {
  return { ...status, for: challengeFor(c) } as GrantStatus;
}

/**
 * A signed answer as a seal's bytes: as long as a stamp, or with the signed grant after it, for a reader that doesn't
 * hold the permission. Throws if the status doesn't answer a challenge.
 */
export function answerOf(status: NostrEvent, grant?: NostrEvent): Uint8Array {
  const stamp = stamped(ANSWER, status);
  return grant ? concatBytes(stamp, packGrant(grant)) : stamp;
}

const whole = (t: ReturnType<typeof statusTemplate>, pubkey: string, sig: string): NostrEvent => {
  const unsigned = { ...t, pubkey };
  return { ...unsigned, id: eventId(unsigned), sig };
};

/** A seal's bytes taken apart. Nothing in it has been checked: that's `checkProof`. Throws if it's none of these. */
export function readProof(bytes: Uint8Array): SealProof {
  const kind = KINDS[bytes[0]! - 1];
  if (kind === "mark") {
    if (bytes.length !== 33) throw new Error("not a mark");
    return { kind, grant: bytesToHex(bytes.subarray(1)) };
  }
  if (kind === "stamp" || kind === "answer") {
    if (kind === "stamp" ? bytes.length !== STAMP : bytes.length < STAMP) throw new Error(`not ${kind === "stamp" ? "a stamp" : "an answer"}`);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const said = view.getUint16(9);
    const stamp = { grant: bytesToHex(bytes.subarray(1, 1 + START)), status: STATES[said >> 14]!, used: said & MOST_USES, at: view.getUint32(11), sig: bytesToHex(bytes.subarray(15, STAMP)) };
    if (kind === "stamp" || bytes.length === STAMP) return { kind, ...stamp };
    const { event, status } = unpackGrant(bytes.subarray(STAMP));
    if (status) throw new Error("an answer's grant comes without a status of its own");
    return { kind, ...stamp, event };
  }
  if (kind === "grant") return { kind, ...unpackGrant(bytes.subarray(1)) };
  throw new Error("not a kind of proof this can read");
}

export type ApproverCheck = { ok: true; approver: string; known: boolean } | { ok: false; reason: string };

/** A request waits a day at most before it's answered, as pack.ts has it for a passkey. */
const LONGEST_WAIT = 86_400;

/**
 * That an approver app said yes to exactly this grant. Its signed answer is the grant's proof, as a passkey's is when
 * a passkey was used, and it's checked the same way: the signature, that it allowed, and that what it allowed is this
 * grant as it was put to the person. Whose app it is, only a reader that knew its key before can say (`approvers`).
 */
export function checkApprover(g: Grant, approvers: Iterable<string> = []): ApproverCheck {
  if (g.assurance.method !== "approver") return { ok: false, reason: "no approver app was used" };
  try {
    const p = g.assurance.proof as { approver: string; event: unknown };
    const e = p.event;
    if (!verifyEvent(e) || e.kind !== KIND.approval) return { ok: false, reason: "the app's approval isn't a signed approval" };
    if (e.pubkey !== p.approver) return { ok: false, reason: "the approval is signed by another key than the grant names" };
    const said = JSON.parse(e.content) as { v: number; verdict: string; binding: { draft: string } };
    if (said.v !== 0 || said.verdict !== "allow") return { ok: false, reason: "the app didn't allow it" };
    if (e.tags.find((t) => t[0] === "x")?.[1] !== sha256Hex(jcs(said.binding))) return { ok: false, reason: "the app signed another request" };
    // What it allowed is the draft as it was proposed, some seconds before the grant was issued with the same length.
    const { id: _id, v: _v, iss: _i, assurance: _a, nonce: _n, ...draft } = g;
    const [head, middle, tail] = jcs({ ...draft, nbf: "\u0001", exp: "\u0002" }).split(/"\\u000[12]"/) as [string, string, string];
    let found = false;
    for (let earlier = 0; earlier <= LONGEST_WAIT && !found; earlier++) found = sha256Hex(`${head}${g.exp - earlier}${middle}${g.nbf - earlier}${tail}`) === said.binding.draft;
    if (!found) return { ok: false, reason: "the app approved something other than this" };
    return { ok: true, approver: e.pubkey, known: [...approvers].includes(e.pubkey) };
  } catch {
    return { ok: false, reason: "the app's approval can't be read" };
  }
}

export interface ProofOptions {
  /** The time, in seconds. */
  now: number;
  /** Issuers' keys the reader already knew. Anyone can make a key, so a signature by another proves little. */
  trusted?: Iterable<string>;
  /** Approver apps' keys the reader already knew, for a permission that one of them approved. */
  approvers?: Iterable<string>;
  /** Signed grants the reader holds, for a mark or a stamp to point at. */
  held?: Iterable<NostrEvent>;
  /** The challenge this reader set. With one, nothing but a seal that answers it is good. */
  challenge?: Challenge;
}

export type ProofCheck =
  | { ok: false; reason: string }
  /** It names a permission the reader doesn't hold. Fetch the grant whose id starts with `id` and check again. */
  | { ok: true; kind: ProofKind; id: string; found: false }
  /**
   * `named` comes with an answer: whether it was signed for this reader by name, which the holder's device showed them
   * when it read the challenge's seal. An answer to a code that was typed in has the code and no name.
   */
  | ({ kind: ProofKind; id: string; found: true; named?: boolean; approver: ApproverCheck } & Extract<CodeCheck, { ok: true }>);

/** Everything a seal's bytes show, with what the reader already holds and without asking anyone. */
export function checkProof(bytes: Uint8Array, { now, trusted = [], approvers = [], held = [], challenge }: ProofOptions): ProofCheck {
  const kind = KINDS[bytes[0]! - 1];
  if (bytes[0] === CHALLENGE) return { ok: false, reason: "this is a reader's challenge, not a proof" };
  // A reader that asked takes nothing but an answer, or a seal filmed somewhere else would do as well.
  if (challenge && kind !== "answer") return { ok: false, reason: "it doesn't answer this reader's challenge" };
  if (bytes[0] === FACTS_KIND) return { ok: false, reason: "this shows single facts of a permission, which checkFacts reads" };
  if (bytes[0] === 9 || bytes[0] === 10) return { ok: false, reason: "the proof behind this comes another way (docs/handoff.md)" };
  if (kind === "answer" && !challenge) return { ok: false, reason: "it answers a challenge, and this reader set none" };
  if (kind === "grant") {
    const check = checkCode(bytes.subarray(1), { trusted, now });
    return check.ok ? { ...check, kind: "grant", id: check.grant.id, found: true, approver: checkApprover(check.grant, approvers) } : check;
  }
  let proof: Exclude<SealProof, { kind: "grant" }>;
  try {
    proof = readProof(bytes) as typeof proof;
  } catch (e) {
    return { ok: false, reason: `not a proof (${e instanceof Error ? e.message : "unreadable"})` };
  }
  let wrong: string | undefined;
  // The grant that came with an answer is looked at like one the reader held.
  for (const event of proof.kind === "answer" && proof.event ? [proof.event, ...held] : held) {
    const open = openGrantEvent(event);
    if (!open.ok || !open.grant.id.startsWith(proof.grant)) continue;
    const g = open.grant;
    let said: GrantStatus | undefined;
    let named: boolean | undefined;
    if (proof.kind !== "mark") {
      // The signature is all a seal has room for, so what was signed is put back together and tried. An answer is to
      // the challenge with the reader's name, as its seal gave it, or to the code alone, as someone typed it.
      const asked = proof.kind === "answer" ? [...new Set([challengeFor(challenge!), codeOf(challenge!.code)])].map((to) => ({ for: to })) : [{}];
      const signed = asked.map((to) => openStatus(whole(statusTemplate({ v: 0, grant: g.id, status: proof.status, used: proof.used, at: proof.at, ...to } as GrantStatus), g.iss, proof.sig), g));
      const status = signed.find((one) => one.ok);
      if (!status?.ok) {
        wrong = proof.kind === "answer" ? "the answer isn't its issuer's, or it's to another challenge" : "the stamp isn't its issuer's";
        continue;
      }
      said = status.status;
      if (proof.kind === "answer") named = !!nameOf(challenge!.who) && signed[0]!.ok;
    }
    return { ok: true, kind: proof.kind, id: g.id, found: true, grant: g, event: event as NostrEvent, known: [...trusted].includes(g.iss), passkey: checkPasskey(g), approver: checkApprover(g, approvers), now: stateOf(g, said, now), ...(named === undefined ? {} : { named }) };
  }
  if (wrong) return { ok: false, reason: wrong };
  return { ok: true, kind: proof.kind, id: proof.grant, found: false };
}

/** As `checkCode` has it: good only if its issuer said so within the last minute. */
function stateOf(g: Grant, s: GrantStatus | undefined, now: number): Extract<CodeCheck, { ok: true }>["now"] {
  if (s && s.status !== "active") return { good: false, reason: s.status };
  if (now >= g.exp) return { good: false, reason: "expired" };
  if (now < g.nbf - FRESH) return { good: false, reason: "not valid yet" };
  if (!s) return { good: undefined, reason: "nobody has said whether it's still good" };
  if (Math.abs(now - s.at) > FRESH) return { good: undefined, reason: "this code is old" };
  return { good: true, at: s.at, left: Math.max(0, g.uses - s.used) };
}
