import { p256 } from "@noble/curves/nist.js";
import { fromB64, toB64, type OtherKey } from "./also.ts";

// The same keys as JOSE writes them, for a permission that's handed to software that reads JWTs and has never heard of
// okayed (packages/interop's credential). Each suite has a JOSE name; BIP-340 has none, which is why a credential is
// signed with one of the issuer's other keys.

export type Jwk = { kty: "OKP"; crv: "Ed25519"; x: string } | { kty: "EC"; crv: "P-256"; x: string; y: string } | { kty: "AKP"; alg: "ML-DSA-44"; pub: string };

/** What JOSE calls each suite. `EdDSA` is what most libraries know Ed25519 as; RFC 9864's `Ed25519` is read as well. */
const JOSE: Record<string, string> = { ed25519: "EdDSA", p256: "ES256", "ml-dsa-44": "ML-DSA-44" };

export function joseAlg(alg: string): string | undefined {
  return JOSE[alg];
}

export function suiteOfJose(alg: string): string | undefined {
  return alg === "Ed25519" ? "ed25519" : Object.keys(JOSE).find((k) => JOSE[k] === alg);
}

export function jwkOf(key: OtherKey): Jwk {
  if (key.alg === "ed25519") return { kty: "OKP", crv: "Ed25519", x: key.key };
  if (key.alg === "ml-dsa-44") return { kty: "AKP", alg: "ML-DSA-44", pub: key.key };
  if (key.alg === "p256") {
    const point = p256.Point.fromBytes(fromB64(key.key)).toBytes(false);
    return { kty: "EC", crv: "P-256", x: toB64(point.subarray(1, 33)), y: toB64(point.subarray(33)) };
  }
  throw new Error(`JOSE has no key type for ${key.alg}`);
}

/** Throws if it isn't a public key of a suite okayed has. A JWK with a private part is refused. */
export function keyOfJwk(jwk: unknown): OtherKey {
  const k = jwk as Record<string, unknown>;
  if (!k || typeof k !== "object" || "d" in k || "priv" in k || "seed" in k) throw new Error("not a public JWK");
  if (k.kty === "OKP" && k.crv === "Ed25519" && typeof k.x === "string") return { alg: "ed25519", key: k.x };
  if (k.kty === "AKP" && k.alg === "ML-DSA-44" && typeof k.pub === "string") return { alg: "ml-dsa-44", key: k.pub };
  if (k.kty === "EC" && k.crv === "P-256" && typeof k.x === "string" && typeof k.y === "string") {
    const point = new Uint8Array(65);
    point[0] = 4;
    point.set(fromB64(k.x), 1);
    point.set(fromB64(k.y), 33);
    return { alg: "p256", key: toB64(p256.Point.fromBytes(point).toBytes(true)) };
  }
  throw new Error("not a key of a suite okayed has");
}
