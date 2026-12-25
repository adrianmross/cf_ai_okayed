import { describe, expect, it, vi } from "vitest";
import type { Condition, Facts, Rule } from "@okayed/engine";
import { addressProblem, HeuristicDrafter, InlineLifecycle, KeySigner, ManualClock, MemoryStore, OkayedService, cryptoRandom, handleApi, settle, signMessage } from "../src/index.ts";

const NOW = 1_761_735_600; // Wednesday 29 October 2025, 11:00 UTC
const SHA = "3f9a1c2e4b5d6f708192a3b4c5d6e7f801234567";
const PR = `github:adrianmross/okayed/pull/182@${SHA}`;
const only = (v: string): Condition[] => [{ c: "if", v }];
const buy = (n: number) => ({ act: "spend.money", res: [`money:card-1/USD/${n}`], why: "x" });
const merge = { act: "github.pr.merge", res: [PR], why: "x" };
const mergeRule = (v: string, extra: Partial<Rule> = {}): Rule => ({ id: "m", effect: "allow", act: "github.pr.merge", when: only(v), ...extra });

type Answer = (url: string, init: RequestInit) => Response | Promise<Response>;

async function okayed(o: { facts?: Facts; answer?: Answer } = {}) {
  const clock = new ManualClock(NOW);
  const lifecycle = new InlineLifecycle(clock);
  const world = { facts: o.facts ?? {}, answer: o.answer ?? (() => Response.json({ decision: true })) };
  const calls: { url: string; init: RequestInit }[] = [];
  const looked: string[][] = [];
  const svc = new OkayedService({
    userId: "u1", store: new MemoryStore(), clock, signer: KeySigner.forUser("22".repeat(32), "u1"), drafter: new HeuristicDrafter(), lifecycle, random: cryptoRandom,
    facts: async ({ names }) => (looked.push(names), world.facts),
    fetch: (async (url: string, init: RequestInit) => (calls.push({ url, init }), world.answer(url, init))) as typeof fetch,
  });
  lifecycle.target = svc;
  const owner = (await svc.claim())!;
  const { id: agent, token } = await svc.addAgent("Shopper");
  const ask = async (r: { act: string; res: string[]; why: string }) => {
    const { request, status, cardId } = await svc.submitRequest(agent, r);
    await settle();
    const st = (await svc.requestStatus(agent, request.id))!;
    const card = (await svc.snapshot()).cards.find((c) => c.id === cardId);
    return { status, st, card, use: (facts?: Facts) => svc.verify({ event: st.grant, aud: agent, act: r.act, res: r.res[0]!, consume: true, ...(facts ? { facts } : {}) }) };
  };
  const call = (method: string, path: string, body: string, headers: Record<string, string> = {}) => handleApi(svc, new Request(`https://x${path}`, { method, headers, body }), path);
  return { svc, clock, world, calls, looked, ask, owner, token, call };
}

describe("conditions on a request", () => {
  it("ask instead of issuing a permission that would be refused, and don't use up the rule", async () => {
    const t = await okayed({ facts: { "checks.pass": false } });
    await t.svc.setRules([{ id: "m", effect: "allow", act: "github.pr.merge", when: [{ c: "checks.pass" }], budget: { uses: 5 } }]);
    const { status, card } = await t.ask(merge);
    expect(status).toBe("pending");
    expect(card?.decision?.reason).toMatch(/only applies if checks pass/);
    expect((await t.svc.snapshot()).usage).toEqual({});
    // Your own okay overrides the rule's condition, so the permission works.
    await t.svc.confirm(card!.id);
    await settle();
    const [g] = (await t.svc.snapshot()).grants;
    expect(g!.grant.when).toEqual([]);
  });

  it("look up only what the rules need, and check again before the permission is used", async () => {
    const t = await okayed({ facts: { "checks.pass": true, "pr.files": 3, "pr.author": "x", "check.freeze": true } });
    await t.svc.setRules([mergeRule("checks.pass && pr.files < 10")]);
    const a = await t.ask(merge);
    expect(t.looked).toEqual([["checks.pass", "pr.files"]]);
    expect(a.st.status).toBe("granted");
    t.world.facts = { "checks.pass": false, "pr.files": 3 };
    // Whatever the caller claims, okayed's own look wins.
    expect(await a.use({ "checks.pass": true })).toMatchObject({ ok: false, code: "condition_failed" });
    t.world.facts = { "checks.pass": true, "pr.files": 3 };
    expect(await a.use()).toMatchObject({ ok: true });
  });

  it("add up a day's spending, even when two are asked at once", async () => {
    const t = await okayed();
    await t.svc.setRules([{ id: "s", effect: "allow", act: "spend.money", when: only("amount <= 25 && spent.today <= 60") }]);
    expect((await t.ask(buy(25))).st.status).toBe("granted");
    const two = await Promise.all([t.ask(buy(20)), t.ask(buy(20))]);
    expect(two.map((x) => x.st.status).sort()).not.toEqual(["granted", "granted"]);
    expect((await t.ask(buy(25))).status).toBe("pending");
    await t.clock.advance(86400);
    expect((await t.ask(buy(25))).st.status).toBe("granted");
  });

  it("stop counting a purchase that was never made", async () => {
    const t = await okayed();
    await t.svc.setRules([{ id: "s", effect: "allow", act: "spend.money", when: only("spent.today <= 30") }]);
    expect((await t.ask(buy(20))).st.status).toBe("granted");
    expect((await t.ask(buy(20))).status).toBe("pending");
    await t.clock.advance(1800);
    expect((await t.ask(buy(20))).st.status).toBe("granted");
  });

  it("carry the hours, so a permission from before closing time doesn't work after it", async () => {
    const t = await okayed();
    await t.svc.setRules([{ id: "d", effect: "allow", act: "site.deploy", when: only("hour < 12") }]);
    await t.clock.advance(3590);
    const d = await t.ask({ act: "site.deploy", res: ["site:example.com/staging"], why: "x" });
    await t.clock.advance(20);
    expect(await d.use()).toMatchObject({ ok: false, code: "condition_failed" });
  });

  it("hold for an okay said in chat, where checks were part of the rule", async () => {
    const t = await okayed({ facts: { "checks.pass": true } });
    await t.svc.setRules([]);
    await t.ask(merge);
    await t.svc.setRules([mergeRule("checks.pass")]);
    expect((await t.svc.chat("I approve merging #182")).draft?.when).toEqual(only("checks.pass"));
  });
});

describe("a check okayed asks", () => {
  it("answers as AuthZEN, signed as a Standard Webhook, and fills in one fact", async () => {
    const t = await okayed();
    const c = await t.svc.addCheck({ name: "On call", url: "https://checks.example.com/ok" });
    expect(c).toMatchObject({ id: "on_call", mode: "ask", secret: expect.stringMatching(/^whsec_/) });
    await t.svc.setRules([mergeRule("check.on_call")]);
    const a = await t.ask(merge);
    expect(a.st.status).toBe("granted");
    const { url, init } = t.calls[0]!;
    expect(url).toBe("https://checks.example.com/ok");
    expect(init).toMatchObject({ method: "POST", redirect: "manual" });
    expect(JSON.parse(String(init.body))).toMatchObject({ subject: { type: "agent", id: "agent:shopper" }, action: { name: "github.pr.merge" }, resource: { type: "github.pr", id: PR } });
    const h = new Headers(init.headers);
    expect(h.get("webhook-signature")).toBe((await signMessage(c.secret, h.get("webhook-id")!, Number(h.get("webhook-timestamp")), String(init.body)))["webhook-signature"]);
    // Asked again at use, and a caller can't answer for it.
    t.world.answer = () => Response.json({ decision: false });
    expect(await a.use({ "check.on_call": true })).toMatchObject({ ok: false, code: "condition_failed" });
  });

  it.each<[string, Answer]>([
    ["says no", () => Response.json({ decision: false })],
    ["fails", () => new Response("oops", { status: 500 })],
    ["can't be reached", () => Promise.reject(new Error("no"))],
    ["redirects", () => new Response(null, { status: 302, headers: { location: "http://169.254.169.254/" } })],
    ["answers with something else", () => Response.json({ decision: "true" })],
    ["isn't JSON", () => new Response("yes")],
    ["answers at length", () => new Response(`{"decision":true,"x":"${"a".repeat(5000)}"}`)],
  ])("asks you when it %s", async (_what, answer) => {
    const t = await okayed({ answer });
    await t.svc.addCheck({ name: "Gate", url: "https://checks.example.com/" });
    await t.svc.setRules([mergeRule("check.gate")]);
    expect((await t.ask(merge)).status).toBe("pending");
    // A block that depends on it stays in place unless the answer is a clear no.
    await t.svc.setRules([mergeRule("check.gate", { effect: "deny" }), { id: "ok", effect: "allow", act: "github.pr.merge" }]);
    expect((await t.ask(merge)).st.status).toBe(_what === "says no" ? "granted" : "denied");
  });

  it("gives up after three seconds", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const t = await okayed({ answer: () => new Promise(() => {}) });
      await t.svc.addCheck({ name: "Slow", url: "https://checks.example.com/" });
      const out = t.svc.testCheck("slow");
      await vi.advanceTimersByTimeAsync(3100);
      expect(await out).toEqual({ problem: "it took longer than 3 seconds" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("only lives at a public https address", () => {
    expect(addressProblem("https://checks.example.com/ok?x=1")).toBeNull();
    for (const u of ["http://example.com", "https://localhost/", "https://127.0.0.1/", "https://2130706433/", "https://0x7f.1/", "https://[::1]/", "https://db.internal/", "https://printer/", "https://a:b@example.com/", "https://localhost./", "file:///etc/passwd", "nope", 5]) {
      expect(addressProblem(u), String(u)).toEqual(expect.any(String));
    }
  });
});

describe("a check that sends its answers", () => {
  const send = async (t: Awaited<ReturnType<typeof okayed>>, secret: string, body: unknown, o: { at?: number; id?: string } = {}) => {
    const text = JSON.stringify(body);
    const headers = await signMessage(secret, o.id ?? cryptoRandom.hex(8), o.at ?? t.clock.now(), text);
    return { res: await t.call("POST", "/checks/ci_idle/events", text, headers), text, headers };
  };

  it("holds until it expires, on its own or in a CloudEvent", async () => {
    const t = await okayed();
    const { secret } = await t.svc.addCheck({ name: "CI idle", mode: "push" });
    await t.svc.setRules([mergeRule("check.ci_idle")]);
    expect((await t.ask(merge)).status).toBe("pending");
    expect((await send(t, secret, { decision: true, ttl: 600 })).res.status).toBe(200);
    expect((await t.ask(merge)).st.status).toBe("granted");
    await t.clock.advance(601);
    expect((await t.ask(merge)).status).toBe("pending");
    expect((await send(t, secret, { specversion: "1.0", type: "ci.idle", source: "/ci", id: "1", data: { decision: true } })).res.status).toBe(200);
    expect((await t.ask(merge)).st.status).toBe("granted");
  });

  it("refuses a wrong signature, an old message, and one sent again", async () => {
    const t = await okayed();
    const { secret } = await t.svc.addCheck({ name: "CI idle", mode: "push" });
    expect((await send(t, `whsec_${btoa("x".repeat(32))}`, { decision: true })).res.status).toBe(401);
    expect((await send(t, secret, { decision: true }, { at: NOW - 400 })).res.status).toBe(401);
    const yes = await send(t, secret, { decision: true });
    expect(yes.res.status).toBe(200);
    expect((await t.call("POST", "/checks/ci_idle/events", yes.text.replace("true", "false"), yes.headers)).status).toBe(401);
    await t.clock.advance(5);
    expect((await send(t, secret, { decision: false })).res.status).toBe(200);
    expect((await t.call("POST", "/checks/ci_idle/events", yes.text, yes.headers)).status).toBe(409);
    expect(await t.svc.testCheck("ci_idle")).toEqual({ decision: false });
    expect((await send(t, secret, { decision: "yes" })).res.status).toBe(400);
  });
});

describe("who can touch checks", () => {
  it("only the person, and the secret is shown once", async () => {
    const t = await okayed();
    const body = JSON.stringify({ name: "Gate", url: "https://checks.example.com/" });
    expect((await t.call("POST", "/checks", body)).status).toBe(401);
    expect((await t.call("POST", "/checks", body, { authorization: `Bearer ${t.token}` })).status).toBe(404);
    expect((await t.call("POST", "/checks", body, { authorization: `Bearer ${t.owner}` })).status).toBe(201);
    expect(JSON.stringify(await t.svc.snapshot())).not.toContain("whsec_");
  });

  it("can't be named by a rule before it exists, or removed while a rule uses it", async () => {
    const t = await okayed();
    await expect(t.svc.setRules([mergeRule("check.gate")])).rejects.toThrow(/no check called gate/);
    await t.svc.addCheck({ name: "Gate", url: "https://checks.example.com/" });
    await t.svc.setRules([mergeRule("check.gate")]);
    await expect(t.svc.removeCheck("gate")).rejects.toThrow(/still uses/);
    await expect(t.svc.addCheck({ name: "gate", mode: "push" })).rejects.toThrow(/already/);
    await t.svc.setRules([]);
    await t.svc.removeCheck("gate");
    expect((await t.svc.snapshot()).checks).toEqual([]);
  });

  it("can't decide an organization's limit", async () => {
    const t = await okayed();
    await expect(t.svc.setCeiling("org", { name: "Org", default: "abstain", rules: [mergeRule("check.gate")] })).rejects.toThrow(/person's own check/);
  });
});
