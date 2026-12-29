import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, randomBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { signEvent, tag, verifyEvent, type NostrEvent } from "./nostr.ts";

/**
 * A signed request: how an agent shows it holds the key a grant is tied to. It's a NIP-98 event (kind 27235) naming
 * the method, URL and body it was made for, plus the grant (`x`) and a random `nonce` so that no two are alike. A
 * copied grant is no use without the key, and a copied proof is no use on another request.
 */
export const PROOF_KIND = 27235;

/** How far, in seconds, a proof's time may be from the verifier's clock. */
export const PROOF_WINDOW = 60;

/** The headers that carry a grant and its proof, each as base64url JSON. `Authorization` stays the API's own. */
export const GRANT_HEADER = "okayed-grant";
export const PROOF_HEADER = "okayed-proof";

export interface HttpCall {
  method: string;
  /** The full URL, query included. */
  url: string;
  body?: Uint8Array | string | null;
}

/** The URL as a server sees it: normalized, and without the fragment, which is never sent. */
function urlOf(url: string): string {
  const u = new URL(url);
  u.hash = "";
  return u.href;
}

export function bodyHash(body: HttpCall["body"]): string {
  return bytesToHex(sha256(typeof body === "string" ? utf8ToBytes(body) : (body ?? new Uint8Array())));
}

/** Signs one request to be made under a grant. `at` is unix seconds. */
export function signProof(call: HttpCall, grantId: string, secretKey: Uint8Array, at: number): NostrEvent {
  const tags = [
    ["u", urlOf(call.url)],
    ["method", call.method.toUpperCase()],
    ["payload", bodyHash(call.body)],
    ["x", grantId],
    ["nonce", bytesToHex(randomBytes(16))],
  ];
  return signEvent({ kind: PROOF_KIND, created_at: at, tags, content: "" }, secretKey);
}

export type ProofCheck = { ok: true; id: string } | { ok: false; reason: string };

/**
 * Checks a proof: signed by the grant's key, for that grant, just now. The endpoint passes the `call` it received
 * and checks that too; okayed, which never sees the call, leaves it out.
 */
export function checkProof(e: unknown, want: { key: string; grant: string; now: number; call?: HttpCall }): ProofCheck {
  const no = (reason: string): ProofCheck => ({ ok: false, reason });
  if (e === undefined || e === null) return no("the request isn't signed by the agent's key");
  if (!verifyEvent(e) || e.kind !== PROOF_KIND) return no("the signed request is not valid");
  // A repeated tag could mean one thing here and another elsewhere.
  if (new Set(e.tags.map((t) => t[0])).size !== e.tags.length) return no("the signed request repeats a tag");
  if (e.pubkey !== want.key) return no("the request is signed by another key");
  if (tag(e, "x") !== want.grant) return no("the signed request is for another grant");
  if (Math.abs(want.now - e.created_at) > PROOF_WINDOW) return no("the signed request is too old, or its clock is wrong");
  if (want.call) {
    if (tag(e, "u") !== urlOf(want.call.url)) return no("the signed request is for another URL");
    if (tag(e, "method") !== want.call.method.toUpperCase()) return no("the signed request is for another method");
    if (tag(e, "payload") !== bodyHash(want.call.body)) return no("the signed request is for another body");
  }
  return { ok: true, id: e.id };
}

/** An event as a header value: base64url of its JSON. */
export function toHeader(e: NostrEvent): string {
  let s = "";
  for (const b of utf8ToBytes(JSON.stringify(e))) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Reads `toHeader`'s value back; undefined if it isn't one. Nothing in it is checked yet. */
export function fromHeader(v: string | null | undefined): unknown {
  if (!v) return undefined;
  try {
    const s = atob(v.trim().replace(/-/g, "+").replace(/_/g, "/"));
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(s, (c) => c.charCodeAt(0))));
  } catch {
    return undefined;
  }
}
