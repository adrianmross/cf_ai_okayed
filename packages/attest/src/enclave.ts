import { request } from "node:http";
import { alsoSign, attestBinding, keysTemplate, publicKeyOf, signEvent, toB64, type Attestation, type KeyHolder, type ListedKey, type OtherKey, type Signed } from "@okayed/grant";
import { ATTEST_AUDIENCE, CONFIDENTIAL_SPACE } from "./confidential-space.ts";

// The half that runs inside the confidential VM. It asks for tokens and writes the key record.

/** Where Confidential Space's launcher listens inside the container. */
export const LAUNCHER_SOCKET = "/run/container_launcher/teeserver.sock";

export interface TokenRequest {
  nonce: string;
  audience?: string;
  /** `OIDC` is checked with Google's published keys; `PKI` carries certificates up to Google's root. */
  type?: "OIDC" | "PKI";
  socket?: string;
}

/** Asks the launcher for a token. Google allows five a second for a project in a region. */
export function attestationToken({ nonce, audience = ATTEST_AUDIENCE, type = "OIDC", socket = LAUNCHER_SOCKET }: TokenRequest): Promise<string> {
  const body = JSON.stringify({ audience, nonces: [nonce], token_type: type });
  return new Promise((resolve, reject) => {
    const req = request({ socketPath: socket, path: "/v1/token", method: "POST", timeout: 30_000, headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body) } }, (res) => {
      let out = "";
      res.setEncoding("utf8");
      res.on("data", (d: string) => (out += d));
      res.on("error", reject);
      res.on("end", () => (res.statusCode === 200 ? resolve(out.trim()) : reject(new Error(`the launcher answered ${res.statusCode}: ${out.slice(0, 300)}`))));
    });
    req.on("timeout", () => req.destroy(new Error("the launcher didn't answer")));
    req.on("error", reject);
    req.end(body);
  });
}

/**
 * What `KeySigner` takes to put a token beside each key in the issuer's key record. A token is kept for `ttl` seconds,
 * since they last an hour and anyone can ask for the record.
 */
export function enclaveAttest({ socket, ttl = 1800, max = 1000 }: { socket?: string; ttl?: number; max?: number } = {}): (iss: string, key: OtherKey) => Promise<Attestation> {
  const had = new Map<string, { token: Promise<Attestation>; until: number }>();
  return (iss, key) => {
    const nonce = toB64(attestBinding(iss, key));
    const old = had.get(nonce);
    if (old && Date.now() < old.until) return old.token;
    const token = attestationToken({ nonce, socket }).then((t) => ({ format: CONFIDENTIAL_SPACE, evidence: toB64(new TextEncoder().encode(t)) }));
    had.delete(nonce);
    had.set(nonce, { token, until: Date.now() + ttl * 1000 });
    if (had.size > max) had.delete(had.keys().next().value!);
    // A failure isn't kept, so the next read asks again.
    token.catch(() => had.get(nonce)?.token === token && had.delete(nonce));
    return token;
  };
}

/** An issuer's key record in which each key comes with a fresh token. Publish it again within the hour. */
export async function attestedKeyRecord(issuerKey: Uint8Array, holders: readonly KeyHolder[], at: number, socket?: string): Promise<Signed> {
  const iss = publicKeyOf(issuerKey);
  const attest = enclaveAttest({ socket });
  const keys: ListedKey[] = [];
  for (const h of holders) {
    const key = { alg: h.alg, key: toB64(h.key) };
    keys.push({ ...key, attest: await attest(iss, key) });
  }
  return alsoSign(signEvent(keysTemplate(keys, at), issuerKey), holders);
}
