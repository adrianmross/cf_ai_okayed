import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Layer } from "@okayed/engine";
import type { Env } from "../src/env.ts";

const ME = { userId: "a".repeat(32), claims: { iss: "https://acme.cloudflareaccess.com", sub: "u1" } };
const routed: Request[] = [];
const setLimits = vi.fn(async (_id: string, _layer: Layer, _o: { unlessSet: boolean }) => undefined);
// What the router sends on to the person's object; the objects themselves only exist in the Workers runtime.
vi.mock("agents", () => ({
  Agent: class {},
  getAgentByName: async () => ({ isOwner: async () => false, setLimits }),
  routeAgentRequest: async (r: Request, _env: unknown, o: { onBeforeConnect: (r: Request) => Promise<Response | undefined> }) => (routed.push(r), (await o.onBeforeConnect(r)) ?? new Response("connected")),
}));
// Everything but the signature check, which packages/core tests: whose sign-in counts is decided by the real code.
vi.mock("@okayed/core", async (original) => {
  const core = await original<typeof import("@okayed/core")>();
  type Issuers = Parameters<typeof core.personOf>[1];
  return { ...core, personOf: async (req: Request, issuers: Issuers) => (issuers.some((i) => i.token(req) && !(i.ambient && core.fromAnotherSite(req, i.ambient.origins))) ? ME : null) };
});
// Imports cloudflare:workers, and has its own tests.
vi.mock("../src/consent.ts", () => ({ consent: async () => new Response() }));
const { app } = await import("../src/api.ts");

const env = (more: Partial<Env> = {}) => ({ ACCESS_TEAM: "acme", ACCESS_AUD: "app", WEB_ORIGINS: "https://web.acme.com", ...more }) as Env;
const call = (path: string, headers: Record<string, string> = {}, e = env()) => app.fetch(new Request(`https://okayed.acme.com${path}`, { headers: { cookie: "CF_Authorization=a.b.c", ...headers } }), e);

beforeEach(() => {
  routed.length = 0;
  setLimits.mockClear();
  vi.unstubAllGlobals();
});

describe("behind Cloudflare Access", () => {
  it("opens the person's live state to okayed's own pages, not another website's", async () => {
    const live = (origin: string, more = {}) => call(`/agents/okayed-agent/${ME.userId}`, { upgrade: "websocket", origin, ...more });
    expect((await live("https://okayed.acme.com")).status).toBe(200);
    expect((await live("https://web.acme.com")).status).toBe(200);
    expect((await live("https://evil.example")).status).toBe(401);
    expect((await live("https://evil.example", { "cf-access-jwt-assertion": "a.b.c", "x-okayed-owner": "access" })).status).toBe(401);
    expect(routed.map((r) => r.headers.get("x-okayed-owner"))).toEqual(["access", "access", null, null]);
    expect((await call("/api/me")).status).toBe(200);
    expect((await call("/api/me", { origin: "https://evil.example" })).status).toBe(404);
  });
});

describe("an organization's limits at sign-in", () => {
  const ORG_POLICY = JSON.stringify({ name: "Acme", default: "abstain", grants: [{ to: "*", effect: "ask", act: "site.deploy" }, { to: "contractors", effect: "deny", act: "github.pr.merge" }] });
  const limits = () => setLimits.mock.calls.map(([, layer, o]) => [layer.default, layer.rules.map((r) => `${r.effect} ${r.act}`), o.unlessSet]);

  it("come from the groups Access names", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ id: "u1", email: "sam@acme.dev", groups: [{ name: "Contractors" }] }));
    await call("/api/me", {}, env({ ORG_POLICY }));
    expect(limits()).toEqual([["abstain", ["ask site.deploy", "deny github.pr.merge"], false]]);
  });

  it("allow nothing new when Access can't say, unless there are limits already", async () => {
    for (const fails of [async () => new Response("no", { status: 500 }), async () => Promise.reject(new Error("offline"))]) {
      vi.stubGlobal("fetch", fails);
      expect((await call("/api/me", {}, env({ ORG_POLICY }))).status).toBe(200);
    }
    expect(limits()).toEqual([["deny", ["deny *"], true], ["deny", ["deny *"], true]]);
  });

  it("with a directory, are what the policy says about everyone, unless the directory has set some", async () => {
    await call("/api/me", {}, env({ ORG_POLICY, SCIM_TOKEN: "s" }));
    expect(limits()).toEqual([["abstain", ["ask site.deploy"], true]]);
  });
});
