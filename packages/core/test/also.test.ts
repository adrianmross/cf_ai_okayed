import "@okayed/grant/pq";
import { alsoSign, attestBinding, checkAlso, checkProof, grantProof, holderOf, openKeys, signedOf, toB64, type EventWithAlso } from "@okayed/grant";
import { describe, expect, it } from "vitest";
import { HeuristicDrafter, InlineLifecycle, KeySigner, ManualClock, MemoryStore, OkayedService, cryptoRandom, handleApi, settle, suitesIn } from "../src/index.ts";

const NOW = 1_761_735_600;
const PR = "github:adrianmross/okayed/pull/182@3f9a1c2e4b5d6f708192a3b4c5d6e7f801234567";

async function setup(also: string[]) {
  const clock = new ManualClock(NOW);
  const lifecycle = new InlineLifecycle(clock);
  const signer = KeySigner.forUser("22".repeat(32), "u1", also);
  const svc = new OkayedService({ userId: "u1", store: new MemoryStore(), clock, signer, drafter: new HeuristicDrafter(), lifecycle, random: cryptoRandom });
  lifecycle.target = svc;
  await svc.claim();
  await svc.setRules([]);
  const agent = (await svc.addAgent("Assistant")).id;
  const { request, cardId } = await svc.submitRequest(agent, { act: "github.pr.merge", res: [PR], why: "green" });
  await svc.confirm(cardId!);
  await settle();
  const grant = (await svc.snapshot()).grants.find((g) => g.grant.from.request === request.id)!.event as EventWithAlso;
  return { svc, signer, agent, grant };
}

describe("an issuer with other keys", () => {
  it("signs a grant with each, and publishes a record that every key signed", async () => {
    const { svc, signer, agent, grant } = await setup(["p256", "ml-dsa-44"]);
    expect(grant.also?.map((a) => a.alg)).toEqual(["p256", "ml-dsa-44"]);

    const res = await handleApi(svc, new Request("https://okayed.test/api/issuer"), "/issuer");
    const { issuer, keys } = (await res.json()) as { issuer: string; keys: Parameters<typeof openKeys>[0] };
    const record = await openKeys(keys, { now: NOW });
    expect(record).toMatchObject({ ok: true, iss: issuer, keys: signer.keys });
    // A reader that fetched the record needs every key from then on.
    if (record.ok) expect(checkAlso(signedOf(grant), { keys: record.keys, need: "all" })).toMatchObject({ ok: true, algs: ["bip340", "p256", "ml-dsa-44"] });

    // The same event still packs into a seal and is used as before.
    expect(checkProof(grantProof(signedOf(grant).event), { now: NOW, trusted: [issuer] })).toMatchObject({ ok: true, known: true });
    expect(await svc.verify({ event: grant, aud: agent, act: "github.pr.merge", res: PR, consume: true })).toMatchObject({ ok: true, left: 0 });
  });

  it("refuses an event with a stranger's or a wrong signature beside it", async () => {
    const { svc, agent, grant } = await setup(["p256"]);
    const use = { aud: agent, act: "github.pr.merge", res: PR, consume: false };
    const { event } = signedOf(grant);
    const strangers = (await alsoSign(event, [holderOf("p256", new Uint8Array(32).fill(9))])).also;
    expect(await svc.verify({ ...use, event: { ...event, also: strangers } })).toMatchObject({ ok: false, code: "bad_event" });
    expect(await svc.verify({ ...use, event: { ...event, also: [{ ...grant.also![0]!, sig: strangers[0]!.sig }] } })).toMatchObject({ ok: false, code: "bad_event" });
    // With the extra signature taken off it's the grant okayed has always issued.
    expect(await svc.verify({ ...use, event })).toMatchObject({ ok: true });
  });

  it("puts what the hardware says beside a key, and lists the key without it when there is none", async () => {
    const recordWith = async (signer: KeySigner) => {
      const clock = new ManualClock(NOW);
      const svc = new OkayedService({ userId: "u1", store: new MemoryStore(), clock, signer, drafter: new HeuristicDrafter(), lifecycle: new InlineLifecycle(clock), random: cryptoRandom });
      // A stand-in for a document from hardware: the evidence is the bound field itself.
      return openKeys((await svc.keyRecord())!, { now: NOW, attesters: { test: (evidence) => ({ bound: evidence }) } });
    };
    const sk = new Uint8Array(32).fill(7);
    const holders = [holderOf("p256", new Uint8Array(32).fill(2))];
    const good = await recordWith(new KeySigner(sk, holders, async (iss, key) => ({ format: "test", evidence: toB64(attestBinding(iss, key)) })));
    expect(good).toMatchObject({ ok: true, keys: [{ alg: "p256", attested: { format: "test" } }] });
    const none = await recordWith(new KeySigner(sk, holders, async () => Promise.reject(new Error("no launcher"))));
    expect(none.ok && none.keys).toEqual([{ alg: "p256", key: toB64(holders[0]!.key) }]);
  });

  it("is as before with no other keys", async () => {
    const { svc, grant } = await setup([]);
    expect(grant.also).toBe(undefined);
    expect(await svc.keyRecord()).toBe(undefined);
    expect(await (await handleApi(svc, new Request("https://okayed.test/api/issuer"), "/issuer")).json()).not.toHaveProperty("keys");
  });

  it("reads the setting, and refuses a suite it doesn't have", () => {
    expect(suitesIn(" p256, ml-dsa-44 ")).toEqual(["p256", "ml-dsa-44"]);
    expect(suitesIn(undefined)).toEqual([]);
    expect(() => suitesIn("rsa")).toThrow(/rsa/);
    expect(() => suitesIn("bip340")).toThrow();
  });
});
