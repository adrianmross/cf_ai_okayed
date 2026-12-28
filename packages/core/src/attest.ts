import { AsnParser } from "@peculiar/asn1-schema";
import { id_ce_keyDescription, KeyDescription, SecurityLevel } from "@peculiar/asn1-android";
import { Certificate } from "@peculiar/asn1-x509";
import { convertCertBufferToPEM, convertCOSEtoPKCS, decodeAttestationObject, parseAuthenticatorData, validateCertificatePath, verifySignature } from "@simplewebauthn/server/helpers";
import { pairChallenge, SECOND_KEYS, type SecondKey } from "@okayed/approver";
import { fromB64, toB64, type OtherKey } from "@okayed/grant";
import { isP256Key } from "@okayed/grant/webauthn";

/**
 * What a phone says about an approver app's second key, read once, when the app is paired.
 *
 * Android's hardware signs a statement for each key it makes, in a certificate chain that ends at Google: which kind of
 * chip holds the key, and the challenge it was made for. A native app has it from the keystore (`android-key`), and a
 * web app has the same chain inside its passkey's registration (`webauthn`). An iPhone says nothing of the kind about
 * a key, so there `hardware` is never set.
 */

/** A second key okayed keeps for a paired app. */
export interface PinnedKey extends OtherKey {
  /** The chip that holds it, when the phone's maker vouched for that. Not set means nobody did. */
  hardware?: "tee" | "strongbox";
  /** The key can't sign without a face, a fingerprint or the phone's passcode. */
  asks?: true;
  /** It may be copied to the person's other devices, as an iPhone's passkeys are. */
  synced?: true;
  /** A passkey's site. It counts only from there. */
  origin?: string;
}

/**
 * Google's roots for keys on Android phones, from https://android.googleapis.com/attestation/legacyroot. The third one
 * Google publishes signs only post-quantum keys, which aren't second keys here.
 */
const GOOGLE_ROOTS = [
    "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",
].map((c) => fromB64(c.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")));

const STATUS = "https://android.googleapis.com/attestation/status";
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);
const pem = (c: Uint8Array) => convertCertBufferToPEM(new Uint8Array(c));

export interface AndroidKey {
  /** The public key, uncompressed. */
  point: Uint8Array;
  challenge: Uint8Array;
  hardware: "tee" | "strongbox";
  asks: boolean;
  /** Serial numbers of the chain, as Google's status list writes them. */
  serials: string[];
}

/**
 * Checks an Android key attestation back to Google and says what it vouches for. Throws if anything is off. It
 * doesn't ask whether a certificate was revoked: `revoked` does.
 */
export async function readAndroidKey(chain: Uint8Array[], roots: Uint8Array[] = GOOGLE_ROOTS): Promise<AndroidKey> {
  if (chain.length < 2 || chain.length > 8) throw new Error("the phone's statement has no certificate chain");
  const certs = chain.map((c) => AsnParser.parse(new Uint8Array(c), Certificate).tbsCertificate);
  const described = certs.map((c) => c.extensions?.find((x) => x.extnID === id_ce_keyDescription));
  // Only the hardware's own certificate may describe a key. If a second one does, someone used an attested key to
  // write a certificate for a key of their own.
  if (!described[0] || described.slice(1).some(Boolean)) throw new Error("the phone's statement isn't for this key");
  // A chain has to carry its root, and be signed all the way up to it.
  // Google has reissued its root for the same key, so it's the key that's compared, and our copy that's checked against.
  const keyOf = (c: Uint8Array) => new Uint8Array(AsnParser.parse(new Uint8Array(c), Certificate).tbsCertificate.subjectPublicKeyInfo.subjectPublicKey);
  const root = roots.find((r) => same(keyOf(r), keyOf(chain.at(-1)!)));
  if (!root) throw new Error("the phone's statement isn't signed by Google");
  await validateCertificatePath(chain.slice(0, -1).map(pem), [pem(root)]);

  const d = AsnParser.parse(described[0].extnValue, KeyDescription);
  const { teeEnforced: tee } = d;
  if (d.attestationSecurityLevel !== SecurityLevel.trustedEnvironment && d.attestationSecurityLevel !== SecurityLevel.strongBox) throw new Error("the key isn't in the phone's hardware");
  // Made there, not brought there, and good for signing alone.
  if (tee.origin !== 0 || !tee.purpose || [...tee.purpose].some((p) => p !== 2)) throw new Error("the key wasn't made in the phone's hardware for signing");
  return {
    point: new Uint8Array(certs[0]!.subjectPublicKeyInfo.subjectPublicKey),
    challenge: new Uint8Array(d.attestationChallenge.buffer),
    hardware: d.attestationSecurityLevel === SecurityLevel.strongBox ? "strongbox" : "tee",
    asks: tee.noAuthRequired === undefined && !!tee.userAuthType,
    serials: certs.map((c) => [...new Uint8Array(c.serialNumber)].map((b) => b.toString(16).padStart(2, "0")).join("").replace(/^0+(?=.)/, "")),
  };
}

export interface AttestOptions {
  /** For Google's list of withdrawn certificates. */
  fetch?: typeof fetch | undefined;
  /** Who may vouch for a phone, in place of Google. */
  roots?: Uint8Array[];
}

/** Asks Google whether any of these certificates was withdrawn. `undefined` when the list can't be had. */
async function revoked(serials: string[], get: typeof fetch): Promise<boolean | undefined> {
  try {
    const r = await get(STATUS, { signal: AbortSignal.timeout(5000) });
    const { entries } = (await r.json()) as { entries: Record<string, unknown> };
    return r.ok && entries ? serials.some((s) => Object.hasOwn(entries, s)) : undefined;
  } catch {
    return undefined;
  }
}

const json = (b: Uint8Array): unknown => JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(b));
const sha256 = async (b: Uint8Array) => new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(b)));
const compressed = (point: Uint8Array) => toB64(new Uint8Array([2 + (point[64]! & 1), ...point.subarray(1, 33)]));

async function vouched(key: SecondKey, chain: Uint8Array[], challenge: Uint8Array, o: AttestOptions): Promise<Pick<PinnedKey, "hardware"> & { asks: boolean }> {
  const said = await readAndroidKey(chain, o.roots);
  if (compressed(said.point) !== key.key || !same(said.challenge, challenge)) throw new Error("the phone's statement is for another key or another pairing");
  const gone = await revoked(said.serials, o.fetch ?? fetch);
  if (gone) throw new Error("Google no longer vouches for this phone's keys");
  // Without the list, the key still works. It just isn't called hardware.
  return { ...(gone === false ? { hardware: said.hardware } : {}), asks: said.asks };
}

/** A passkey's registration: proof of which site it's for and, on Android, of the chip it's in. */
async function readPasskey(key: SecondKey, evidence: Uint8Array, challenge: Uint8Array, o: AttestOptions): Promise<PinnedKey> {
  const made = json(evidence) as { attestationObject: string; clientDataJSON: string };
  const clientData = fromB64(made.clientDataJSON);
  const said = json(clientData) as { type?: unknown; challenge?: unknown; origin?: unknown };
  if (said.type !== "webauthn.create" || said.challenge !== toB64(challenge)) throw new Error("the passkey was made for another pairing");
  if (typeof said.origin !== "string" || !/^https:\/\/|^http:\/\/localhost(?::|$)/.test(said.origin)) throw new Error("the passkey isn't from a secure site");
  const object = decodeAttestationObject(new Uint8Array(fromB64(made.attestationObject)));
  const authData = object.get("authData");
  const { flags, credentialPublicKey } = parseAuthenticatorData(authData);
  if (!credentialPublicKey || compressed(convertCOSEtoPKCS(credentialPublicKey)) !== key.key) throw new Error("the passkey has another key");
  if (!flags.uv) throw new Error("the passkey was made without a face, a fingerprint or a passcode");
  // `asks` holds for any passkey, since a signature that doesn't say so is refused.
  const pinned: PinnedKey = { alg: key.alg, key: key.key, asks: true, origin: said.origin, ...(flags.be ? { synced: true as const } : {}) };
  // Other formats, a security key's or none at all, aren't checked, and so aren't claimed.
  if (object.get("fmt") !== "android-key") return pinned;
  const clientDataHash = await sha256(clientData);
  const statement = object.get("attStmt");
  const [sig, x5c] = [statement.get("sig"), statement.get("x5c")];
  if (!sig || !x5c) throw new Error("the phone's statement is incomplete");
  if (!(await verifySignature({ signature: sig, data: new Uint8Array([...authData, ...clientDataHash]), credentialPublicKey }))) throw new Error("the passkey didn't sign its own registration");
  const { hardware } = await vouched(key, x5c, clientDataHash, o);
  return { ...pinned, ...(hardware ? { hardware } : {}) };
}

/** Reads the second keys an app sent when joining. Throws, in words for a person, if one can't be taken. */
export async function readSecondKeys(keys: unknown, join: { url: string; pubkey: string; code: string }, o: AttestOptions = {}): Promise<PinnedKey[]> {
  if (keys === undefined) return [];
  if (!Array.isArray(keys) || keys.length > 2) throw new Error("send a list of one or two");
  const out: PinnedKey[] = [];
  for (const k of keys as SecondKey[]) {
    if (!k || !SECOND_KEYS.includes(k.alg)) throw new Error(`it must be ${SECOND_KEYS.join(" or ")}`);
    // Written one way only, and a point on the curve: compared as text from here on.
    if (typeof k.key !== "string" || !isP256Key(k.key)) throw new Error("it isn't a P-256 public key");
    if (out.some((x) => x.key === k.key)) throw new Error("the same key was sent twice");
    const challenge = pairChallenge({ ...join, alg: k.alg });
    const evidence = k.attest && typeof k.attest.evidence === "string" ? fromB64(k.attest.evidence) : undefined;
    if (k.alg === "webauthn-p256") {
      if (!evidence || k.attest?.format !== "webauthn") throw new Error("a passkey comes with its registration");
      out.push(await readPasskey(k, evidence, challenge, o));
    } else if (evidence && k.attest?.format === "android-key") {
      const chain = json(evidence);
      if (!Array.isArray(chain) || !chain.every((c) => typeof c === "string")) throw new Error("the phone's statement has no certificate chain");
      const { hardware, asks } = await vouched(k, chain.map(fromB64), challenge, o);
      out.push({ alg: k.alg, key: k.key, ...(hardware ? { hardware } : {}), ...(hardware && asks ? { asks: true as const } : {}) });
    } else {
      // Nothing vouches for it, or nothing okayed can read does. It still has to sign.
      out.push({ alg: k.alg, key: k.key });
    }
  }
  return out;
}
