import { GRANT_HEADER, PROOF_HEADER, evenSecret, publicKeyOf, sha256Hex, signProof, toHeader } from "@okayed/grant";
import type { NostrEvent } from "./index.ts";

/** For agents that take their permissions to other APIs: a key of their own, and requests signed with it. */

export interface AgentKey {
  /** 32 bytes. Keep it where the agent keeps its other secrets; okayed only ever sees the public half. */
  secret: Uint8Array;
  /** The public key, in hex: pass it to `OkayedClient.useKey` once. */
  public: string;
}

/** A new key, or the one for a secret you saved. */
export function agentKey(secret: Uint8Array = crypto.getRandomValues(new Uint8Array(32))): AgentKey {
  return { secret, public: publicKeyOf(secret) };
}

/**
 * The key an agent has without saving one: worked out from its okayed token, so the same token always gives the same
 * key. okayed sees the token, so bring a key of your own if okayed itself mustn't be able to sign as the agent.
 */
export function keyFromToken(token: string): AgentKey {
  return agentKey(Uint8Array.from(sha256Hex(`okayed agent key v0\n${token}`).match(/../g)!, (h) => parseInt(h, 16)));
}

/** The secret to give a UCAN library as an ES256K key, so its `did:key` is the one okayed's UCANs name. */
export const ucanSecret = (key: AgentKey): Uint8Array => evenSecret(key.secret);

export interface SignedInit extends Omit<RequestInit, "body" | "redirect"> {
  /** Text or bytes: the signature covers the exact body, so it has to be known up front. */
  body?: string | Uint8Array<ArrayBuffer>;
  fetch?: typeof fetch;
}

/**
 * Makes one request under a grant, signed with the agent's key. Each call signs afresh, so use this again to retry.
 * It refuses redirects: the signature is for one URL, and the grant shouldn't follow one to another site.
 */
export async function fetchWithGrant(event: NostrEvent, key: AgentKey, url: string | URL, init: SignedInit = {}): Promise<Response> {
  const { fetch: f = fetch, headers: given, ...rest } = init;
  const method = (init.method ?? "GET").toUpperCase();
  const grant = JSON.parse(event.content) as { id: string; key?: string };
  if (grant.key !== key.public) throw new Error("this grant isn't tied to this key: call useKey before asking");
  const proof = signProof({ method, url: String(url), body: init.body }, grant.id, key.secret, Math.floor(Date.now() / 1000));
  const headers = new Headers(given);
  headers.set(GRANT_HEADER, toHeader(event));
  headers.set(PROOF_HEADER, toHeader(proof));
  return f(url, { ...rest, method, headers, redirect: "error" });
}

