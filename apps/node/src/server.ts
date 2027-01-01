import { existsSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { checkHeads, connectorsFromEnv, factsFromEnv, mayUseTools } from "@okayed/connectors";
import {
  DEMO_AGENT,
  DEMO_TARGETS,
  DurableLifecycle,
  KeySigner,
  OkayedError,
  OkayedService,
  SystemClock,
  authzenMetadata,
  authzenUser,
  cryptoRandom,
  enablePacks,
  bearerOf,
  handleApi,
  oidcBearer,
  personOf,
  type FactSource,
  type JwtClaims,
  type PersonIssuer,
} from "@okayed/core";
import { ScimDirectory, applyDirectory, ceilingFor, fromOidcClaims, grantAsUcan, handleScim, personBySubject, readRichRequests, type OrgPolicy } from "@okayed/interop";
import { chatRoutes } from "./chat.ts";
import { openDatabase } from "./database.ts";
import { CORS, RateLimit, json, serve } from "./http.ts";
import { liveSnapshots } from "./live.ts";
import { OAUTH, RemoteMcp } from "./mcp.ts";
import { assistantFor, drafterFor, type ModelOptions } from "./models.ts";
import { DirectNotifier, outboundFetch } from "./outbound.ts";
import { siteHandler } from "./site.ts";

/**
 * okayed on Node: the same core, API, web app and remote MCP server as the Cloudflare Worker, on SQLite (one process)
 * or Postgres (as many as you like). Nothing that matters lives in memory, so it can restart or move at any time.
 */
export interface NodeOptions {
  /** 64 hex characters: per-person signing keys derive from it. */
  secret: string;
  /** A SQLite file, a `postgres://` URL, or ":memory:" (the default). */
  db?: string;
  /**
   * Where people reach this server, e.g. https://okayed.example.com. Needed behind a TLS proxy or on any address but
   * localhost: passkeys, sign-in for MCP clients and approver apps are all bound to it.
   */
  publicUrl?: string;
  /** The built site to serve (`pnpm build:site`); the API alone when it isn't there. */
  site?: string;
  /** How many proxies in front of this server to believe about where a call came from. None by default. */
  proxies?: number;
  /** Other origins people reach okayed or its web app at: passkeys bind to them, and AuthZEN callers are given them. */
  origins?: string[];
  /** An OIDC provider whose ID token stands in for the owner token. */
  oidc?: { issuer: string; audience: string };
  /** Drafting with any OpenAI-compatible model; the heuristic otherwise. */
  model?: ModelOptions;
  /**
   * An organization: its policy sets each person's limits by their groups, from their OIDC token at sign-in, or from
   * SCIM at /scim/v2 when `scimToken` is set (then removing someone there stops their okayed).
   */
  org?: { policy?: OrgPolicy; scimToken?: string; subject?: "externalId" | "userName" | "id" };
  /** Looks up what rules' conditions ask about. GitHub's API by default, when there's a token for it. */
  facts?: FactSource;
  /** Calls a minute: new accounts per address, requests per agent, chat messages per person, checks per address and person. */
  limits?: { signups?: number; agent?: number; chat?: number; verify?: number };
  /** Lets people's wake URLs and trusted identity providers be on private addresses, e.g. inside your cluster. */
  allowPrivate?: boolean;
  /** A new account starts with the demo's repos and sites. On by default. */
  demo?: boolean;
  /** With an identity provider, still lets anyone start an account without it. Off by default. */
  openSignup?: boolean;
  env?: Record<string, string | undefined>;
}

export function okayedServer(o: NodeOptions): Server {
  if (!/^[0-9a-f]{64}$/.test(o.secret)) throw new Error("the secret must be 64 hex characters");
  const publicOrigin = o.publicUrl ? originOf(o.publicUrl) : null;
  const db = openDatabase(o.db ?? ":memory:");
  const clock = new SystemClock();
  const env = o.env ?? {};
  const issuers: PersonIssuer[] = o.oidc ? [oidcBearer(o.oidc.issuer, o.oidc.audience)] : [];
  const drafter = drafterFor(o.model, env);
  const assistant = assistantFor(o.model);
  const site = o.site && existsSync(o.site) ? siteHandler(o.site) : null;
  const outbound = outboundFetch(o.allowPrivate ?? false);
  const notifier = new DirectNotifier(outbound);
  const signups = new RateLimit(o.limits?.signups ?? 5);
  const perAgent = new RateLimit(o.limits?.agent ?? 60);
  const perChat = new RateLimit(o.limits?.chat ?? 10);
  const checks = new RateLimit(o.limits?.verify ?? 300);

  enablePacks({ ids: env.CAPABILITY_PACKS, json: env.CAPABILITY_PACKS_JSON });
  const connectors = connectorsFromEnv(env);

  // Services hold no state of their own; these are kept only to save deriving the person's key each time.
  const people = new Map<string, { svc: OkayedService; lifecycle: DurableLifecycle }>();
  const okayedOf = (userId: string) => {
    let p = people.get(userId);
    if (!p) {
      const store = db.store(userId);
      const lifecycle = new DurableLifecycle({ userId, store, timers: db.timers, clock, random: cryptoRandom });
      // The demo assistant's actions are pretend, and so is what's known about them. An agent someone connected as
      // Assistant has a record of its own and gets real answers.
      const facts = o.facts ?? factsFromEnv(env, async (agent) => agent === DEMO_AGENT && o.demo !== false && !(await store.get(DEMO_AGENT)), () => mayUseTools(env, svc, userId));
      const svc: OkayedService = new OkayedService({ userId, store, clock, signer: KeySigner.forUser(o.secret, userId), drafter, lifecycle, random: cryptoRandom, notifier, fetch: outbound, facts });
      lifecycle.target = svc;
      if (people.size >= 1000) people.clear();
      people.set(userId, (p = { svc, lifecycle }));
    }
    return p;
  };
  const person = (userId: string): OkayedService => okayedOf(userId).svc;
  const isOwner = async (req: Request, userId: string) => {
    const me = issuers.length ? await personOf(req, issuers) : null;
    if (me?.userId !== userId) return false;
    await person(userId).vouch();
    // Someone whose account is older than the policy may never pass through `signedIn`.
    if (o.org?.policy && !(await person(userId).hasCeiling("organization"))) await limit(me);
    return true;
  };

  const policy: OrgPolicy = o.org?.policy ?? { name: "your organization", default: "abstain", grants: [] };
  const directory = o.org?.scimToken
    ? new ScimDirectory(db.store("~directory"), {
        onChange: applyDirectory(policy, {
          personFor: o.oidc ? personBySubject(o.oidc.issuer, o.org.subject) : async () => null,
          setLimits: (userId, layer) => person(userId).setCeiling("organization", layer),
          stop: async (userId, reason) => {
            if (await person(userId).exists()) await person(userId).stop(reason);
          },
        }),
      })
    : null;

  /**
   * An organization's limits, from the groups in the sign-in token. With a directory, the groups come from there; whoever
   * isn't in it has none, and gets what the policy says about everyone.
   */
  const limit = async (me: { userId: string; claims: JwtClaims }) => {
    if (!o.org?.policy) return;
    const who = directory ? { groups: [], roles: [], active: true } : fromOidcClaims(me.claims);
    await person(me.userId).setCeiling("organization", ceilingFor(who, o.org.policy), { unlessSet: !!directory });
  };
  /** Turns up for people an identity provider vouches for: claims their okayed, and sets their limits. */
  const signedIn = async (req: Request): Promise<string | null> => {
    const me = issuers.length ? await personOf(req, issuers) : null;
    if (!me) return null;
    await claim(me.userId);
    await person(me.userId).vouch();
    await limit(me);
    return me.userId;
  };
  const claim = async (userId: string): Promise<string | null> => {
    const token = await person(userId).claim();
    if (token && o.demo !== false) await person(userId).setTargets({ repos: DEMO_TARGETS.repos, sites: DEMO_TARGETS.sites });
    return token;
  };

  const handle = async (req: Request, from: string): Promise<Response> => {
    const url = new URL(req.url);
    const path = url.pathname;
    // Behind a proxy that ends TLS, requests can arrive as http; `origins` knows the address people use.
    const origin = o.origins?.filter((x) => URL.canParse(x)).map((x) => new URL(x)).find((x) => x.host === url.host)?.origin ?? url.origin;
    const pdp = req.method === "GET" ? authzenUser(path) : null;
    if (pdp) return json(authzenMetadata(`${origin}/api/u/${pdp}`));
    if (directory && (path === "/scim/v2" || path.startsWith("/scim/v2/"))) {
      return handleScim(directory, req, path.slice("/scim/v2".length), { token: o.org!.scimToken!, base: `${url.origin}/scim/v2` });
    }
    if (path === "/healthz") return db.timers.due(0, 1).then(() => json({ ok: true }), () => json({ ok: false, error: "the database isn't answering" }, 503));
    if (path === "/api" || path === "/api/") return json({ name: "okayed", runtime: "node", database: db.kind, tools: connectors.map((c) => c.id), features: { live: "sse", chat: "http", voice: false } });
    if (path === "/authorize/approve" || path === "/authorize/deny") return mcp.consent(req);
    if (path === "/api/me" && req.method === "GET") {
      const id = await signedIn(req);
      return id ? json({ userId: id, access: true }) : json({ access: false }, 404);
    }
    if (path === "/api/users" && req.method === "POST") {
      if (!signups.allow(from)) return json({ error: "Too many new accounts from here. Try again in a minute." }, 429);
      const me = await signedIn(req);
      if (me) return json({ userId: me, access: true });
      if (issuers.length && !o.openSignup) return json({ error: "Sign in with your organization to start here." }, 401);
      const id = cryptoRandom.hex(16);
      return json({ userId: id, ownerToken: await claim(id), issuer: person(id).issuer }, 201);
    }
    const m = /^\/api\/u\/([0-9a-f]{32})(\/.*)$/.exec(path);
    if (!m) return site && !/^\/(?:api|scim)(?:\/|$)/.test(path) ? site(req) : json({ error: "not found" }, 404);
    const userId = m[1]!;
    const svc = person(userId);
    if (!(await svc.exists())) return json({ error: "no such user" }, 404);
    const chat = chatRoutes({ store: db.store(userId), svc, assistant, allow: () => perChat.allow(userId), newId: () => cryptoRandom.hex(12) });
    return handleApi(svc, req, m[2]!, {
      origin,
      connectors,
      mayUseTools: () => mayUseTools(env, svc, userId),
      readRequest: readRichRequests(),
      asUcan: grantAsUcan,
      beforeRequest: async (input) => {
        if (await mayUseTools(env, svc, userId)) await checkHeads(svc, input, env.GITHUB_TOKEN);
      },
      allowChat: async () => perChat.allow(userId),
      allowVerify: async () => checks.allow(`${userId}:${from}`),
      allowAgent: async (agent) => perAgent.allow(`${userId}:${agent}`),
      relyingParty: (origin, r) => {
        const allowed = [new URL(r.url).origin, ...(o.origins ?? [])];
        if (typeof origin !== "string" || !allowed.includes(origin)) throw new OkayedError(400, `passkeys work from ${allowed.join(" or ")}`);
        return { origin, rpID: new URL(origin).hostname, rpName: "okayed" };
      },
      extra: async (route, { body }) => (route === "GET /live" ? liveSnapshots(db, svc, req.signal) : chat(route, req, body)),
      ...(issuers.length ? { isOwner: (r: Request) => isOwner(r, userId) } : {}),
    });
  };

  const mcp = new RemoteMcp({
    db,
    person,
    isOwner: async (req, userId) => (await person(userId).isOwner(bearerOf(req))) || isOwner(req, userId),
    api: (req) => handle(req, "mcp"),
    proxies: o.proxies ?? 0,
  });

  /** Carries on every lifecycle whose wait has run out, and drops what OAuth no longer needs. */
  let ticking: Promise<void> | null = null;
  const tick = async () => {
    try {
      for (const t of await db.timers.due(clock.now(), 200)) {
        if (t.user === OAUTH) await mcp.expire(t.id);
        else await okayedOf(t.user).lifecycle.advance(t.id);
      }
    } catch (e) {
      console.error("timers:", (e as Error).message);
    }
  };
  const ticker = setInterval(() => (ticking ??= tick().finally(() => (ticking = null))), 1000);
  ticker.unref();

  const server = createServer((req, res) => {
    if (req.method === "OPTIONS") return void res.writeHead(204, CORS).end();
    const origin = publicOrigin ?? `http://${/^[\w.:[\]-]+$/.test(req.headers.host ?? "") ? req.headers.host : "localhost"}`;
    const path = (req.url ?? "/").split("?")[0]!;
    if (RemoteMcp.handles(path)) {
      // OAuth needs one address that's certain, and https unless it's this machine.
      if (/^https:|^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(origin)) return mcp.handle(req, res, origin);
      return void res.writeHead(501, { ...CORS, "content-type": "application/json" }).end('{"error":"set PUBLIC_URL to this server\'s https address to connect MCP clients"}');
    }
    void serve(req, res, origin, (r) => handle(r, addressOf(req, o.proxies ?? 0)));
  });
  server.on("close", () => {
    clearInterval(ticker);
    void (ticking ?? Promise.resolve()).then(() => db.close());
  });
  return server;
}

function originOf(url: string): string {
  const u = URL.canParse(url) ? new URL(url) : null;
  if (!u || !/^https?:$/.test(u.protocol) || u.pathname !== "/" || u.search || u.hash) throw new Error("PUBLIC_URL must be an address with no path, e.g. https://okayed.example.com");
  return u.origin;
}

/** Who is calling: the connection's address, or, behind `proxies` trusted proxies, what the outermost of them saw. */
export function addressOf(req: Pick<IncomingMessage, "headers" | "socket">, proxies: number): string {
  const seen = String(req.headers["x-forwarded-for"] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return (proxies > 0 && seen.at(-Math.min(proxies, seen.length || 1))) || (req.socket.remoteAddress ?? "unknown");
}
