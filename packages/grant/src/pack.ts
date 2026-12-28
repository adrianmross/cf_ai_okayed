import { p256 } from "@noble/curves/nist.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { grantId, grantTemplate, openGrantEvent, type Grant, type GrantCheck } from "./grant.ts";
import { jcs } from "./jcs.ts";
import { KIND } from "./kinds.ts";
import { eventId, signEvent, tag, verifyEvent, type EventTemplate, type NostrEvent } from "./nostr.ts";

// A signed grant small enough for a code a camera reads. Nothing is signed again and nothing is left out: unpacked, it's
// the same event, byte for byte, with the same signature. What can be worked out from the rest (ids, tags, the passkey's
// client data) isn't written, and hashes and keys are written as bytes instead of text.

const VERSION = 1;
/** The most a code is read to be, and how deep: a scanned code can be anyone's. */
const MOST = 2400;
const DEEP = 8;

/** Text that turns up in most grants, each written as one byte. Only ever add to the end. */
const WORDS = [
  "iss", "aud", "act", "res", "when", "nbf", "exp", "uses", "risk", "assurance", "from", "nonce", "v", "c", "method", "at", "proof", "policy", "utterance", "request", "key",
  "low", "medium", "high", "critical", "webauthn", "web-click", "approver", "checks.pass", "before",
  "github.read", "github.pr.comment", "github.pr.merge", "site.deploy", "spend.money", "agent:assistant",
  "credential", "publicKey", "rpID", "origin", "binding", "response", "card", "draft", "clientDataJSON", "authenticatorData", "signature",
  "event", "kind", "pubkey", "created_at", "tags", "content", "id", "sig", "x", "verdict", "allow", "~k", "~f", "~s", "~n",
  "grant", "status", "used", "left", "active", "revoked", "expired",
];
const WORD = new Map(WORDS.map((w, i) => [w, i]));
/** The first of the words' bytes; the ones below say what follows. */
const FIRST = 32;
const T = { null: 0, false: 1, true: 2, int: 3, number: 4, hex: 5, b64: 6, text: 7, array: 8, object: 9, parts: 10 } as const;

const toB64 = (bytes: Uint8Array) => {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const fromB64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

function writer() {
  const out: number[] = [];
  const size = (n: number) => {
    while (n > 127) {
      out.push((n % 128) | 128);
      n = Math.floor(n / 128);
    }
    out.push(n);
  };
  const bytes = (type: number, b: Uint8Array) => {
    out.push(type);
    size(b.length);
    for (const x of b) out.push(x);
  };
  const text = (s: string) => {
    if (WORD.has(s)) return void out.push(FIRST + WORD.get(s)!);
    if (/^([0-9a-f]{2}){4,}$/.test(s)) return bytes(T.hex, hexToBytes(s));
    // Long hashes inside other text, such as the commit a merge is pinned to.
    const parts = s.split(/((?:[0-9a-f]{2}){16,})/).filter(Boolean);
    if (parts.length > 1) {
      out.push(T.parts);
      size(parts.length);
      return parts.forEach(text);
    }
    if (/^[A-Za-z0-9_-]{16,}$/.test(s) && s.length % 4 !== 1 && toB64(fromB64(s)) === s) return bytes(T.b64, fromB64(s));
    bytes(T.text, utf8ToBytes(s));
  };
  const value = (v: unknown): void => {
    if (v === null) out.push(T.null);
    else if (typeof v === "boolean") out.push(v ? T.true : T.false);
    else if (typeof v === "string") text(v);
    else if (typeof v === "number") {
      if (Number.isSafeInteger(v) && v >= 0) {
        out.push(T.int);
        size(v);
      } else bytes(T.number, utf8ToBytes(JSON.stringify(v)));
    } else if (Array.isArray(v)) {
      out.push(T.array);
      size(v.length);
      v.forEach(value);
    } else if (typeof v === "object") {
      const all = Object.entries(v as object).filter(([, x]) => x !== undefined);
      out.push(T.object);
      size(all.length);
      for (const [k, x] of all) {
        text(k);
        value(x);
      }
    } else throw new TypeError(`can't pack a ${typeof v}`);
  };
  return { out, value };
}

function reader(b: Uint8Array) {
  let i = 0;
  const byte = () => {
    if (i >= b.length) throw new Error("cut short");
    return b[i++]!;
  };
  const size = () => {
    let n = 0;
    for (let place = 1; place < 2 ** 53; place *= 128) {
      const x = byte();
      n += (x & 127) * place;
      if (x < 128) {
        if (!Number.isSafeInteger(n)) break;
        return n;
      }
    }
    throw new Error("a number is too large");
  };
  const some = () => {
    const n = size();
    if (n > b.length - i) throw new Error("cut short");
    return b.slice(i, (i += n));
  };
  const count = () => {
    const n = size();
    if (n > b.length - i) throw new Error("cut short");
    return n;
  };
  const value = (deep: number): unknown => {
    if (deep > DEEP) throw new Error("too deep");
    const t = byte();
    if (t >= FIRST) {
      const w = WORDS[t - FIRST];
      if (w === undefined) throw new Error("unknown word");
      return w;
    }
    if (t === T.null) return null;
    if (t === T.false) return false;
    if (t === T.true) return true;
    if (t === T.int) return size();
    if (t === T.number) return JSON.parse(new TextDecoder().decode(some())) as unknown;
    if (t === T.hex) return bytesToHex(some());
    if (t === T.b64) return toB64(some());
    if (t === T.text) return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(some());
    if (t === T.array) return Array.from({ length: count() }, () => value(deep + 1));
    if (t === T.parts) {
      const all = Array.from({ length: count() }, () => value(deep + 1));
      if (!all.every((p) => typeof p === "string")) throw new Error("bad text");
      return all.join("");
    }
    if (t === T.object) {
      const out: [string, unknown][] = [];
      for (let n = count(); n > 0; n--) {
        const k = value(deep + 1);
        if (typeof k !== "string") throw new Error("bad name");
        out.push([k, value(deep + 1)]);
      }
      // Not by assignment, which would let a name like __proto__ do more than be a name.
      return Object.fromEntries(out);
    }
    throw new Error("unknown type");
  };
  return { value: () => value(0), take: (n: number) => { if (n > b.length - i) throw new Error("cut short"); return b.slice(i, (i += n)); }, byte, done: () => i === b.length };
}

// ---------- the passkey's proof, without what follows from the rest ----------

interface PasskeyProof {
  credential: string;
  publicKey: string;
  rpID: string;
  origin: string;
  binding: { v: 0; card: string; draft: string; nonce: string };
  response: { clientDataJSON: string; authenticatorData: string; signature: string };
}
interface Slim { "~k": string; "~f": string; "~s": string; "~n": number | string; credential: string; rpID: string; origin: string; card: string; nonce: string }

/** The start of an ES256 public key as passkeys write it (COSE), and what stands between its two halves. */
const COSE = [hexToBytes("a5010203262001215820"), hexToBytes("225820")] as const;

/** What a passkey signed for: the draft as it was proposed, `earlier` seconds before the grant was issued. */
function draftText(g: Omit<Grant, "id">): (earlier: number) => string {
  const { v: _v, iss: _i, assurance: _a, nonce: _n, ...draft } = g;
  const { id: _id, ...rest } = draft as Record<string, unknown>;
  const [head, middle, tail] = jcs({ ...rest, nbf: "\u0001", exp: "\u0002" }).split(/"\\u000[12]"/) as [string, string, string];
  return (earlier) => `${head}${g.exp - earlier}${middle}${g.nbf - earlier}${tail}`;
}
const hash = (s: string) => bytesToHex(sha256(utf8ToBytes(s)));

/** A request waits a day at most, and is granted for as long as was proposed, counted from when it's granted. */
const LONGEST_WAIT = 86_400;
function proposedEarlier(g: Omit<Grant, "id">, draft: string): number | undefined {
  const at = draftText(g);
  for (let s = 0; s <= LONGEST_WAIT; s++) if (hash(at(s)) === draft) return s;
  return undefined;
}

function clientData(binding: PasskeyProof["binding"], origin: string): string {
  return `{"type":"webauthn.get","challenge":"${toB64(sha256(utf8ToBytes(jcs(binding))))}","origin":${JSON.stringify(origin)},"crossOrigin":false}`;
}

function fatten(g: Omit<Grant, "id">, s: Slim): PasskeyProof {
  const draft = typeof s["~n"] === "number" ? hash(draftText(g)(s["~n"])) : s["~n"];
  const binding = { v: 0 as const, card: s.card, draft, nonce: s.nonce };
  const point = p256.Point.fromHex(s["~k"]).toBytes(false);
  return {
    credential: s.credential,
    publicKey: toB64(concatBytes(COSE[0], point.slice(1, 33), COSE[1], point.slice(33))),
    rpID: s.rpID,
    origin: s.origin,
    binding,
    response: {
      clientDataJSON: toB64(utf8ToBytes(clientData(binding, s.origin))),
      authenticatorData: toB64(concatBytes(sha256(utf8ToBytes(s.rpID)), hexToBytes(s["~f"]))),
      signature: toB64(p256.Signature.fromHex(s["~s"]).toBytes("der")),
    },
  };
}

/** The proof made smaller, if it comes back exactly. Browsers may write client data another way; then it stays whole. */
function slim(g: Omit<Grant, "id">, p: PasskeyProof): Slim | undefined {
  try {
    const key = fromB64(p.publicKey);
    const x = COSE[0].length;
    const point = p256.Point.fromBytes(concatBytes(Uint8Array.of(4), key.slice(x, x + 32), key.slice(x + 32 + COSE[1].length)));
    const s: Slim = {
      credential: p.credential,
      rpID: p.rpID,
      origin: p.origin,
      card: p.binding.card,
      nonce: p.binding.nonce,
      "~k": bytesToHex(point.toBytes(true)),
      "~f": bytesToHex(fromB64(p.response.authenticatorData).slice(32)),
      "~s": bytesToHex(p256.Signature.fromBytes(fromB64(p.response.signature), "der").toBytes("compact")),
      "~n": proposedEarlier(g, p.binding.draft) ?? p.binding.draft,
    };
    return jcs(fatten(g, s)) === jcs(p) ? s : undefined;
  } catch {
    return undefined;
  }
}

// ---------- is it still good ----------

/** What the issuer says about a grant at one moment. Without it, a code only shows that the grant was given. */
export interface GrantStatus {
  v: 0;
  grant: string;
  status: "active" | "used" | "expired" | "revoked";
  used: number;
  at: number;
}

export function statusTemplate(s: GrantStatus): EventTemplate {
  return { kind: KIND.status, created_at: s.at, tags: [["x", s.grant]], content: jcs(s) };
}

export function statusEvent(s: GrantStatus, secretKey: Uint8Array): NostrEvent {
  return signEvent(statusTemplate(s), secretKey);
}

const STATUS = ["active", "used", "expired", "revoked"] as const;

// ---------- packing ----------

/** A signed grant as bytes, and what its issuer last said about it. Throws if it isn't one okayed could have made. */
export function packGrant(event: NostrEvent, status?: NostrEvent): Uint8Array {
  const { id: _id, ...grant } = JSON.parse(event.content) as Grant;
  const proof = grant.assurance.method === "webauthn" ? slim(grant, grant.assurance.proof as PasskeyProof) : undefined;
  const w = writer();
  w.value({ ...grant, assurance: { ...grant.assurance, ...(proof ? { proof } : {}) } });
  const said = status ? (JSON.parse(status.content) as GrantStatus) : undefined;
  const tail = writer();
  if (said) tail.value([STATUS.indexOf(said.status), said.used, said.at]);
  const out = concatBytes(Uint8Array.of(VERSION | (said ? 128 : 0)), hexToBytes(event.sig), Uint8Array.from(w.out), ...(said ? [hexToBytes(status!.sig), Uint8Array.from(tail.out)] : []));
  const back = unpackGrant(out);
  if (jcs(back.event) !== jcs(event) || (status && jcs(back.status) !== jcs(status))) throw new Error("this grant can't be packed without changing it");
  if (out.length > MOST) throw new Error("this grant is too long for a code");
  return out;
}

/** The event that was packed. It hasn't been checked: that's `checkCode`. */
export function unpackGrant(bytes: Uint8Array): { event: NostrEvent; status?: NostrEvent } {
  if (bytes.length > MOST) throw new Error("too long");
  const r = reader(bytes);
  const version = r.byte();
  if ((version & 127) !== VERSION) throw new Error("not a version this can read");
  const sig = bytesToHex(r.take(64));
  const body = r.value() as Omit<Grant, "id">;
  if (!body || typeof body !== "object" || !body.assurance || typeof body.assurance !== "object") throw new Error("not a grant");
  const proof = body.assurance.proof as Slim | undefined;
  if (proof && typeof proof === "object" && "~k" in proof) body.assurance = { ...body.assurance, proof: fatten(body, proof) };
  const whole = (t: EventTemplate, s: string): NostrEvent => {
    const unsigned = { ...t, pubkey: body.iss };
    return { ...unsigned, id: eventId(unsigned), sig: s };
  };
  const grant = { ...body, id: grantId(body) } as Grant;
  const event = whole(grantTemplate(grant), sig);
  let status: NostrEvent | undefined;
  if (version & 128) {
    const by = bytesToHex(r.take(64));
    const [name, used, at] = r.value() as [number, number, number];
    if (!STATUS[name] || !Number.isSafeInteger(used) || !Number.isSafeInteger(at)) throw new Error("bad status");
    status = whole(statusTemplate({ v: 0, grant: grant.id, status: STATUS[name], used, at }), by);
  }
  if (!r.done()) throw new Error("something follows the grant");
  return status ? { event, status } : { event };
}

// ---------- as text ----------

/**
 * QR codes pack these characters tightest, and all of them can stand after the # of a link, so any phone's camera opens
 * the page that checks it. What's after a # is never sent to the page's server.
 */
const LETTERS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ$*+-./:";
const BASE = LETTERS.length;

export function toCode(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 2) {
    const two = i + 1 < bytes.length;
    let n = two ? bytes[i]! * 256 + bytes[i + 1]! : bytes[i]!;
    for (let k = two ? 3 : 2; k > 0; k--) {
      s += LETTERS[n % BASE];
      n = Math.floor(n / BASE);
    }
  }
  return s;
}

export function fromCode(code: string): Uint8Array {
  if (code.length > MOST * 2 || code.length % 3 === 1) throw new Error("not a code");
  const out: number[] = [];
  for (let i = 0; i < code.length; i += 3) {
    const part = [...code.slice(i, i + 3)].map((c) => LETTERS.indexOf(c));
    if (part.includes(-1)) throw new Error("not a code");
    const n = part.reduceRight((sum, d) => sum * BASE + d, 0);
    if (n > (part.length === 3 ? 65535 : 255)) throw new Error("not a code");
    if (part.length === 3) out.push(n >> 8);
    out.push(n & 255);
  }
  return Uint8Array.from(out);
}

// ---------- checking ----------

export type PasskeyCheck = { ok: true; rpID: string; publicKey: string } | { ok: false; reason: string };

/**
 * That a passkey said yes to exactly this grant, with its owner verified (a face, a finger or a PIN). It's as in
 * docs/grant-format.md. Whose passkey it is, only someone who knew its key before can say.
 */
export function checkPasskey(g: Grant): PasskeyCheck {
  if (g.assurance.method !== "webauthn") return { ok: false, reason: "no passkey was used" };
  try {
    const p = g.assurance.proof as PasskeyProof;
    const client = fromB64(p.response.clientDataJSON);
    const said = JSON.parse(new TextDecoder().decode(client)) as { type: string; challenge: string; origin: string };
    if (said.type !== "webauthn.get" || said.origin !== p.origin) return { ok: false, reason: "the passkey signed something else" };
    if (said.challenge !== toB64(sha256(utf8ToBytes(jcs(p.binding))))) return { ok: false, reason: "the passkey signed another request" };
    const { id: _id, ...body } = g;
    if (proposedEarlier(body, p.binding.draft) === undefined) return { ok: false, reason: "the passkey approved something other than this" };
    const host = new URL(p.origin).hostname;
    if (host !== p.rpID && !host.endsWith(`.${p.rpID}`)) return { ok: false, reason: "the passkey belongs to another site" };
    const auth = fromB64(p.response.authenticatorData);
    if (bytesToHex(auth.slice(0, 32)) !== hash(p.rpID)) return { ok: false, reason: "the passkey belongs to another site" };
    if (auth.length < 37 || (auth[32]! & 5) !== 5) return { ok: false, reason: "the passkey didn't verify its owner" };
    const key = fromB64(p.publicKey);
    const x = COSE[0].length;
    if (key.length !== 77 || bytesToHex(key.slice(0, x)) !== bytesToHex(COSE[0]) || bytesToHex(key.slice(x + 32, x + 35)) !== bytesToHex(COSE[1])) return { ok: false, reason: "this kind of passkey can't be checked here" };
    const point = concatBytes(Uint8Array.of(4), key.slice(x, x + 32), key.slice(x + 35));
    if (!p256.verify(fromB64(p.response.signature), concatBytes(auth, sha256(client)), point, { format: "der", lowS: false })) return { ok: false, reason: "the passkey's signature is wrong" };
    return { ok: true, rpID: p.rpID, publicKey: p.publicKey };
  } catch {
    return { ok: false, reason: "the passkey's proof can't be read" };
  }
}

export type StatusCheck = { ok: true; status: GrantStatus } | { ok: false; reason: string };

/** What the grant's own issuer said about it. */
export function openStatus(e: unknown, g: Grant): StatusCheck {
  if (!verifyEvent(e) || e.kind !== KIND.status) return { ok: false, reason: "bad signature or malformed event" };
  if (e.pubkey !== g.iss) return { ok: false, reason: "someone else signed the status" };
  try {
    const s = JSON.parse(e.content) as GrantStatus;
    if (s.v !== 0 || s.grant !== g.id || tag(e, "x") !== g.id || s.at !== e.created_at || !STATUS.includes(s.status) || jcs(s) !== e.content) return { ok: false, reason: "the status is about something else" };
    return { ok: true, status: s };
  } catch {
    return { ok: false, reason: "the status can't be read" };
  }
}

/** A code that was refreshed longer ago than this is a picture of one. In seconds. */
export const FRESH = 60;

export type CodeCheck =
  | { ok: false; reason: string }
  | {
      ok: true;
      grant: Grant;
      event: NostrEvent;
      /** The signature's key is one the reader already knew. Anyone can make a key, so without this it proves little. */
      known: boolean;
      passkey: PasskeyCheck;
      /** Good right now, as its issuer said in the last minute; or not, and why; or nobody has said. */
      now: { good: true; at: number; left: number } | { good: false; reason: string } | { good: undefined; reason: string };
    };

/** Everything a code can show without asking anyone. */
export function checkCode(bytes: Uint8Array, { trusted = [], now }: { trusted?: Iterable<string>; now: number }): CodeCheck {
  let read: ReturnType<typeof unpackGrant>;
  try {
    read = unpackGrant(bytes);
  } catch (e) {
    return { ok: false, reason: `not a permission (${e instanceof Error ? e.message : "unreadable"})` };
  }
  const open: GrantCheck = openGrantEvent(read.event);
  if (!open.ok) return open;
  const g = open.grant;
  const said = read.status ? openStatus(read.status, g) : undefined;
  if (said && !said.ok) return said;
  const s = said?.ok ? said.status : undefined;
  const state = (): Extract<CodeCheck, { ok: true }>["now"] => {
    if (s && s.status !== "active") return { good: false, reason: s.status };
    if (now >= g.exp) return { good: false, reason: "expired" };
    if (now < g.nbf - FRESH) return { good: false, reason: "not valid yet" };
    if (!s) return { good: undefined, reason: "nobody has said whether it's still good" };
    if (Math.abs(now - s.at) > FRESH) return { good: undefined, reason: "this code is old" };
    return { good: true, at: s.at, left: Math.max(0, g.uses - s.used) };
  };
  return { ok: true, grant: g, event: read.event, known: [...trusted].includes(g.iss), passkey: checkPasskey(g), now: state() };
}
