import { describe, expect, it } from "vitest";
import {
  alsoSign, answerOf, answerTo, buildGrant, checkHandoff, checkProof, fetchHandoff, fromB64, grantEvent, handoffAddress, handoffOf, handOver, hexToBytes,
  holderOf, lock, newChallenge, packRest, publicKeyOf, readHandoff, readRest, restHash, statusEvent, toB64, unlock, withAlso, type Rest,
} from "../src/index.ts";
import "../src/pq.ts";

const NOW = 1_761_735_600;
const SK = hexToBytes("11".repeat(32));
const ISS = publicKeyOf(SK);
const draft = { aud: "agent:assistant", act: "github.pr.merge", res: [`github:example/app/pull/182@${"3f".repeat(20)}`], when: [], nbf: NOW, exp: NOW + 900, uses: 2, risk: "high" as const, from: { utterance: "merge 182", request: null } };
const grant = buildGrant(draft, ISS, { method: "web-click", at: NOW }, "b3a9e0f1c2d34e5f");
const event = grantEvent(grant, SK);
const status = (over = {}, key = SK) => statusEvent({ v: 0, grant: grant.id, status: "active", used: 1, at: NOW, ...over }, key);
const where = { host: "okayed.example.com", user: "ab".repeat(16) };
const o = { now: NOW, trusted: [ISS] };

describe("the rest", () => {
  it("comes back as it was, with every signature and the credential", async () => {
    const { also } = await alsoSign(event, [holderOf("p256", new Uint8Array(32).fill(2)), holderOf("falcon-512", new Uint8Array(48).fill(3)), holderOf("ml-dsa-44", new Uint8Array(32).fill(4))]);
    const rest: Rest = { event, also, credential: "eyJ.eyJ.sig" };
    const bytes = packRest(rest);
    expect(readRest(bytes)).toEqual(rest);
    expect(bytes.length).toBeGreaterThan(5000);
    expect(handoffOf(restHash(bytes)).length).toBe(33);
  });

  it("is never the same twice", () => {
    expect(restHash(packRest({ event }))).not.toEqual(restHash(packRest({ event })));
  });

  it("holds a grant that's too long for a code", () => {
    const long = grantEvent(buildGrant({ ...draft, res: Array.from({ length: 80 }, (_, i) => `github:example/app/pull/${i}@${"3f".repeat(20)}`) }, ISS, { method: "web-click", at: NOW }, "b3a9e0f1c2d34e5f"), SK);
    expect(readRest(packRest({ event: long })).event).toEqual(long);
  });

  it("isn't read when it's cut short, holds something unknown, or is too long", () => {
    const bytes = packRest({ event });
    for (const n of [0, 1, 17, 20, bytes.length - 1]) expect(() => readRest(bytes.subarray(0, n))).toThrow();
    expect(() => readRest(Uint8Array.of(...bytes, 9, 0, 0, 0, 0))).toThrow(/can't read/);
    expect(() => packRest({ event, credential: "x".repeat(70_000) })).toThrow(RangeError);
  });
});

describe("the seal", () => {
  it("says where to ask, and fits the larger still seal", () => {
    const hash = restHash(packRest({ event }));
    const seal = handoffOf(hash, { ...where, host: `${"a".repeat(26)}.com` });
    expect(seal.length).toBe(79);
    expect(readHandoff(handoffOf(hash, where))).toEqual({ hash, where });
    expect(readHandoff(handoffOf(hash))).toEqual({ hash });
  });

  it("names a real host and nothing on the reader's own network", () => {
    const hash = new Uint8Array(32);
    for (const host of ["localhost", "192.168.1.1", "a.com/x", "a.com:80", "u@a.com", "A.com", "-a.com", ".com", "a..com", `${"a".repeat(27)}.com`]) expect(() => handoffOf(hash, { ...where, host }), host).toThrow();
    const bad = handoffOf(hash, { ...where, host: "aaaa.example" });
    bad.set(new TextEncoder().encode("127.0.0.1:80"), 49);
    expect(() => readHandoff(bad)).toThrow();
  });

  it("isn't taken for a proof", () => {
    expect(checkProof(handoffOf(new Uint8Array(32)), o)).toMatchObject({ ok: false, reason: expect.stringMatching(/another way/) });
  });
});

describe("fetched", () => {
  const serve = (body: unknown, init?: ResponseInit) => {
    const asked: [string, RequestInit][] = [];
    return { asked, fetch: (async (url: string, i: RequestInit) => (asked.push([url, i]), new Response(typeof body === "string" ? body : JSON.stringify(body), init))) as typeof fetch };
  };
  const rest = packRest({ event });
  const seal = handoffOf(restHash(rest), where);
  const allow = (host: string) => host === where.host;

  it("arrives locked, from an address that gives nothing away", async () => {
    const s = serve(await handOver(rest, status()));
    const got = await fetchHandoff(seal, { allow, fetch: s.fetch });
    expect(s.asked[0]![0]).toBe(`https://okayed.example.com/api/u/${where.user}/handoff/${handoffAddress(restHash(rest))}`);
    expect(s.asked[0]![1]).toMatchObject({ redirect: "manual", credentials: "omit" });
    expect(checkHandoff(seal, got, o)).toMatchObject({ ok: true, grant, known: true, now: { good: true, left: 1 } });
  });

  it("asks nobody the reader didn't allow", async () => {
    const s = serve({});
    await expect(fetchHandoff(seal, { allow: () => false, fetch: s.fetch })).rejects.toThrow(/doesn't ask/);
    await expect(fetchHandoff(handoffOf(restHash(rest)), { allow: () => true, fetch: s.fetch })).rejects.toThrow(/where to ask/);
    expect(s.asked).toEqual([]);
  });

  it("can't be swapped for something else, even locked with the right key", async () => {
    const hash = restHash(rest);
    const other = packRest({ event });
    const s = serve({ rest: toB64(await lock(hash, "rest", other)) });
    await expect(fetchHandoff(seal, { allow, fetch: s.fetch })).rejects.toThrow(/isn't what the seal meant/);
    expect(checkHandoff(seal, { rest: other }, o)).toMatchObject({ ok: false });
    await expect(fetchHandoff(seal, { allow, fetch: serve(await handOver(other)).fetch })).rejects.toThrow();
    // Nor can one locked thing stand in for the other.
    await expect(unlock(hash, "status", fromB64((await handOver(rest)).rest))).rejects.toThrow();
  });

  it("says so when it's gone, sent elsewhere, or far too long", async () => {
    await expect(fetchHandoff(seal, { allow, fetch: serve({}, { status: 404 }).fetch })).rejects.toThrow(/any more/);
    await expect(fetchHandoff(seal, { allow, fetch: serve("", { status: 302 }).fetch })).rejects.toThrow(/couldn't/);
    await expect(fetchHandoff(seal, { allow, fetch: serve("x".repeat(200_000)).fetch })).rejects.toThrow(/too long/);
  });
});

describe("checked", () => {
  const rest = packRest({ event });
  const seal = handoffOf(restHash(rest));

  it("without a status proves the permission and not that it's still good", () => {
    expect(checkHandoff(seal, { rest }, o)).toMatchObject({ ok: true, kind: "mark", now: { good: undefined } });
  });

  it("refuses a status that's old, another issuer's or another grant's", () => {
    expect(checkHandoff(seal, { rest, status: status({ at: NOW - 300 }) }, o)).toMatchObject({ now: { good: undefined } });
    expect(checkHandoff(seal, { rest, status: status({}, hexToBytes("22".repeat(32))) }, o)).toMatchObject({ ok: false });
    expect(checkHandoff(seal, { rest, status: status({ grant: "00".repeat(32) }) }, o)).toMatchObject({ ok: false });
  });

  it("holds an answer to the reader's challenge, and needs one when it was asked", () => {
    const challenge = newChallenge("Front desk");
    const answer = statusEvent(answerTo({ v: 0, grant: grant.id, status: "active", used: 0, at: NOW }, challenge), SK);
    expect(answerOf(answer).length).toBe(79);
    expect(checkHandoff(seal, { rest, status: answer }, { ...o, challenge })).toMatchObject({ ok: true, kind: "answer", named: true });
    expect(checkHandoff(seal, { rest }, { ...o, challenge })).toMatchObject({ ok: false });
    expect(checkHandoff(seal, { rest, status: status() }, { ...o, challenge })).toMatchObject({ ok: false });
  });

  it("lets a reader need a post-quantum signature", async () => {
    const pq = holderOf("falcon-512", new Uint8Array(48).fill(3));
    const { also } = await alsoSign(event, [pq]);
    const signed = packRest({ event, also });
    const s = handoffOf(restHash(signed));
    const keys = [{ alg: pq.alg, key: toB64(pq.key) }];
    expect(checkHandoff(s, { rest: signed }, { ...o, keys, need: ["falcon-512"] })).toMatchObject({ ok: true, also: { algs: ["bip340", "falcon-512"] } });
    expect(checkHandoff(seal, { rest }, { ...o, keys, need: ["falcon-512"] })).toMatchObject({ ok: false });
    // The same goes for what's said about it now.
    expect(checkHandoff(s, { rest: signed, status: status() }, { ...o, keys, need: ["falcon-512"] })).toMatchObject({ ok: false, reason: expect.stringMatching(/^the status/) });
    expect(checkHandoff(s, { rest: signed, status: await withAlso(status(), [pq]) }, { ...o, keys, need: ["falcon-512"] })).toMatchObject({ ok: true, now: { good: true } });
  });
});
