import { labelRes, parseRes, kindOf, type Facts } from "@okayed/engine";

/**
 * A person's own checks: a yes or no that comes from something they run, for a rule's conditions (`check.on_call`).
 * okayed still decides; a check only fills in one fact, and no answer is never a yes.
 *
 * - Asked: okayed sends the question to an https address and reads the answer. The question and the answer are
 *   OpenID AuthZEN's (`{ subject, action, resource }` → `{ decision }`), so an existing policy service can answer it.
 * - Pushed: the other side sends its answer whenever it changes, and it holds until it expires. The body is
 *   `{ decision, ttl? }`, on its own or as the `data` of a CloudEvent.
 *
 * Both ways are signed as Standard Webhooks, with a secret only the person and okayed have.
 */
export interface OwnCheck {
  /** What a formula calls it: `check.<id>`. */
  id: string;
  name: string;
  mode: "ask" | "push";
  /** Where to ask. */
  url?: string;
  /** `whsec_` and base64, as Standard Webhooks writes it. */
  secret: string;
  createdAt: number;
  /** A pushed answer, until `exp`. */
  answer?: { decision: boolean; at: number; exp: number };
  /** The last pushed message, so an old one can't be sent again. */
  seen?: { at: number; ids: string[] };
}

/** What the person's browser sees: everything but the secret. */
export type CheckView = Omit<OwnCheck, "secret" | "seen">;

export const viewOf = ({ secret: _secret, seen: _seen, ...rest }: OwnCheck): CheckView => rest;

export const MAX_CHECKS = 20;
const TIMEOUT_MS = 3000;
const MAX_BODY = 4096;
const TOLERANCE = 300;
const PUSH_TTL = 3600;
const PUSH_TTL_MAX = 7 * 86400;

/**
 * Why an address can't be asked, or null. Only https, and no names or addresses that are plainly inside someone's
 * network. A name can still resolve to a private address, so a server that sits in a private network must also give
 * `OkayedService` a `fetch` that checks where it connects.
 */
export function addressProblem(url: unknown): string | null {
  let u: URL;
  try {
    u = new URL(url as string);
  } catch {
    return "the address must be a URL";
  }
  if (typeof url !== "string" || url.length > 500) return "the address is too long";
  if (u.protocol !== "https:") return "the address must start with https://";
  if (u.username || u.password) return "the address can't have a password in it";
  const host = u.hostname.replace(/\.$/, "");
  if (host.startsWith("[") || /^[\d.]+$/.test(host)) return "use a name, not an IP address";
  if (!host.includes(".") || /(?:^|\.)(?:localhost|local|internal|lan|home|corp|intranet|arpa)$/.test(host)) return "the address must be public";
  return null;
}

const enc = new TextEncoder();
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export function newSecret(hex: string): string {
  return `whsec_${b64(Uint8Array.from(hex.match(/../g) ?? [], (x) => parseInt(x, 16)))}`;
}

const keyOf = (secret: string) => crypto.subtle.importKey("raw", unb64(secret.replace(/^whsec_/, "")), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);

/** The three Standard Webhooks headers for a message. */
export async function signMessage(secret: string, id: string, at: number, body: string): Promise<Record<string, string>> {
  const mac = await crypto.subtle.sign("HMAC", await keyOf(secret), enc.encode(`${id}.${at}.${body}`));
  return { "webhook-id": id, "webhook-timestamp": String(at), "webhook-signature": `v1,${b64(new Uint8Array(mac))}` };
}

async function signedBy(secret: string, id: string, at: string, body: string, header: string): Promise<boolean> {
  const key = await keyOf(secret);
  for (const s of header.split(" ").slice(0, 10)) {
    if (!s.startsWith("v1,")) continue;
    try {
      if (await crypto.subtle.verify("HMAC", key, unb64(s.slice(3)), enc.encode(`${id}.${at}.${body}`))) return true;
    } catch {
      // Not base64: not a signature.
    }
  }
  return false;
}

export interface Question {
  aud: string;
  act: string;
  res: string[];
}

/** An answer, or why there isn't one. */
export type Asked = { decision: boolean } | { problem: string };

/** Asks a check about a request, one target at a time as AuthZEN does. Yes only if every target gets a yes. */
export async function askCheck(c: OwnCheck, q: Question, o: { fetch: typeof fetch; now: number; id: () => string }): Promise<Asked> {
  const bad = addressProblem(c.url);
  if (bad) return { problem: bad };
  const answers = await Promise.all(q.res.map((r) => askOne(c, q, r, o)));
  return answers.find((a) => "problem" in a) ?? { decision: answers.length > 0 && answers.every((a) => "decision" in a && a.decision) };
}

async function askOne(c: OwnCheck, q: Question, res: string, o: { fetch: typeof fetch; now: number; id: () => string }): Promise<Asked> {
  const parsed = parseRes(res);
  const body = JSON.stringify({
    subject: { type: "agent", id: q.aud },
    action: { name: q.act },
    resource: { type: parsed ? kindOf(parsed) : "resource", id: res, properties: { label: labelRes(res) } },
    context: { time: new Date(o.now * 1000).toISOString(), check: c.id },
  });
  const ctl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // The deadline covers reading the answer too, and holds even if `fetch` ignores the signal.
  const late = new Promise<Asked>((resolve) => {
    timer = setTimeout(() => (resolve({ problem: "it took longer than 3 seconds" }), ctl.abort()), TIMEOUT_MS);
  });
  const answer = async (): Promise<Asked> => {
    try {
      const headers = { "content-type": "application/json", accept: "application/json", "user-agent": "okayed", ...(await signMessage(c.secret, o.id(), o.now, body)) };
      // Not `o.fetch(...)`: Workers' fetch refuses to be called as a method of something else.
      const f = o.fetch;
      const r = await f(c.url!, { method: "POST", headers, body, redirect: "manual", signal: ctl.signal });
      if (r.status !== 200) return { problem: r.status >= 300 && r.status < 400 ? "it redirected somewhere else" : `it answered ${r.status || "with a redirect"}` };
      const text = await readSmall(r);
      if (text === null) return { problem: "its answer is too long" };
      const d = (JSON.parse(text) as { decision?: unknown } | null)?.decision;
      return typeof d === "boolean" ? { decision: d } : { problem: 'its answer has no "decision": true or false' };
    } catch (e) {
      return { problem: e instanceof SyntaxError ? "its answer isn't JSON" : "it couldn't be reached" };
    }
  };
  try {
    return await Promise.race([answer(), late]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** A response's text, or null as soon as it's longer than an answer should be. */
async function readSmall(r: Response): Promise<string | null> {
  if (!r.body) return "";
  const reader = r.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_BODY) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) (all.set(c, at), (at += c.length));
  return new TextDecoder().decode(all);
}

/** Reads a pushed answer. Returns the check with it, or why it's refused. */
export async function readPush(c: OwnCheck, headers: Headers, body: string, now: number): Promise<{ ok: true; check: OwnCheck } | { ok: false; status: number; reason: string }> {
  const no = (status: number, reason: string) => ({ ok: false as const, status, reason });
  const id = headers.get("webhook-id") ?? "";
  const ts = headers.get("webhook-timestamp") ?? "";
  if (!id || id.length > 200 || !/^\d{1,12}$/.test(ts) || body.length > MAX_BODY) return no(400, "send a signed message, as Standard Webhooks describes");
  if (!(await signedBy(c.secret, id, ts, body, headers.get("webhook-signature") ?? ""))) return no(401, "the signature doesn't match");
  const at = Number(ts);
  if (Math.abs(now - at) > TOLERANCE) return no(401, "the message is too old, or its clock is wrong");
  // Messages count in the order they were signed: an older one, or one already used, can't bring back its answer.
  if (c.seen && (at < c.seen.at || (at === c.seen.at && c.seen.ids.includes(id)))) return no(409, "a newer answer is already here");
  let data: { decision?: unknown; ttl?: unknown } | null;
  try {
    const b = JSON.parse(body) as { specversion?: unknown; data?: unknown } | null;
    data = (b && b.specversion !== undefined ? b.data : b) as typeof data;
  } catch {
    return no(400, "the message isn't JSON");
  }
  if (typeof data?.decision !== "boolean") return no(400, 'the message needs "decision": true or false');
  const ttl = data.ttl === undefined ? PUSH_TTL : data.ttl;
  if (typeof ttl !== "number" || !(ttl >= 1)) return no(400, "ttl must be a number of seconds");
  const answer = { decision: data.decision, at, exp: at + Math.min(Math.floor(ttl), PUSH_TTL_MAX) };
  const ids = c.seen?.at === at ? [...c.seen.ids, id].slice(-50) : [id];
  return { ok: true, check: { ...c, answer, seen: { at, ids } } };
}

/** The facts for the checks named, each only when it has a clear answer. */
export async function checkFacts(checks: OwnCheck[], names: string[], q: Question, o: { fetch: typeof fetch; now: number; id: () => string }): Promise<Facts> {
  const out: Facts = {};
  await Promise.all(
    checks.filter((c) => names.includes(`check.${c.id}`)).map(async (c) => {
      if (c.mode === "push") {
        if (c.answer && o.now < c.answer.exp) out[`check.${c.id}`] = c.answer.decision;
        return;
      }
      const a = await askCheck(c, q, o);
      if ("decision" in a) out[`check.${c.id}`] = a.decision;
    }),
  );
  return out;
}
