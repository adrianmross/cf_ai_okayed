import { describe, expect, it } from "vitest";
import { checkAlso, fromB64, hexToBytes, holderOf, publicKeyOf, sha256Hex, verifyEvent } from "@okayed/grant";
import committed from "../vectors.json" with { type: "json" };
import { vectors } from "./vectors.ts";
import { Approver, ApproverError, bindingFor, checkApproval, readAddress, readPairingLink, signAnswer, type CheckedApproval } from "../src/index.ts";

const NOW = committed.now;
const KEY = hexToBytes(committed.secretKey);
const ADDRESS = "https://okayed.example/api/u/0123456789abcdef0123456789abcdef";
const item = committed.checks[0]!.item as Record<string, any>;
const send = (draft: unknown, over = {}) => ({ ...item, draft, binding: bindingFor(item.card, draft, item.binding.nonce), ...over });
const checked = (i: unknown): CheckedApproval => {
  const r = checkApproval(i, NOW);
  if (!r.ok) throw new Error(r.reason);
  return r;
};

describe("the published vectors", () => {
  it("are what this code produces", () => {
    expect(JSON.parse(JSON.stringify(vectors()))).toEqual(committed);
  });

  it("accept and refuse what they should", () => {
    const got = Object.fromEntries(committed.checks.map((c) => [c.name, c.expect.ok]));
    expect(got).toEqual({
      "a permission": true,
      rules: true,
      "okayed's sentence says less than the draft": true,
      "a member this version doesn't know": true,
      "the draft was changed": false,
      "the binding is for another card": false,
      "no draft": false,
      expired: false,
      "a hidden character in a resource": false,
      "no resources": false,
    });
    expect(verifyEvent(committed.answers.allow) && verifyEvent(committed.answers.deny) && verifyEvent(committed.inboxAuth)).toBe(true);
  });
});

describe("a second key", () => {
  const { secondKey } = committed;
  const chip = holderOf("p256", hexToBytes(secondKey.secretKey));

  it("signs an allow beside the app's own key, as the vectors have it", () => {
    expect(checkAlso({ event: committed.answers.allow, also: secondKey.also }, { keys: [secondKey], need: ["p256"] }).ok).toBe(true);
    expect(fromB64(secondKey.key)).toHaveLength(33);
  });

  it("goes with an allow and never with a deny", async () => {
    const sent: any[] = [];
    const a = new Approver({ address: ADDRESS, key: KEY, also: [chip], now: () => NOW, fetch: async (_, i) => (sent.push(JSON.parse(i!.body as string)), Response.json({})) });
    await a.answer(checked(item), "allow");
    await a.answer(checked(item), "deny");
    expect(checkAlso(sent[0], { keys: [secondKey], need: "all" }).ok).toBe(true);
    expect(Object.keys(sent[1])).toEqual(["event"]);
  });

  it("is sent when joining, in a request the app's own key signs whole", async () => {
    const calls: [string, RequestInit][] = [];
    const { address, code } = readPairingLink(` ${ADDRESS}#pair=${secondKey.pair.code}\n`);
    const a = new Approver({ address, key: KEY, now: () => NOW, fetch: async (u, i) => (calls.push([String(u), i!]), Response.json({}, { status: 201 })) });
    await a.join(code, { name: "Phone", keys: [{ alg: "p256", key: secondKey.key }] });
    const [url, init] = calls[0]!;
    expect(url).toBe(secondKey.pair.url);
    expect(JSON.parse(init.body as string)).toEqual({ code, name: "Phone", keys: [{ alg: "p256", key: secondKey.key }] });
    const auth = JSON.parse(atob((init.headers as Record<string, string>).authorization!.slice(6)));
    expect(auth.tags).toContainEqual(["payload", sha256Hex(init.body as string)]);
  });

  it("needs a whole pairing link", () => {
    for (const bad of ["", ADDRESS, `${ADDRESS}#pair=12`, `https://okayed.example#pair=${secondKey.pair.code}`]) expect(() => readPairingLink(bad)).toThrow(ApproverError);
  });
});

describe("checking a request", () => {
  it("words the draft itself, and reports okayed's wording when it differs", () => {
    const r = checked({ ...item, sentence: "Lets assistant read acme/web." });
    expect(r.sentence).toBe("Lets assistant merge PR #182 in acme/web at 3f9a1c2, only if its checks pass, once, within the next 15 minutes.");
    expect(r.okayedSays).toBe("Lets assistant read acme/web.");
    expect(checked(item).okayedSays).toBeUndefined();
  });

  it("shows what its sentence leaves out", () => {
    const draft = { ...item.draft, key: "ab", when: [{ c: "checks.pass" }, { c: "before", v: NOW + 60 }, { c: "if", v: "hour < 9" }] };
    expect(checked(send(draft)).also).toEqual(["only before 2025-10-29 11:01 UTC", 'only if {"c":"if","v":"hour < 9"}', 'key: "ab"']);
  });

  it("gives a rule's exact end, whatever time okayed says it was asked", () => {
    const rule = { id: "p", effect: "allow", act: "*", until: NOW + 30 * 86400 };
    const r = checked(send([rule], { at: NOW + 29 * 86400 }));
    expect(r.sentence).toContain("for 24 hours");
    expect(r.also).toEqual(["ends 2025-11-28 11:00 UTC"]);
  });

  it("raises a risk okayed understates", () => {
    expect(checked(send({ ...item.draft, risk: "low" })).risk).toBe("high");
  });

  it("names an action it doesn't know exactly as written", () => {
    const r = checked(send({ ...item.draft, act: "slack.message.post", res: ["slack:acme/releases"], when: [], risk: "medium" }));
    expect(r.sentence).toBe("Lets assistant slack.message.post slack:acme/releases, once, within the next 15 minutes.");
    expect(r.risk).toBe("medium");
  });

  it("refuses junk without throwing", () => {
    for (const junk of [null, 1, "x", [], {}, { v: 0 }, { ...item, binding: null }, send("words"), send([]), send([{ act: "*", effect: "grant" }]), send({ ...item.draft, uses: 0 }), send({ ...item.draft, when: null }), send({ ...item.draft, exp: 1e300 })]) {
      expect(checkApproval(junk, NOW).ok).toBe(false);
    }
  });

  it("won't sign after the request expires", () => {
    expect(() => signAnswer(checked(item), "allow", KEY, item.exp)).toThrow(/expired/);
  });
});

describe("talking to okayed", () => {
  const app = (answer: () => Response, calls: [string, RequestInit][] = []) =>
    new Approver({ address: `${ADDRESS}/`, key: KEY, now: () => NOW, fetch: async (u, i) => (calls.push([String(u), i!]), answer()) });

  it("signs for its inbox and posts the answer", async () => {
    const calls: [string, RequestInit][] = [];
    const a = app(() => Response.json([item]), calls);
    expect(a.pubkey).toBe(publicKeyOf(KEY));
    const [r] = await a.inbox();
    await a.answer(r as CheckedApproval, "deny");
    expect(calls.map(([u]) => u)).toEqual([`${ADDRESS}/approvers/inbox`, `${ADDRESS}/approvals`]);
    const auth = JSON.parse(atob((calls[0]![1].headers as Record<string, string>).authorization!.slice(6)));
    expect(auth.tags).toEqual([["u", `${ADDRESS}/approvers/inbox`], ["method", "GET"]]);
    expect(JSON.parse(calls[1]![1].body as string).event.tags).toContainEqual(["verdict", "deny"]);
  });

  it("passes on okayed's refusal", async () => {
    const a = app(() => Response.json({ error: "that approver isn't paired" }, { status: 403 }));
    await expect(a.inbox()).rejects.toMatchObject({ status: 403, message: "that approver isn't paired" });
    await expect(app(() => new Response("<html>")).inbox()).rejects.toBeInstanceOf(ApproverError);
  });

  it("takes only an okayed address, over https", () => {
    expect(readAddress(` ${ADDRESS}/ `)).toBe(ADDRESS);
    expect(readAddress("http://localhost:8787/api/u/1")).toBe("http://localhost:8787/api/u/1");
    for (const bad of ["okayed", "http://okayed.example/api/u/1", "https://okayed.example", "https://a:b@okayed.example/api/u/1", `${ADDRESS}?x=1`]) expect(() => readAddress(bad)).toThrow(ApproverError);
  });
});
