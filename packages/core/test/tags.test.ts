import { bytesToHex, checkFacts, checkProof, fromB64, hexToBytes, newChallenge, type NostrEvent } from "@okayed/grant";
import { tapIn } from "@okayed/tap";
import { PretendCard } from "@okayed/tap/pretend";
import { expect, it } from "vitest";
import { cryptoRandom, handleApi, HeuristicDrafter, InlineLifecycle, KeySigner, ManualClock, MemoryStore, OkayedService, settle } from "../src/index.ts";

const page = "https://okayed.example.com/card";

async function okayed() {
  const clock = new ManualClock(1_761_735_600);
  const lifecycle = new InlineLifecycle(clock);
  const svc = new OkayedService({ userId: "u1", store: new MemoryStore(), clock, signer: KeySigner.forUser("22".repeat(32), "u1"), drafter: new HeuristicDrafter(), lifecycle, random: cryptoRandom });
  lifecycle.target = svc;
  const owner = (await svc.claim())!;
  const { id: agent } = await svc.addAgent("Assistant");
  await svc.setRules([]);
  const { request, cardId } = await svc.submitRequest(agent, { act: "github.pr.merge", res: [`github:example/app/pull/182@${"3f".repeat(20)}`], why: "" });
  await svc.confirm(cardId!);
  await settle();
  const event = (await svc.requestStatus(agent, request.id))!.grant as NostrEvent;
  const call = async (method: string, path: string, body?: unknown, token?: string) => {
    const r = await handleApi(svc, new Request(`https://okayed.test${path}`, { method, headers: token ? { authorization: `Bearer ${token}` } : {}, ...(body ? { body: JSON.stringify(body) } : {}) }), path);
    return { status: r.status, body: (await r.json()) as Record<string, any> };
  };
  /** What a phone does: passes every command to the card, and the card's answer back. */
  const carry = async (card: PretendCard, at: string, first: { status: number; body: Record<string, any> }, token?: string) => {
    let r = first;
    while (r.body.send) r = await call("POST", `${at}/${r.body.talk}`, { heard: bytesToHex(card.send(hexToBytes(r.body.send))) }, token);
    return r;
  };
  const id = (JSON.parse(event.content) as { id: string }).id;
  const add = async (card: PretendCard, more = {}) => carry(card, "/tags", await call("POST", `/grants/${id}/tags`, { uid: bytesToHex(card.uid), page, name: "Badge", ...more }, String(owner)), String(owner));
  return { svc, clock, call, carry, add, id, owner: String(owner) };
}

it("sets up a card through a phone, and a tap then shows part of the permission", async () => {
  const { svc, clock, call, add, id } = await okayed();
  const card = new PretendCard();
  expect((await add(card)).body.tag).toMatchObject({ name: "Badge", grant: id, count: 0 });
  const tap = tapIn(card.tap());
  const { body } = await call("POST", "/tap", { tap });
  expect(body.live).toBe(false);
  const facts = checkFacts(fromB64(body.proof), { now: clock.now(), trusted: [svc.issuer] });
  expect(facts).toMatchObject({ ok: true, id, shown: { act: "github.pr.merge", risk: expect.any(String) }, hidden: 4, now: { good: true } });
  // The same link again, as a copied sticker would give.
  expect(await call("POST", "/tap", { tap })).toMatchObject({ status: 409 });
  await svc.revoke(id);
  const after = await call("POST", "/tap", { tap: tapIn(card.tap()) });
  expect(checkFacts(fromB64(after.body.proof), { now: clock.now(), trusted: [svc.issuer] })).toMatchObject({ ok: true, now: { good: false, reason: "revoked" } });
});

it("takes a link read earlier until the card is next checked, and only then not", async () => {
  const { svc, call, carry, add } = await okayed();
  const card = new PretendCard();
  await add(card);
  const [early, later, last] = [tapIn(card.tap()), tapIn(card.tap()), tapIn(card.tap())];
  // Read in someone's pocket and used from afar: the link alone can't tell.
  expect(await call("POST", "/tap", { tap: early })).toMatchObject({ status: 200 });
  // Asked to answer, there's no card there to do it.
  expect(await carry(new PretendCard(card.uid), "/tap", await call("POST", "/tap", { tap: later, live: true }))).toMatchObject({ status: 403 });
  expect(await carry(card, "/tap", await call("POST", "/tap", { tap: last, live: true }))).toMatchObject({ status: 200, body: { live: true } });
  expect(await call("POST", "/tap", { tap: later })).toMatchObject({ status: 409 });
  expect((await svc.snapshot()).audit.filter((a) => a.type === "tap")).toHaveLength(3);
});

it("says when the card was read without asking okayed", async () => {
  const { svc, call, add } = await okayed();
  const card = new PretendCard();
  await add(card);
  card.tap();
  card.tap();
  await call("POST", "/tap", { tap: tapIn(card.tap()) });
  expect((await svc.snapshot()).audit.find((a) => a.type === "tap")!.text).toMatch(/read 2 more times/);
});

it("shows the whole permission and answers a reader's code, when its owner chose that", async () => {
  const { svc, clock, call, add } = await okayed();
  const card = new PretendCard();
  await add(card, { show: "all" });
  const challenge = newChallenge("Front desk");
  const { body } = await call("POST", "/tap", { tap: tapIn(card.tap()), challenge });
  const o = { now: clock.now(), trusted: [svc.issuer] };
  expect(checkProof(fromB64(body.proof), { ...o, challenge })).toMatchObject({ ok: true, kind: "answer", found: true, known: true, now: { good: true } });
  expect(checkProof(fromB64(body.proof), { ...o, challenge: newChallenge("Front desk") })).toMatchObject({ ok: false });
});

it("gives a stranger nothing, and a removed card nothing until it's added again", async () => {
  const { call, add, owner, id } = await okayed();
  const card = new PretendCard();
  expect(await call("POST", "/tap", { tap: "ab".repeat(24) })).toMatchObject({ status: 404 });
  await add(card);
  const uid = bytesToHex(card.uid);
  expect(await call("POST", "/tap", { tap: "ab".repeat(24) })).toMatchObject({ status: 404 });
  expect(await call("GET", "/tags")).toMatchObject({ status: 401 });
  expect(await call("POST", `/grants/${id}/tags`, { uid, page })).toMatchObject({ status: 401 });
  const used = tapIn(card.tap());
  await call("POST", "/tap", { tap: used });
  await call("DELETE", `/tags/${uid}`, undefined, owner);
  expect(await call("POST", "/tap", { tap: tapIn(card.tap()) })).toMatchObject({ status: 404 });
  expect(await add(card)).toMatchObject({ body: { tag: { count: 1 } } });
  expect(await call("POST", "/tap", { tap: used })).toMatchObject({ status: 409 });
  expect(await call("POST", "/tap", { tap: tapIn(card.tap()) })).toMatchObject({ status: 200 });
});

it("keeps a reader out of a card's setting up", async () => {
  const { call, id, owner } = await okayed();
  const card = new PretendCard();
  const { body } = await call("POST", `/grants/${id}/tags`, { uid: bytesToHex(card.uid), page }, owner);
  expect(await call("POST", `/tap/${body.talk}`, { heard: "9000" })).toMatchObject({ status: 404 });
});
