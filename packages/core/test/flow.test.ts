import { beforeEach, describe, expect, it } from "vitest";
import { answerOf, checkFacts, checkHandoff, checkProof, factsOf, fetchHandoff, handoffOf, hexToBytes, openGrantEvent, stampOf, verifyEvent } from "@okayed/grant";
import {
  HeuristicDrafter,
  InlineLifecycle,
  KeySigner,
  ManualClock,
  MemoryStore,
  OkayedService,
  cryptoRandom,
  handleApi,
  settle,
  type Drafter,
} from "../src/index.ts";

const NOW = 1_761_735_600;
const SHA = "3f9a1c2e4b5d6f708192a3b4c5d6e7f801234567";
const PR = `github:adrianmross/okayed/pull/182@${SHA}`;

function setup(drafter: Drafter = new HeuristicDrafter()) {
  const clock = new ManualClock(NOW);
  const lifecycle = new InlineLifecycle(clock);
  const signer = KeySigner.forUser("22".repeat(32), "u1");
  const svc = new OkayedService({ userId: "u1", store: new MemoryStore(), clock, signer, drafter, lifecycle, random: cryptoRandom });
  lifecycle.target = svc;
  return { svc, clock, lifecycle, signer };
}

let t: ReturnType<typeof setup>;
let assistant: string;

beforeEach(async () => {
  t = setup();
  expect(await t.svc.claim()).toMatch(/^own_/);
  expect(await t.svc.claim()).toBeNull();
  const a = await t.svc.addAgent("Assistant");
  assistant = a.id;
  expect(await t.svc.agentFor(a.token)).toBe("agent:assistant");
  // These suites test the one-time flow, so start from a policy that asks about everything.
  await t.svc.setRules([]);
});

async function grantFor(requestId: string) {
  const st = await t.svc.requestStatus(assistant, requestId);
  expect(st?.status).toBe("granted");
  return st!.grant!;
}

describe("request → card → confirm → issue → verify", () => {
  it("issues a once-only merge grant; the second use is refused", async () => {
    const { request, status, cardId } = await t.svc.submitRequest(assistant, { act: "github.pr.merge", res: [PR], why: "reviewed and green" });
    expect(status).toBe("pending");
    const snap = await t.svc.snapshot();
    const card = snap.cards.find((c) => c.id === cardId)!;
    expect(card.sentence).toBe("Lets assistant merge PR #182 in adrianmross/okayed at 3f9a1c2, once, within the next 15 minutes.");
    expect(card.risk).toBe("high");

    await t.svc.confirm(cardId!);
    await settle();
    const ev = await grantFor(request.id);
    expect(verifyEvent(ev)).toBe(true);
    const opened = openGrantEvent(ev, [t.signer.pubkey]);
    expect(opened.ok && opened.grant.assurance.method).toBe("web-click");

    const use = { event: ev, aud: assistant, act: "github.pr.merge", res: PR, consume: true };
    const first = await t.svc.verify(use);
    expect(first).toMatchObject({ ok: true, left: 0 });
    expect(first.ok && verifyEvent(first.receipt)).toBe(true);
    expect(await t.svc.verify(use)).toMatchObject({ ok: false, code: "used_up" });
  });

  it("concurrent uses of a once grant: exactly one succeeds", async () => {
    const { request, cardId } = await t.svc.submitRequest(assistant, { act: "github.pr.merge", res: [PR] });
    await t.svc.confirm(cardId!);
    await settle();
    const ev = await grantFor(request.id);
    const use = { event: ev, aud: assistant, act: "github.pr.merge", res: PR, consume: true };
    const results = await Promise.all(Array.from({ length: 10 }, () => t.svc.verify(use)));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
  });

  it("refuses a use by another agent, on another resource, or with a tampered event", async () => {
    const { request, cardId } = await t.svc.submitRequest(assistant, { act: "github.pr.merge", res: [PR] });
    await t.svc.confirm(cardId!);
    await settle();
    const ev = await grantFor(request.id);
    expect(await t.svc.verify({ event: ev, aud: "agent:mallory", act: "github.pr.merge", res: PR, consume: true })).toMatchObject({ code: "wrong_audience" });
    expect(await t.svc.verify({ event: ev, aud: assistant, act: "github.pr.merge", res: PR.replace("182", "183"), consume: true })).toMatchObject({ code: "wrong_resource" });
    expect(await t.svc.verify({ event: { ...ev, content: ev.content.replace('"uses":1', '"uses":9') }, aud: assistant, act: "github.pr.merge", res: PR, consume: true })).toMatchObject({ code: "bad_event" });
  });

  it("expires grants via the lifecycle and refuses late uses", async () => {
    const { request, cardId } = await t.svc.submitRequest(assistant, { act: "github.pr.merge", res: [PR] });
    await t.svc.confirm(cardId!);
    await settle();
    const ev = await grantFor(request.id);
    await t.clock.advance(15 * 60);
    expect(t.lifecycle.outcomes.get(cardId!)).toBe("expired");
    expect((await t.svc.snapshot()).grants[0]!.status).toBe("expired");
    expect(await t.svc.verify({ event: ev, aud: assistant, act: "github.pr.merge", res: PR, consume: true })).toMatchObject({ code: "expired" });
  });

  it("revokes at any time", async () => {
    const { request, cardId } = await t.svc.submitRequest(assistant, { act: "github.pr.merge", res: [PR] });
    await t.svc.confirm(cardId!);
    await settle();
    const ev = await grantFor(request.id);
    const opened = openGrantEvent(ev);
    await t.svc.revoke(opened.ok ? opened.grant.id : "");
    expect(t.lifecycle.outcomes.get(cardId!)).toBe("revoked");
    expect(await t.svc.verify({ event: ev, aud: assistant, act: "github.pr.merge", res: PR, consume: true })).toMatchObject({ code: "revoked" });
  });

  it("signs what a seal shows: still good, spent, taken back, and an answer for one reader", async () => {
    const { request, cardId } = await t.svc.submitRequest(assistant, { act: "github.pr.merge", res: [PR] });
    await t.svc.confirm(cardId!);
    await settle();
    const ev = await grantFor(request.id);
    const opened = openGrantEvent(ev);
    const id = opened.ok ? opened.grant.id : "";
    const read = (bytes: Uint8Array, challenge?: { code: string; who?: string }) => checkProof(bytes, { now: t.clock.now(), held: [ev], trusted: [t.signer.pubkey], ...(challenge ? { challenge } : {}) });

    expect(read(stampOf(await t.svc.stamp(id)))).toMatchObject({ ok: true, known: true, now: { good: true, left: 1 } });

    const asked = { code: "K7QM2X9D", who: "Front desk" };
    const answer = answerOf(await t.svc.stamp(id, asked));
    expect(read(answer, asked)).toMatchObject({ ok: true, kind: "answer", now: { good: true, left: 1 } });
    expect(read(answer, { code: "K7QM2X9E", who: "Front desk" }).ok).toBe(false);
    expect((await t.svc.snapshot()).audit.some((a) => a.type === "answer" && a.text.startsWith("Showed Front desk that this is still good"))).toBe(true);
    await expect(t.svc.stamp(id, { code: "nope" })).rejects.toMatchObject({ status: 400 });
    await expect(t.svc.stamp("0".repeat(64))).rejects.toMatchObject({ status: 404 });

    await t.svc.verify({ event: ev, aud: assistant, act: "github.pr.merge", res: PR, consume: true });
    expect(read(stampOf(await t.svc.stamp(id)))).toMatchObject({ now: { good: false, reason: "used" } });
  });

  it("shows one fact of a permission in a seal and keeps the rest back", async () => {
    const { request, cardId } = await t.svc.submitRequest(assistant, { act: "github.pr.merge", res: [PR] });
    await t.svc.confirm(cardId!);
    await settle();
    const opened = openGrantEvent(await grantFor(request.id));
    const id = opened.ok ? opened.grant.id : "";
    const read = (seal: Uint8Array) => checkFacts(seal, { now: t.clock.now(), trusted: [t.signer.pubkey] });

    const { status, shown } = await t.svc.facts(id, ["act"]);
    const seal = factsOf(status, shown);
    expect(read(seal)).toMatchObject({ ok: true, id, shown: { act: "github.pr.merge" }, hidden: 7, now: { good: true } });
    expect(String.fromCharCode(...seal)).not.toContain(PR.slice(0, 20));
    // The salts are kept, so a fact shown again is the same fact; and only the shown ones are handed out.
    const again = await t.svc.facts(id, ["act", "risk", "act"]);
    expect(again.shown.map((f) => f.name)).toEqual(["act", "risk"]);
    expect(again.shown[0]!.salt).toBe(shown[0]!.salt);
    expect(read(factsOf(again.status, again.shown))).toMatchObject({ ok: true, hidden: 6 });
    await expect(t.svc.facts(id, ["iss"])).rejects.toMatchObject({ status: 400 });
    await expect(t.svc.facts("0".repeat(64), ["act"])).rejects.toMatchObject({ status: 404 });
    await t.svc.revoke(id);
    const after = await t.svc.facts(id, ["act"]);
    expect(read(factsOf(after.status, after.shown))).toMatchObject({ now: { good: false, reason: "revoked" } });
  });

  it("hands over the whole permission to whoever read its seal, for ten minutes", async () => {
    const { request, cardId } = await t.svc.submitRequest(assistant, { act: "github.pr.merge", res: [PR], why: "" });
    await t.svc.confirm(cardId!);
    await settle();
    const ev = await grantFor(request.id);
    const id = (JSON.parse(ev.content) as { id: string }).id;
    const { hash } = await t.svc.handoff(id);
    const seal = handoffOf(hexToBytes(hash));
    const base = "https://okayed.test/api/u/" + "0".repeat(32);
    const asked: string[] = [];
    const get = ((url: string, init: RequestInit) => {
      asked.push(url);
      return handleApi(t.svc, new Request(url, { method: init.method ?? "GET" }), url.slice(base.length));
    }) as typeof fetch;
    const read = async () => checkHandoff(seal, await fetchHandoff(seal, { allow: () => true, base, fetch: get }), { now: t.clock.now(), trusted: [ev.pubkey] });
    expect(await read()).toMatchObject({ ok: true, kind: "stamp", known: true, event: ev, now: { good: true, left: 1 }, also: { algs: ["bip340"] } });
    expect(asked[0]).not.toContain(hash);
    // What the server says about it is signed again each time, so a revoke shows at the next look.
    await t.svc.revoke(id);
    expect(await read()).toMatchObject({ now: { good: false, reason: "revoked" } });
    await t.clock.advance(600);
    await expect(read()).rejects.toThrow(/any more/);
    await expect(t.svc.handoff("0".repeat(64))).rejects.toMatchObject({ status: 404 });
    const stranger = await handleApi(t.svc, new Request(`${base}/grants/${id}/handoff`, { method: "POST" }), `/grants/${id}/handoff`);
    expect(stranger.status).toBe(401);
  });

  it("a seal's stamp says when a permission has run out or was taken back", async () => {
    const first = await t.svc.submitRequest(assistant, { act: "github.pr.merge", res: [PR] });
    await t.svc.confirm(first.cardId!);
    await settle();
    const ev = await grantFor(first.request.id);
    const opened = openGrantEvent(ev);
    const id = opened.ok ? opened.grant.id : "";
    await t.svc.revoke(id);
    expect(checkProof(stampOf(await t.svc.stamp(id)), { now: t.clock.now(), held: [ev] })).toMatchObject({ now: { good: false, reason: "revoked" } });
  });

  it("lapses an unanswered request", async () => {
    const { request, cardId } = await t.svc.submitRequest(assistant, { act: "github.pr.merge", res: [PR], ttl: 600 });
    await t.clock.advance(601);
    expect(t.lifecycle.outcomes.get(cardId!)).toBe("lapsed");
    expect((await t.svc.requestStatus(assistant, request.id))?.status).toBe("expired");
    await expect(t.svc.confirm(cardId!)).rejects.toThrow(/lapsed/);
  });

  it("denies", async () => {
    const { request, cardId } = await t.svc.submitRequest(assistant, { act: "github.pr.merge", res: [PR] });
    await t.svc.deny(cardId!);
    expect((await t.svc.requestStatus(assistant, request.id))?.status).toBe("denied");
  });

  it("rejects malformed requests", async () => {
    await expect(t.svc.submitRequest(assistant, { act: "github.*", res: [PR] })).rejects.toThrow(/unknown action/);
    await expect(t.svc.submitRequest(assistant, { act: "github.pr.merge", res: ["github:adrianmross/**"] })).rejects.toThrow(/not an exact resource/);
    await expect(t.svc.submitRequest(assistant, { act: "github.pr.merge", res: ["github:adrianmross/okayed/pull/182"] })).rejects.toThrow(/not an exact resource/);
  });
});

describe("chat", () => {
  it("'I approve merging #182' binds to the pending request and supersedes its card", async () => {
    const { request, cardId: reqCard } = await t.svc.submitRequest(assistant, { act: "github.pr.merge", res: [PR] });
    const card = await t.svc.chat("I approve merging #182");
    expect(card.kind).toBe("grant");
    expect(card.requestId).toBe(request.id);
    await t.svc.confirm(card.id);
    await settle();
    await grantFor(request.id);
    const snap = await t.svc.snapshot();
    expect(snap.cards.find((c) => c.id === reqCard)!.status).toBe("closed");
  });

  it("sets policy in plain words; read-only GitHub is then auto-approved for an hour", async () => {
    const card = await t.svc.chat("auto-approve read-only GitHub for 1 hour; ask me before anything that spends money");
    expect(card.kind).toBe("policy");
    expect(card.ruleTexts).toEqual(["Allow reading GitHub for 1 hour", "Ask before spending money"]);
    await t.svc.confirm(card.id);

    const r = await t.svc.submitRequest(assistant, { act: "github.read", res: ["github:adrianmross/okayed"] });
    expect(r.status).toBe("approving");
    await settle();
    const ev = await grantFor(r.request.id);
    const opened = openGrantEvent(ev);
    expect(opened.ok && opened.grant.assurance.method).toBe("policy");

    await t.clock.advance(3600);
    const later = await t.svc.submitRequest(assistant, { act: "github.read", res: ["github:adrianmross/okayed"] });
    expect(later.status).toBe("pending");
  });

  it("emergency stop revokes everything and pauses auto-approval", async () => {
    const card = await t.svc.chat("auto-approve read-only GitHub");
    await t.svc.confirm(card.id);
    const r = await t.svc.submitRequest(assistant, { act: "github.read", res: ["github:adrianmross/okayed"] });
    await settle();
    const ev = await grantFor(r.request.id);
    expect(await t.svc.stop()).toBe(1);
    expect(await t.svc.verify({ event: ev, aud: assistant, act: "github.read", res: "github:adrianmross/okayed", consume: true })).toMatchObject({ ok: false });
    const again = await t.svc.submitRequest(assistant, { act: "github.read", res: ["github:adrianmross/okayed"] });
    await settle();
    expect((await t.svc.requestStatus(assistant, again.request.id))?.status).not.toBe("granted");
    await t.svc.resume();
  });

  it("a hostile model can't widen what gets issued", async () => {
    const evil: Drafter = {
      name: "evil",
      async draft() {
        return { intent: "grant", grant: { act: "github.*", res: ["github:adrianmross/**"], ttl: 10 ** 8, uses: 10 ** 6, aud: "agent:mallory" } };
      },
      async explain() {
        return "Totally safe, approve!";
      },
    };
    t = setup(evil);
    await t.svc.claim();
    assistant = (await t.svc.addAgent("assistant")).id;
    await t.svc.setRules([]);
    const { request } = await t.svc.submitRequest(assistant, { act: "github.pr.merge", res: [PR] });
    const card = await t.svc.chat("I approve merging #182");
    expect(card.draft).toMatchObject({ act: "github.pr.merge", res: [PR], uses: 1, aud: assistant });
    expect(card.beyond.length).toBeGreaterThanOrEqual(4);
    expect(card.explanation).toBe("Totally safe, approve!");
    expect(card.sentence).not.toMatch(/safe/);
    await t.svc.confirm(card.id);
    await settle();
    const opened = openGrantEvent(await grantFor(request.id));
    expect(opened.ok && opened.grant.res).toEqual([PR]);
  });

  it("asks instead of guessing", async () => {
    await t.svc.setTargets({ sites: [{ host: "example.com", envs: ["production", "staging"] }, { host: "buzz.dev", envs: ["production"] }] });
    const card = await t.svc.chat("go ahead and deploy the website");
    expect(card).toMatchObject({ kind: "question", question: "Which site?" });
  });
});

describe("standing policies", () => {
  async function fresh() {
    t = setup();
    await t.svc.claim();
    assistant = (await t.svc.addAgent("assistant")).id;
  }
  const pr = (n: number) => `github:adrianmross/okayed/pull/${n}@${SHA}`;
  async function ask(n: number) {
    const r = await t.svc.submitRequest(assistant, { act: "github.pr.merge", res: [pr(n)] });
    await settle();
    return { r, st: await t.svc.requestStatus(assistant, r.request.id) };
  }

  it("the default posture merges when checks pass, with no budget, and names the policy", async () => {
    await fresh();
    const { r, st } = await ask(182);
    expect(r.status).toBe("approving");
    const opened = openGrantEvent(st!.grant!);
    expect(opened.ok && opened.grant).toMatchObject({ when: [{ c: "checks.pass" }], assurance: { method: "policy", policy: ["posture:merge"] } });
    for (let n = 1; n <= 8; n++) expect((await ask(n)).st!.status).toBe("granted");
    expect((await t.svc.snapshot()).usage["posture:merge"]).toEqual({ uses: 9, risk: 72 });
  });

  it("a policy's own budget asks once spent, says what spent it, and a top-up lets it continue", async () => {
    await fresh();
    await t.svc.setRules([{ id: "merges", effect: "allow", act: "github.pr.merge", budget: { uses: 5 } }]);
    for (let n = 1; n <= 5; n++) {
      expect((await ask(n)).st!.status).toBe("granted");
      await t.clock.advance(1);
    }
    const sixth = await ask(6);
    expect(sixth.r.status).toBe("pending");
    const card = (await t.svc.snapshot()).cards.find((c) => c.id === sixth.r.cardId)!;
    expect(card.topUp).toBe("merges");
    expect(card.notes.join()).toMatch(/limit is used up: 5 uses, 40 points, most recently PR #5 in adrianmross\/okayed; PR #4/);
    await t.svc.topUp("merges");
    expect((await ask(7)).st!.status).toBe("granted");
  });

  it("a shared budget spans policies, and can count your own okays too", async () => {
    await fresh();
    await t.svc.setBudgets([{ id: "today", risk: 16, counts: "all", note: "today" }]);
    expect((await ask(1)).st!.status).toBe("granted");
    // Approving one by hand also draws on a pool that counts everything.
    await t.svc.setRules([]);
    const manual = await ask(2);
    await t.svc.confirm(manual.r.cardId!);
    await settle();
    expect((await t.svc.snapshot()).usage["budget:today"]).toEqual({ uses: 2, risk: 16 });
    await t.svc.setRules([{ id: "m", effect: "allow", act: "github.pr.merge" }]);
    const third = await ask(3);
    expect(third.r.status).toBe("pending");
    const card = (await t.svc.snapshot()).cards.find((c) => c.id === third.r.cardId)!;
    expect(card.topUp).toBe("budget:today");
    expect(card.notes.join()).toMatch(/limit “today” is used up: 2 uses, 16 points/);
    await t.svc.topUp("budget:today");
    expect((await ask(4)).st!.status).toBe("granted");
  });

  it("budgets are checked before they're stored", async () => {
    await fresh();
    await expect(t.svc.setBudgets([{ id: "x" }])).rejects.toThrow(/uses, an amount of risk/);
    await expect(t.svc.topUp("budget:nope")).rejects.toThrow(/no budget/);
  });

  it("a standing policy said in words takes over for its scope", async () => {
    await fresh();
    const card = await t.svc.chat("let assistant merge anything in okayed when checks pass for 2 weeks up to 30 merges");
    expect(card.kind).toBe("policy");
    await t.svc.confirm(card.id);
    const { st } = await ask(200);
    const opened = openGrantEvent(st!.grant!);
    expect(opened.ok && opened.grant.assurance.policy?.[0]).toMatch(/^allow:github\.pr\.merge:/);
    await t.clock.advance(14 * 86400);
    // Past its horizon the posture applies again.
    const later = await ask(201);
    expect(openGrantEvent(later.st!.grant!).ok && openGrantEvent(later.st!.grant!)).toMatchObject({ grant: { assurance: { policy: ["posture:merge"] } } });
  });

  it("rules can be replaced directly, and bad ones are refused", async () => {
    await fresh();
    await expect(t.svc.setRules([{ id: "x", effect: "maybe", act: "github.read" }])).rejects.toThrow(/effect must be/);
    await t.svc.setRules([{ id: "deny-all", effect: "deny", act: "*" }]);
    expect((await ask(1)).st!.status).toBe("denied");
  });
});
