import { afterEach, describe, expect, it, vi } from "vitest";
import { OkayedClient, prResource } from "@okayed/client";
import { boot, people, type Booted } from "./helpers.ts";

const SHA = "3f9a1c2e4b5d6f708192a3b4c5d6e7f801234567";
const real = globalThis.fetch;
let merges = 0;
let looks = 0;
let s: Booted | undefined;

/** Everything but GitHub is real. */
function github() {
  merges = looks = 0;
  vi.stubGlobal("fetch", (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!url.startsWith("https://api.github.com/")) return real(input, init);
    if (init?.method === "PUT") return merges++, Response.json({ merged: true, sha: SHA });
    looks++;
    return url.includes("check-runs") ? Response.json({ check_runs: [{ status: "completed", conclusion: "success" }] }) : Response.json({ head: { sha: SHA } });
  }) as typeof fetch);
}

async function merge(s: Booted) {
  const p = await people(s);
  const pr = { owner: "acme", repo: "web", number: 7, sha: SHA };
  const asked = (await s.call("POST", `${p.u}/requests`, p.agent.token, { act: "github.pr.merge", res: [prResource("acme", "web", 7, SHA)], why: "ready" })).body;
  await s.call("POST", `${p.u}/cards/${asked.cardId}/confirm`, p.owner);
  const got = (await s.call("GET", `${p.u}/requests/${asked.request.id}?wait=5`, p.agent.token)).body;
  expect(got.status).toBe("granted");
  return s.call("POST", `${p.u}/tools/github/merge`, p.agent.token, { grant: got.grant, ...pr });
}

afterEach(async () => {
  vi.unstubAllGlobals();
  await s?.stop();
  s = undefined;
});

describe("the server's own credentials", () => {
  it("are nobody's until TOOL_ACCOUNTS says whose, facts included", async () => {
    github();
    s = await boot({ env: { GITHUB_TOKEN: "t" } });
    expect((await merge(s)).status).toBe(403);
    expect([merges, looks]).toEqual([0, 0]);
  });

  it("don't count an account without a sign-in as signed in", async () => {
    github();
    s = await boot({ env: { GITHUB_TOKEN: "t", TOOL_ACCOUNTS: "signed-in" } });
    expect((await merge(s)).status).toBe(403);
    expect([merges, looks]).toEqual([0, 0]);
  });

  it("work for the accounts it names", async () => {
    github();
    const env: Record<string, string> = { GITHUB_TOKEN: "t", TOOL_ACCOUNTS: "" };
    s = await boot({ env });
    const other = await people(s);
    env.TOOL_ACCOUNTS = ` ${other.userId} `;
    expect((await merge(s)).status).toBe(403);
    env.TOOL_ACCOUNTS = "everyone";
    expect((await merge(s)).status).toBe(200);
    expect(merges).toBe(1);
  });
});

it("with an identity provider, starting an account takes a sign-in unless sign-up is open", async () => {
  const oidc = { issuer: "https://idp.example.com", audience: "okayed" };
  s = await boot({ oidc });
  expect((await s.call("POST", "/api/users")).status).toBe(401);
  await s.stop();
  s = await boot({ oidc, openSignup: true });
  expect((await s.call("POST", "/api/users")).status).toBe(201);
});

it("the client's permissions are no use to anyone who copies them", async () => {
  s = await boot();
  const p = await people(s);
  const okayed = new OkayedClient({ api: s.base, user: p.userId, token: p.agent.token });
  const res = prResource("acme", "web", 7, SHA);
  const first = await okayed.request("github.pr.merge", [res], "ready");
  const { body: state } = await s.call("GET", `${p.u}/state`, p.owner);
  await s.call("POST", `${p.u}/cards/${state.cards.find((c: { requestId?: string }) => c.requestId === first.request).id}/confirm`, p.owner);
  const got = await okayed.waitFor(first.request, 5);
  expect(got.grant?.key).toBe(okayed.key!.public);
  const copy = await s.call("POST", `${p.u}/verify`, undefined, { event: got.event, aud: p.agent.id, act: "github.pr.merge", res, consume: true });
  expect(copy.body).toMatchObject({ ok: false, code: "bad_proof" });
});
