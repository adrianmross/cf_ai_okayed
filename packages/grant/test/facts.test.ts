import { hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import type { GrantDraft } from "@okayed/engine";
import { describe, expect, it } from "vitest";
import { buildGrant, checkFacts, checkProof, factStatus, factsOf, FACTS, grantEvent, leafOf, openStatus, publicKeyOf, saltFacts, showFacts, statusEvent, type FactName, type GrantStatus } from "../src/index.ts";

const SK = hexToBytes("22".repeat(32));
const ISS = publicKeyOf(SK);
const NOW = 1761735640;
const draft: GrantDraft = {
  aud: "agent:assistant", act: "github.pr.merge", res: ["github:adrianmross/okayed/pull/182@3f9a1c2e4b5d6f708192a3b4c5d6e7f801234567"], when: [{ c: "checks.pass" }],
  nbf: 1761735600, exp: 1761736500, uses: 2, risk: "high", from: { utterance: "I approve merging #182 once CI passes", request: "r_7d1e2f3a4b5c6d7e" },
};
const grant = buildGrant(draft, ISS, { method: "web-click", at: 1761735598 }, "b3a9e0f1c2d34e5f");
let n = 0;
const salted = saltFacts(grant, () => Uint8Array.from({ length: 16 }, () => (n = (n * 73 + 41) % 251)));
const show = (...names: FactName[]) => showFacts(salted, names);
const said = (over: Partial<GrantStatus> = {}, key = SK) => statusEvent(factStatus({ v: 0, grant: grant.id, status: "active", used: 1, at: NOW - 5, ...over }, salted), key);
const where = (bytes: Uint8Array, text: string) => {
  const find = utf8ToBytes(text);
  return bytes.findIndex((_, i) => find.every((b, j) => bytes[i + j] === b));
};
const has = (bytes: Uint8Array, text: string) => where(bytes, text) >= 0;
/** Where the shown facts start: after the head. */
const SHOWN = 105;
const NOT_VOUCHED = "it isn't signed by an issuer this reader knows, or it shows something that issuer didn't vouch for";

describe("one fact of a permission, without the rest", () => {
  it("shows what was chosen and nothing else", () => {
    const bytes = factsOf(said(), show("act"));
    expect(checkFacts(bytes, { now: NOW, trusted: [ISS] })).toEqual({
      ok: true, id: grant.id, issuer: ISS, shown: { act: "github.pr.merge" }, hidden: FACTS.length - 1, used: 1, now: { good: true, at: NOW - 5 },
    });
    expect(has(bytes, "github.pr.merge")).toBe(true);
    for (const hidden of ["agent:assistant", "adrianmross/okayed", "checks.pass", "high", "I approve"]) expect(has(bytes, hidden)).toBe(false);
    // A signature, one short fact and three hashes on its way up the tree: a seal that moves for about a second.
    expect(bytes.length).toBeLessThanOrEqual(200);
  });

  it("shows several, or none: then it only says the permission is good", () => {
    const some = checkFacts(factsOf(said(), show("risk", "uses", "exp")), { now: NOW, trusted: [ISS] });
    expect(some).toMatchObject({ ok: true, shown: { risk: "high", uses: 2, exp: 1761736500 }, hidden: 5 });
    const none = factsOf(said(), []);
    expect(checkFacts(none, { now: NOW, trusted: [ISS] })).toMatchObject({ ok: true, shown: {}, hidden: 8, now: { good: true } });
    expect(none.length).toBe(SHOWN + 16);
  });

  it("refuses a fact its issuer didn't vouch for", () => {
    expect(() => factsOf(said(), [{ ...show("uses")[0]!, value: 200 }])).toThrow(/doesn't vouch/);
    const bytes = factsOf(said(), show("act"));
    const forged = Uint8Array.from(bytes);
    forged.set(utf8ToBytes("close"), where(bytes, "merge"));
    expect(checkFacts(forged, { now: NOW, trusted: [ISS] })).toEqual({ ok: false, reason: NOT_VOUCHED });
    // The salt is part of it: the right value under another salt isn't the same fact.
    expect(leafOf({ ...show("act")[0]!, salt: "00".repeat(16) })).not.toBe(leafOf(show("act")[0]!));
    // A fact from another tree, salted afresh, doesn't come to this one's root.
    const elsewhere = saltFacts(grant, () => new Uint8Array(16).fill(9));
    const theirs = factsOf(statusEvent(factStatus({ v: 0, grant: grant.id, status: "active", used: 1, at: NOW - 5 }, elsewhere), SK), showFacts(elsewhere, ["act", "uses"]));
    const mixed = Uint8Array.from([...factsOf(said(), show("act", "uses")).subarray(0, bytes.length), ...theirs.subarray(bytes.length)]);
    expect(checkFacts(mixed, { now: NOW, trusted: [ISS] })).toEqual({ ok: false, reason: "it shows something its issuer didn't vouch for" });
    // And one field can't be shown twice, even with the same value.
    const twice = new Uint8Array(bytes.length * 2 - SHOWN);
    twice.set(bytes);
    twice.set(bytes.subarray(SHOWN), bytes.length);
    twice[SHOWN - 1] = 2;
    expect(checkFacts(twice, { now: NOW, trusted: [ISS] })).toEqual({ ok: false, reason: "it shows two values for one field" });
  });

  it("refuses a seal no issuer the reader knows signed, or one that was changed", () => {
    const bytes = factsOf(said(), show("act"));
    const stranger = factsOf(said({}, hexToBytes("7a".repeat(32))), show("act"));
    expect(checkFacts(stranger, { now: NOW, trusted: [ISS] })).toEqual({ ok: false, reason: NOT_VOUCHED });
    expect(checkFacts(factsOf(said({}, hexToBytes("7a".repeat(32))), []), { now: NOW, trusted: [ISS] })).toEqual({ ok: false, reason: "it isn't signed by an issuer this reader knows" });
    expect(checkFacts(bytes, { now: NOW, trusted: [] }).ok).toBe(false);
    // The id, the state, the time, a hash: each is under the signature.
    for (const at of [5, 33, 37, 110]) {
      const changed = Uint8Array.from(bytes);
      changed[at]! ^= 1;
      expect(checkFacts(changed, { now: NOW, trusted: [ISS] }).ok).toBe(false);
    }
    expect(checkFacts(bytes.subarray(0, 150), { now: NOW, trusted: [ISS] }).ok).toBe(false);
    expect(checkFacts(Uint8Array.from([...bytes, 0]), { now: NOW, trusted: [ISS] }).ok).toBe(false);
    expect(checkFacts(Uint8Array.of(6, 1, 2), { now: NOW, trusted: [ISS] }).ok).toBe(false);
  });

  it("goes stale as a stamp does, and says so when the permission was taken back", () => {
    const bytes = factsOf(said(), show("act"));
    expect(checkFacts(bytes, { now: NOW + 70, trusted: [ISS] })).toMatchObject({ ok: true, now: { good: undefined, reason: "this seal is old" } });
    expect(checkFacts(factsOf(said({ status: "revoked" }), show("act")), { now: NOW, trusted: [ISS] })).toMatchObject({ ok: true, now: { good: false, reason: "revoked" } });
    expect(checkFacts(factsOf(said({ at: 1761736500 }), show("exp")), { now: 1761736501, trusted: [ISS] })).toMatchObject({ ok: true, now: { good: false, reason: "expired" } });
  });

  it("is an ordinary status to someone who holds the grant, and not a proof to checkProof", () => {
    expect(openStatus(said(), grant).ok).toBe(true);
    const check = checkProof(factsOf(said(), show("act")), { now: NOW, trusted: [ISS], held: [grantEvent(grant, SK)] });
    expect(check).toEqual({ ok: false, reason: "this shows single facts of a permission, which checkFacts reads" });
  });
});
