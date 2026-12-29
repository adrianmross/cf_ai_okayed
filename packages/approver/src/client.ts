import { alsoSign, publicKeyOf, signEvent, type KeyHolder, type NostrEvent, type Signed } from "@okayed/grant";
import { checkApproval, type ApprovalCheck, type CheckedApproval } from "./check.ts";
import { answerTemplate, httpAuth, type JoinBody, type SecondKey, type Verdict } from "./protocol.ts";

export class ApproverError extends Error {
  /** The HTTP status, or 0 when okayed couldn't be reached. */
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const unixNow = () => Math.floor(Date.now() / 1000);

/** Reads the address okayed shows in Settings. https only, except on this machine. */
export function readAddress(text: string): string {
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    throw new ApproverError(0, "That isn't an address. Copy it from okayed's Settings.");
  }
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) throw new ApproverError(0, "The address must start with https.");
  if (url.username || url.password || url.search || url.hash || !/\/api\/u\/[^/]+\/?$/.test(url.pathname)) {
    throw new ApproverError(0, "That isn't an okayed address. It ends in /api/u/ and an id.");
  }
  return url.href.replace(/\/$/, "");
}

/** Reads the link behind okayed's pairing code: the address, and a code that works once. */
export function readPairingLink(text: string): { address: string; code: string } {
  const [address = "", hash = ""] = text.trim().split("#", 2);
  const code = /^pair=([0-9a-f]{32})$/.exec(hash)?.[1];
  if (!code) throw new ApproverError(0, "That isn't a pairing link. In okayed's Settings, choose Pair a phone, then Copy.");
  return { address: readAddress(address), code };
}

/** Where an app sends its code. A second key's `pairChallenge` names this URL. */
export const joinUrl = (address: string) => `${address}/approvers/join`;

/** Signs an answer to a checked request. Only a checked one: an app can't allow what it couldn't read. */
export function signAnswer(a: CheckedApproval, verdict: Verdict, key: Uint8Array, at = unixNow()): NostrEvent {
  if (a.exp <= at) throw new ApproverError(0, "This request has expired.");
  return signEvent(answerTemplate({ v: 0, binding: a.binding, verdict }, at), key);
}

export interface ApproverOptions {
  /** The person's okayed, as Settings shows it: `https://<okayed>/api/u/<id>`. */
  address: string;
  /** The app's secret key, 32 bytes. Use a different one for each okayed. */
  key: Uint8Array;
  /** The second keys it was paired with. Each signs every allow; none is asked to sign a deny. */
  also?: KeyHolder[];
  fetch?: typeof fetch;
  /** Unix seconds. */
  now?: () => number;
}

/** One paired okayed: what's waiting there, and the answers. */
export class Approver {
  readonly address: string;
  /** What the person pairs in okayed's Settings. */
  readonly pubkey: string;
  private readonly key: Uint8Array;
  private readonly also: KeyHolder[];
  private readonly fetch: typeof fetch;
  private readonly now: () => number;

  constructor(o: ApproverOptions) {
    this.address = readAddress(o.address);
    this.key = o.key;
    this.also = o.also ?? [];
    this.pubkey = publicKeyOf(o.key);
    this.fetch = o.fetch ?? ((...a) => globalThis.fetch(...a));
    this.now = o.now ?? unixNow;
  }

  /** Pairs this app with a code from okayed's Settings, and the second keys it made for it. */
  async join(code: string, { name, keys }: { name?: string; keys?: SecondKey[] } = {}): Promise<void> {
    const url = joinUrl(this.address);
    const body = JSON.stringify({ code, ...(name ? { name } : {}), ...(keys?.length ? { keys } : {}) } satisfies JoinBody);
    await this.call(url, { method: "POST", headers: { "content-type": "application/json", authorization: httpAuth(url, "POST", this.key, this.now(), body) }, body });
  }

  /** What's waiting, each checked. Throws `ApproverError` 403 until the person has paired this app's key. */
  async inbox(): Promise<ApprovalCheck[]> {
    const url = `${this.address}/approvers/inbox`;
    const items = await this.call(url, { headers: { authorization: httpAuth(url, "GET", this.key, this.now()) } });
    if (!Array.isArray(items)) throw new ApproverError(0, "That address didn't answer like an okayed.");
    return items.map((i) => checkApproval(i, this.now()));
  }

  async answer(a: CheckedApproval, verdict: Verdict): Promise<void> {
    const event = signAnswer(a, verdict, this.key, this.now());
    const signed: Signed | { event: NostrEvent } = verdict === "allow" && this.also.length ? await alsoSign(event, this.also) : { event };
    await this.call(`${this.address}/approvals`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(signed) });
  }

  private async call(url: string, init: RequestInit): Promise<unknown> {
    let r: Response;
    try {
      r = await this.fetch(url, { ...init, redirect: "error", cache: "no-store" });
    } catch {
      throw new ApproverError(0, "Couldn't reach okayed.");
    }
    const body: unknown = await r.json().catch(() => null);
    if (r.ok) return body;
    const said = body && typeof body === "object" && "error" in body && typeof body.error === "string" ? body.error : `okayed answered ${r.status}`;
    throw new ApproverError(r.status, said);
  }
}
