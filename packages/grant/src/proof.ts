import { bytesToHex, concatBytes, hexToBytes } from "@noble/hashes/utils.js";
import { openGrantEvent, type Grant } from "./grant.ts";
import { eventId, type NostrEvent } from "./nostr.ts";
import { checkCode, checkPasskey, FRESH, openStatus, packGrant, statusTemplate, unpackGrant, type CodeCheck, type GrantStatus } from "./pack.ts";

// What a seal's lines say. A still seal holds a few dozen bytes and a moving one as many as it's given time for, so
// there are three things to put in one. Each says more than the one before and needs more room:
//
//   mark    33 bytes   which permission this is, exactly: its id, which is a hash of every word of it
//   stamp   79 bytes   the start of that id, and its issuer's signature that it was still good at a moment
//   grant   300 and up the signed permission itself, with the stamp: checked with nothing else in hand
//
// A mark and a stamp point at a permission the reader holds already or goes and fetches. Nothing is signed again for
// any of the three. A stamp's signature is the status event's own, and a grant's is the grant event's.

const KINDS = ["mark", "stamp", "grant"] as const;
export type ProofKind = (typeof KINDS)[number];

/** In the order pack.ts writes them. Only ever add to the end. */
const STATES = ["active", "used", "expired", "revoked"] as const;

/** How much of a grant's id a stamp has room for, in bytes. Enough to find it by; the signature is over all of it. */
const START = 8;
/** A stamp counts uses in fourteen bits. */
const MOST_USES = 2 ** 14 - 1;

export type SealProof =
  | { kind: "mark"; grant: string }
  | { kind: "stamp"; grant: string; status: GrantStatus["status"]; used: number; at: number; sig: string }
  | { kind: "grant"; event: NostrEvent; status?: NostrEvent };

/** A grant's id as a seal's bytes. */
export function markOf(grant: Grant | string): Uint8Array {
  const id = typeof grant === "string" ? grant : grant.id;
  if (!/^[0-9a-f]{64}$/.test(id)) throw new TypeError("not a grant's id");
  return concatBytes(Uint8Array.of(1), hexToBytes(id));
}

/** What a grant's issuer said about it, as a seal's bytes. Throws if it isn't a status okayed could have signed. */
export function stampOf(status: NostrEvent): Uint8Array {
  const s = JSON.parse(status.content) as GrantStatus;
  const state = STATES.indexOf(s.status);
  if (state < 0 || !Number.isInteger(s.used) || s.used < 0 || s.used > MOST_USES || !Number.isInteger(s.at) || s.at < 0 || s.at >= 2 ** 32) throw new RangeError("this status doesn't fit a stamp");
  const out = new Uint8Array(15 + 64);
  out[0] = 2;
  out.set(hexToBytes(s.grant).subarray(0, START), 1);
  const view = new DataView(out.buffer);
  view.setUint16(9, (state << 14) | s.used);
  view.setUint32(11, s.at);
  out.set(hexToBytes(status.sig), 15);
  // Put back together it has to be the same event, or its signature is for something else.
  const back = whole(statusTemplate({ v: 0, grant: s.grant, status: s.status, used: s.used, at: s.at }), status.pubkey, status.sig);
  if (back.id !== status.id) throw new Error("this status can't be stamped without changing it");
  return out;
}

/** A signed grant, and what its issuer last said about it, as a seal's bytes. Too long for a still seal. */
export function grantProof(event: NostrEvent, status?: NostrEvent): Uint8Array {
  return concatBytes(Uint8Array.of(3), packGrant(event, status));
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
  if (kind === "stamp") {
    if (bytes.length !== 79) throw new Error("not a stamp");
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const said = view.getUint16(9);
    return { kind, grant: bytesToHex(bytes.subarray(1, 1 + START)), status: STATES[said >> 14]!, used: said & MOST_USES, at: view.getUint32(11), sig: bytesToHex(bytes.subarray(15)) };
  }
  if (kind === "grant") return { kind, ...unpackGrant(bytes.subarray(1)) };
  throw new Error("not a kind of proof this can read");
}

export interface ProofOptions {
  /** The time, in seconds. */
  now: number;
  /** Issuers' keys the reader already knew. Anyone can make a key, so a signature by another proves little. */
  trusted?: Iterable<string>;
  /** Signed grants the reader holds, for a mark or a stamp to point at. */
  held?: Iterable<NostrEvent>;
}

export type ProofCheck =
  | { ok: false; reason: string }
  /** It names a permission the reader doesn't hold. Fetch the grant whose id starts with `id` and check again. */
  | { ok: true; kind: ProofKind; id: string; found: false }
  | ({ kind: ProofKind; id: string; found: true } & Extract<CodeCheck, { ok: true }>);

/** Everything a seal's bytes show, with what the reader already holds and without asking anyone. */
export function checkProof(bytes: Uint8Array, { now, trusted = [], held = [] }: ProofOptions): ProofCheck {
  if (KINDS[bytes[0]! - 1] === "grant") {
    const check = checkCode(bytes.subarray(1), { trusted, now });
    return check.ok ? { ...check, kind: "grant", id: check.grant.id, found: true } : check;
  }
  let proof: Exclude<SealProof, { kind: "grant" }>;
  try {
    proof = readProof(bytes) as typeof proof;
  } catch (e) {
    return { ok: false, reason: `not a proof (${e instanceof Error ? e.message : "unreadable"})` };
  }
  let wrong: string | undefined;
  for (const event of held) {
    const open = openGrantEvent(event);
    if (!open.ok || !open.grant.id.startsWith(proof.grant)) continue;
    const g = open.grant;
    let said: GrantStatus | undefined;
    if (proof.kind === "stamp") {
      const status = openStatus(whole(statusTemplate({ v: 0, grant: g.id, status: proof.status, used: proof.used, at: proof.at }), g.iss, proof.sig), g);
      if (!status.ok) {
        wrong = "the stamp isn't its issuer's";
        continue;
      }
      said = status.status;
    }
    return { ok: true, kind: proof.kind, id: g.id, found: true, grant: g, event: event as NostrEvent, known: [...trusted].includes(g.iss), passkey: checkPasskey(g), now: stateOf(g, said, now) };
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
