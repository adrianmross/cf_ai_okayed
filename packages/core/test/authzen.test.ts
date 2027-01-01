import { describe, expect, it } from "vitest";
import type { Rule } from "@okayed/engine";
import { publicKeyOf } from "@okayed/grant";
import { authzenMetadata, authzenUser, HeuristicDrafter, InlineLifecycle, KeySigner, ManualClock, MemoryStore, OkayedService, cryptoRandom, handleApi, settle } from "../src/index.ts";

const NOW = 1_761_735_600;
const SITE = "site:example.com/production";
const deploys = (extra: Partial<Rule> = {}): Rule => ({ id: "d", effect: "allow", act: "site.deploy", ...extra });

async function okayed() {
  const clock = new ManualClock(NOW);
  const lifecycle = new InlineLifecycle(clock);
  const svc = new OkayedService({ userId: "u1", store: new MemoryStore(), clock, signer: KeySigner.forUser("22".repeat(32), "u1"), drafter: new HeuristicDrafter(), lifecycle, random: cryptoRandom });
  lifecycle.target = svc;
  const owner = (await svc.claim())!;
  const bot = await svc.addAgent("Bot");
  const other = await svc.addAgent("Other");
  await svc.setRules([]);
  const { token: gateway } = await svc.addGateway({ name: "Edge", agents: [bot.id] });
  const call = async (path: string, body?: unknown, o: { token?: string | null; headers?: Record<string, string>; raw?: string; method?: string } = {}) => {
    const token = o.token === undefined ? gateway : o.token;
    const headers = { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), ...o.headers };
    const text = o.raw ?? (body === undefined ? undefined : JSON.stringify(body));
    const method = o.method ?? (text === undefined ? "GET" : "POST");
    const res = await handleApi(svc, new Request(`https://ok.test/api/u/u1${path}`, { method, headers, ...(text !== undefined ? { body: text } : {}) }), path);
    const out = await res.text();
    let json: any;
    try { json = JSON.parse(out); } catch { json = undefined; }
    return { status: res.status, headers: res.headers, text: out, json };
  };
  const question = (o: { agent?: string; act?: string; res?: string; type?: string; context?: unknown } = {}) => ({
    subject: { type: "agent", id: o.agent ?? bot.id },
    action: { name: o.act ?? "site.deploy" },
    resource: { type: o.type ?? "site", id: o.res ?? SITE },
    ...(o.context !== undefined ? { context: o.context } : {}),
  });
  const evaluate = async (o: Parameters<typeof question>[0] = {}, opts: Parameters<typeof call>[2] = {}) => call("/access/v1/evaluation", question(o), opts);
  const openCards = async () => (await svc.snapshot()).cards.filter((c) => c.status === "open");
  return { svc, clock, owner, bot, other, gateway, call, question, evaluate, openCards };
}

describe("answering AuthZEN questions", () => {
  it("counts a use for an agent with a key, since the gateway is signed in", async () => {
    const t = await okayed();
    await t.svc.setAgentKey(t.bot.id, publicKeyOf(new Uint8Array(32).fill(5)));
    await t.svc.setRules([deploys()]);
    expect((await t.evaluate()).json).toEqual({ decision: true });
  });

  it("says yes when a rule allows it, and counts each yes toward the rule's limit", async () => {
    const t = await okayed();
    await t.svc.setRules([deploys({ budget: { uses: 2 } })]);
    const a = await t.evaluate();
    expect(a.status).toBe(200);
    expect(a.json).toEqual({ decision: true });
    expect((await t.evaluate()).json).toEqual({ decision: true });
    expect((await t.evaluate()).json.decision).toBe(false);
    const { grants } = await t.svc.snapshot();
    expect(grants.map((g) => g.status)).toEqual(["used", "used"]);
  });

  it("never gives more than the limit to questions asked at once", async () => {
    const t = await okayed();
    await t.svc.setRules([deploys({ budget: { uses: 2 } })]);
    const all = await Promise.all(Array.from({ length: 8 }, () => t.evaluate()));
    expect(all.filter((a) => a.json.decision === true)).toHaveLength(2);
  });

  it("says no with the reason when a rule blocks it, without offering to ask", async () => {
    const t = await okayed();
    await t.svc.setRules([deploys({ effect: "deny" })]);
    const { status, json } = await t.evaluate();
    expect(status).toBe(200);
    expect(json.decision).toBe(false);
    expect(json.context.reason).toBeTruthy();
    expect(json.context.access_request).toBeUndefined();
    expect(await t.openCards()).toHaveLength(0);
  });

  it("asks the person once, however often it's asked, then says yes exactly once after their okay", async () => {
    const t = await okayed();
    const first = await t.evaluate({ context: { why: "Release 12" } });
    expect(first.json).toMatchObject({ decision: false, context: { access_request: { endpoint: "https://ok.test/api/u/u1/access/v1/requests" } } });
    await Promise.all([t.evaluate(), t.evaluate()]);
    const cards = await t.openCards();
    expect(cards).toHaveLength(1);
    expect((await t.svc.request(first.json.context.evaluation_id))!.request.why).toBe("Release 12 Asked through Edge.");
    await t.svc.confirm(cards[0]!.id);
    await settle();
    expect((await t.evaluate()).json).toEqual({ decision: true });
    expect((await t.evaluate()).json.decision).toBe(false);
    expect(await t.openCards()).toHaveLength(1);
  });

  it("asks once when the first questions arrive together", async () => {
    const t = await okayed();
    const ids = (await Promise.all([t.evaluate(), t.evaluate(), t.evaluate()])).map((a) => a.json.context.evaluation_id);
    expect(new Set(ids).size).toBe(1);
    expect(await t.openCards()).toHaveLength(1);
  });

  it("doesn't nag after a no, until that request would have run out", async () => {
    const t = await okayed();
    await t.evaluate();
    await t.svc.deny((await t.openCards())[0]!.id);
    await settle();
    const again = await t.evaluate();
    expect(again.json.decision).toBe(false);
    expect(again.json.context.access_request).toBeUndefined();
    expect(await t.openCards()).toHaveLength(0);
    t.clock.advance(31 * 60);
    expect((await t.evaluate()).json.context.access_request).toBeDefined();
  });

  it("uses a permission the agent already holds, but not after it's taken back or runs out", async () => {
    const t = await okayed();
    const hold = async () => {
      const { cardId } = await t.svc.submitRequest(t.bot.id, { act: "site.deploy", res: [SITE], why: "x" });
      await t.svc.confirm(cardId!);
      await settle();
    };
    await hold();
    expect((await t.evaluate()).json.decision).toBe(true);
    await hold();
    await t.svc.stop();
    expect((await t.evaluate()).json.decision).toBe(false);
  });

  it("says no while everything is stopped, even where a rule allows", async () => {
    const t = await okayed();
    await t.svc.setRules([deploys()]);
    await t.svc.stop();
    expect((await t.evaluate()).json.decision).toBe(false);
  });
});

describe("the access request profile", () => {
  it("follows a request to its approval, then asks again with it", async () => {
    const t = await okayed();
    const { context } = (await t.evaluate()).json;
    const denial = { evaluation_id: context.evaluation_id, expires_at: context.access_request.expires_at };
    const sent = await t.call("/access/v1/requests", { ...t.question(), denial });
    expect(sent.status).toBe(202);
    expect(sent.json.task.status).toBe("pending");
    expect(sent.headers.get("retry-after")).toBe("5");
    const path = new URL(sent.json.task.status_endpoint).pathname.replace("/api/u/u1", "");
    await t.svc.confirm((await t.openCards())[0]!.id);
    await settle();
    const done = await t.call(path);
    expect(done.json).toMatchObject({ task: { status: "approved" }, result: { mode: "reevaluate" } });
    const { approval } = done.json.result;
    expect(new Date(approval.approved_until).getTime()).toBeGreaterThan(NOW * 1000);
    expect((await t.evaluate({ context: { approval } })).json).toEqual({ decision: true });
    // It's spent: the same approval doesn't work twice, and the caller is told it can ask afresh.
    expect((await t.evaluate({ context: { approval } })).json).toMatchObject({ decision: false, context: { next_action: "request", access_request: {} } });
  });

  it("reports a no and a request that ran out", async () => {
    const t = await okayed();
    const a = (await t.evaluate()).json.context.evaluation_id;
    await t.svc.deny((await t.openCards())[0]!.id);
    await settle();
    expect((await t.call(`/access/v1/requests/${a}`)).json).toMatchObject({ task: { status: "denied" } });
    const b = (await t.evaluate({ res: "site:example.com/staging" })).json.context.evaluation_id;
    t.clock.advance(31 * 60);
    expect((await t.call(`/access/v1/requests/${b}`)).json).toMatchObject({ task: { status: "expired" } });
  });

  it("refuses a refusal that's made up, for something else, or too old", async () => {
    const t = await okayed();
    const { evaluation_id } = (await t.evaluate()).json.context;
    const send = (denial: unknown, q = {}) => t.call("/access/v1/requests", { ...t.question(q), denial });
    for (const r of [await send(undefined), await send({ evaluation_id: "r_00" }), await send({ evaluation_id }, { res: "site:example.com/staging" })]) {
      expect(r.status).toBe(400);
      expect(r.json.code).toBe("invalid_denial_binding");
      expect(r.headers.get("content-type")).toBe("application/problem+json");
    }
    t.clock.advance(31 * 60);
    expect((await send({ evaluation_id })).status).toBe(410);
  });

  it("an approval for one thing is no use for another", async () => {
    const t = await okayed();
    await t.evaluate();
    await t.svc.confirm((await t.openCards())[0]!.id);
    await settle();
    const [g] = (await t.svc.snapshot()).grants;
    const r = await t.evaluate({ res: "site:other.com/production", context: { approval: { id: g!.grant.id } } });
    expect(r.json.decision).toBe(false);
    expect((await t.svc.snapshot()).grants[0]!.used).toBe(0);
  });
});

describe("who may ask", () => {
  it("needs a gateway's or an agent's token", async () => {
    const t = await okayed();
    for (const token of [null, "gtw_wrong", "gateway:edge", t.owner]) {
      const r = await t.evaluate({}, { token, headers: { "x-request-id": "abc" } });
      expect(r.status).toBe(401);
      expect(r.headers.get("www-authenticate")).toMatch(/^Bearer/);
      expect(r.headers.get("x-request-id")).toBe("abc");
    }
    expect(await t.openCards()).toHaveLength(0);
  });

  it("only for the agents it was given, with the same answer for one that doesn't exist", async () => {
    const t = await okayed();
    await t.svc.setRules([deploys()]);
    const other = await t.evaluate({ agent: t.other.id });
    const nobody = await t.evaluate({ agent: "agent:nobody" });
    expect([other.status, nobody.status]).toEqual([403, 403]);
    expect(other.text.replace(t.other.id, "")).toBe(nobody.text.replace("agent:nobody", ""));
    expect((await t.evaluate({}, { token: t.bot.token })).json).toEqual({ decision: true });
    expect((await t.evaluate({ agent: t.other.id }, { token: t.bot.token })).status).toBe(403);
  });

  it("can't follow another agent's request", async () => {
    const t = await okayed();
    const { request } = await t.svc.submitRequest(t.other.id, { act: "site.deploy", res: [SITE], why: "x" });
    expect((await t.call(`/access/v1/requests/${request.id}`)).status).toBe(404);
    expect((await t.call("/access/v1/requests", { ...t.question(), denial: { evaluation_id: request.id } })).status).toBe(400);
  });

  it("a gateway's token does nothing else", async () => {
    const t = await okayed();
    expect((await t.call("/requests", { act: "site.deploy", res: [SITE] })).status).toBe(401);
    expect((await t.call("/state")).status).toBe(401);
    expect((await t.call("/gateways", { name: "More", agents: [t.other.id] })).status).toBe(401);
    expect((await t.call("/gateways", { name: "More", agents: [t.bot.id] }, { token: t.bot.token })).status).toBe(404);
  });

  it("stops when the gateway or its agent is removed, and never passes to a new agent with the same name", async () => {
    const t = await okayed();
    await t.svc.removeAgent(t.bot.id);
    expect((await t.svc.addAgent("Bot")).id).toBe(`${t.bot.id}-2`);
    expect((await t.evaluate()).status).toBe(403);
    expect((await t.call("/gateways/edge", undefined, { token: t.owner, method: "DELETE" })).status).toBe(200);
    expect((await t.evaluate()).status).toBe(401);
  });

  it("is added by the person, for agents they have, and its token isn't kept in sight", async () => {
    const t = await okayed();
    const add = (b: unknown) => t.call("/gateways", b, { token: t.owner });
    expect((await add({ name: "X", agents: [] })).status).toBe(400);
    expect((await add({ name: "X", agents: ["agent:nobody"] })).status).toBe(400);
    expect((await add({ name: " ", agents: [t.bot.id] })).status).toBe(400);
    const made = await add({ name: "Edge", agents: [t.bot.id, t.bot.id] });
    expect(made.json).toMatchObject({ id: "edge-2", agents: [t.bot.id] });
    expect(JSON.stringify(await t.svc.snapshot())).not.toContain("tokenHash");
    expect(JSON.stringify(await t.svc.snapshot())).not.toContain(made.json.token);
  });
});

describe("questions okayed can't answer", () => {
  it("are a no, not a guess", async () => {
    const t = await okayed();
    await t.svc.setRules([deploys(), deploys({ id: "m", act: "spend.money" })]);
    for (const q of [{ act: "nope" }, { act: "toString" }, { act: "__proto__" }, { res: "site:*/production" }, { res: "site:example.com/**" }, { act: "spend.money" }, { type: "document" }]) {
      const r = await t.evaluate(q);
      expect([r.status, r.json.decision], JSON.stringify(q)).toEqual([200, false]);
    }
    const user = await t.call("/access/v1/evaluation", { ...t.question(), subject: { type: "user", id: t.bot.id } });
    expect(user.json.decision).toBe(false);
    expect((await t.svc.snapshot()).grants).toHaveLength(0);
  });

  it("are a 400 when something required is missing or malformed", async () => {
    const t = await okayed();
    const q = t.question();
    for (const b of [{}, [], null, { ...q, subject: undefined }, { ...q, action: "site.deploy" }, { ...q, resource: { type: "site" } }, { ...q, resource: { type: "site", id: 7 } }, { ...q, context: "x" }]) {
      expect((await t.call("/access/v1/evaluation", b)).status, JSON.stringify(b)).toBe(400);
    }
    expect((await t.call("/access/v1/evaluation", undefined, { raw: "{" })).status).toBe(400);
    expect((await t.call("/access/v1/evaluations", { evaluations: [q] })).status).toBe(404);
  });

  it("returns the caller's request id, and ignores fields it doesn't know", async () => {
    const t = await okayed();
    await t.svc.setRules([deploys()]);
    const r = await t.call("/access/v1/evaluation", { ...t.question({ context: { extra: 1 } }), more: true }, { headers: { "x-request-id": "bfe9" } });
    expect(r.json).toEqual({ decision: true });
    expect(r.headers.get("x-request-id")).toBe("bfe9");
    expect(r.headers.get("content-type")).toBe("application/json");
  });
});

it("describes itself at the well-known address", () => {
  const id = "ab".repeat(16);
  expect(authzenUser(`/.well-known/authzen-configuration/api/u/${id}`)).toBe(id);
  expect(authzenUser("/.well-known/authzen-configuration")).toBeNull();
  const base = `https://ok.test/api/u/${id}`;
  expect(authzenMetadata(base)).toMatchObject({ policy_decision_point: base, access_evaluation_endpoint: `${base}/access/v1/evaluation` });
});
