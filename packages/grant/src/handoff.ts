import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { checkAlso, fromB64, signedOf, toB64, type Also, type AlsoCheck, type AlsoOptions, type EventWithAlso } from "./also.ts";
import { openGrantEvent } from "./grant.ts";
import { type NostrEvent } from "./nostr.ts";
import { packGrant, unpackGrant } from "./pack.ts";
import { answerOf, checkProof, markOf, stampOf, type ProofCheck, type ProofOptions } from "./proof.ts";

// A proof too large for any seal, carried by a small one (docs/handoff.md).
//
// The seal holds 32 bytes: a hash of everything else, which is called the rest. The rest is the signed grant, the
// signatures beside it (also.ts) and a credential, and it travels some other way. From those 32 bytes a reader works
// out where to ask for it, the key that unlocks it, and whether what came is what the seal meant. So it doesn't
// matter who kept it or passed it on: they can't read it and they can't change it.

/** The first byte of a handoff seal. */
export const HANDOFF = 9;
const VERSION = 1;
const SALT = 16;
/** The most a rest is read to be. A seal can be anyone's, and so can the server it names. */
export const MOST_REST = 65_536;
/** A host has this many letters at most, so that a seal with one still fits the larger still seal. */
const MOST_HOST = 30;
/** A real name, with a dot in it. Not an address or a bare word, which would be something on the reader's own network. */
const HOST = /^(?=.{4,30}$)(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/;

/** Everything about a permission that a reader could want, and that a seal has no room for. */
export interface Rest {
  event: NostrEvent;
  also?: Also[];
  /** The grant as a verifiable credential, as `grantCredential` in @okayed/interop writes it. */
  credential?: string;
}

const PART = { grant: 1, event: 2, also: 3, credential: 4 } as const;

const part = (type: number, bytes: Uint8Array) => {
  const head = new Uint8Array(5);
  head[0] = type;
  new DataView(head.buffer).setUint32(1, bytes.length);
  return concatBytes(head, bytes);
};

/**
 * The rest as bytes. It starts with random ones, so that two seals of one permission can't be matched and nobody can
 * find a seal's hash by guessing what's behind it.
 */
export function packRest({ event, also = [], credential }: Rest, random: (bytes: Uint8Array) => Uint8Array = (b) => crypto.getRandomValues(b)): Uint8Array {
  let grant: Uint8Array;
  try {
    grant = part(PART.grant, packGrant(event));
  } catch {
    // Too long for a code, or with something in it that doesn't come back the same. There's room for it as it is.
    grant = part(PART.event, utf8ToBytes(JSON.stringify(event)));
  }
  const out = concatBytes(
    Uint8Array.of(VERSION),
    random(new Uint8Array(SALT)),
    grant,
    ...also.map((a) => part(PART.also, concatBytes(part(0, utf8ToBytes(a.alg)), part(0, fromB64(a.key)), part(0, fromB64(a.sig))))),
    ...(credential ? [part(PART.credential, utf8ToBytes(credential))] : []),
  );
  if (out.length > MOST_REST) throw new RangeError("this is too much to hand over");
  return out;
}

function parts(bytes: Uint8Array): { type: number; bytes: Uint8Array }[] {
  const out: { type: number; bytes: Uint8Array }[] = [];
  for (let i = 0; i < bytes.length; ) {
    if (bytes.length - i < 5) throw new Error("cut short");
    const n = new DataView(bytes.buffer, bytes.byteOffset + i + 1, 4).getUint32(0);
    if (n > bytes.length - i - 5) throw new Error("cut short");
    out.push({ type: bytes[i]!, bytes: bytes.slice(i + 5, i + 5 + n) });
    i += 5 + n;
  }
  return out;
}

/** The rest from its bytes. Nothing in it has been checked: that's `checkHandoff`. Throws if it can't be read. */
export function readRest(bytes: Uint8Array): Rest {
  if (bytes.length > MOST_REST || bytes[0] !== VERSION) throw new Error("not something a seal hands over");
  const text = (b: Uint8Array) => new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(b);
  let event: NostrEvent | undefined;
  let credential: string | undefined;
  const also: Also[] = [];
  for (const p of parts(bytes.subarray(1 + SALT))) {
    if (p.type === PART.grant || p.type === PART.event) {
      if (event) throw new Error("two grants in one");
      event = p.type === PART.grant ? unpackGrant(p.bytes).event : (JSON.parse(text(p.bytes)) as NostrEvent);
    } else if (p.type === PART.also) {
      const three = parts(p.bytes);
      if (three.length !== 3) throw new Error("a signature is malformed");
      also.push({ alg: text(three[0]!.bytes), key: toB64(three[1]!.bytes), sig: toB64(three[2]!.bytes) });
    } else if (p.type === PART.credential && credential === undefined) credential = text(p.bytes);
    else throw new Error("a part this can't read");
  }
  if (!event) throw new Error("no grant in it");
  return { event, ...(also.length ? { also } : {}), ...(credential === undefined ? {} : { credential }) };
}

// ---------- the seal ----------

/** Whose okayed to ask, and where it is. The path is always the same: `/api/u/<user>/handoff/<address>`. */
export interface Where {
  host: string;
  user: string;
}

export interface Handoff {
  /** The hash of the rest, which also finds and unlocks it. */
  hash: Uint8Array;
  /** Where to ask. Without it the reader has to know, or the rest comes over a link. */
  where?: Where;
}

export function restHash(rest: Uint8Array): Uint8Array {
  return sha256(concatBytes(utf8ToBytes("okayed/v0/handoff\n"), rest));
}

/** The seal's bytes for a rest's hash: 33 of them, or up to 79 with where to ask. */
export function handoffOf(hash: Uint8Array, where?: Where): Uint8Array {
  if (hash.length !== 32) throw new TypeError("a handoff is made from the rest's hash");
  if (where && (!HOST.test(where.host) || !/^[0-9a-f]{32}$/.test(where.user))) throw new TypeError(`a seal names a host of at most ${MOST_HOST} letters, and a user`);
  return concatBytes(Uint8Array.of(HANDOFF), hash, ...(where ? [hexToBytes(where.user), utf8ToBytes(where.host)] : []));
}

export function readHandoff(seal: Uint8Array): Handoff {
  if (seal[0] !== HANDOFF || seal.length < 33) throw new Error("not a handoff");
  const hash = seal.slice(1, 33);
  if (seal.length === 33) return { hash };
  const host = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(seal.subarray(49));
  if (!HOST.test(host)) throw new Error("not a handoff");
  return { hash, where: { user: bytesToHex(seal.subarray(33, 49)), host } };
}

// ---------- kept and fetched ----------

const derive = (hash: Uint8Array, what: string, bytes: number) => hkdf(sha256, hash, undefined, utf8ToBytes(`okayed/v0/handoff/${what}`), bytes);

/** Where the rest is kept. Worked out from the seal's hash, and nobody can work back from it. */
export function handoffAddress(hash: Uint8Array): string {
  return bytesToHex(derive(hash, "address", 16));
}

const locker = (hash: Uint8Array) => crypto.subtle.importKey("raw", derive(hash, "key", 32) as BufferSource, "AES-GCM", false, ["encrypt", "decrypt"]);

/** Locks bytes with the seal's hash (AES-256-GCM, a random nonce in front). `what` keeps one thing from passing for another. */
export async function lock(hash: Uint8Array, what: "rest" | "status", bytes: Uint8Array): Promise<Uint8Array> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return concatBytes(iv, new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: utf8ToBytes(what) as BufferSource }, await locker(hash), bytes as BufferSource)));
}

/** Throws if it was locked with another hash, or changed since. */
export async function unlock(hash: Uint8Array, what: "rest" | "status", locked: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: locked.slice(0, 12), additionalData: utf8ToBytes(what) as BufferSource }, await locker(hash), locked.slice(12)));
}

/** What a server answers with: the rest, and what the issuer says about the grant now. Each locked, as base64url. */
export interface HandedOver {
  rest: string;
  status?: string;
}

export async function handOver(rest: Uint8Array, status?: NostrEvent): Promise<HandedOver> {
  const hash = restHash(rest);
  return { rest: toB64(await lock(hash, "rest", rest)), ...(status ? { status: toB64(await lock(hash, "status", utf8ToBytes(JSON.stringify(status)))) } : {}) };
}

/** What a reader has once the rest has come, by whichever way. */
export interface Received {
  rest: Uint8Array;
  status?: NostrEvent;
}

export async function takeOver(hash: Uint8Array, given: HandedOver): Promise<Received> {
  const rest = await unlock(hash, "rest", fromB64(given.rest));
  return { rest, ...(given.status ? { status: JSON.parse(new TextDecoder().decode(await unlock(hash, "status", fromB64(given.status)))) as NostrEvent } : {}) };
}

export interface FetchOptions {
  /**
   * Which hosts this reader will ask. A seal can name any server, which then learns that somebody at this address
   * read it, so there's no default: name the ones you know, or ask the person.
   */
  allow: (host: string) => boolean | Promise<boolean>;
  /** Where to ask when the seal doesn't say: the person's okayed, as `https://<host>/api/u/<user>`. */
  base?: string;
  fetch?: typeof fetch;
  /** How long to wait, in milliseconds. */
  timeout?: number;
}

/** Fetches what a handoff seal points at. Throws if it isn't there, or isn't what the seal meant. */
export async function fetchHandoff(seal: Uint8Array, { allow, base, fetch: get = fetch, timeout = 10_000 }: FetchOptions): Promise<Received> {
  const { hash, where } = readHandoff(seal);
  const from = where ? `https://${where.host}/api/u/${where.user}` : base;
  if (!from) throw new Error("the seal doesn't say where to ask");
  if (where && !(await allow(where.host))) throw new Error(`this reader doesn't ask ${where.host}`);
  // A server that sends the reader elsewhere is naming a host that nobody allowed.
  // Browsers' own options, which a Cloudflare Worker's fetch doesn't know: pass one that leaves them out there.
  const init = { redirect: "manual" as const, credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store", signal: AbortSignal.timeout(timeout) } as RequestInit;
  const r = await get(`${from}/handoff/${handoffAddress(hash)}`, init);
  if (!r.ok) throw new Error(r.status === 404 ? "there's nothing to fetch any more" : "the rest couldn't be fetched");
  const given = JSON.parse(await limited(r, 2 * MOST_REST)) as HandedOver;
  if (typeof given?.rest !== "string" || (given.status !== undefined && typeof given.status !== "string")) throw new Error("the rest couldn't be read");
  const got = await takeOver(hash, given);
  if (!matches(hash, got.rest)) throw new Error("what came isn't what the seal meant");
  return got;
}

async function limited(r: Response, most: number): Promise<string> {
  const from = r.body!.getReader();
  const chunks: Uint8Array[] = [];
  for (let n = 0; ; ) {
    const { done, value } = await from.read();
    if (done) return new TextDecoder().decode(concatBytes(...chunks));
    if ((n += value.length) > most) {
      await from.cancel();
      throw new Error("what came is too long");
    }
    chunks.push(value);
  }
}

const matches = (hash: Uint8Array, rest: Uint8Array) => bytesToHex(restHash(rest)) === bytesToHex(hash);

// ---------- checked ----------

export type RestCheck =
  | { ok: false; reason: string }
  | (Extract<ProofCheck, { ok: true; found: true }> & {
      /** The signatures beside the grant's own. */
      also: Extract<AlsoCheck, { ok: true }>;
      /** Not checked here: `checkCredential` in @okayed/interop does that. */
      credential?: string;
    });

/**
 * Everything the rest shows: what `checkProof` says of a grant, and which other keys signed it. A status that came
 * along is a stamp, or an answer when the reader set a challenge. `keys` and `need` are `checkAlso`'s, and what's
 * needed of the grant is needed of the status too.
 */
export function checkRest({ rest, status }: Received, { keys, need, ...o }: Omit<ProofOptions, "held"> & AlsoOptions): RestCheck {
  try {
    const { event, also = [], credential } = readRest(rest);
    const open = openGrantEvent(event);
    if (!open.ok) return open;
    if (o.challenge && !status) return { ok: false, reason: "it doesn't answer this reader's challenge" };
    const check = checkProof(!status ? markOf(open.grant) : o.challenge ? answerOf(status) : stampOf(status), { ...o, held: [event] });
    if (!check.ok) return check;
    if (!check.found) return { ok: false, reason: "the status is about another permission" };
    const wanted = { ...(keys ? { keys } : {}), ...(need ? { need } : {}) };
    const beside = checkAlso({ event, also }, wanted);
    if (!beside.ok) return beside;
    const said = status && checkAlso(signedOf(status as EventWithAlso), wanted);
    if (said && !said.ok) return { ok: false, reason: `the status: ${said.reason}` };
    return { ...check, also: beside, ...(credential === undefined ? {} : { credential }) };
  } catch (e) {
    return { ok: false, reason: `what came can't be read (${e instanceof Error ? e.message : "unreadable"})` };
  }
}

/** `checkRest`, once the rest is known to be the one this seal means. */
export function checkHandoff(seal: Uint8Array, got: Received, options: Parameters<typeof checkRest>[1]): RestCheck {
  let hash: Uint8Array;
  try {
    ({ hash } = readHandoff(seal));
  } catch {
    return { ok: false, reason: "not a handoff" };
  }
  return matches(hash, got.rest) ? checkRest(got, options) : { ok: false, reason: "what came isn't what the seal meant" };
}
