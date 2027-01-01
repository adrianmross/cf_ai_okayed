import { OkayedClient } from "@okayed/client";
import { agentKey, ucanSecret, type AgentKey } from "@okayed/client/signed";
import { HeuristicDrafter, InlineLifecycle, KeySigner, ManualClock, MemoryStore, OkayedService, cryptoRandom, handleApi, settle } from "@okayed/core";
import { publicKeyOf, signEs256k } from "@okayed/grant";
import * as cbor from "@ipld/dag-cbor";
import { ECDSASigner } from "iso-signatures/signers/ecdsa.js";
import { EdDSASigner } from "iso-signatures/signers/eddsa.js";
import { ES256KSigner } from "iso-signatures/signers/es256k.js";
import * as ECDSA from "iso-signatures/verifiers/ecdsa.js";
import * as EdDSA from "iso-signatures/verifiers/eddsa.js";
import { Resolver } from "iso-signatures/verifiers/resolver.js";
import { Delegation } from "iso-ucan/delegation";
import { Invocation } from "iso-ucan/invocation";
import { base58btc } from "multiformats/bases/base58";
import { describe, expect, it } from "vitest";
import { didKey, grantAsUcan, openDelegation, requestFromUcan, signDelegation, type UcanDelegation } from "../src/index.ts";

/** iso-ucan is someone else's UCAN 1.0 library: what one side signs, the other has to read. */
const verifierResolver = new Resolver({ ...ECDSA.verifier, ...EdDSA.verifier });
const bytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
/** One key whose point has an even y and one whose point is odd: only the first is its own `did:key`. */
const EVEN = new Uint8Array(32).fill(2);
const ODD = new Uint8Array(32).fill(6);

async function okayed(agent: AgentKey = agentKey()) {
  const now = Math.floor(Date.now() / 1000);
  const clock = new ManualClock(now);
  const lifecycle = new InlineLifecycle(clock);
  const svc = new OkayedService({ userId: "u1", store: new MemoryStore(), clock, signer: KeySigner.forUser("22".repeat(32), "u1"), drafter: new HeuristicDrafter(), lifecycle, random: cryptoRandom });
  lifecycle.target = svc;
  const owner = (await svc.claim())!;
  const { token } = await svc.addAgent("Assistant");
  await svc.setRules([{ id: "all", effect: "allow", act: "*" }]);
  const f = (async (url: string, init?: RequestInit) => handleApi(svc, new Request(url, init), new URL(url).pathname.replace("/api/u/u1", ""), { asUcan: grantAsUcan })) as typeof fetch;
  const client = new OkayedClient({ api: "https://okayed.test", user: "u1", token, fetch: f });
  await client.useKey(agent.public);
  const allow = (v: unknown = true, t = owner) => f("https://okayed.test/api/u/u1/agents/agent%3Aassistant/ucan", { method: "PUT", headers: { authorization: `Bearer ${t}` }, body: JSON.stringify({ allow: v }) });
  const ask = async (act = "site.deploy", res = "site:example.com/staging") => {
    const r = await client.request(act, [res]);
    await settle();
    return r.request;
  };
  return { svc, clock, client, allow, ask, agent, token, now };
}

describe("a permission as a real UCAN", () => {
  it("works at a service that only knows UCAN, for that agent and target", async () => {
    for (const secret of [EVEN, ODD]) {
      const t = await okayed(agentKey(secret));
      await t.allow();
      const { ucan, cid, exp } = await t.client.asUcan(await t.ask());
      const proof = await Delegation.from({ bytes: bytes(ucan), verifierResolver });
      expect(proof.cid.toString(base58btc.encoder)).toBe(cid);
      expect(exp).toBe(t.now + 299);

      const me = ES256KSigner.generate(ucanSecret(t.agent));
      const person = didKey(t.svc.issuer) as `did:key:${string}`;
      const call = (iss: ES256KSigner, res: string, cmd = "/site/deploy") => Invocation.create({ iss, sub: person, cmd, args: { res }, prf: [proof], verifierResolver } as never);
      const inv = await call(me, "site:example.com/staging");
      const seen = await Invocation.from({ bytes: inv.bytes, verifierResolver, resolveProof: async () => proof } as never);
      expect(seen.payload.args).toEqual({ res: "site:example.com/staging" });
      await expect(call(me, "site:example.com/production")).rejects.toThrow(/invalid arguments/);
      await expect(call(me, "site:example.com/staging", "/github/read")).rejects.toThrow(/command mismatch/);
      await expect(call(ES256KSigner.generate(), "site:example.com/staging")).rejects.toThrow(/principal alignment/);
    }
  });

  it("is off until the person allows it, and only the person can", async () => {
    const t = await okayed();
    const id = await t.ask();
    await expect(t.client.asUcan(id)).rejects.toMatchObject({ status: 403 });
    expect((await t.allow(true, t.token)).status).toBe(404);
    expect((await t.allow("yes")).status).toBe(400);
    await t.allow();
    expect((await t.client.asUcan(id)).ucan).toBeTruthy();
    await t.allow(false);
    await expect(t.client.asUcan(await t.ask())).rejects.toMatchObject({ status: 403 });
  });

  it("spends the grant here, once, even when asked for many times at once", async () => {
    const t = await okayed();
    await t.allow();
    const id = await t.ask();
    const got = await Promise.allSettled(Array.from({ length: 6 }, () => t.client.asUcan(id)));
    expect(got.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const snap = await t.svc.snapshot();
    expect(snap.grants[0]).toMatchObject({ status: "used" });
    expect(snap.audit.some((a) => a.text.startsWith("Handed out as a UCAN until"))).toBe(true);
  });

  it("refuses one that was taken back, has expired, or is too risky to let go", async () => {
    const t = await okayed();
    await t.allow();
    const gone = await t.ask();
    await t.svc.stop();
    await t.svc.resume();
    await t.clock.advance(1);
    await expect(t.client.asUcan(gone)).rejects.toMatchObject({ status: 409 });
    await expect(t.client.asUcan(await t.ask("site.deploy", "site:example.com/production"))).rejects.toThrow(/high-risk permission can't leave/);
    const late = await t.ask();
    t.clock.advance(3600);
    await expect(t.client.asUcan(late)).rejects.toThrow(/expired/);
  });

  it("carries a cut-off time as its expiry, and refuses conditions a UCAN can't", async () => {
    const t = await okayed();
    const { grant } = await t.client.status(await t.ask());
    const sign = async (m: Uint8Array) => signEs256k(m, EVEN);
    const g = { ...grant!, iss: publicKeyOf(EVEN), nonce: "00ff", risk: "medium" } as never as Parameters<typeof grantAsUcan>[0];
    expect((await grantAsUcan({ ...g, when: [{ c: "before", v: t.now + 60 }] }, t.now, sign)).exp).toBe(t.now + 59);
    await expect(grantAsUcan({ ...g, when: [{ c: "checks.pass" }] }, t.now, sign)).rejects.toThrow(/can't carry the condition checks.pass/);
    await expect(grantAsUcan({ ...g, key: undefined }, t.now, sign)).rejects.toThrow(/isn't tied to a key/);
  });
});

describe("reading other people's UCANs", () => {
  const base = { sub: null, cmd: "/site/deploy", pol: [["==", ".res", "site:example.com/staging"]] };

  it("checks every signature type UCAN 1.0 requires", async () => {
    for (const iss of [ES256KSigner.generate(), await EdDSASigner.generate(), await ECDSASigner.generate("P-256")]) {
      const d = await Delegation.create({ ...base, iss, aud: iss.did, sub: iss.did } as never);
      const read = openDelegation(d.bytes);
      expect(read).toMatchObject({ iss: iss.did, cmd: "/site/deploy" });
      expect(read.cid).toBe(d.cid.toString(base58btc.encoder));
      expect(requestFromUcan(read)).toMatchObject({ act: "site.deploy", res: ["site:example.com/staging"] });
    }
  });

  it("refuses anything changed, forged or written another way", async () => {
    const iss = didKey(publicKeyOf(ODD));
    const d: UcanDelegation = { iss, aud: iss, sub: iss, cmd: "/site/deploy", pol: [["==", ".res", "site:example.com/staging"]], nonce: new Uint8Array(12), exp: 2_000_000_000 };
    const good = await signDelegation(d, async (m) => signEs256k(m, ODD));
    expect(openDelegation(good).exp).toBe(2_000_000_000);
    const env = () => cbor.decode(good) as [Uint8Array, { h: Uint8Array; [k: string]: unknown }];
    const tag = "ucan/dlg@1.0.0";
    const edit = (f: (e: ReturnType<typeof env>) => void) => {
      const e = env();
      f(e);
      return cbor.encode(e);
    };
    expect(() => openDelegation(edit((e) => ((e[1][tag] as UcanDelegation).exp = null)))).toThrow(/signature is wrong/);
    expect(() => openDelegation(edit((e) => ((e[1][tag] as UcanDelegation).iss = didKey(publicKeyOf(EVEN)))))).toThrow(/signature is wrong/);
    expect(() => openDelegation(edit((e) => (e[1].h = Uint8Array.from([0x34, 1, 0xed, 1, 0xed, 1, 0x13, 0x71]))))).toThrow(/isn't for Ed25519/);
    expect(() => openDelegation(edit((e) => (e[1].h = Uint8Array.from([0x34, 1]))))).toThrow(/signature type isn't supported/);
    expect(() => openDelegation(edit((e) => (e[1].extra = 1)))).toThrow(/isn't a version 1.0 delegation/);
    // The same signature with its S flipped would be a second CID for one token.
    const n = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
    expect(() => openDelegation(edit((e) => {
      const s = n - BigInt(`0x${Buffer.from(e[0].slice(32)).toString("hex")}`);
      e[0] = Uint8Array.from([...e[0].slice(0, 32), ...Buffer.from(s.toString(16).padStart(64, "0"), "hex")]);
    }))).toThrow(/signature is wrong/);
    expect(() => openDelegation(Uint8Array.from([...good, 0]))).toThrow(/isn't DAG-CBOR/);
    expect(() => openDelegation(new Uint8Array())).toThrow(/isn't DAG-CBOR/);
    await expect(signDelegation({ ...d, cmd: "/Site" }, async (m) => signEs256k(m, ODD))).rejects.toThrow(/command is malformed/);
    await expect(signDelegation(d, async (m) => signEs256k(m, EVEN))).rejects.toThrow(/signature is wrong/);
  });
});
