import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { AccessDeniedError, InvalidGrantError, InvalidScopeError, InvalidTargetError, InvalidTokenError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import { requireBearerAuth } from "@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js";
import type { AuthorizationParams, OAuthServerProvider } from "@modelcontextprotocol/sdk/server/auth/provider.js";
import { getOAuthProtectedResourceMetadataUrl, mcpAuthRouter } from "@modelcontextprotocol/sdk/server/auth/router.js";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { OAuthClientInformationFull, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import { OkayedClient, type Grant, type NostrEvent } from "@okayed/client";
import type { OkayedService, Store } from "@okayed/core";
import { CATALOG, agentLimitName } from "@okayed/engine";
import { accessLimit, accessScopes, actionsFor, approvedAccess, requestedAccess } from "@okayed/interop";
import { registerTools, type GrantCache } from "@okayed/mcp/tools";
import express from "express";
import type { Database } from "./database.ts";
import { CORS } from "./http.ts";

/** Where OAuth's own records live: a "person" no one can be, since people's ids are hex. */
export const OAUTH = "~oauth";

const CONSENT = 10 * 60;
const CODE = 5 * 60;
const ACCESS = 60 * 60;
const REFRESH = 30 * 24 * 60 * 60;
/** A client that lost the answer to a refresh may use the old token again this soon after. */
const LEEWAY = 60;

const now = () => Math.floor(Date.now() / 1000);
const secret = () => randomBytes(32).toString("base64url");
const hash = (s: string) => createHash("sha256").update(s).digest("hex");

/** Tokens are stored by hash, and the agent's own token only encrypted under them: the database alone opens nothing. */
const keyOf = (token: string) => createHash("sha256").update(`okayed token:${token}`).digest();
function encrypt(token: string, text: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", keyOf(token), iv);
  return Buffer.concat([iv, c.update(text, "utf8"), c.final(), c.getAuthTag()]).toString("base64url");
}
function decrypt(token: string, encrypted: string): string {
  const b = Buffer.from(encrypted, "base64url");
  const d = createDecipheriv("aes-256-gcm", keyOf(token), b.subarray(0, 12), { authTagLength: 16 });
  d.setAuthTag(b.subarray(-16));
  return d.update(b.subarray(12, -16), undefined, "utf8") + d.final("utf8");
}

interface Consent {
  client: string;
  cookie: string;
  exp: number;
  redirectUri: string;
  challenge: string;
  scopes: string[];
  state?: string;
}
/** One person's yes to one client. Its codes and tokens work only while it exists. */
interface Allowed {
  client: string;
  user: string;
  agent: string;
  scopes: string[];
}
interface Code {
  allowed: string;
  client: string;
  exp: number;
  redirectUri: string;
  challenge: string;
  encrypted: string;
  used?: boolean;
}
interface Token {
  kind: "access" | "refresh";
  allowed: string;
  client: string;
  exp: number;
  encrypted: string;
}

export interface McpOptions {
  db: Database;
  person: (userId: string) => OkayedService;
  /** Whether this request comes from that person. */
  isOwner: (req: Request, userId: string) => Promise<boolean>;
  /** This server's own API, without going over the network. */
  api: (req: Request) => Promise<Response>;
  /** How many proxies in front to believe about where a call came from. */
  proxies: number;
}

/**
 * okayed as a remote MCP server at /mcp, with the OAuth sign-in MCP clients expect. The protocol is the MCP SDK's own;
 * this keeps its records and asks the person. Nothing is held in memory between calls, so any process can take any call.
 */
export class RemoteMcp {
  private readonly o: McpOptions;
  private readonly store: Store;
  private readonly apps = new Map<string, express.Express>();

  constructor(o: McpOptions) {
    this.o = o;
    this.store = o.db.store(OAUTH);
  }

  static handles(path: string): boolean {
    return /^\/(?:mcp|authorize|token|register|revoke)$/.test(path) || path.startsWith("/.well-known/oauth-");
  }

  handle(req: IncomingMessage, res: ServerResponse, origin: string): void {
    let app = this.apps.get(origin);
    if (!app) {
      if (this.apps.size > 20) this.apps.clear();
      this.apps.set(origin, (app = this.app(origin)));
    }
    app(req, res);
  }

  /** Drops a consent, code or token whose time has come. */
  async expire(id: string): Promise<void> {
    await this.store.delete(id);
    await this.o.db.timers.clear(OAUTH, id);
  }

  private async keep(key: string, value: { exp: number }): Promise<void> {
    await this.o.db.timers.set({ at: value.exp + 1, user: OAUTH, id: key });
    await this.store.put(key, value);
  }

  // ---------- the Connect screen's calls ----------

  /** POST /authorize/approve and /authorize/deny, from the web app, in the browser that began at /authorize. */
  async consent(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const verdict = /^\/authorize\/(approve|deny)$/.exec(url.pathname)?.[1];
    if (req.method !== "POST" || !verdict) return Response.json({ error: "not found" }, { status: 404 });
    const body = (await req.json().catch(() => ({}))) as { h?: unknown; user?: unknown; scope?: unknown } | null;
    const h = typeof body?.h === "string" && /^[\w-]{43}$/.test(body.h) ? body.h : "";
    const user = typeof body?.user === "string" && /^[0-9a-f]{32}$/.test(body.user) ? body.user : "";
    if (verdict === "approve" && !(user && (await this.o.isOwner(req, user)))) return Response.json({ error: "unauthorized" }, { status: 401 });

    // What the person left on; a page that doesn't send it allows what was asked for.
    const chosen = body?.scope;
    if (verdict === "approve" && chosen !== undefined && !(Array.isArray(chosen) && chosen.length && chosen.every((s) => typeof s === "string"))) {
      return Response.json({ error: "choose at least one thing it can ask for" }, { status: 400 });
    }

    const cookie = new RegExp(`(?:^|;\\s*)${cookieName(h)}=([\\w-]+)`).exec(req.headers.get("cookie") ?? "")?.[1] ?? "";
    const asked = await this.store.transaction(async (tx) => {
      const c = h ? await tx.get<Consent>(`consent:${h}`) : undefined;
      if (!c || c.exp <= now() || !timingSafeEqual(Buffer.from(hash(cookie)), Buffer.from(c.cookie))) return null;
      await tx.delete(`consent:${h}`);
      return c;
    });
    if (!asked) return Response.json({ error: "This request has expired, or began in another browser. Start again from the app." }, { status: 400 });

    const back = new URL(asked.redirectUri);
    if (asked.state !== undefined) back.searchParams.set("state", asked.state);
    if (verdict === "deny") {
      back.searchParams.set("error", new AccessDeniedError("").errorCode);
      return Response.json({ redirectTo: back.href });
    }
    const scopes = chosen ? approvedAccess(asked.scopes, chosen as string[]) : asked.scopes;
    if (!scopes) return Response.json({ error: "that isn't something it asked for" }, { status: 400 });
    const client = await this.client(asked.client);
    const svc = this.o.person(user);
    const agent = await svc.addAgent(client?.client_name ?? "mcp client");
    // Set before anyone has the token, so the agent never acts without its limit.
    const limit = accessLimit(scopes, agent.id, agentLimitName(agent.id));
    if (limit) await svc.setCeiling(agent.id, limit);
    const allowed = randomUUID();
    await this.store.put<Allowed>(`allowed:${allowed}`, { client: asked.client, user, agent: agent.id, scopes });
    const code = secret();
    const record: Code = { allowed, client: asked.client, exp: now() + CODE, redirectUri: asked.redirectUri, challenge: asked.challenge, encrypted: encrypt(code, agent.token) };
    await this.keep(`code:${hash(code)}`, record);
    back.searchParams.set("code", code);
    return Response.json({ redirectTo: back.href, agent: agent.id });
  }

  // ---------- OAuth's records ----------

  private client(id: string): Promise<OAuthClientInformationFull | undefined> {
    return this.store.get<OAuthClientInformationFull>(`client:${id}`);
  }

  private async code(client: OAuthClientInformationFull, code: string): Promise<Code> {
    const c = await this.store.get<Code>(`code:${hash(code)}`);
    if (!c || c.client !== client.client_id || c.exp <= now()) throw new InvalidGrantError("the code isn't valid");
    return c;
  }

  private async issue(allowed: string, a: Allowed, agentToken: string): Promise<OAuthTokens> {
    const access = secret();
    const refresh = secret();
    const token = (kind: Token["kind"], t: string, ttl: number): Token => ({ kind, allowed, client: a.client, exp: now() + ttl, encrypted: encrypt(t, agentToken) });
    await this.keep(`token:${hash(access)}`, token("access", access, ACCESS));
    await this.keep(`token:${hash(refresh)}`, token("refresh", refresh, REFRESH));
    return { access_token: access, token_type: "bearer", expires_in: ACCESS, refresh_token: refresh, scope: a.scopes.join(" ") };
  }

  /** The live token this string is, whom it acts for, and the agent token inside. Null once the agent is removed. */
  private async open(kind: Token["kind"], token: string): Promise<{ t: Token; a: Allowed; agentToken: string } | null> {
    const t = await this.store.get<Token>(`token:${hash(token)}`);
    if (!t || t.kind !== kind || t.exp <= now()) return null;
    const a = await this.store.get<Allowed>(`allowed:${t.allowed}`);
    if (!a) return null;
    const agentToken = decrypt(token, t.encrypted);
    if ((await this.o.person(a.user).agentFor(agentToken)) !== a.agent) {
      await this.store.delete(`allowed:${t.allowed}`);
      return null;
    }
    return { t, a, agentToken };
  }

  private provider(origin: string): OAuthServerProvider {
    const mcp = `${origin}/mcp`;
    const forHere = (resource?: URL) => {
      if (resource && resource.href.replace(/\/$/, "") !== mcp) throw new InvalidTargetError(`this server only issues tokens for ${mcp}`);
    };
    return {
      clientsStore: {
        getClient: (id) => this.client(id),
        registerClient: async (c) => {
          const full = c as OAuthClientInformationFull;
          await this.store.put(`client:${full.client_id}`, full);
          return full;
        },
      },
      authorize: async (client, p: AuthorizationParams, res) => {
        forHere(p.resource);
        const scopes = requestedAccess(p.scopes ?? []);
        if (!scopes) throw new InvalidScopeError(`okayed offers: ${accessScopes().join(" ")}`);
        const h = secret();
        const cookie = secret();
        const record: Consent = { client: client.client_id, cookie: hash(cookie), exp: now() + CONSENT, redirectUri: p.redirectUri, challenge: p.codeChallenge, scopes, ...(p.state !== undefined ? { state: p.state } : {}) };
        await this.keep(`consent:${h}`, record);
        res.cookie(cookieName(h), cookie, { httpOnly: true, sameSite: "lax", secure: origin.startsWith("https:"), path: "/authorize", maxAge: CONSENT * 1000 });
        const q = new URLSearchParams({ h, client: client.client_name ?? "An app", to: new URL(p.redirectUri).host, scope: scopes.join(" ") });
        // Each action with its name in words: the page may not know the deployment's own packs.
        for (const act of actionsFor(scopes)) q.append("act", `${act} ${CATALOG[act]!.noun}`);
        res.redirect(302, `${origin}/#connect?${q}`);
      },
      challengeForAuthorizationCode: async (client, code) => (await this.code(client, code)).challenge,
      exchangeAuthorizationCode: async (client, code, _verifier, redirectUri, resource) => {
        forHere(resource);
        const c = await this.code(client, code);
        if (redirectUri !== undefined && redirectUri !== c.redirectUri) throw new InvalidGrantError("redirect_uri doesn't match");
        const first = await this.store.transaction(async (tx) => {
          const x = await tx.get<Code>(`code:${hash(code)}`);
          if (!x || x.used) {
            // Someone else has this code: whatever it was traded for ends too.
            await tx.delete(`allowed:${c.allowed}`);
            return false;
          }
          await tx.put(`code:${hash(code)}`, { ...x, used: true });
          return true;
        });
        const a = first ? await this.store.get<Allowed>(`allowed:${c.allowed}`) : undefined;
        if (!a) throw new InvalidGrantError("the code was already used");
        return this.issue(c.allowed, a, decrypt(code, c.encrypted));
      },
      exchangeRefreshToken: async (client, token, scopes, resource) => {
        forHere(resource);
        const o = await this.open("refresh", token);
        if (!o || o.t.client !== client.client_id) throw new InvalidGrantError("the refresh token isn't valid");
        // The limit is on the agent, so a token that claims less than it can do is refused rather than issued.
        if (scopes?.length && actionsFor(scopes).length < actionsFor(o.a.scopes).length) throw new InvalidScopeError("Narrow the scope when connecting: a token always carries everything the person allowed");
        await this.keep(`token:${hash(token)}`, { ...o.t, exp: Math.min(o.t.exp, now() + LEEWAY) });
        return this.issue(o.t.allowed, o.a, o.agentToken);
      },
      verifyAccessToken: async (token): Promise<AuthInfo> => {
        const o = await this.open("access", token);
        if (!o) throw new InvalidTokenError("the token isn't valid");
        return { token, clientId: o.t.client, scopes: o.a.scopes, expiresAt: o.t.exp, resource: new URL(mcp), extra: { user: o.a.user, agent: o.a.agent, agentToken: o.agentToken } };
      },
      revokeToken: async (client, { token }) => {
        const t = await this.store.get<Token>(`token:${hash(token)}`);
        if (t?.client === client.client_id) await this.store.delete(`allowed:${t.allowed}`);
      },
    };
  }

  // ---------- MCP ----------

  private app(origin: string): express.Express {
    const app = express();
    app.disable("x-powered-by");
    app.set("trust proxy", this.o.proxies);
    app.use((_req, res, next) => (res.set(CORS), next()));
    const provider = this.provider(origin);
    const mcp = new URL(`${origin}/mcp`);
    // Without a trusted proxy, a forwarded address is only what the caller claims, and isn't used.
    const rateLimit = { validate: { xForwardedForHeader: false } };
    app.use(mcpAuthRouter({ provider, issuerUrl: new URL(origin), resourceServerUrl: mcp, scopesSupported: accessScopes(), resourceName: "okayed", authorizationOptions: { rateLimit }, tokenOptions: { rateLimit }, clientRegistrationOptions: { rateLimit, clientSecretExpirySeconds: 0 }, revocationOptions: { rateLimit } }));
    app.post("/mcp", requireBearerAuth({ verifier: provider, resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(mcp) }), express.json({ limit: "1mb" }), async (req, res) => {
      const { user, agent, agentToken } = req.auth!.extra as { user: string; agent: string; agentToken: string };
      const client = new OkayedClient({ api: origin, user, token: agentToken, fetch: (input, init) => this.o.api(new Request(input as RequestInfo, init)) });
      const server = new McpServer({ name: "okayed", version: "0.1.0" });
      registerTools(server, client, storedGrants(this.o.db.store(user), agent));
      const transport = new StreamableHTTPServerTransport({});
      res.on("close", () => void server.close());
      await server.connect(transport as Parameters<McpServer["connect"]>[0]);
      await transport.handleRequest(req, res, req.body);
    });
    // No sessions, so there's no stream to open and none to end.
    app.all("/mcp", (req, res) => void (req.headers.authorization ? res.status(405).set("allow", "POST").json({ error: "POST only" }) : res.status(401).set("www-authenticate", `Bearer resource_metadata="${getOAuthProtectedResourceMetadataUrl(mcp)}"`).json({ error: "unauthorized" })));
    app.use((_req, res) => void res.status(404).json({ error: "not found" }));
    app.use((e: Error & { status?: number }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      if (!e.status || e.status >= 500) console.error("mcp:", e);
      if (!res.headersSent) res.status(e.status ?? 500).json({ error: e.status && e.status < 500 ? e.message : "internal error" });
    });
    return app;
  }
}

const cookieName = (h: string) => `okayed_consent_${h.replace(/[^\w]/g, "").slice(0, 12)}`;

/** An MCP agent's granted permissions between its calls, in the person's own store. */
function storedGrants(store: Store, agent: string): GrantCache {
  const key = `mcp-grants:${agent}`;
  const edit = (change: (all: Record<string, NostrEvent>) => void) =>
    store.transaction(async (tx) => {
      const live = Object.entries((await tx.get<Record<string, NostrEvent>>(key)) ?? {}).filter(([, e]) => (JSON.parse(e.content) as Grant).exp > now());
      const all = Object.fromEntries(live);
      change(all);
      if (Object.keys(all).length) await tx.put(key, all);
      else await tx.delete(key);
    });
  return {
    get: async (res) => (await store.get<Record<string, NostrEvent>>(key))?.[res],
    set: (res, event) => edit((all) => void (all[res] = event)),
    delete: (res) => edit((all) => void delete all[res]),
  };
}
