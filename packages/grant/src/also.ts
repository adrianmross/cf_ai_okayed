import { p256 } from "@noble/curves/nist.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { utf8ToBytes } from "@noble/hashes/utils.js";
import { jcs } from "./jcs.ts";
import { KIND } from "./kinds.ts";
import { verifyEvent, type EventTemplate, type NostrEvent, type UnsignedEvent } from "./nostr.ts";
import { suiteOf } from "./suite.ts";

// More than one signature on the same event.
//
// A grant, a status or an approval is a Nostr event, signed once with BIP-340. That signature stays as it is, so
// everything that reads okayed today still does. Other keys can sign the same event beside it, each in its own suite
// (suite.ts), and the signatures travel with the event as `also`. A reader decides which it needs: none, as before;
// a key in hardware; one a quantum computer isn't known to break; or all of them. Changing what okayed signs with is
// then adding a key and, later, asking readers to need it, with no day on which old permissions stop checking.
//
// An issuer says which other keys are its own in a key record (below), which is where a reader gets them from.

/** One more signature on an event. `key` and `sig` are base64url, since some run to kilobytes. */
export interface Also {
  alg: string;
  key: string;
  sig: string;
}

/** An event with the other signatures on it. */
export interface Signed {
  event: NostrEvent;
  also: Also[];
}

/** One of an issuer's other keys, as a reader knew it beforehand or as a key record gave it. */
export interface OtherKey {
  alg: string;
  key: string;
}

/**
 * Something that holds a key and signs with it. The secret needn't be in reach: a KMS, an HSM, a TPM, an enclave or
 * a WebCrypto key that can't be exported all fit.
 */
export interface KeyHolder {
  alg: string;
  /** The public key, as the suite writes it. */
  key: Uint8Array;
  sign(message: Uint8Array): Uint8Array | Promise<Uint8Array>;
}

export const toB64 = (bytes: Uint8Array): string => {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
export const fromB64 = (s: string): Uint8Array => {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) throw new Error("not base64url");
  return Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
};

/**
 * What another key signs: the whole event as NIP-01 writes it, after a line that says what the signature is for and
 * in which suite. It isn't the event's id, so these signatures don't lean on SHA-256 the way the first one does, and
 * a signature made in one suite can't be passed off as another's.
 */
export function alsoMessage(e: UnsignedEvent, alg: string): Uint8Array {
  return utf8ToBytes(`okayed/v0/also\n${alg}\n${JSON.stringify([0, e.pubkey, e.created_at, e.kind, e.tags, e.content])}`);
}

/** A key held in this process's memory. For a key held anywhere else, write a `KeyHolder`. */
export function holderOf(alg: string, secret: Uint8Array): KeyHolder {
  const suite = suiteOf(alg);
  if (!suite) throw new Error(`no suite called ${alg}`);
  return { alg, key: suite.publicKey(secret), sign: (message) => suite.sign(message, secret) };
}

/**
 * A WebCrypto key pair as a holder: P-256 or Ed25519, and best made with `extractable: false`, so that the secret
 * never leaves the browser's, the Worker's or Node's key store.
 */
export async function webCryptoHolder(pair: CryptoKeyPair): Promise<KeyHolder> {
  const name = pair.publicKey.algorithm.name;
  const raw = new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
  if (name === "Ed25519") return { alg: "ed25519", key: raw, sign: async (m) => new Uint8Array(await crypto.subtle.sign("Ed25519", pair.privateKey, m as BufferSource)) };
  if (name === "ECDSA" && (pair.publicKey.algorithm as { namedCurve?: string }).namedCurve === "P-256") {
    const key = p256.Point.fromBytes(raw).toBytes(true);
    return { alg: "p256", key, sign: async (m) => new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey, m as BufferSource)) };
  }
  throw new Error("only P-256 and Ed25519 WebCrypto keys can sign here");
}

/** Signs an event that's already signed, once with each holder. */
export async function alsoSign(event: NostrEvent, holders: Iterable<KeyHolder>): Promise<Signed> {
  const also: Also[] = [];
  for (const h of holders) {
    if (also.some((a) => a.alg === h.alg && a.key === toB64(h.key))) continue;
    also.push({ alg: h.alg, key: toB64(h.key), sig: toB64(await h.sign(alsoMessage(event, h.alg))) });
  }
  return { event, also };
}

export interface AlsoOptions {
  /** The issuer's other keys, as the reader knew them. Given, only signatures by these count. */
  keys?: Iterable<OtherKey>;
  /** Suites that must have signed. `"all"` is every one of `keys`. Nothing needed is how okayed read before. */
  need?: readonly string[] | "all";
}

export type AlsoCheck =
  | { ok: false; reason: string }
  | {
      ok: true;
      /** Every suite whose signature was checked and is right, `bip340` first. */
      algs: string[];
      /** The keys behind them, and whether the reader knew each beforehand. */
      keys: (OtherKey & { known: boolean })[];
      /** Suites that signed and that this build can't check. They prove nothing here. */
      unread: string[];
    };

/**
 * Checks the signatures beside an event's own. The event's own is checked too. A signature that's there and wrong
 * fails all of it, whoever's key it is: a reader shouldn't have to wonder why half of a proof doesn't hold.
 */
export function checkAlso(signed: Signed, { keys, need = [] }: AlsoOptions = {}): AlsoCheck {
  try {
    if (!signed || !verifyEvent(signed.event) || !Array.isArray(signed.also)) return { ok: false, reason: "bad signature or malformed event" };
    const known = keys ? [...keys] : undefined;
    const good: (OtherKey & { known: boolean })[] = [];
    const unread: string[] = [];
    for (const a of signed.also) {
      if (!a || typeof a.alg !== "string" || typeof a.key !== "string" || typeof a.sig !== "string") return { ok: false, reason: "a signature beside the event is malformed" };
      const suite = suiteOf(a.alg);
      if (!suite) {
        unread.push(a.alg);
        continue;
      }
      if (!suite.verify(fromB64(a.sig), alsoMessage(signed.event, a.alg), fromB64(a.key))) return { ok: false, reason: `the ${a.alg} signature is wrong` };
      good.push({ alg: a.alg, key: a.key, known: !!known?.some((k) => k.alg === a.alg && k.key === a.key) });
    }
    const counted = known ? good.filter((k) => k.known) : good;
    const needed = need === "all" ? (known ?? []).map((k) => k.alg) : need;
    if (need === "all" && !known) return { ok: false, reason: "every key was asked for and none was given" };
    for (const alg of new Set(needed)) {
      const want = need === "all" ? known!.filter((k) => k.alg === alg) : [undefined];
      for (const k of want) {
        if (!counted.some((c) => c.alg === alg && (!k || c.key === k.key))) {
          return { ok: false, reason: suiteOf(alg) ? `it isn't signed with ${known ? "the issuer's" : "a"} ${alg} key` : `this reader can't check ${alg}` };
        }
      }
    }
    return { ok: true, algs: ["bip340", ...new Set(counted.map((k) => k.alg))], keys: good, unread: [...new Set(unread)] };
  } catch {
    return { ok: false, reason: "a signature beside the event can't be read" };
  }
}

/**
 * A signed event with the other signatures on it, as okayed stores and returns one: the same JSON with an `also` field.
 * Anything that reads Nostr events ignores the field; a relay may drop it, so `Signed` is the form to send elsewhere.
 */
export type EventWithAlso = NostrEvent & { also?: Also[] };

export async function withAlso(event: NostrEvent, holders: Iterable<KeyHolder>): Promise<EventWithAlso> {
  const { also } = await alsoSign(event, holders);
  return also.length ? { ...event, also } : event;
}

/** Takes the signatures beside an event back off it. An event with none gives an empty list. */
export function signedOf(event: EventWithAlso): Signed {
  const { also, ...rest } = event;
  return { event: rest, also: Array.isArray(also) ? also : [] };
}

/**
 * A user's other issuer key in one suite, from the same service secret as the BIP-340 one and unrelated to it:
 * HKDF-SHA256(service secret, salt "okayed/v0/issuer/<alg>", info user id). For a key that lives in hardware, write a
 * `KeyHolder` in place of this.
 */
export function deriveOtherKey(serviceSecret: Uint8Array, userId: string, alg: string): Uint8Array {
  const suite = suiteOf(alg);
  if (!suite) throw new Error(`no suite called ${alg}`);
  for (let i = 0; i < 16; i++) {
    const secret = hkdf(sha256, serviceSecret, utf8ToBytes(`okayed/v0/issuer/${alg}`), utf8ToBytes(`${userId}#${i}`), suite.secretBytes);
    try {
      suite.publicKey(secret);
      return secret;
    } catch {
      // not a key in this suite; try the next counter
    }
  }
  throw new Error("could not derive a key");
}

// ---------- an issuer's key record ----------
//
// An addressable event (`d` = "keys"), signed by the issuer's BIP-340 key and by every key it lists, so each key is
// shown to be held by whoever wrote the record. The newest replaces the last. A reader that fetched it once has the
// issuer's other keys and can need them from then on; only a reader that had it before BIP-340 was broken is safe
// from a record forged afterwards, which is the reason to add keys early.
//
// A key can come with a statement from the hardware it lives in (`attest`): an enclave's or a confidential VM's
// attestation document, a TPM's quote, a phone's key attestation. okayed doesn't read those formats itself. A reader
// passes in a function for each format it trusts, and that function says what the document vouched for.

export interface Attestation {
  /** Which kind of document, such as `aws-nitro`, `sev-snp`, `tdx`, `tpm2`, `android-key` or `apple-app-attest`. */
  format: string;
  /** The document itself, base64url. */
  evidence: string;
}

export interface ListedKey extends OtherKey {
  attest?: Attestation;
}

export interface KeyRecord {
  v: 0;
  keys: ListedKey[];
  at: number;
}

/**
 * What an attestation has to carry for a key, in the field its format leaves to the caller (a Nitro document's
 * `user_data`, a quote's report data, a key attestation's challenge): 32 bytes that name the issuer and the key.
 */
export function attestBinding(iss: string, key: OtherKey): Uint8Array {
  return sha256(utf8ToBytes(`okayed/v0/attest\n${iss}\n${key.alg}\n${key.key}`));
}

export function keysTemplate(keys: ListedKey[], at: number): EventTemplate {
  return { kind: KIND.keys, created_at: at, tags: [["d", "keys"]], content: jcs({ v: 0, keys, at }) };
}

/** What a reader's own code found in an attestation document, having checked its signatures back to the maker. */
export interface Attested {
  /**
   * The caller's field of the document, to be matched with `attestBinding`: an enclave's or a confidential VM's way,
   * where the running code asks for a document about a key it already has.
   */
  bound?: Uint8Array;
  /**
   * Or the key the document itself names: a phone's key attestation, whose certificate is for the key and whose
   * challenge was given before the key existed. Possession is shown by the key signing the record.
   */
  key?: OtherKey;
  /** What the hardware measured: the code's hash, the boot chain, the app's id. The reader decides if it's the right one. */
  measured?: Record<string, string>;
}

/** Reads one format. Returns nothing, or throws, if the document doesn't check. */
export type Attester = (evidence: Uint8Array, now: number) => Attested | undefined | Promise<Attested | undefined>;

export type KeysCheck =
  | { ok: false; reason: string }
  | {
      ok: true;
      iss: string;
      at: number;
      /** `attested` is there when a document came with the key and one of the reader's attesters vouched for it. */
      keys: (OtherKey & { attested?: { format: string; measured: Record<string, string> } })[];
    };

const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * Opens an issuer's key record. Every key in it has signed it. A key whose attestation is in a format the reader has
 * no attester for is listed without `attested`; one whose attestation is wrong, or is for another key, fails the record.
 */
export async function openKeys(signed: Signed, { now, attesters = {} }: { now: number; attesters?: Record<string, Attester> }): Promise<KeysCheck> {
  const e = signed?.event;
  if (!verifyEvent(e) || e.kind !== KIND.keys) return { ok: false, reason: "not a signed key record" };
  let record: KeyRecord;
  try {
    record = JSON.parse(e.content) as KeyRecord;
  } catch {
    return { ok: false, reason: "the key record can't be read" };
  }
  if (record?.v !== 0 || !Array.isArray(record.keys) || record.at !== e.created_at || jcs(record) !== e.content || e.tags.find((t) => t[0] === "d")?.[1] !== "keys") return { ok: false, reason: "the key record is malformed" };
  if (record.at > now + 300) return { ok: false, reason: "the key record is from the future" };
  if (record.keys.some((k) => !k || typeof k.alg !== "string" || typeof k.key !== "string")) return { ok: false, reason: "the key record is malformed" };
  const all = checkAlso(signed, { keys: record.keys, need: "all" });
  if (!all.ok) return { ok: false, reason: `a listed key didn't sign the record: ${all.reason}` };
  const keys: Extract<KeysCheck, { ok: true }>["keys"] = [];
  for (const k of record.keys) {
    const listed: (typeof keys)[number] = { alg: k.alg, key: k.key };
    const read = k.attest && attesters[k.attest.format];
    if (k.attest && read) {
      let found: Attested | undefined;
      try {
        found = await read(fromB64(k.attest.evidence), now);
      } catch {
        found = undefined;
      }
      if (!found) return { ok: false, reason: `the ${k.attest.format} attestation of the ${k.alg} key doesn't check` };
      const names = found.bound ? same(found.bound, attestBinding(e.pubkey, k)) : !!found.key && found.key.alg === k.alg && found.key.key === k.key;
      if (!names) return { ok: false, reason: `the ${k.attest.format} attestation is for another key` };
      listed.attested = { format: k.attest.format, measured: found.measured ?? {} };
    }
    keys.push(listed);
  }
  return { ok: true, iss: e.pubkey, at: record.at, keys };
}
