import { schnorr_FROST as frost } from "@noble/curves/secp256k1.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { eventId, type EventTemplate, type NostrEvent } from "./nostr.ts";

// One issuer's key held in parts: a phone, a laptop and okayed's server, say. Any `min` of them sign together, and
// what they make is one ordinary signature (FROST, RFC 9591). A grant signed this way is checked, packed and drawn
// like any other, and nothing in it says how many signed or which.
//
// Experimental. The arithmetic is @noble/curves'. What's here only fits it to okayed's events, and hasn't been
// reviewed by anyone outside.

type Frost = typeof frost;
export type QuorumPublic = Parameters<Frost["signShare"]>[1];
export type QuorumShare = Parameters<Frost["signShare"]>[0];
export type QuorumNonces = Parameters<Frost["signShare"]>[2];
export type QuorumCommitment = Parameters<Frost["signShare"]>[3][number];

export interface Quorum {
  /** The issuer's key, as every grant's `iss` has it. */
  pubkey: string;
  public: QuorumPublic;
  /** Each holder's part, by name. */
  shares: Record<string, QuorumShare>;
}

/**
 * Splits a new key among `names`, any `min` of whom can sign. Whoever runs this sees every part once, so it suits
 * tests and one person's own devices. Holders who shouldn't trust each other make their parts together instead
 * (`frost.DKG`), and nobody ever holds the whole key.
 */
export function dealQuorum(min: number, names: readonly string[]): Quorum {
  const ids = names.map((name) => frost.Identifier.derive(name));
  const deal = frost.trustedDealer({ min, max: names.length }, ids);
  return { pubkey: bytesToHex(deal.public.commitments[0]!.subarray(1)), public: deal.public, shares: Object.fromEntries(names.map((name, i) => [name, deal.secretShares[ids[i]!]!])) };
}

/** First round: each signer picks numbers for this one signature, keeps `nonces` and sends `commitment` to the rest. */
export function quorumCommit(share: QuorumShare): { nonces: QuorumNonces; commitment: QuorumCommitment } {
  const { nonces, commitments } = frost.commit(share);
  return { nonces, commitment: commitments };
}

/** Second round: a signer's part of the signature, once it has everyone's commitments. Never use `nonces` twice. */
export function quorumPart(event: EventTemplate, quorum: Pick<Quorum, "pubkey" | "public">, share: QuorumShare, nonces: QuorumNonces, commitments: QuorumCommitment[]): Uint8Array {
  return frost.signShare(share, quorum.public, nonces, commitments, hexToBytes(eventId({ ...event, pubkey: quorum.pubkey })));
}

/** The signed event, from enough parts. Throws if a part is wrong, and says whose. */
export function quorumSign(event: EventTemplate, quorum: Pick<Quorum, "pubkey" | "public">, commitments: QuorumCommitment[], parts: Record<string, Uint8Array>): NostrEvent {
  const unsigned = { ...event, pubkey: quorum.pubkey };
  const id = eventId(unsigned);
  return { ...unsigned, id, sig: bytesToHex(frost.aggregate(quorum.public, commitments, hexToBytes(id), parts)) };
}
