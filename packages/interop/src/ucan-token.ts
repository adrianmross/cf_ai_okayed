import * as cbor from "@ipld/dag-cbor";
import { ed25519 } from "@noble/curves/ed25519.js";
import { p256 } from "@noble/curves/nist.js";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { sha256 } from "@noble/hashes/sha2.js";
import type { Grant } from "@okayed/grant";
import { base58, didKey, ucanForGrant, unbase58, type UcanDelegation } from "./ucan.ts";

/**
 * Real UCAN 1.0 delegations: the payloads of `ucan.ts` in a signed envelope,
 * `[signature, { h: <varsig header>, "ucan/dlg@1.0.0": payload }]` in DAG-CBOR.
 */

const TAG = "ucan/dlg@1.0.0";
/** Still in use: what libraries signed before the 1.0.0 tag. Read, never written. */
const OLD_TAG = "ucan/dlg@1.0.0-rc.1";

type Curve = { verify(sig: Uint8Array, msg: Uint8Array, key: Uint8Array): boolean };

/** The signatures UCAN 1.0 requires: a varsig header (v1, over DAG-CBOR), and the `did:key` prefix it goes with. */
const SUITES: { name: string; header: number[]; did: [number, number]; curve: Curve }[] = [
  { name: "ES256K", header: [0x34, 0x01, 0xec, 0x01, 0xe7, 0x01, 0x12, 0x71], did: [0xe7, 0x01], curve: { verify: (s, m, k) => secp256k1.verify(s, m, k) } },
  { name: "Ed25519", header: [0x34, 0x01, 0xed, 0x01, 0xed, 0x01, 0x13, 0x71], did: [0xed, 0x01], curve: { verify: (s, m, k) => ed25519.verify(s, m, k) } },
  { name: "ES256", header: [0x34, 0x01, 0xec, 0x01, 0x80, 0x24, 0x12, 0x71], did: [0x80, 0x24], curve: { verify: (s, m, k) => p256.verify(s, m, k, { lowS: true }) } },
];

const same = (a: Uint8Array, b: ArrayLike<number>) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Signs bytes with ECDSA on secp256k1 over their SHA-256: 64 bytes, low S. okayed's `Signer.es256k` does this. */
export type Es256k = (message: Uint8Array) => Promise<Uint8Array>;

/** Signs a delegation whose issuer is a secp256k1 `did:key`, as okayed's are. */
export async function signDelegation(d: UcanDelegation, sign: Es256k): Promise<Uint8Array> {
  const body = { h: Uint8Array.from(SUITES[0]!.header), [TAG]: d };
  const token = cbor.encode([await sign(cbor.encode(body)), body]);
  openDelegation(token);
  return token;
}

/**
 * Reads a signed delegation and checks its issuer signed it. Throws otherwise. Whether it has expired, and whether
 * the issuer had this to give (the chain up to its subject), are the caller's to check.
 */
export function openDelegation(token: Uint8Array): UcanDelegation & { cid: string } {
  const bad = (why: string) => new Error(`not a valid UCAN delegation: ${why}`);
  let env: unknown;
  try {
    env = cbor.decode(token);
  } catch {
    throw bad("it isn't DAG-CBOR");
  }
  // One encoding, one CID: revocation and replay checks depend on it.
  if (!same(cbor.encode(env), token)) throw bad("it isn't in canonical form");
  if (!Array.isArray(env) || env.length !== 2 || !(env[0] instanceof Uint8Array) || !isMap(env[1])) throw bad("the envelope is malformed");
  const [sig, body] = env as [Uint8Array, Record<string, unknown>];
  const tag = Object.keys(body).find((k) => k !== "h");
  if (Object.keys(body).length !== 2 || !(body.h instanceof Uint8Array) || (tag !== TAG && tag !== OLD_TAG)) throw bad("it isn't a version 1.0 delegation");
  const d = body[tag] as UcanDelegation;
  const why = isMap(d) ? problem(d) : "it has no payload";
  if (why) throw bad(why);
  const suite = SUITES.find((s) => same(body.h as Uint8Array, s.header));
  if (!suite) throw bad("its signature type isn't supported");
  const key = keyOf(d.iss);
  if (!key || key[0] !== suite.did[0] || key[1] !== suite.did[1]) throw bad(`its issuer's key isn't for ${suite.name}`);
  let ok = false;
  try {
    ok = suite.curve.verify(sig, cbor.encode(body), key.slice(2));
  } catch {
    // A malformed key or signature.
  }
  if (!ok) throw bad("the signature is wrong");
  return { ...d, cid: cidOf(token) };
}

/** A token's CID, as UCANs refer to each other: CIDv1, DAG-CBOR, SHA-256, base58btc (`zdpu…`). */
export function cidOf(token: Uint8Array): string {
  return `z${base58(Uint8Array.from([0x01, 0x71, 0x12, 0x20, ...sha256(token)]))}`;
}

const isMap = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x) && !(x instanceof Uint8Array);
const isTime = (x: unknown) => Number.isSafeInteger(x);

function keyOf(did: string): Uint8Array | null {
  const m = /^did:key:z([1-9A-HJ-NP-Za-km-z]+)$/.exec(did);
  return m ? unbase58(m[1]!) : null;
}

const FIELDS = new Set(["iss", "aud", "sub", "cmd", "pol", "nonce", "meta", "nbf", "exp"]);

function problem(d: UcanDelegation): string | null {
  const extra = Object.keys(d).find((k) => !FIELDS.has(k));
  if (extra) return `it has an unknown field, ${extra}`;
  if (typeof d.iss !== "string" || !keyOf(d.iss)) return "its issuer isn't a did:key";
  if (typeof d.aud !== "string" || !d.aud.startsWith("did:")) return "its audience isn't a DID";
  if (d.sub !== null && (typeof d.sub !== "string" || !d.sub.startsWith("did:"))) return "its subject isn't a DID";
  if (typeof d.cmd !== "string" || !/^\/$|^(\/[^/A-Z]+)+$/.test(d.cmd)) return "its command is malformed";
  if (!Array.isArray(d.pol) || !d.pol.every((s) => Array.isArray(s) && typeof s[0] === "string")) return "its policy is malformed";
  if (!(d.nonce instanceof Uint8Array)) return "it has no nonce";
  if (d.meta !== undefined && !isMap(d.meta)) return "its meta is malformed";
  if (d.exp !== null && !isTime(d.exp)) return "its expiry is malformed";
  if (d.nbf !== undefined && !isTime(d.nbf)) return "its start time is malformed";
  return null;
}

/** The longest a UCAN made from a grant lasts, in seconds. */
export const UCAN_LIFE = 300;

/**
 * Hands a grant over as a signed UCAN, for services that take UCANs and don't know okayed. They can't count uses,
 * check okayed's conditions or hear that it was taken back, so this refuses whatever that would loosen too far: it
 * must be low or medium risk, carry no condition but a cut-off time, and it lasts five minutes at most.
 */
export async function grantAsUcan(g: Grant, now: number, sign: Es256k): Promise<{ ucan: string; cid: string; exp: number }> {
  if (!g.key) throw new Error("the grant isn't tied to a key, so there's nobody to delegate to");
  if (g.risk !== "low" && g.risk !== "medium") throw new Error(`a ${g.risk}-risk permission can't leave okayed as a UCAN`);
  let exp = Math.min(g.exp, now + UCAN_LIFE);
  for (const w of g.when) {
    if (w.c !== "before" || typeof w.v !== "number") throw new Error(`a UCAN can't carry the condition ${w.c}`);
    exp = Math.min(exp, w.v);
  }
  // A grant ends at `exp`; a UCAN is still good during that second.
  exp -= 1;
  if (exp <= now) throw new Error("the grant has expired");
  const token = await signDelegation(ucanForGrant({ ...g, exp }, { audience: didKey(g.key) }), sign);
  return { ucan: base64(token), cid: cidOf(token), exp };
}

function base64(b: Uint8Array): string {
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s);
}

