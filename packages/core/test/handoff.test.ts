import { checkHandoff, fetchHandoff, handoffOf, hexToBytes, type NostrEvent, type OtherKey } from "@okayed/grant";
import "@okayed/grant/pq";
import { expect, it } from "vitest";
import { cryptoRandom, handleApi, HeuristicDrafter, InlineLifecycle, KeySigner, ManualClock, MemoryStore, OkayedService, settle } from "../src/index.ts";

it("hands over the signatures of an issuer's other keys, on the grant and on what it says now", async () => {
  const clock = new ManualClock(1_761_735_600);
  const lifecycle = new InlineLifecycle(clock);
  const signer = KeySigner.forUser("22".repeat(32), "u1", ["p256", "falcon-512", "ml-dsa-44"]);
  const svc = new OkayedService({ userId: "u1", store: new MemoryStore(), clock, signer, drafter: new HeuristicDrafter(), lifecycle, random: cryptoRandom });
  lifecycle.target = svc;
  await svc.claim();
  const { id: agent } = await svc.addAgent("Assistant");
  await svc.setRules([]);
  const { request, cardId } = await svc.submitRequest(agent, { act: "github.pr.merge", res: [`github:example/app/pull/182@${"3f".repeat(20)}`], why: "" });
  await svc.confirm(cardId!);
  await settle();
  const event = (await svc.requestStatus(agent, request.id))!.grant as NostrEvent;
  const { hash } = await svc.handoff((JSON.parse(event.content) as { id: string }).id);
  const seal = handoffOf(hexToBytes(hash));
  expect(seal.length).toBe(33);
  const base = "https://okayed.test";
  const got = await fetchHandoff(seal, { allow: () => false, base, fetch: ((url: string) => handleApi(svc, new Request(url), url.slice(base.length))) as typeof fetch });
  const keys = signer.keys as OtherKey[];
  expect(checkHandoff(seal, got, { now: clock.now(), trusted: [svc.issuer], keys, need: "all" })).toMatchObject({ ok: true, known: true, now: { good: true }, also: { algs: ["bip340", "p256", "falcon-512", "ml-dsa-44"] } });
});
