import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DecisionDrafter } from "@okayed/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { drafterFor } from "../src/models.ts";
import { isPublic, outboundFetch } from "../src/outbound.ts";
import { addressOf, okayedServer } from "../src/server.ts";
import { CSP } from "../src/site.ts";
import { boot, people, type Booted } from "./helpers.ts";

const dir = mkdtempSync(join(tmpdir(), "okayed-site-"));
let s: Booted;
beforeAll(async () => {
  mkdirSync(join(dir, "site/assets"), { recursive: true });
  mkdirSync(join(dir, "site/r"));
  mkdirSync(join(dir, "site/playground"));
  writeFileSync(join(dir, "secret.txt"), "secret");
  writeFileSync(join(dir, "site/index.html"), "the app");
  writeFileSync(join(dir, "site/playground/index.html"), "the playground");
  writeFileSync(join(dir, "site/assets/a.js"), "1");
  writeFileSync(join(dir, "site/r/card.json"), '{"url":"__OKAYED_ORIGIN__/r/x.json"}');
  s = await boot({ site: join(dir, "site") });
});
afterAll(async () => {
  await s.stop();
  rmSync(dir, { recursive: true });
});

describe("the site", () => {
  it("serves the app, the playground and the registry, and nothing outside them", async () => {
    const get = async (p: string) => {
      const r = await fetch(s.base + p);
      return { status: r.status, text: await r.text(), h: r.headers };
    };
    const home = await get("/");
    expect([home.text, home.h.get("x-frame-options")]).toEqual(["the app", "DENY"]);
    expect(home.h.get("content-security-policy")).toBe(CSP);
    expect((await get("/some/page")).text).toBe("the app");
    expect((await get("/playground")).text).toBe("the playground");
    expect((await get("/assets/a.js")).h.get("cache-control")).toMatch(/immutable/);
    expect((await get("/assets/gone.js")).status).toBe(404);
    expect(JSON.parse((await get("/r/card.json")).text).url).toBe(`${s.base}/r/x.json`);
    for (const p of ["/..%2fsecret.txt", "/%2e%2e/secret.txt", "/assets/..%2f..%2fsecret.txt", "/%00", "/%"]) expect((await get(p)).text).not.toBe("secret");
    expect((await get("/..%2fsecret.txt")).status).toBe(404);
    expect((await get("/api/nope")).status).toBe(404);
    expect((await get("/healthz")).status).toBe(200);
  });
});

describe("its security policy", () => {
  const web = new URL("../../web/", import.meta.url);
  const playground = new URL("../../playground/", import.meta.url);
  it("is the one Cloudflare serves, and the pages have no inline script for it to block", () => {
    for (const app of [web, playground]) {
      expect(readFileSync(new URL("public/_headers", app), "utf8")).toContain(`Content-Security-Policy: ${CSP}\n`);
      const scripts = readFileSync(new URL("index.html", app), "utf8").match(/<script[^>]*>/g)!;
      expect(scripts.length).toBeGreaterThan(0);
      for (const s of scripts) expect(s).toContain(" src=");
    }
    expect(CSP.split("; ").find((d) => d.startsWith("script-src"))).not.toMatch(/unsafe/);
  });
});

describe("limits for everyone", () => {
  it("hold on rule drafting, which can cost model calls, and on checks from strangers", async () => {
    const t = await boot({ limits: { signups: 10, chat: 2, verify: 2 } });
    const p = await people(t);
    const chat = () => t.call("POST", `${p.u}/chat`, p.owner, { text: "hello" });
    const check = () => t.call("POST", `${p.u}/verify`, undefined, { grantId: "0".repeat(64), aud: "a", act: "b", res: "c" });
    expect([(await chat()).status, (await chat()).status, (await chat()).status]).toEqual([200, 200, 429]);
    expect([(await check()).status, (await check()).status, (await check()).status]).toEqual([200, 200, 429]);
    await t.stop();
  });

  it("aren't needed for an address made to be slow to read", async () => {
    const p = await people(s);
    const start = performance.now();
    expect((await s.call("POST", `${p.u}/requests`, p.agent.token, { act: "site.deploy", res: [`site:${"a.".repeat(140)}a!`], why: "x" })).status).toBe(400);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

describe("the chat over HTTP", () => {
  it("replies through okayed, keeps the conversation, and clears it", async () => {
    const p = await people(s);
    const ask = { id: "m1", role: "user", parts: [{ type: "text", text: "Buy tea for $12" }] };
    const r = await fetch(`${s.base}${p.u}/assistant`, { method: "POST", headers: { authorization: `Bearer ${p.owner}`, "content-type": "application/json" }, body: JSON.stringify({ messages: [ask] }) });
    expect(await r.text()).toContain("tool-approval-request");
    const saved = (await s.call("GET", `${p.u}/assistant`, p.owner)).body.messages;
    expect(saved.map((m: { role: string }) => m.role)).toEqual(["user", "assistant"]);
    expect((await s.call("GET", `${p.u}/state`, p.owner)).body.cards[0].status).toBe("open");
    await s.call("DELETE", `${p.u}/assistant`, p.owner);
    expect((await s.call("GET", `${p.u}/assistant`, p.owner)).body.messages).toEqual([]);
  });

  it("uses any OpenAI-compatible model, tools and all", async () => {
    const asked: any[] = [];
    const llm = createServer(async (req, res) => {
      let body = "";
      for await (const c of req) body += c;
      asked.push({ url: req.url, key: req.headers.authorization, ...JSON.parse(body) });
      const message = { role: "assistant", content: null, tool_calls: [{ id: "call_1", type: "function", function: { name: "deploy_site", arguments: '{"site":"acme.dev","environment":"prod"}' } }] };
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ id: "x", object: "chat.completion", created: 1, model: "m", choices: [{ index: 0, message, finish_reason: "tool_calls" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
    }).listen(0);
    await new Promise((r) => llm.once("listening", r));
    const t = await boot({ model: { baseUrl: `http://localhost:${(llm.address() as AddressInfo).port}/v1`, model: "some-model", apiKey: "k" } });
    const p = await people(t);
    const messages = [{ id: "m1", role: "user", parts: [{ type: "text", text: "ship the site" }] }];
    const r = await fetch(`${t.base}${p.u}/assistant`, { method: "POST", headers: { authorization: `Bearer ${p.owner}`, "content-type": "application/json" }, body: JSON.stringify({ messages }) });
    expect(await r.text()).toContain("tool-approval-request");
    expect(asked[0]).toMatchObject({ url: "/v1/chat/completions", key: "Bearer k", model: "some-model" });
    expect(asked[0].messages[0].content).toContain("some-model, on okayed's own server");
    expect((await t.call("GET", `${p.u}/state`, p.owner)).body.requests[0].request.res).toEqual(["site:acme.dev/production"]);
    await t.stop();
    llm.close();
  });

  it("and the live state are the person's alone", async () => {
    const p = await people(s);
    for (const path of ["/assistant", "/live"]) {
      expect((await s.call("GET", p.u + path)).status).toBe(401);
      expect((await s.call("GET", p.u + path, p.agent.token)).status).toBe(404);
    }
  });
});

describe("OAuth for MCP clients", () => {
  const REDIRECT = "http://127.0.0.1:9/callback";
  const form = (path: string, body: Record<string, string>) =>
    fetch(s.base + path, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body) }).then(async (r) => ({ status: r.status, body: (await r.json()) as Record<string, any> }));
  const mcp = (token: string) =>
    fetch(`${s.base}/mcp`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) }).then((r) => r.status);

  async function begin() {
    const { body: client } = await s.call("POST", "/register", undefined, { client_name: "Test", redirect_uris: [REDIRECT], token_endpoint_auth_method: "none" });
    const verifier = randomBytes(32).toString("base64url");
    const q = { response_type: "code", client_id: client.client_id, redirect_uri: REDIRECT, code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", state: "s" };
    const r = await fetch(`${s.base}/authorize?${new URLSearchParams(q)}`, { redirect: "manual" });
    const h = new URLSearchParams(new URL(r.headers.get("location")!).hash.replace("#connect?", "")).get("h")!;
    return { client: client.client_id as string, verifier, h, cookie: r.headers.getSetCookie()[0]!.split(";")[0]!, q };
  }
  const decide = (verdict: string, b: { h: string }, user: string, token: string, cookie: string) =>
    fetch(`${s.base}/authorize/${verdict}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", cookie }, body: JSON.stringify({ h: b.h, user }) }).then(async (r) => ({ status: r.status, body: (await r.json()) as Record<string, any> }));

  async function connect() {
    const p = await people(s);
    const b = await begin();
    const { body } = await decide("approve", b, p.userId, p.owner, b.cookie);
    const code = new URL(body.redirectTo).searchParams.get("code")!;
    const trade = (over: Record<string, string> = {}) => form("/token", { grant_type: "authorization_code", code, redirect_uri: REDIRECT, client_id: b.client, code_verifier: b.verifier, ...over });
    return { p, b, agent: body.agent as string, trade };
  }

  it("only the person, in the browser they began in, can allow a client, and once", async () => {
    const [p, other, b] = [await people(s), await people(s), await begin()];
    expect((await decide("approve", b, p.userId, p.owner, "")).status).toBe(400);
    expect((await decide("approve", b, p.userId, other.owner, b.cookie)).status).toBe(401);
    expect((await decide("approve", b, p.userId, p.owner, b.cookie)).status).toBe(200);
    expect((await decide("approve", b, p.userId, p.owner, b.cookie)).status).toBe(400);
    const c = await begin();
    expect(new URL((await decide("deny", c, "", "", c.cookie)).body.redirectTo).searchParams.get("error")).toBe("access_denied");
  });

  it("checks the code's client, verifier and redirect", async () => {
    const { trade } = await connect();
    expect((await trade({ code_verifier: "x".repeat(43) })).status).toBe(400);
    expect((await trade({ redirect_uri: "http://127.0.0.1:9/other" })).status).toBe(400);
    expect((await trade({ client_id: (await begin()).client })).status).toBe(400);
    expect((await trade({ resource: "https://elsewhere.example/mcp" })).status).toBe(400);
    expect((await trade()).status).toBe(200);
  });

  it("a code used twice ends what it was traded for", async () => {
    const { trade } = await connect();
    const { body: t } = await trade();
    expect(await mcp(t.access_token)).toBe(200);
    expect((await trade()).status).toBe(400);
    expect(await mcp(t.access_token)).toBe(401);
  });

  it("refreshes, and ends when the person removes the agent", async () => {
    const { p, b, agent, trade } = await connect();
    const { body: t } = await trade();
    const refresh = (token: string) => form("/token", { grant_type: "refresh_token", refresh_token: token, client_id: b.client });
    const { body: t2 } = await refresh(t.refresh_token);
    expect(await mcp(t2.access_token)).toBe(200);
    expect(await mcp(t2.refresh_token)).toBe(401);
    await s.call("DELETE", `${p.u}/agents/${encodeURIComponent(agent)}`, p.owner);
    expect(await mcp(t2.access_token)).toBe(401);
    expect((await refresh(t2.refresh_token)).status).toBe(400);
  });
});

describe("a decision model", () => {
  it("reads messages first when one is set, and only then", () => {
    const plain = drafterFor(undefined, { DECISION_PROVIDER: "", DECISION_URL: "" });
    const decided = drafterFor(undefined, { DECISION_PROVIDER: "openai", DECISION_API_KEY: "k" });
    expect(plain).not.toBeInstanceOf(DecisionDrafter);
    expect(decided).toBeInstanceOf(DecisionDrafter);
    expect(() => drafterFor(undefined, { DECISION_PROVIDER: "nope" })).toThrow(/unknown DECISION_PROVIDER/);
  });
});

describe("addresses people type in", () => {
  it("are reached only when public", async () => {
    for (const a of ["127.0.0.1", "10.1.2.3", "169.254.169.254", "192.168.1.1", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "2002:7f00:1::", "nonsense"]) expect([a, isPublic(a)]).toEqual([a, false]);
    for (const a of ["1.1.1.1", "2606:4700::1111"]) expect([a, isPublic(a)]).toEqual([a, true]);
    const inside = createServer((_q, r) => void r.end("{}")).listen(0);
    await new Promise((r) => inside.once("listening", r));
    const port = (inside.address() as AddressInfo).port;
    for (const host of ["localhost", "127.0.0.1", "[::1]", "2130706433"]) await expect(outboundFetch(false)(`http://${host}:${port}/`)).rejects.toThrow(/public address/);
    expect((await outboundFetch(true)(`http://localhost:${port}/`)).ok).toBe(true);
    inside.close();
  });
});

describe("behind a proxy", () => {
  it("believes only as many forwarded addresses as there are proxies", () => {
    const req = { headers: { "x-forwarded-for": "6.6.6.6, 1.2.3.4" }, socket: { remoteAddress: "10.0.0.1" } } as never;
    expect(addressOf(req, 0)).toBe("10.0.0.1");
    expect(addressOf(req, 1)).toBe("1.2.3.4");
    expect(addressOf(req, 2)).toBe("6.6.6.6");
  });

  it("uses PUBLIC_URL for what's bound to an address, and limits sign-ups", async () => {
    const t = await boot({ publicUrl: "https://okayed.example.com", limits: { signups: 1 } });
    const meta = (await t.call("GET", "/.well-known/oauth-authorization-server")).body;
    expect(meta.token_endpoint).toBe("https://okayed.example.com/token");
    const { body: me } = await t.call("POST", "/api/users");
    const options = (origin: string) => t.call("POST", `/api/u/${me.userId}/passkeys/options`, me.ownerToken, { origin });
    expect((await options("https://okayed.example.com")).status).toBe(200);
    expect((await options(t.base)).status).toBe(400);
    expect((await t.call("POST", "/api/users")).status).toBe(429);
    await t.stop();
    expect(() => okayedServer({ secret: "44".repeat(32), publicUrl: "https://x.example/okayed" })).toThrow(/no path/);
  });
});
