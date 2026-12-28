import { checkAlso, fromB64, jcs, joseAlg, jwkOf, keyOfJwk, openGrantEvent, suiteOf, suiteOfJose, toB64, type Grant, type KeyHolder, type OtherKey, type Signed } from "@okayed/grant";

/**
 * A grant as a W3C Verifiable Credential (data model 2.0), secured as a JWT the way "Securing Verifiable Credentials
 * using JOSE and COSE" has it (`typ: vc+jwt`). Software that reads credentials and has never heard of okayed can
 * check its signature and its dates, and read what was allowed.
 *
 * Nothing is taken away to make it: the credential carries the signed grant event with its other signatures, and
 * the JWT is signed by one of the keys that signed the event. So a reader that does know okayed checks that too, and
 * finds the same permission underneath. A JWT signature alone says that this key vouched for these claims; the event
 * says which okayed issuer the key belongs to.
 *
 * What a credential doesn't do: count uses, or know about a revoke. As with a code, acting on one still goes through
 * the issuer (docs/grant-format.md, "Verifying a use").
 */

const enc = (o: unknown) => toB64(new TextEncoder().encode(jcs(o)));
const dec = (s: string): unknown => JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(fromB64(s)));
const iso = (s: number) => new Date(s * 1000).toISOString().replace(".000Z", "Z");

/** `did:jwk` names a key by the key itself, in any suite JOSE can write, so nothing has to be looked up. */
export function didJwk(key: OtherKey): string {
  return `did:jwk:${enc(jwkOf(key))}`;
}

export interface GrantCredential {
  "@context": ["https://www.w3.org/ns/credentials/v2", { "@vocab": "urn:okayed:v0:" }];
  type: ["VerifiableCredential", "OkayedGrant"];
  id: string;
  issuer: string;
  validFrom: string;
  validUntil: string;
  credentialSubject: { id: string; act: string; res: string[]; when: Grant["when"]; uses: number; risk: string };
  /** The grant as okayed signed it. */
  okayed: Signed;
}

const subjectOf = (g: Grant): GrantCredential["credentialSubject"] => ({ id: g.aud, act: g.act, res: g.res, when: g.when, uses: g.uses, risk: g.risk });

/** Signs a signed grant as a credential. The holder's key has to be one of those that signed the event beside its own. */
export async function grantCredential(signed: Signed, holder: KeyHolder): Promise<string> {
  const open = openGrantEvent(signed.event);
  if (!open.ok) throw new Error(open.reason);
  const key = { alg: holder.alg, key: toB64(holder.key) };
  const alg = joseAlg(holder.alg);
  if (!alg) throw new Error(`a credential can't be signed with ${holder.alg}`);
  if (!signed.also.some((a) => a.alg === key.alg && a.key === key.key)) throw new Error("this key didn't sign the grant");
  const g = open.grant;
  const did = didJwk(key);
  const vc: GrantCredential = {
    "@context": ["https://www.w3.org/ns/credentials/v2", { "@vocab": "urn:okayed:v0:" }],
    type: ["VerifiableCredential", "OkayedGrant"],
    id: `urn:okayed:grant:${g.id}`,
    issuer: did,
    validFrom: iso(g.nbf),
    validUntil: iso(g.exp),
    credentialSubject: subjectOf(g),
    okayed: signed,
  };
  const input = `${enc({ alg, typ: "vc+jwt", cty: "vc", kid: `${did}#0`, jwk: jwkOf(key) })}.${enc({ ...vc, iss: did, sub: g.aud, jti: vc.id, nbf: g.nbf, exp: g.exp })}`;
  return `${input}.${toB64(await holder.sign(new TextEncoder().encode(input)))}`;
}

export type CredentialCheck =
  | { ok: false; reason: string }
  | {
      ok: true;
      grant: Grant;
      signed: Signed;
      /** The suite and key that signed the JWT. */
      alg: string;
      key: string;
      /** Every suite that signed the grant underneath. */
      algs: string[];
      /** The issuer's BIP-340 key is one the reader already knew. */
      known: boolean;
    };

/**
 * Checks a credential all the way down: the JWT's signature, that its claims are the grant's, the grant event's own
 * signatures, and that the JWT's key is one of them. `trusted` and `keys` are as for a grant: what the reader knew.
 */
export function checkCredential(jwt: string, { now, trusted = [], keys, need }: { now: number; trusted?: Iterable<string>; keys?: Iterable<OtherKey>; need?: readonly string[] | "all" }): CredentialCheck {
  try {
    const [h, p, s, ...more] = jwt.split(".");
    if (!h || !p || !s || more.length) return { ok: false, reason: "not a JWT" };
    const header = dec(h) as { alg: string; typ: string; jwk: unknown };
    const name = suiteOfJose(header.alg);
    const suite = name && suiteOf(name);
    if (!suite || header.typ !== "vc+jwt") return { ok: false, reason: "not a credential this can check" };
    const key = keyOfJwk(header.jwk);
    if (key.alg !== name) return { ok: false, reason: "the key is for another algorithm" };
    if (!suite.verify(fromB64(s), new TextEncoder().encode(`${h}.${p}`), fromB64(key.key))) return { ok: false, reason: "the credential's signature is wrong" };
    const vc = dec(p) as GrantCredential & { iss: string; nbf: number; exp: number };
    const open = openGrantEvent(vc.okayed?.event);
    if (!open.ok) return { ok: false, reason: `the grant inside: ${open.reason}` };
    const g = open.grant;
    const also = checkAlso(vc.okayed, { keys, need });
    if (!also.ok) return { ok: false, reason: `the grant inside: ${also.reason}` };
    if (!also.keys.some((k) => k.alg === key.alg && k.key === key.key && (!keys || k.known))) return { ok: false, reason: "the credential's key didn't sign the grant inside" };
    const did = didJwk(key);
    const claims = { iss: did, issuer: did, id: `urn:okayed:grant:${g.id}`, nbf: g.nbf, exp: g.exp, validFrom: iso(g.nbf), validUntil: iso(g.exp) };
    if (Object.entries(claims).some(([k, v]) => (vc as unknown as Record<string, unknown>)[k] !== v) || jcs(vc.credentialSubject) !== jcs(subjectOf(g))) return { ok: false, reason: "the credential says something the grant inside doesn't" };
    if (now >= g.exp) return { ok: false, reason: "expired" };
    if (now < g.nbf) return { ok: false, reason: "not valid yet" };
    return { ok: true, grant: g, signed: vc.okayed, alg: key.alg, key: key.key, algs: also.algs, known: [...trusted].includes(g.iss) };
  } catch {
    return { ok: false, reason: "the credential can't be read" };
  }
}
