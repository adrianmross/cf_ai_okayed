import { describe, expect, it } from "vitest";
import {
  alsoSign,
  attestBinding,
  checkAlso,
  fromB64,
  holderOf,
  keysTemplate,
  openKeys,
  publicKeyOf,
  signEvent,
  suites,
  toB64,
  webCryptoHolder,
  addSuite,
  bip340,
  hexToBytes,
  KIND,
  type Attester,
  type ListedKey,
  type Signed,
} from "../src/index.ts";
import "../src/pq.ts";

const sk = new Uint8Array(32).fill(7);
const seed = (n: number) => new Uint8Array(32).fill(n);
const event = signEvent({ kind: KIND.status, created_at: 1_800_000_000, tags: [["x", "ab".repeat(32)]], content: '{"v":0}' }, sk);
const holders = [holderOf("ed25519", seed(1)), holderOf("p256", seed(2)), holderOf("ml-dsa-44", seed(3))];
const listed = (hs = holders) => hs.map((h) => ({ alg: h.alg, key: toB64(h.key) }));

describe("signatures beside an event's own", () => {
  it("knows its suites", () => {
    expect(suites()).toEqual(["bip340", "ed25519", "p256", "ml-dsa-44", "falcon-512"]);
    expect(() => addSuite({ ...bip340 })).toThrow(/already/);
  });

  it("signs with each key and leaves the event alone", async () => {
    const signed = await alsoSign(event, holders);
    expect(signed.event).toBe(event);
    expect(signed.also.map((a) => fromB64(a.sig).length)).toEqual([64, 64, 2420]);
    expect(checkAlso(signed)).toMatchObject({ ok: true, algs: ["bip340", "ed25519", "p256", "ml-dsa-44"], unread: [] });
  });

  it("reads an event with nothing beside it as before", () => {
    expect(checkAlso({ event, also: [] })).toMatchObject({ ok: true, algs: ["bip340"] });
    expect(checkAlso({ event, also: [] }, { need: ["ml-dsa-44"] })).toEqual({ ok: false, reason: "it isn't signed with a ml-dsa-44 key" });
  });

  it("refuses a proof with a signature stripped when the reader needs it", async () => {
    const signed = await alsoSign(event, holders);
    const stripped: Signed = { event, also: signed.also.filter((a) => a.alg !== "ml-dsa-44") };
    expect(checkAlso(stripped, { keys: listed(), need: ["ed25519"] })).toMatchObject({ ok: true });
    expect(checkAlso(stripped, { keys: listed(), need: ["ml-dsa-44"] })).toMatchObject({ ok: false });
    expect(checkAlso(stripped, { keys: listed(), need: "all" })).toMatchObject({ ok: false });
    expect(checkAlso(signed, { keys: listed(), need: "all" })).toMatchObject({ ok: true });
    expect(checkAlso(signed, { need: "all" })).toMatchObject({ ok: false });
  });

  it("doesn't count a key the reader didn't know", async () => {
    const forged = await alsoSign(event, [holderOf("ml-dsa-44", seed(9))]);
    expect(checkAlso(forged, { need: ["ml-dsa-44"] })).toMatchObject({ ok: true });
    expect(checkAlso(forged, { keys: listed(), need: ["ml-dsa-44"] })).toEqual({ ok: false, reason: "it isn't signed with the issuer's ml-dsa-44 key" });
    const check = checkAlso(forged, { keys: listed() });
    expect(check).toMatchObject({ ok: true, algs: ["bip340"], keys: [{ alg: "ml-dsa-44", known: false }] });
  });

  it("fails on a wrong signature, another event's, or another suite's", async () => {
    const signed = await alsoSign(event, holders);
    const other = signEvent({ kind: KIND.status, created_at: 1_800_000_001, tags: [], content: "{}" }, sk);
    expect(checkAlso({ event: other, also: signed.also })).toEqual({ ok: false, reason: "the ed25519 signature is wrong" });
    // An Ed25519 signature offered as P-256, and the event's own signature offered as another.
    const [e] = signed.also;
    expect(checkAlso({ event, also: [{ ...e!, alg: "p256" }] })).toMatchObject({ ok: false });
    expect(checkAlso({ event, also: [{ alg: "bip340", key: toB64(hexToBytes(event.pubkey)), sig: toB64(hexToBytes(event.sig)) }] })).toMatchObject({ ok: false });
    expect(checkAlso({ event: { ...event, sig: "00".repeat(64) }, also: [] })).toMatchObject({ ok: false });
    expect(checkAlso({ event, also: [{ alg: "p256", key: "!!", sig: "" }] })).toMatchObject({ ok: false });
  });

  it("says which suites it couldn't check, and fails if one of them was needed", async () => {
    const signed: Signed = { event, also: [{ alg: "slh-dsa-128s", key: "AA", sig: "AA" }] };
    expect(checkAlso(signed)).toMatchObject({ ok: true, algs: ["bip340"], unread: ["slh-dsa-128s"] });
    expect(checkAlso(signed, { need: ["slh-dsa-128s"] })).toEqual({ ok: false, reason: "this reader can't check slh-dsa-128s" });
  });

  it("signs with WebCrypto keys that can't be exported", async () => {
    const p = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
    const e = (await crypto.subtle.generateKey("Ed25519", false, ["sign", "verify"])) as CryptoKeyPair;
    const signed = await alsoSign(event, [await webCryptoHolder(p), await webCryptoHolder(e)]);
    expect(checkAlso(signed, { need: ["p256", "ed25519"] })).toMatchObject({ ok: true, algs: ["bip340", "p256", "ed25519"] });
  });
});

describe("an issuer's key record", () => {
  const iss = publicKeyOf(sk);
  const now = 1_800_000_100;
  const record = (keys: ListedKey[], hs = holders) => alsoSign(signEvent(keysTemplate(keys, 1_800_000_000), sk), hs);

  it("lists keys that each signed it", async () => {
    const check = await openKeys(await record(listed()), { now });
    expect(check).toMatchObject({ ok: true, iss, keys: listed() });
    // The keys it gives are what a reader then needs on a grant.
    if (check.ok) expect(checkAlso(await alsoSign(event, holders), { keys: check.keys, need: "all" })).toMatchObject({ ok: true });
  });

  it("refuses a key that didn't sign", async () => {
    const check = await openKeys(await record(listed(), holders.slice(0, 2)), { now });
    expect(check).toMatchObject({ ok: false });
    expect(await openKeys({ event, also: [] }, { now })).toEqual({ ok: false, reason: "not a signed key record" });
  });

  it("takes an attestation that names the issuer and the key, and no other", async () => {
    const [key] = listed();
    // A stand-in for an enclave's document: the evidence is the caller's field itself.
    const attesters: Record<string, Attester> = { test: (evidence) => ({ bound: evidence, measured: { image: "abc" } }) };
    const good = { ...key!, attest: { format: "test", evidence: toB64(attestBinding(iss, key!)) } };
    expect(await openKeys(await record([good], holders.slice(0, 1)), { now, attesters })).toMatchObject({ ok: true, keys: [{ alg: "ed25519", attested: { format: "test", measured: { image: "abc" } } }] });
    // No attester for the format: listed, and not vouched for.
    const plain = await openKeys(await record([good], holders.slice(0, 1)), { now });
    expect(plain.ok && plain.keys[0]!.attested).toBe(undefined);
    const forOther = { ...key!, attest: { format: "test", evidence: toB64(attestBinding("00".repeat(32), key!)) } };
    expect(await openKeys(await record([forOther], holders.slice(0, 1)), { now, attesters })).toEqual({ ok: false, reason: "the test attestation is for another key" });
    expect(await openKeys(await record([good], holders.slice(0, 1)), { now, attesters: { test: () => undefined } })).toMatchObject({ ok: false });
  });
});
