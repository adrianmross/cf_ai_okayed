import { p256 } from "@noble/curves/nist.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { concatBytes, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import type { GrantDraft } from "@okayed/engine";
import { describe, expect, it } from "vitest";
import { buildGrant, checkCode, checkPasskey, fromCode, grantEvent, jcs, packGrant, publicKeyOf, sha256Hex, signEvent, statusEvent, toCode, unpackGrant, type Assurance, type Grant } from "../src/index.ts";

const SK = hexToBytes("22".repeat(32));
const ISS = publicKeyOf(SK);
const NOW = 1761735640;
const draft: GrantDraft = {
  aud: "agent:assistant", act: "github.pr.merge", res: ["github:adrianmross/okayed/pull/182@3f9a1c2e4b5d6f708192a3b4c5d6e7f801234567"], when: [{ c: "checks.pass" }],
  nbf: 1761735600, exp: 1761736500, uses: 2, risk: "high", from: { utterance: "I approve merging #182 once CI passes", request: "r_7d1e2f3a4b5c6d7e" },
};
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const DEVICE = hexToBytes("33".repeat(32));

/** What a real passkey returns for a card, signed by a key of our own. */
function passkey(proposed: GrantDraft, { flags = 5, origin = "https://okayed.example", extra = "", rpID = "okayed.example" } = {}): Assurance {
  const binding = { v: 0 as const, card: "c_0123456789abcdef", draft: sha256Hex(jcs(proposed)), nonce: "a1b2c3d4e5f60718" };
  const client = utf8ToBytes(`{"type":"webauthn.get","challenge":"${b64(sha256(utf8ToBytes(jcs(binding))))}","origin":"${origin}","crossOrigin":false${extra}}`);
  const auth = concatBytes(sha256(utf8ToBytes(rpID)), Uint8Array.of(flags, 0, 0, 0, 7));
  const point = p256.getPublicKey(DEVICE, false);
  const signature = p256.sign(concatBytes(auth, sha256(client)), DEVICE, { format: "der", lowS: false });
  return {
    method: "webauthn", at: 1761735598,
    proof: {
      credential: b64(hexToBytes("44".repeat(20))), publicKey: b64(concatBytes(hexToBytes("a5010203262001215820"), point.slice(1, 33), hexToBytes("225820"), point.slice(33))),
      rpID, origin, binding, response: { clientDataJSON: b64(client), authenticatorData: b64(auth), signature: b64(signature) },
    },
  };
}
/** Proposed 37 seconds before it was granted. */
const proposed = { ...draft, nbf: draft.nbf - 37, exp: draft.exp - 37 };
const make = (a: Assurance, d = draft) => grantEvent(buildGrant(d, ISS, a, "b3a9e0f1c2d34e5f"), SK);
const signed = make(passkey(proposed));
const idOf = (e: { content: string }) => (JSON.parse(e.content) as Grant).id;
const status = (e = signed, at = NOW - 5, used = 0, s: "active" | "used" | "revoked" = "active") => statusEvent({ v: 0, grant: idOf(e), status: s, used, at }, SK);

describe("a grant packed for a camera", () => {
  it("comes back as the very same event, for every way of approving", () => {
    for (const a of [
      passkey(proposed), passkey(proposed, { extra: ',"other_keys_can_be_added_here":"do not compare"' }),
      { method: "web-click", at: 1 }, { method: "policy", at: 1, policy: ["reads", "budget:day"] },
    ] satisfies Assurance[]) {
      const e = make(a);
      expect(unpackGrant(packGrant(e)).event).toEqual(e);
      const said = status(e);
      expect(unpackGrant(fromCode(toCode(packGrant(e, said))))).toEqual({ event: e, status: said });
    }
    const odd = make({ method: "web-click", at: 1 }, { ...draft, when: [{ c: "x", v: -1.5 }], from: { utterance: "はい 🦊 \u0001 __proto__ abcdefabcdefabcdefabcdefabcdefabcd", request: null } });
    expect(unpackGrant(packGrant(odd)).event).toEqual(odd);
  });

  it("fits a code a phone reads, passkey and all", () => {
    expect(packGrant(signed, status()).length).toBeLessThan(600);
    expect(packGrant(signed).length).toBeLessThan(JSON.stringify(signed).length / 3);
  });

  it("uses only what a QR code packs tightly and a link can hold", () => {
    const code = toCode(packGrant(signed));
    expect(code).toMatch(/^[0-9A-Z$*+\-./:]+$/);
    expect(new URL(`https://okayed.example/#${code}`).hash).toBe(`#${code}`);
    expect(fromCode(toCode(Uint8Array.of(255, 255, 255)))).toEqual(Uint8Array.of(255, 255, 255));
    for (const bad of ["a", "::::", ":::", "é00"]) expect(() => fromCode(bad)).toThrow();
  });
});

describe("checking a code", () => {
  const good = packGrant(signed, status());

  it("shows who signed, that a passkey approved exactly this, and that it's good now", () => {
    const c = checkCode(good, { trusted: [ISS], now: NOW });
    expect(c).toMatchObject({ ok: true, known: true, passkey: { ok: true, rpID: "okayed.example" }, now: { good: true, left: 2 } });
    expect(checkCode(good, { now: NOW })).toMatchObject({ ok: true, known: false });
  });

  it("refuses it with any one byte changed", () => {
    for (let i = 0; i < good.length; i++) {
      const bad = Uint8Array.from(good);
      bad[i]! ^= 1;
      expect(checkCode(bad, { trusted: [ISS], now: NOW }).ok, `byte ${i}`).toBe(false);
    }
  });

  it("refuses it cut short, with something added, or made of nonsense", () => {
    for (const bad of [good.slice(0, -1), good.slice(0, 70), new Uint8Array(0), concatBytes(good, Uint8Array.of(0)), Uint8Array.from({ length: 300 }, (_, i) => (i * 97) & 255), concatBytes(Uint8Array.of(1), new Uint8Array(64), new Uint8Array(500).fill(8))]) {
      expect(checkCode(bad, { now: NOW }).ok).toBe(false);
    }
  });

  it("knows a picture of a code from a fresh one", () => {
    expect(checkCode(good, { now: NOW + 61 })).toMatchObject({ ok: true, now: { good: undefined, reason: "this code is old" } });
    expect(checkCode(packGrant(signed), { now: NOW })).toMatchObject({ ok: true, now: { good: undefined } });
    expect(checkCode(good, { now: draft.exp })).toMatchObject({ now: { good: false, reason: "expired" } });
    // Dated ahead, it would stay fresh for longer.
    expect(checkCode(packGrant(signed, status(signed, NOW + 600)), { now: NOW })).toMatchObject({ now: { good: undefined } });
    expect(checkCode(packGrant(signed, status(signed, NOW - 1, 0, "revoked")), { now: NOW + 9999 })).toMatchObject({ now: { good: false, reason: "revoked" } });
  });

  it("takes a status only from the grant's own issuer, about that grant", () => {
    const other = hexToBytes("55".repeat(32));
    const theirs = statusEvent({ v: 0, grant: idOf(signed), status: "active", used: 0, at: NOW }, other);
    expect(() => packGrant(signed, theirs)).toThrow();
    const forged = concatBytes(good.slice(0, good.length - 80), good.slice(good.length - 80).map((b, i) => (i === 20 ? b ^ 4 : b)));
    expect(checkCode(forged, { trusted: [ISS], now: NOW }).ok).toBe(false);
  });

  it("doesn't take a passkey's yes to something else", () => {
    const of = (a: Assurance, d = draft) => checkPasskey(JSON.parse(make(a, d).content) as Grant);
    expect(of(passkey(proposed)).ok).toBe(true);
    // The issuer signs these, so only the passkey's own signature shows what's wrong.
    expect(of(passkey(proposed), { ...draft, uses: 50 })).toMatchObject({ ok: false });
    expect(of(passkey(proposed), { ...draft, exp: draft.exp + 60 })).toMatchObject({ ok: false });
    expect(of(passkey(proposed, { flags: 1 }))).toMatchObject({ ok: false, reason: "the passkey didn't verify its owner" });
    expect(of(passkey(proposed, { origin: "https://evil.example" }))).toMatchObject({ ok: false });
    const swapped = passkey(proposed);
    (swapped.proof as { response: { signature: string } }).response.signature = (passkey({ ...proposed, uses: 1 }).proof as { response: { signature: string } }).response.signature;
    expect(of(swapped)).toMatchObject({ ok: false });
  });

  it("doesn't mistake another kind of event for a status", () => {
    const wrong = signEvent({ kind: 4842, created_at: NOW, tags: [["x", idOf(signed)]], content: status().content }, SK);
    expect(() => packGrant(signed, wrong)).toThrow();
  });
});
