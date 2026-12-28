import { beforeEach, describe, expect, it } from "vitest";
import { checkApproval, httpAuth } from "@okayed/approver";
import { alsoSign, checkAlso, holderOf, openGrantEvent, publicKeyOf, sha256Hex, signEvent, toB64, verifyEvent, type KeyHolder, type Signed } from "@okayed/grant";
import {
  HeuristicDrafter,
  InlineLifecycle,
  KeySigner,
  ManualClock,
  MemoryStore,
  OkayedService,
  answerTemplate,
  cryptoRandom,
  settle,
  type Notifier,
  type PairedApprover,
  type PushedApproval,
} from "../src/index.ts";

const NOW = 1_761_735_600;
const PR = `github:adrianmross/okayed/pull/182@${"3f9a1c2e4b5d6f708192a3b4c5d6e7f801234567"}`;
const INBOX = "https://okayed.example/api/u/u1/approvers/inbox";
const PHONE = new Uint8Array(32).fill(7);
const STRANGER = new Uint8Array(32).fill(9);

let t: { svc: OkayedService; clock: ManualClock; woken: PairedApprover[] };
let agent: string;

beforeEach(async () => {
  const clock = new ManualClock(NOW);
  const lifecycle = new InlineLifecycle(clock);
  const woken: PairedApprover[] = [];
  const notifier: Notifier = { name: "test", notify: async (a) => void woken.push(a) };
  const svc = new OkayedService({ userId: "u1", store: new MemoryStore(), clock, signer: KeySigner.forUser("22".repeat(32), "u1"), drafter: new HeuristicDrafter(), lifecycle, random: cryptoRandom, notifier });
  lifecycle.target = svc;
  t = { svc, clock, woken };
  await svc.claim();
  agent = (await svc.addAgent("Assistant")).id;
  await svc.setRules([]);
  await svc.pairApprover(publicKeyOf(PHONE), "Phone");
});

/** A NIP-98 signed GET, as an approver app sends it. */
function signedGet(key: Uint8Array, url = INBOX, at = NOW) {
  const e = signEvent({ kind: 27235, created_at: at, tags: [["u", url], ["method", "GET"]], content: "" }, key);
  return `Nostr ${btoa(JSON.stringify(e))}`;
}

async function pending() {
  const r = await t.svc.submitRequest(agent, { act: "github.pr.merge", res: [PR], why: "reviewed and green" });
  const [item] = await t.svc.inbox(signedGet(PHONE), INBOX);
  return { r, item: item! };
}

function answer(item: PushedApproval, verdict: "allow" | "deny", key = PHONE) {
  return signEvent(answerTemplate({ v: 0, binding: item.binding, verdict }, NOW), key);
}

describe("approver apps: approvals pushed to another device", () => {
  it("puts a waiting request in the paired app's inbox and wakes it", async () => {
    const { r, item } = await pending();
    expect(t.woken.map((a) => a.name)).toEqual(["Phone"]);
    expect(item).toMatchObject({ card: r.cardId, act: "github.pr.merge", res: [PR], risk: "high" });
    expect(item.sentence).toMatch(/^Lets assistant merge PR #182/);
  });

  it("sends the whole draft, which the app words the same way okayed does", async () => {
    const { r, item } = await pending();
    const check = checkApproval(item, NOW);
    if (!check.ok) throw new Error(check.reason);
    expect(check).toMatchObject({ card: r.cardId, sentence: item.sentence, why: "reviewed and green", also: [], risk: "high" });
    expect(check.okayedSays).toBeUndefined();
    expect(check.what.kind).toBe("grant");
  });

  it("sends new rules whole too, and adds them once the app allows it", async () => {
    await t.svc.chat("always allow merges in adrianmross/okayed when checks pass for 2 weeks");
    const [item] = await t.svc.inbox(signedGet(PHONE), INBOX);
    const check = checkApproval(item, NOW);
    if (!check.ok) throw new Error(check.reason);
    expect(check.what.kind).toBe("rules");
    expect(check.okayedSays).toBeUndefined();
    await t.svc.answer(answer(item!, "allow"));
    expect((await t.svc.snapshot()).policy.layers.at(-1)!.rules).toHaveLength(1);
  });

  it("issues the grant when the app allows it, with its signed answer as the proof", async () => {
    const { r, item } = await pending();
    const e = answer(item, "allow");
    await t.svc.answer(e);
    await settle();
    const st = await t.svc.requestStatus(agent, r.request.id);
    expect(st?.status).toBe("granted");
    const g = openGrantEvent(st!.grant!);
    expect(g.ok && g.grant.assurance.method).toBe("approver");
    const proof = (g.ok ? g.grant.assurance.proof : null) as { approver: string; event: unknown };
    expect(proof.approver).toBe(publicKeyOf(PHONE));
    expect(verifyEvent(proof.event)).toBe(true);
    expect(await t.svc.inbox(signedGet(PHONE), INBOX)).toEqual([]);
  });

  it("denies when the app says no", async () => {
    const { r, item } = await pending();
    await t.svc.answer(answer(item, "deny"));
    await settle();
    expect((await t.svc.requestStatus(agent, r.request.id))?.status).toBe("denied");
  });

  it("refuses an answer from a key that isn't paired, or for a different binding", async () => {
    const { item } = await pending();
    await expect(t.svc.answer(answer(item, "allow", STRANGER))).rejects.toThrow(/isn't paired/);
    const forged = signEvent(answerTemplate({ v: 0, binding: { ...item.binding, nonce: "00".repeat(8) }, verdict: "allow" }, NOW), PHONE);
    await expect(t.svc.answer(forged)).rejects.toThrow(/something else/);
  });

  it("refuses a replay once the card is answered", async () => {
    const { item } = await pending();
    const e = answer(item, "allow");
    await t.svc.answer(e);
    await expect(t.svc.answer(e)).rejects.toThrow(/nothing is waiting/);
  });

  it("lets only the paired app read its inbox, with a fresh signature for that URL", async () => {
    await pending();
    await expect(t.svc.inbox(null, INBOX)).rejects.toThrow(/sign the request/);
    await expect(t.svc.inbox(signedGet(STRANGER), INBOX)).rejects.toThrow(/isn't paired/);
    await expect(t.svc.inbox(signedGet(PHONE, "https://evil.example/inbox"), INBOX)).rejects.toThrow(/another URL/);
    await expect(t.svc.inbox(signedGet(PHONE, INBOX, NOW - 600), INBOX)).rejects.toThrow(/too old/);
  });

  describe("with a second key", () => {
    const JOIN = "https://okayed.example/api/u/u1/approvers/join";
    const APP = new Uint8Array(32).fill(5);
    const chip = holderOf("p256", new Uint8Array(32).fill(8));
    const second = { alg: chip.alg, key: toB64(chip.key) };

    async function join(keys?: unknown) {
      const { code } = await t.svc.inviteApprover();
      const body = JSON.stringify({ code, name: "My phone", keys });
      return t.svc.joinApprover(httpAuth(JOIN, "POST", APP, NOW, body), JOIN, body);
    }
    async function allowed(holders: KeyHolder[]) {
      const { r, item } = await pending();
      const { event, also } = await alsoSign(answer(item, "allow", APP), holders);
      return { r, item, event, also };
    }

    it("counts an allow only when both keys signed it, and keeps both on the permission", async () => {
      await join([second]);
      const { r, event, also } = await allowed([chip]);
      await expect(t.svc.answer(event)).rejects.toThrow(/needs its signature too/);
      await expect(t.svc.answer(event, (await alsoSign(event, [holderOf("p256", STRANGER)])).also)).rejects.toThrow(/needs its signature too/);
      // The request is still open after those, and a stranger's extra signature isn't kept.
      await t.svc.answer(event, [...(await alsoSign(event, [holderOf("p256", STRANGER)])).also, ...also]);
      await settle();
      const g = openGrantEvent((await t.svc.requestStatus(agent, r.request.id))!.grant!);
      const proof = (g.ok ? g.grant.assurance.proof : null) as Signed;
      expect(proof.also).toEqual(also);
      expect(checkAlso(proof, { keys: [second], need: "all" }).ok).toBe(true);
    });

    it("refuses a second signature made for another answer", async () => {
      await join([second]);
      const { event, item } = await allowed([]);
      const no = answer(item, "deny", APP);
      await expect(t.svc.answer(event, (await alsoSign(no, [chip])).also)).rejects.toThrow(/doesn't check/);
    });

    it("takes a deny without it", async () => {
      await join([second]);
      const { r, item } = await pending();
      await t.svc.answer(answer(item, "deny", APP));
      await settle();
      expect((await t.svc.requestStatus(agent, r.request.id))?.status).toBe("denied");
    });

    it("can't be dropped by pairing the same app again, only by unpairing it", async () => {
      await join([second]);
      await expect(join()).rejects.toThrow(/remove it in Settings/);
      await expect(t.svc.pairApprover(publicKeyOf(APP), "Phone")).rejects.toThrow(/remove it in Settings/);
      expect((await t.svc.snapshot()).approvers.at(-1)).toMatchObject({ name: "My phone", keys: [second] });
      await t.svc.unpairApprover(publicKeyOf(APP));
      await join();
      expect((await t.svc.snapshot()).approvers.at(-1)!.keys).toBeUndefined();
    });

    it("leaves the code good when the key can't be taken", async () => {
      const { code } = await t.svc.inviteApprover();
      const send = (keys?: unknown) => {
        const body = JSON.stringify({ code, keys });
        return t.svc.joinApprover(httpAuth(JOIN, "POST", APP, NOW, body), JOIN, body);
      };
      await expect(send([{ alg: "rot13", key: "AA" }])).rejects.toMatchObject({ status: 400 });
      await send([second]);
    });
  });

  describe("pairing by code", () => {
    const JOIN = "https://okayed.example/api/u/u1/approvers/join";
    const join = (code: string, key = STRANGER, sent?: string) => {
      const body = JSON.stringify({ code, name: "My iPhone" });
      const e = signEvent({ kind: 27235, created_at: t.clock.now(), tags: [["u", JOIN], ["method", "POST"], ["payload", sha256Hex(body)]], content: "" }, key);
      return t.svc.joinApprover(`Nostr ${btoa(JSON.stringify(e))}`, JOIN, sent ?? body);
    };

    it("pairs the key that signed, once", async () => {
      const { code } = await t.svc.inviteApprover();
      expect(await join(code)).toEqual({ pubkey: publicKeyOf(STRANGER), name: "My iPhone" });
      expect((await t.svc.snapshot()).approvers.map((a) => a.name)).toEqual(["Phone", "My iPhone"]);
      await expect(join(code, new Uint8Array(32).fill(5))).rejects.toThrow(/was used or has expired/);
    });

    it("refuses a wrong, replaced or expired code", async () => {
      const old = await t.svc.inviteApprover();
      const { code } = await t.svc.inviteApprover();
      await expect(join("0".repeat(32))).rejects.toThrow(/was used or has expired/);
      await expect(join(old.code)).rejects.toThrow(/was used or has expired/);
      t.clock.advance(601);
      await expect(join(code)).rejects.toThrow(/was used or has expired/);
      expect((await t.svc.snapshot()).approvers).toHaveLength(1);
    });

    it("refuses a body the signature doesn't cover, and keeps the code", async () => {
      const { code } = await t.svc.inviteApprover();
      await expect(join(code, STRANGER, JSON.stringify({ code, name: "Someone else" }))).rejects.toThrow(/another body/);
      expect((await join(code)).name).toBe("My iPhone");
    });
  });

  it("stops pushing once the app is unpaired", async () => {
    await t.svc.unpairApprover(publicKeyOf(PHONE));
    await t.svc.submitRequest(agent, { act: "github.pr.merge", res: [PR], why: "again" });
    expect(t.woken).toEqual([]);
    expect((await t.svc.snapshot()).approvers).toEqual([]);
  });
});
