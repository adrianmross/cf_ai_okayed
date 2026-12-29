import { canonRes, checkUse, conditionHolds, requestFacts, registerPack, registeredPacks, type CapabilityPack, type Facts } from "@okayed/engine";
import {
  GRANT_HEADER,
  KIND,
  PROOF_HEADER,
  PROOF_WINDOW,
  checkProof,
  fromHeader,
  openGrantEvent,
  verifyEvent,
  type Grant,
  type HttpCall,
  type NostrEvent,
  type UseReceipt,
} from "@okayed/grant";

/**
 * The API's side of okayed. An agent sends a permission the person signed, with a request signed by the agent's own
 * key. The API checks both signatures, the action, the target and the expiry itself, then asks the person's okayed
 * the one thing signatures can't show: that the permission wasn't taken back or used up.
 */

/** A person's okayed, as they linked it to their account with this API. Never take it from the request. */
export interface OkayedLink {
  /** The person's issuer key: whose approvals count. From `GET <url>/issuer`. */
  issuer: string;
  /** Their okayed, e.g. `https://okayed.example.com/api/u/<user>`. */
  url: string;
}

export interface VerifierOptions {
  /** Capability packs for this API's own actions, the same ones the person's okayed has. */
  packs?: CapabilityPack[];
  /**
   * This API's public origin, e.g. `https://api.example.com`. Needed when the server sees only a path (Node's
   * `req.url`), or when a proxy changes the address.
   */
  origin?: string;
  /** How long to wait for okayed, in milliseconds. 5000 by default; then the request is refused. */
  timeout?: number;
  fetch?: typeof fetch;
  /** Unix seconds. */
  now?: () => number;
}

/** What the request is about to do, worked out by the API from its own route and body. */
export interface Needs {
  act: string;
  res: string;
  /** What the API looked up for the grant's conditions, e.g. `{ "checks.pass": true }`. An unknown one refuses. */
  facts?: Facts;
  /**
   * Skips asking okayed when the action is low risk. The permission still has to be signed, exact and unexpired, but
   * one that was taken back works until it expires, and its use count isn't enforced.
   */
  offline?: boolean;
}

/** A request, for servers that don't use the Fetch API's `Request`. The body is the raw bytes, before any parsing. */
export interface RawRequest extends HttpCall {
  headers: Headers | Record<string, string | string[] | undefined>;
}

export type Refusal = "missing" | "invalid" | "refused" | "unavailable";

export type Checked =
  | {
      ok: true;
      grant: Grant;
      /** Uses left, when okayed was asked. */
      left?: number;
      /** okayed's signed record that this request spent a use. Worth keeping with your logs. */
      receipt?: NostrEvent;
    }
  | { ok: false; code: Refusal; status: 401 | 403 | 503; reason: string; needs: { act: string; res: string } };

const STATUS = { missing: 401, invalid: 403, refused: 403, unavailable: 503 } as const;

export class Verifier {
  private readonly o: VerifierOptions;
  /** Signed requests seen lately, for the offline path; okayed keeps its own. */
  private readonly seen = new Map<string, number>();

  constructor(o: VerifierOptions = {}) {
    this.o = o;
    for (const p of o.packs ?? []) if (!registeredPacks().some((x) => x.id === p.id)) registerPack(p);
  }

  /**
   * Checks a request and, if everything holds, spends one use. Call it last, right before acting: a use is spent
   * whether or not what you do next works.
   */
  async check(req: Request | RawRequest, link: OkayedLink, needs: Needs): Promise<Checked> {
    const no = (code: Refusal, reason: string): Checked => ({ ok: false, code, status: STATUS[code], reason, needs: { act: needs.act, res: needs.res } });
    const res = canonRes(needs.res);
    if (!res) throw new Error(`"${needs.res}" is not an exact resource; does the verifier have its pack?`);
    const now = this.o.now?.() ?? Math.floor(Date.now() / 1000);

    const event = fromHeader(header(req, GRANT_HEADER));
    if (event === undefined) return no("missing", "this needs a permission from okayed");
    const opened = openGrantEvent(event, [link.issuer]);
    if (!opened.ok) return no("invalid", opened.reason);
    const { grant } = opened;
    if (!grant.key) return no("invalid", "the permission isn't tied to the agent's key, so a copy of it would work too");

    // Whether it was taken back or used up is okayed's to say, below.
    // So are conditions this API can't answer, such as the person's own checks: okayed looks those up itself.
    const theirs = grant.when.filter((c) => c.c === "if" && conditionHolds(c, { ...needs.facts, ...requestFacts(grant.res) }, now) === undefined);
    const offline = needs.offline && grant.risk === "low" && !theirs.length;
    const use = checkUse({ ...grant, when: grant.when.filter((c) => !theirs.includes(c)) }, { aud: grant.aud, act: needs.act, res, now }, { revoked: false, used: 0, issuedAt: grant.nbf }, needs.facts ?? {});
    if (!use.ok) return no("refused", use.reason);

    const proof = fromHeader(header(req, PROOF_HEADER));
    const signed = checkProof(proof, { key: grant.key, grant: grant.id, now, call: await this.callOf(req) });
    if (!signed.ok) return no("invalid", signed.reason);

    if (offline) {
      for (const [id, at] of this.seen) if (now - at > 2 * PROOF_WINDOW) this.seen.delete(id);
      if (this.seen.has(signed.id)) return no("invalid", "the signed request was already used");
      this.seen.set(signed.id, now);
      return { ok: true, grant };
    }

    let answer: { ok?: boolean; reason?: string; left?: number; receipt?: unknown };
    try {
      const r = await (this.o.fetch ?? fetch)(`${link.url.replace(/\/$/, "")}/verify`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ event, proof, aud: grant.aud, act: needs.act, res, consume: true, ...(needs.facts ? { facts: needs.facts } : {}) }),
        redirect: "error",
        signal: AbortSignal.timeout(this.o.timeout ?? 5000),
      });
      if (!r.ok) return no("unavailable", `okayed answered ${r.status}`);
      answer = (await r.json()) as typeof answer;
    } catch {
      return no("unavailable", "okayed can't be reached, so the permission can't be used");
    }
    if (answer?.ok !== true) return no("refused", typeof answer?.reason === "string" ? answer.reason : "okayed refused it");
    // The yes counts only if the person's okayed signed it for this very request.
    if (!isReceipt(answer.receipt, link.issuer, { grant: grant.id, act: needs.act, res, proof: signed.id })) return no("unavailable", "okayed's answer isn't signed for this request");
    return { ok: true, grant, receipt: answer.receipt, ...(typeof answer.left === "number" ? { left: answer.left } : {}) };
  }

  private async callOf(req: Request | RawRequest): Promise<HttpCall> {
    const body = req instanceof Request ? new Uint8Array(await req.clone().arrayBuffer()) : req.body;
    if (!this.o.origin) return { method: req.method, url: req.url, body };
    const path = req.url.startsWith("/") ? req.url : req.url.replace(/^[a-z]+:\/\/[^/?#]*/i, "");
    return { method: req.method, url: this.o.origin.replace(/\/$/, "") + path, body };
  }
}

/** A refusal as a response. It names the action and target needed, so an agent knows what to ask for. */
export function refuse(c: Extract<Checked, { ok: false }>): Response {
  return Response.json({ error: c.reason, code: c.code, needs: c.needs }, { status: c.status, ...(c.status === 401 ? { headers: { "www-authenticate": "Okayed" } } : {}) });
}

function header(req: Request | RawRequest, name: string): string | null {
  if (req.headers instanceof Headers) return req.headers.get(name);
  const v = (req.headers as Record<string, string | string[] | undefined>)[name];
  return typeof v === "string" ? v : null;
}

function isReceipt(e: unknown, issuer: string, want: Pick<UseReceipt, "grant" | "act" | "res" | "proof">): e is NostrEvent {
  if (!verifyEvent(e) || e.kind !== KIND.receipt || e.pubkey !== issuer) return false;
  try {
    const r = JSON.parse(e.content) as UseReceipt;
    return r.grant === want.grant && r.act === want.act && r.res === want.res && r.proof === want.proof;
  } catch {
    return false;
  }
}

export type { CapabilityPack, Grant, NostrEvent };
