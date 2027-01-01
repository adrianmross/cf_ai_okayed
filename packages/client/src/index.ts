import { fetchWithGrant, keyFromToken, type AgentKey, type SignedInit } from "./signed.ts";

/**
 * The agent's side of okayed: ask before acting, wait for the person (or their policy), then act with the grant.
 * Pass your own `fetch` to run anywhere.
 */

export interface NostrEvent {
  id: string;
  pubkey: string;
  kind: number;
  created_at: number;
  tags: string[][];
  content: string;
  sig: string;
}

export interface Grant {
  id: string;
  act: string;
  res: string[];
  aud: string;
  exp: number;
  uses: number;
  /** The agent public key it is tied to, if any. */
  key?: string;
  when: { c: string; v?: string | number; tz?: string }[];
  assurance: { method: string; at: number; policy?: string[] };
}

export type Status = "pending" | "granted" | "denied" | "expired";

export interface Answer {
  request: string;
  status: Status;
  reason?: string;
  /** The signed grant event, once granted: hand it to the tool. */
  event?: NostrEvent;
  /** The grant inside the event, parsed for convenience; the tool verifies the signature, not this copy. */
  grant?: Grant;
}

export interface ClientOptions {
  /** e.g. https://okayed.example.workers.dev */
  api: string;
  /** The person's okayed user id. */
  user: string;
  /** The agent token the person minted (agt_…). */
  token: string;
  /**
   * The agent's key. Its permissions are tied to it, so a copy of one is no use to anyone else. By default it comes
   * from the token; `false` leaves permissions untied.
   */
  key?: AgentKey | false;
  fetch?: typeof fetch;
}

export class OkayedError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export class OkayedClient {
  private readonly o: ClientOptions;
  private readonly f: typeof fetch;
  /** The key this agent signs with, unless it was turned off. */
  readonly key: AgentKey | null;
  private tied: Promise<void> | undefined;
  constructor(o: ClientOptions) {
    this.o = o;
    // Only okayed's own tokens last; a workload's identity token changes, and its key would too.
    this.key = o.key === false ? null : (o.key ?? (o.token.startsWith("agt_") ? keyFromToken(o.token) : null));
    this.f = o.fetch ?? fetch;
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const r = await this.f(`${this.o.api.replace(/\/$/, "")}/api/u/${this.o.user}${path}`, {
      method,
      headers: { authorization: `Bearer ${this.o.token}`, "content-type": "application/json" },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const json = (await r.json().catch(() => ({}))) as T & { error?: string };
    if (!r.ok) throw new OkayedError(r.status, json.error ?? `HTTP ${r.status}`);
    return json;
  }

  private answer(request: string, st: { status: Status; reason?: string; grant?: NostrEvent }): Answer {
    const out: Answer = { request, status: st.status };
    if (st.reason) out.reason = st.reason;
    if (st.grant) {
      out.event = st.grant;
      out.grant = JSON.parse(st.grant.content) as Grant;
    }
    return out;
  }

  /** Registers the key before the first request. Safe to repeat: okayed ignores a key it already has. */
  private tie(): Promise<void> {
    if (!this.key) return Promise.resolve();
    this.tied ??= this.useKey(this.key.public).catch((e: unknown) => {
      // The agent already has another key, or this okayed is too old for keys. A key given on purpose has to work.
      if (!this.o.key && e instanceof OkayedError && (e.status === 409 || e.status === 404)) return;
      this.tied = undefined;
      throw e;
    });
    return this.tied;
  }

  /**
   * Files a request for one exact action. A standing policy may grant it at once; otherwise the person decides.
   * `content` is what it will send, such as a message's text: the person sees it, and okayed's own tools send only that.
   */
  async request(act: string, res: string[], why = "", ttl?: number, content?: string): Promise<Answer> {
    await this.tie();
    const r = await this.call<{ request: { id: string }; status: Status | "approving"; reason?: string }>("POST", "/requests", { act, res, why, ...(ttl ? { ttl } : {}), ...(content ? { content } : {}) });
    const status: Status = r.status === "approving" ? "pending" : r.status;
    return this.answer(r.request.id, { status, ...(r.reason ? { reason: r.reason } : {}) });
  }

  /** The request's state now, long-polling up to `waitSeconds` (max 20) for it to leave pending. */
  async status(request: string, waitSeconds = 0): Promise<Answer> {
    const st = await this.call<{ status: Status; reason?: string; grant?: NostrEvent }>("GET", `/requests/${request}?wait=${Math.min(20, Math.max(0, waitSeconds))}`);
    return this.answer(request, st);
  }

  /** Waits until the request is decided or `timeoutSeconds` pass; returns the last answer either way. */
  async waitFor(request: string, timeoutSeconds = 300): Promise<Answer> {
    const deadline = Date.now() + timeoutSeconds * 1000;
    for (;;) {
      const left = Math.ceil((deadline - Date.now()) / 1000);
      const a = await this.status(request, Math.min(20, Math.max(0, left)));
      if (a.status !== "pending" || left <= 0) return a;
    }
  }

  /** Request, then wait: the one call most agents need before acting. */
  async ask(act: string, res: string[], why = "", timeoutSeconds = 300, content?: string): Promise<Answer> {
    const first = await this.request(act, res, why, undefined, content);
    return first.status === "pending" ? this.waitFor(first.request, timeoutSeconds) : first;
  }

  /** Makes one request to another API under a grant, signed with this agent's key. */
  async fetch(event: NostrEvent, url: string | URL, init: SignedInit = {}): Promise<Response> {
    if (!this.key) throw new Error("this agent has no key to sign with");
    return fetchWithGrant(event, this.key, url, init);
  }

  /** Ties this agent's permissions to a public key. It can do this once; asking does it by itself with `key`. */
  async useKey(key: string): Promise<void> {
    await this.call("PUT", "/key", { key });
  }

  /**
   * The permission as a signed UCAN, for services that take UCANs and don't know okayed. The person has to allow it
   * for this agent. It lasts five minutes at most, and okayed counts the permission as used.
   */
  async asUcan(request: string): Promise<{ ucan: string; cid: string; exp: number }> {
    return this.call("POST", `/requests/${request}/ucan`, {});
  }

  /** Merges a PR through okayed's tool: it verifies and spends the grant, then merges with a token you never hold. */
  async merge(event: NostrEvent, pr: { owner: string; repo: string; number: number; sha: string; method?: "merge" | "squash" | "rebase" }): Promise<{ merged: true; sha: string; left: number }> {
    return this.call("POST", "/tools/github/merge", { grant: event, ...pr });
  }

  /** Deploys a site environment through okayed's tool: Cloudflare Pages, with a token minted for this one deploy. */
  async deploy(event: NostrEvent, target: { site: string; env: string }): Promise<{ deployed: true; id: string; url?: string; left: number }> {
    return this.call("POST", "/tools/cloudflare/deploy", { grant: event, ...target });
  }
}

/** The exact resource for a PR at a commit, as okayed names it. */
export function prResource(owner: string, repo: string, number: number, sha: string): string {
  return `github:${owner}/${repo}/pull/${number}@${sha.toLowerCase()}`;
}
