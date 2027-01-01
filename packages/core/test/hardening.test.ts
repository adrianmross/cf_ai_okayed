import { describe, expect, it } from "vitest";
import { HeuristicDrafter, InlineLifecycle, KeySigner, ManualClock, MemoryStore, OkayedService, cryptoRandom, handleApi, settle, type ApiHooks, type FlowEvent } from "../src/index.ts";

const NOW = 1_761_735_600;
const STAGING = "site:example.com/staging";
const PROD = "site:example.com/production";
const MERGE = { act: "github.pr.merge", res: [`github:a/b/pull/1@${"a".repeat(40)}`] };

/** A person whose rules allow staging deploys and ask about the rest, and an agent called Helper. */
async function okayed(o: { checks?: () => boolean | undefined } = {}) {
  const clock = new ManualClock(NOW);
  const lifecycle = new InlineLifecycle(clock);
  const svc = new OkayedService({
    userId: "u1", store: new MemoryStore(), clock, signer: KeySigner.forUser("22".repeat(32), "u1"), drafter: new HeuristicDrafter(), lifecycle, random: cryptoRandom,
    facts: async () => (o.checks?.() === undefined ? {} : { "checks.pass": o.checks()! }),
  });
  lifecycle.target = svc;
  const owner = (await svc.claim())!;
  await svc.setRules([{ id: "st", effect: "allow", act: "site.deploy", res: "site:*/staging" }]);
  const helper = await svc.addAgent("Helper");
  const ask = async (res: string, agent = helper.id) => {
    const out = await svc.submitRequest(agent, { act: "site.deploy", res: [res], why: "x" });
    await settle();
    return { ...out, now: (await svc.requestStatus(agent, out.request.id))! };
  };
  const use = (event: unknown, res: string, aud = helper.id) => svc.verify({ event, aud, act: "site.deploy", res, consume: true });
  const call = async (method: string, path: string, body?: unknown, token = owner, hooks: ApiHooks = {}) => {
    const r = await handleApi(svc, new Request(`https://x${path}`, { method, headers: { authorization: `Bearer ${token}` }, ...(body ? { body: JSON.stringify(body) } : {}) }), path, hooks);
    return { status: r.status, body: (await r.json()) as Record<string, any> };
  };
  return { svc, clock, lifecycle, owner, helper, ask, use, call };
}

describe("removing an agent", () => {
  it("takes back what it holds and closes what it asked for", async () => {
    const t = await okayed();
    const held = (await t.ask(STAGING)).now.grant!;
    const open = await t.ask(PROD);
    await t.svc.removeAgent(t.helper.id);
    expect(await t.use(held, STAGING)).toMatchObject({ ok: false, code: "revoked" });
    expect(await t.svc.requestStatus(t.helper.id, open.request.id)).toMatchObject({ status: "denied", reason: "the agent was removed" });
    await expect(t.svc.confirm(open.cardId!)).rejects.toThrow(/closed/);
    await expect(t.ask(STAGING)).rejects.toThrow(/was removed/);
  });

  it("issues nothing for an okay that was on its way", async () => {
    const t = await okayed();
    const events: [string, FlowEvent][] = [];
    const { cardId } = await t.ask(PROD);
    t.lifecycle.send = async (id, e) => void events.push([id, e]);
    await t.svc.confirm(cardId!);
    await t.svc.removeAgent(t.helper.id);
    const e = events[0]![1];
    expect(await t.svc.issue(cardId!, (e as Extract<FlowEvent, { decision: "confirm" }>).assurance)).toBeNull();
  });

  it("never gives its name's id, or its rules, to another", async () => {
    const t = await okayed();
    await t.svc.setRules([{ id: "p", effect: "allow", act: "site.deploy", agent: t.helper.id }]);
    await t.svc.removeAgent(t.helper.id);
    const next = await t.svc.addAgent("Helper");
    expect(next.id).toBe("agent:helper-2");
    expect((await t.ask(PROD, next.id)).status).toBe("pending");
    await t.svc.removeAgent(next.id);
    expect((await t.svc.addAgent("helper")).id).toBe("agent:helper-3");
  });
});

describe("Stop everything", () => {
  it("covers an okay that was still on its way", async () => {
    const t = await okayed();
    const events: [string, FlowEvent][] = [];
    const { cardId, request } = await t.ask(PROD);
    t.lifecycle.send = async (id, e) => void events.push([id, e]);
    await t.svc.confirm(cardId!);
    await t.svc.stop();
    await t.clock.advance(2);
    await t.svc.resume();
    const { assurance } = events[0]![1] as Extract<FlowEvent, { decision: "confirm" }>;
    expect(await t.svc.issue(cardId!, assurance)).toBeNull();
    expect(await t.svc.requestStatus(t.helper.id, request.id)).toMatchObject({ status: "denied", reason: expect.stringMatching(/stopped everything/) });
  });

  it("doesn't cover an okay given after it", async () => {
    const t = await okayed();
    const { cardId, request } = await t.ask(PROD);
    await t.svc.stop();
    await t.clock.advance(1);
    await t.svc.confirm(cardId!);
    await settle();
    expect((await t.svc.requestStatus(t.helper.id, request.id))!.status).toBe("granted");
  });
});

describe("what the person sees", () => {
  it("keeps its history however many checks are refused", async () => {
    const t = await okayed();
    const event = (await t.ask(STAGING)).now.grant!;
    const signed = (await t.svc.events()).length;
    for (let i = 0; i < 320; i++) expect((await t.use(event, PROD)).ok).toBe(false);
    expect((await t.svc.events()).length).toBe(signed);
    const { audit } = await t.svc.snapshot();
    expect(audit.filter((a) => a.type === "verify")).toHaveLength(50);
    expect(audit.some((a) => a.type === "grant")).toBe(true);
  });

  it("always lists a live permission and an open question, whatever came after", async () => {
    const t = await okayed();
    const { cardId, request } = await t.ask(PROD);
    await t.svc.confirm(cardId!);
    await settle();
    const waiting = await t.ask("site:other.com/production");
    await t.clock.advance(1);
    const later = await Promise.all(Array.from({ length: 70 }, () => t.svc.submitRequest(t.helper.id, { act: "site.deploy", res: [STAGING] })));
    await settle();
    for (const { request } of later) await t.use((await t.svc.requestStatus(t.helper.id, request.id))!.grant!, STAGING);
    const snap = await t.svc.snapshot();
    const live = (await t.svc.request(request.id))!.grantId;
    expect(snap.grants.filter((g) => g.status === "active").map((g) => g.grant.id)).toEqual([live]);
    expect(snap.cards.some((c) => c.id === waiting.cardId)).toBe(true);
    expect([snap.grants.length, snap.cards.length]).toEqual([60, 60]);
  });
});

describe("limits on what costs something", () => {
  it("apply to messages and to checks anyone can ask for", async () => {
    const t = await okayed();
    let left = 1;
    const hooks = { allowChat: async () => left-- > 0, allowVerify: async () => false };
    expect((await t.call("POST", "/chat", { text: "hello" }, t.owner, hooks)).status).toBe(200);
    expect((await t.call("POST", "/chat", { text: "hello" }, t.owner, hooks)).status).toBe(429);
    expect((await t.call("POST", "/verify", { aud: "a", act: "b", res: "c" }, "", hooks)).status).toBe(429);
  });
});

describe("a receipt", () => {
  it("says whose word each condition rests on", async () => {
    let checks: boolean | undefined = true;
    const t = await okayed({ checks: () => checks });
    await t.svc.setRules([{ id: "m", effect: "allow", act: MERGE.act, when: [{ c: "checks.pass" }], maxUses: 1 }]);
    const merge = async (facts?: Record<string, boolean>, signedIn = false) => {
      checks = true;
      const { request } = await t.svc.submitRequest(t.helper.id, { ...MERGE, why: "x" });
      await settle();
      const event = (await t.svc.requestStatus(t.helper.id, request.id))!.grant;
      checks = facts ? undefined : true;
      const out = await t.svc.verify({ event, aud: t.helper.id, act: MERGE.act, res: MERGE.res[0]!, consume: true, signedIn, ...(facts ? { facts } : {}) });
      return out.ok ? JSON.parse(out.receipt!.content).facts : out;
    };
    expect(await merge()).toEqual({ okayed: ["checks.pass"] });
    expect(await merge({ "checks.pass": true })).toEqual({ caller: ["checks.pass"] });
    expect((await t.svc.snapshot()).audit[0]!.text).toMatch(/took the caller's word/);
    expect(await merge({ "checks.pass": true }, true)).toEqual({ okayed: ["checks.pass"] });
  });
});

describe("odd input", () => {
  it("is refused, not a server error", async () => {
    const t = await okayed();
    for (const act of ["constructor", "__proto__", "toString"]) expect((await t.call("POST", "/requests", { act, res: [STAGING] }, t.helper.token)).status).toBe(400);
    for (const subject of ["*", "**", " *** "]) expect((await t.call("POST", "/trusts", { issuer: "https://idp.example", subject, audience: "x" })).status).toBe(400);
  });
});
