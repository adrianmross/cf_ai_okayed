import { OkayedClient } from "@okayed/client";
import { agentKey, fetchWithGrant, type AgentKey } from "@okayed/client/signed";
import { HeuristicDrafter, InlineLifecycle, KeySigner, ManualClock, MemoryStore, OkayedService, cryptoRandom, handleApi, settle, signMessage } from "@okayed/core";
import { registerPack, type CapabilityPack } from "@okayed/engine";
import { GRANT_HEADER, PROOF_HEADER, signProof, toHeader, type NostrEvent } from "@okayed/grant";
import { describe, expect, it } from "vitest";
import { Verifier, refuse, type Needs, type RawRequest } from "../src/index.ts";

const OKAYED = "https://okayed.test/api/u/u1";
const API = "https://api.example.com";

const invoices: CapabilityPack = {
  id: "invoices",
  title: "Invoices",
  resources: [{ kind: "acme.invoice", template: "invoice:{account}/{number}", label: "invoice {number}" }],
  actions: [
    { act: "invoice.send", verb: "send", noun: "sending invoices", risk: "medium", ttl: 900, maxTtl: 3600, uses: 1, maxUses: 5, res: ["acme.invoice"] },
    { act: "invoice.read", verb: "read", noun: "reading invoices", risk: "low", readOnly: true, ttl: 900, maxTtl: 3600, uses: 2, maxUses: 5, res: ["acme.invoice"] },
  ],
};

registerPack(invoices);

/** A real okayed, reached through its HTTP API, with an agent and an API that checks what the agent sends. */
async function setup(o: { withKey?: boolean } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const clock = new ManualClock(now);
  const lifecycle = new InlineLifecycle(clock);
  const svc = new OkayedService({ userId: "u1", store: new MemoryStore(), clock, signer: KeySigner.forUser("22".repeat(32), "u1"), drafter: new HeuristicDrafter(), lifecycle, random: cryptoRandom });
  lifecycle.target = svc;
  const owner = (await svc.claim())!;
  const agent = await svc.addAgent("Assistant");
  await svc.setRules([{ id: "invoices", effect: "allow", act: "invoice.*" }]);
  const calls: string[] = [];
  const net = { down: false, rewrite: undefined as undefined | ((r: Response) => Promise<Response>) };
  const okayedFetch = (async (url: string, init?: RequestInit) => {
    if (net.down) throw new TypeError("fetch failed");
    const { signal: _s, ...rest } = init ?? {};
    const req = new Request(url, rest);
    const path = new URL(url).pathname.replace("/api/u/u1", "");
    calls.push(`${req.method} ${path}`);
    const res = await handleApi(svc, req, path);
    return net.rewrite && path === "/verify" ? net.rewrite(res) : res;
  }) as typeof fetch;

  const verifier = new Verifier({ packs: [invoices], fetch: okayedFetch, now: () => clock.now() });
  const key = agentKey();
  const client = new OkayedClient({ api: "https://okayed.test", user: "u1", token: agent.token, key: o.withKey !== false && key, fetch: okayedFetch });
  if (o.withKey !== false) await client.useKey(key.public);
  const link = { issuer: svc.issuer, url: OKAYED };

  const ask = async (act = "invoice.send", res = "invoice:acme/7") => {
    const r = await client.request(act, [res]);
    await settle();
    return (await client.status(r.request)).event!;
  };
  const sent: Request[] = [];
  /** The API: works out the target from the path, checks, and acts. */
  const api = (needs: Partial<Needs> = {}) =>
    (async (url: string, init?: RequestInit) => {
      const req = new Request(url, init);
      sent.push(req.clone());
      return serve(req, needs);
    }) as typeof fetch;
  const serve = async (req: Request, needs: Partial<Needs> = {}) => {
    const n = new URL(req.url).pathname.split("/")[2]!;
    const c = await verifier.check(req, link, { act: "invoice.send", res: `invoice:acme/${n}`, ...needs });
    return c.ok ? Response.json({ sent: n, left: c.left, receipt: c.receipt, body: await req.text() }) : refuse(c);
  };
  const send = (event: NostrEvent, k: AgentKey = key, n = "7", needs: Partial<Needs> = {}) => fetchWithGrant(event, k, `${API}/invoices/${n}/send`, { method: "POST", body: '{"to":"ada"}', fetch: api(needs) });
  return { svc, owner, agent, client, clock, key, verifier, link, ask, send, serve, sent, calls, net };
}

const error = async (r: Response) => `${r.status} ${((await r.json()) as { error: string }).error}`;

describe("an API checking okayed permissions", () => {
  it("lets one signed request through, keeps the body readable, and returns a receipt for it", async () => {
    const t = await setup();
    const event = await t.ask();
    const r = await t.send(event);
    const out = (await r.json()) as { sent: string; left: number; body: string; receipt: NostrEvent };
    expect(r.status).toBe(200);
    expect(out).toMatchObject({ sent: "7", left: 0, body: '{"to":"ada"}' });
    expect(JSON.parse(out.receipt.content)).toMatchObject({ use: 1, proof: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(await error(await t.send(event))).toBe("403 the grant was for one use and it has been used");
  });

  it("says what to ask for when there's no permission", async () => {
    const t = await setup();
    const r = await t.serve(new Request(`${API}/invoices/7/send`, { method: "POST" }));
    expect(r.status).toBe(401);
    expect(await r.json()).toMatchObject({ code: "missing", needs: { act: "invoice.send", res: "invoice:acme/7" } });
  });

  it("refuses a copied permission without the agent's key, at the API and at okayed", async () => {
    const t = await setup();
    const event = await t.ask();
    const thief = agentKey();
    await expect(t.send(event, thief)).rejects.toThrow(/isn't tied to this key/);
    const url = `${API}/invoices/7/send`;
    const grant = JSON.parse(event.content) as { id: string };
    const forged = signProof({ method: "POST", url }, grant.id, thief.secret, t.clock.now());
    expect(await error(await t.serve(new Request(url, { method: "POST", headers: { [GRANT_HEADER]: toHeader(event), [PROOF_HEADER]: toHeader(forged) } })))).toBe("403 the request is signed by another key");
    expect(await error(await t.serve(new Request(url, { method: "POST", headers: { [GRANT_HEADER]: toHeader(event) } })))).toBe("403 the request isn't signed by the agent's key");
    // Going around the API straight to okayed can't burn the use either, whatever the caller claims.
    for (const extra of [{}, { proof: forged }, { signedIn: true }]) {
      const r = await handleApi(t.svc, new Request(`${OKAYED}/verify`, { method: "POST", body: JSON.stringify({ event, aud: "agent:assistant", act: "invoice.send", res: "invoice:acme/7", consume: true, ...extra }) }), "/verify");
      expect(await r.json()).toMatchObject({ ok: false, code: "bad_proof" });
    }
    expect((await t.send(event)).status).toBe(200);
  });

  it("refuses a request that was changed or sent somewhere else", async () => {
    const t = await setup();
    await t.send(await t.ask("invoice.read"), t.key, "7", { act: "invoice.read" });
    const { headers } = t.sent[0]!;
    const again = (url: string, init: RequestInit) => t.serve(new Request(url, { headers, ...init }), { act: "invoice.read", res: "invoice:acme/7" }).then(error);
    const url = `${API}/invoices/7/send`;
    const body = '{"to":"ada"}';
    expect(await again(url, { method: "POST", body: '{"to":"eve"}' })).toMatch(/another body/);
    expect(await again(url, { method: "PUT", body })).toMatch(/another method/);
    expect(await again(`${url}?copy=eve`, { method: "POST", body })).toMatch(/another URL/);
    expect(await again(url.replace("api.", "evil."), { method: "POST", body })).toMatch(/another URL/);
    // Replayed exactly, with a use still left.
    expect(await again(url, { method: "POST", body })).toBe("403 the signed request was already used");
    t.clock.advance(90);
    expect(await again(url, { method: "POST", body })).toMatch(/too old/);
  });

  it("spends one use when the same signed request arrives many times at once", async () => {
    const t = await setup();
    await t.send(await t.ask("invoice.read"), t.key, "7", { act: "invoice.send" });
    const raced = await Promise.all(Array.from({ length: 8 }, () => t.serve(t.sent[0]!.clone(), { act: "invoice.read" })));
    expect(raced.filter((r) => r.status === 200)).toHaveLength(1);
  });

  it("refuses another target, another action, an expired permission and another person's okayed", async () => {
    const t = await setup();
    const event = await t.ask();
    expect(await error(await t.send(event, t.key, "8"))).toMatch(/does not cover invoice:acme\/8/);
    expect(await error(await t.send(event, t.key, "7", { act: "invoice.read" }))).toMatch(/allows invoice.send, not invoice.read/);
    t.link.issuer = agentKey().public;
    expect(await error(await t.send(event))).toBe("403 issuer is not trusted");
    t.link.issuer = t.svc.issuer;
    t.clock.advance(901);
    expect(await error(await t.send(event))).toBe("403 the grant has expired");
    expect(t.calls).not.toContain("POST /verify");
  });

  it("refuses one that was taken back, and anything while okayed is down or answers unsigned", async () => {
    const t = await setup();
    const taken = await t.ask();
    await t.svc.revoke((JSON.parse(taken.content) as { id: string }).id);
    expect(await error(await t.send(taken))).toBe("403 the grant was revoked");
    const event = await t.ask();
    t.net.down = true;
    expect((await t.send(event)).status).toBe(503);
    t.net.down = false;
    t.net.rewrite = async () => Response.json({ ok: true, left: 0 });
    expect(await error(await t.send(event))).toMatch(/^503 .*isn't signed for this request/);
    // An old receipt for the same grant doesn't pass for a new one.
    const reads = await t.ask("invoice.read");
    t.net.rewrite = undefined;
    const first = (await (await t.send(reads, t.key, "7", { act: "invoice.read" })).json()) as { receipt: NostrEvent };
    t.net.rewrite = async () => Response.json({ ok: true, left: 1, receipt: first.receipt });
    expect((await t.send(reads, t.key, "7", { act: "invoice.read" })).status).toBe(503);
  });

  it("can check low-risk actions without asking okayed, once per signed request", async () => {
    const t = await setup();
    const reads = await t.ask("invoice.read");
    expect((await t.send(reads, t.key, "7", { act: "invoice.read", offline: true })).status).toBe(200);
    expect(await error(await t.serve(t.sent[0]!.clone(), { act: "invoice.read", offline: true }))).toMatch(/already used/);
    expect(t.calls).not.toContain("POST /verify");
    // A medium-risk one is still checked with okayed.
    expect((await t.send(await t.ask(), t.key, "7", { offline: true })).status).toBe(200);
    expect(t.calls).toContain("POST /verify");
  });

  it("refuses a permission from before the agent had a key", async () => {
    const t = await setup({ withKey: false });
    const event = await t.ask();
    expect(await error(await t.serve(new Request(`${API}/invoices/7/send`, { method: "POST", headers: { [GRANT_HEADER]: toHeader(event) } })))).toMatch(/isn't tied to the agent's key/);
  });

  it("reads Node's requests, with the API's public origin", async () => {
    const t = await setup();
    const event = await t.ask();
    const url = `${API}/invoices/7/send`;
    const body = '{"to":"ada"}';
    const proof = signProof({ method: "POST", url, body }, (JSON.parse(event.content) as { id: string }).id, t.key.secret, t.clock.now());
    const raw: RawRequest = { method: "POST", url: "/invoices/7/send", body, headers: { [GRANT_HEADER]: toHeader(event), [PROOF_HEADER]: toHeader(proof) } };
    const v = new Verifier({ origin: API, now: () => t.clock.now(), fetch: (async (u: string, i: RequestInit) => handleApi(t.svc, new Request(u, { method: "POST", body: i.body! }), "/verify")) as typeof fetch });
    expect(await v.check({ ...raw, url: "//api.example.com/invoices/7/send" }, t.link, { act: "invoice.send", res: "invoice:acme/7" })).toMatchObject({ ok: false });
    expect(await v.check(raw, t.link, { act: "invoice.send", res: "invoice:acme/7" })).toMatchObject({ ok: true, left: 0 });
  });
});

describe("a condition only okayed can answer", () => {
  const when = [{ c: "if", v: "check.freeze" }];
  const gated = async (act: string) => {
    const t = await setup();
    const { secret } = await t.svc.addCheck({ name: "Freeze", mode: "push" });
    const say = async (decision: boolean) => {
      const body = JSON.stringify({ decision });
      await t.clock.advance(1);
      const headers = new Headers(await signMessage(secret, crypto.randomUUID(), t.clock.now(), body));
      await t.svc.pushCheck("freeze", headers, body);
    };
    await say(true);
    await t.svc.setRules([{ id: "invoices", effect: "allow", act: "invoice.*", when }]);
    return { ...t, say, event: await t.ask(act) };
  };

  it("is left to okayed, which checks it again at the time of use", async () => {
    const t = await gated("invoice.send");
    await t.say(false);
    expect(await error(await t.send(t.event))).toMatch(/^403 .*freeze/i);
    await t.say(true);
    expect((await t.send(t.event)).status).toBe(200);
  });

  it("is never skipped by offline", async () => {
    const t = await gated("invoice.read");
    await t.say(false);
    expect(await error(await t.send(t.event, t.key, "7", { act: "invoice.read", offline: true }))).toMatch(/^403 .*freeze/i);
  });
});

describe("an agent's key", () => {
  it("is set once by the agent; the owner can replace it, which takes back what the old one held", async () => {
    const t = await setup();
    const event = await t.ask();
    await expect(t.client.useKey(agentKey().public)).rejects.toMatchObject({ status: 409 });
    await expect(t.client.useKey("ff".repeat(32))).rejects.toMatchObject({ status: 400 });
    const put = (key: unknown, token: string) =>
      handleApi(t.svc, new Request(`${OKAYED}/agents/agent%3Aassistant/key`, { method: "PUT", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ key }) }), "/agents/agent%3Aassistant/key");
    expect((await put(null, t.agent.token)).status).toBe(404);
    const next = agentKey();
    expect((await put(next.public, t.owner)).status).toBe(200);
    expect((await t.svc.snapshot()).agents[0]!.key).toBe(next.public);
    expect(await error(await t.send(event))).toBe("403 the grant was revoked");
    expect((await t.send(await t.ask(), next)).status).toBe(200);
  });

  it("is part of what the person approves, and changing it cancels that approval", async () => {
    const t = await setup();
    await t.svc.setRules([]);
    const { cardId } = await t.svc.submitRequest("agent:assistant", { act: "invoice.send", res: ["invoice:acme/7"] });
    const card = (await t.svc.snapshot()).cards.find((c) => c.id === cardId)!;
    expect(card.draft?.key).toBe(t.key.public);
    await t.svc.setAgentKey("agent:assistant", agentKey().public, true);
    await t.svc.confirm(cardId!);
    await settle();
    expect((await t.svc.snapshot()).cards.find((c) => c.id === cardId)).toMatchObject({ status: "closed", closedReason: "the agent's key changed" });
  });

  it("stops working when the agent is removed", async () => {
    const t = await setup();
    const event = await t.ask();
    await t.svc.removeAgent("agent:assistant");
    expect(await error(await t.send(event))).toBe("403 the grant was revoked");
  });
});
