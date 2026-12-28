import { bytesToHex, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import type { GrantDraft } from "@okayed/engine";
import { buildGrant, publicKeyOf } from "@okayed/grant";
import { beforeAll, describe, expect, it } from "vitest";
import { checkUnlinked, unlinkedKey, unlinkedSeal, vouchUnlinked, type UnlinkedKey, type Vouching } from "../src/index.ts";

// 22:20:40, so the issuer's rounded minute is 40 seconds back.
const NOW = 1761735640;
const draft: GrantDraft = {
  aud: "agent:assistant", act: "github.pr.merge", res: ["github:example/app/pull/182@3f9a1c2e4b5d6f708192a3b4c5d6e7f801234567"], when: [{ c: "checks.pass" }],
  nbf: 1761735600, exp: 1761736500, uses: 2, risk: "high", from: { utterance: "merge 182 once the checks pass", request: "r_7d1e2f3a4b5c6d7e" },
};
const grant = buildGrant(draft, publicKeyOf(hexToBytes("5e".repeat(32))), { method: "web-click", at: 1761735598 }, "b3a9e0f1c2d34e5f");
const where = (bytes: Uint8Array, text: string) => {
  const find = utf8ToBytes(text);
  return bytes.findIndex((_, i) => find.every((b, j) => bytes[i + j] === b));
};

let key: UnlinkedKey;
let stranger: UnlinkedKey;
let vouching: Vouching;
beforeAll(async () => {
  key = await unlinkedKey(hexToBytes("5e".repeat(32)));
  stranger = await unlinkedKey(hexToBytes("7a".repeat(32)));
  vouching = await vouchUnlinked(key, grant, { status: "active", at: NOW - 5 });
});

describe("a seal that can't be matched with another", () => {
  it("shows what was chosen, proves the rest is signed, and is new every time", async () => {
    const one = await unlinkedSeal(vouching, ["act"]);
    const two = await unlinkedSeal(vouching, ["act"]);
    const good = { ok: true, shown: { act: "github.pr.merge" }, hidden: 7, answered: false, named: false, now: { good: true, at: NOW - 40 } };
    expect(await checkUnlinked(one, { now: NOW, trusted: [key.publicKey] })).toEqual(good);
    expect(await checkUnlinked(two, { now: NOW, trusted: [stranger.publicKey, key.publicKey] })).toEqual(good);

    // The two say the same and are as long, and past what they show no 8 bytes of one are in the other.
    expect(two.length).toBe(one.length);
    const from = where(one, '"]') + 2;
    expect(bytesToHex(one.subarray(0, from))).toBe(bytesToHex(two.subarray(0, from)));
    const proofOf = bytesToHex(two.subarray(from));
    for (let i = from; i + 8 <= one.length; i += 8) expect(proofOf).not.toContain(bytesToHex(one.subarray(i, i + 8)));
    // The issuer's signature, its key and what was kept back aren't in it.
    for (const kept of [vouching.signature.subarray(0, 16), key.publicKey.subarray(0, 16), hexToBytes(grant.id)]) expect(bytesToHex(one)).not.toContain(bytesToHex(kept));
    for (const kept of ["agent:assistant", "example/app", "checks.pass", "high"]) expect(where(one, kept)).toBe(-1);
    expect(one.length).toBe(8 + 3 + 25 + 272 + 7 * 32);

    const more = await unlinkedSeal(vouching, ["risk", "act", "exp"]);
    expect(await checkUnlinked(more, { now: NOW, trusted: [key.publicKey] })).toMatchObject({ ok: true, shown: { act: "github.pr.merge", exp: 1761736500, risk: "high" }, hidden: 5 });
    expect(more.length).toBeLessThan(one.length);
  });

  it("is refused from an issuer the reader doesn't know, or changed", async () => {
    const bytes = await unlinkedSeal(vouching, ["act"]);
    const refused = { ok: false, reason: "it isn't from an issuer this reader knows, or it was changed" };
    expect(await checkUnlinked(bytes, { now: NOW, trusted: [stranger.publicKey] })).toEqual(refused);
    expect(await checkUnlinked(bytes, { now: NOW, trusted: [] })).toEqual(refused);
    const forged = Uint8Array.from(bytes);
    forged.set(utf8ToBytes("close"), where(bytes, "merge"));
    expect(await checkUnlinked(forged, { now: NOW, trusted: [key.publicKey] })).toEqual(refused);
    // How it stands and when are under the signature, and so is every byte of the proof that was tried.
    for (const at of [1, 5, 40, 200, bytes.length - 1]) {
      const changed = Uint8Array.from(bytes);
      changed[at]! ^= 1;
      expect((await checkUnlinked(changed, { now: NOW, trusted: [key.publicKey] })).ok).toBe(false);
    }
    // A field can't be shown in another's place.
    const moved = Uint8Array.from(bytes);
    moved[8] = 2;
    expect(await checkUnlinked(moved, { now: NOW, trusted: [key.publicKey] })).toMatchObject({ ok: false, reason: expect.stringContaining("another's place") });
    expect((await checkUnlinked(bytes.subarray(0, 200), { now: NOW, trusted: [key.publicKey] })).ok).toBe(false);
  });

  it("answers one reader's challenge and no other's", async () => {
    const challenge = { code: "7K3M9QXA", who: "Front desk" };
    const bytes = await unlinkedSeal(vouching, ["act"], challenge);
    expect(await checkUnlinked(bytes, { now: NOW, trusted: [key.publicKey], challenge })).toMatchObject({ ok: true, answered: true, named: true, now: { good: true } });
    expect(await checkUnlinked(bytes, { now: NOW, trusted: [key.publicKey], challenge: { code: "7K3M9QXB", who: "Front desk" } })).toEqual({ ok: false, reason: "it isn't from an issuer this reader knows, it was changed, or it answers another challenge" });
    expect(await checkUnlinked(bytes, { now: NOW, trusted: [key.publicKey], challenge: { code: "7K3M9QXA", who: "Back door" } })).toMatchObject({ ok: false });
    expect(await checkUnlinked(bytes, { now: NOW, trusted: [key.publicKey] })).toEqual({ ok: false, reason: "it answers a challenge, and this reader set none" });
    // A code that was typed in has no name with it.
    const typed = await unlinkedSeal(vouching, ["act"], { code: "7k3m 9qxa" });
    expect(await checkUnlinked(typed, { now: NOW, trusted: [key.publicKey], challenge })).toMatchObject({ ok: true, answered: true, named: false });
    // One that answers nothing isn't good for a reader that asked.
    expect(await checkUnlinked(await unlinkedSeal(vouching, ["act"]), { now: NOW, trusted: [key.publicKey], challenge })).toEqual({ ok: false, reason: "it doesn't answer this reader's challenge" });
    // The holder made every one of these from one signature, without going back to the issuer.
  });

  it("says when the permission was taken back, ran out, or the seal is old", async () => {
    const revoked = await vouchUnlinked(key, grant, { status: "revoked", at: NOW - 5 });
    expect(await checkUnlinked(await unlinkedSeal(revoked, ["act"]), { now: NOW, trusted: [key.publicKey] })).toMatchObject({ ok: true, now: { good: false, reason: "revoked" } });
    const bytes = await unlinkedSeal(vouching, ["act", "exp"]);
    expect(await checkUnlinked(bytes, { now: 1761736500, trusted: [key.publicKey] })).toMatchObject({ ok: true, now: { good: false, reason: "expired" } });
    expect(await checkUnlinked(bytes, { now: NOW + 80, trusted: [key.publicKey] })).toMatchObject({ ok: true, now: { good: true } });
    expect(await checkUnlinked(bytes, { now: NOW + 81, trusted: [key.publicKey] })).toMatchObject({ ok: true, now: { good: undefined, reason: "this seal is old" } });
    // Everything an issuer signs in one minute says the same time.
    expect((await vouchUnlinked(key, grant, { status: "active", at: NOW - 39 })).at).toBe(vouching.at);
    await expect(vouchUnlinked(key, grant, { status: "active", at: -1 })).rejects.toThrow(/doesn't fit/);
  });
});
