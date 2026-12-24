import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.ts";

const mintAgent = vi.fn(async (_name: string, _scopes: string[]) => ({ id: "agent:claude", token: "agt_x" }));
vi.mock("agents", () => ({ getAgentByName: async () => ({ isOwner: async (t: string | null) => t === "own", mintAgent }) }));
// The real library imports cloudflare:workers, which only exists in the Workers runtime; scripts/mcp-remote.mjs runs against it.
vi.mock("@cloudflare/workers-oauth-provider", () => ({
  OAuthError: class extends Error {
    constructor(_code: string, o: { description: string }) {
      super(o.description);
    }
  },
  authorizationErrorRedirect: (r: { redirectUri: string; state?: string }, error: string) => `${r.redirectUri}?${new URLSearchParams({ error, state: r.state ?? "" })}`,
}));
const { consent, keepScope } = await import("../src/consent.ts");

const USER = "a".repeat(32);

/** The OAuth library, faked down to what consent uses: a client that asked for `scope`. */
function envAsking(scope: string[]) {
  const request = { clientId: "c1", redirectUri: "https://app.example/cb", state: "s1", scope };
  const oauth = {
    parseAuthRequest: async () => request,
    describeConsent: async () => ({ clientName: "Claude", redirectUri: request.redirectUri }),
    beginConsent: async () => ({ handle: "h1", headers: new Headers() }),
    approveConsent: async () => ({ request, headers: new Headers() }),
    lookupClient: async () => ({ clientName: "Claude" }),
    completeAuthorization: vi.fn(async (_o: { scope: string[] }) => ({ redirectTo: "https://app.example/cb?code=1" })),
  };
  return { env: { OAUTH_PROVIDER: oauth } as unknown as Env, oauth };
}

async function connect(scope: string[]) {
  const r = await consent(new Request("https://okayed.example/authorize"), envAsking(scope).env);
  return new URL(r.headers.get("location")!);
}

async function approve(asked: string[], scope?: unknown, token = "own") {
  const { env, oauth } = envAsking(asked);
  const r = await consent(new Request("https://okayed.example/authorize/approve", { method: "POST", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ h: "h1", user: USER, ...(scope === undefined ? {} : { scope }) }) }), env);
  return { status: r.status, granted: oauth.completeAuthorization.mock.calls[0]?.[0].scope, minted: mintAgent.mock.calls[0]?.[1] };
}

beforeEach(() => mintAgent.mockClear());

describe("OAuth consent", () => {
  it("shows the person what the client's scopes let it ask for", async () => {
    const shown = new URLSearchParams((await connect(["github.read", "nope"])).hash.replace("#connect?", ""));
    expect([shown.get("scope"), shown.getAll("act")]).toEqual(["github.read", ["github.read reading GitHub"]]);
    expect(new URLSearchParams((await connect([])).hash.replace("#connect?", "")).get("scope")).toBe("okayed");
  });

  it("sends a client naming only unknown scopes back with invalid_scope", async () => {
    const to = await connect(["github.raed"]);
    expect([to.host, to.searchParams.get("error"), to.searchParams.get("state")]).toEqual(["app.example", "invalid_scope", "s1"]);
  });

  it("limits the agent to what was asked for, or to less when the person turned some off", async () => {
    expect(await approve(["github.read"])).toEqual({ status: 200, granted: ["github.read"], minted: ["github.read"] });
    mintAgent.mockClear();
    expect(await approve(["okayed"], ["github.read"])).toEqual({ status: 200, granted: ["github.read"], minted: ["github.read"] });
    mintAgent.mockClear();
    expect(await approve([])).toEqual({ status: 200, granted: ["okayed"], minted: ["okayed"] });
  });

  it("mints nothing for more than was asked, for nothing at all, or for someone else", async () => {
    expect((await approve(["github.read"], ["okayed"])).status).toBe(400);
    expect((await approve(["okayed"], [])).status).toBe(400);
    expect((await approve(["okayed"], "github.read")).status).toBe(400);
    expect((await approve(["okayed"], undefined, "nope")).status).toBe(401);
    expect(mintAgent).not.toHaveBeenCalled();
  });

  it("never issues a token that claims less than its agent can do", () => {
    expect(() => keepScope({ scope: ["okayed"], requestedScope: ["okayed"] })).not.toThrow();
    expect(() => keepScope({ scope: [], requestedScope: [] })).not.toThrow();
    expect(() => keepScope({ scope: ["okayed", "openid"], requestedScope: ["okayed"] })).not.toThrow();
    expect(() => keepScope({ scope: ["github.read", "site.deploy"], requestedScope: ["github.read"] })).toThrow(/always carries/);
  });
});
