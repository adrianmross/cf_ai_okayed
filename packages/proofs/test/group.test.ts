import { hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import type { GrantDraft } from "@okayed/engine";
import { buildGrant, publicKeyOf, saltFacts } from "@okayed/grant";
import { describe, expect, it } from "vitest";
import { checkGroup, groupSeal } from "../src/index.ts";

const SECRETS = ["11", "22", "5e"].map((byte) => hexToBytes(byte.repeat(32)));
const GROUP = SECRETS.map(publicKeyOf);
const NOW = 1761735640;
const draft: GrantDraft = {
  aud: "agent:assistant", act: "github.pr.merge", res: ["github:example/app/pull/182@3f9a1c2e4b5d6f708192a3b4c5d6e7f801234567"], when: [{ c: "checks.pass" }],
  nbf: 1761735600, exp: 1761736500, uses: 2, risk: "high", from: { utterance: "merge 182 once the checks pass", request: "r_7d1e2f3a4b5c6d7e" },
};
const grant = buildGrant(draft, GROUP[1]!, { method: "web-click", at: 1761735598 }, "b3a9e0f1c2d34e5f");
const salted = saltFacts(grant);
const seal = (by = SECRETS[1]!, stands: { status: "active" | "revoked"; at: number } = { status: "active", at: NOW - 5 }, show: ("act" | "risk" | "exp")[] = ["act"]) => groupSeal(GROUP, by, stands, salted, show);
const where = (bytes: Uint8Array, text: string) => {
  const find = utf8ToBytes(text);
  return bytes.findIndex((_, i) => find.every((b, j) => bytes[i + j] === b));
};

describe("a seal from one of a group", () => {
  it("shows that someone in the group vouched, what they chose to show, and not who", () => {
    const bytes = seal();
    expect(checkGroup(bytes, { now: NOW, ring: GROUP })).toEqual({ ok: true, group: 3, shown: { act: "github.pr.merge" }, hidden: 7, now: { good: true, at: NOW - 5 } });
    // Whoever of them signs, the answer is the same, and the seal is as long.
    for (const by of SECRETS) {
      const theirs = seal(by);
      expect(theirs.length).toBe(bytes.length);
      expect(checkGroup(theirs, { now: NOW, ring: GROUP })).toEqual(checkGroup(bytes, { now: NOW, ring: GROUP }));
    }
    // Neither the permission's id nor its issuer's key is in it, nor what was kept back.
    for (const hidden of [hexToBytes(grant.id), hexToBytes(grant.iss)]) expect(bytes.findIndex((_, i) => hidden.every((b, j) => bytes[i + j] === b))).toBe(-1);
    for (const hidden of ["agent:assistant", "example/app", "checks.pass"]) expect(where(bytes, hidden)).toBe(-1);
    expect(bytes.length).toBeLessThan(240);
  });

  it("is refused from outside the group, for another group, or changed", () => {
    expect(() => seal(hexToBytes("7a".repeat(32)))).toThrow(/isn't in the ring/);
    const bytes = seal();
    const others = [GROUP[0]!, GROUP[1]!, publicKeyOf(hexToBytes("7a".repeat(32)))];
    expect(checkGroup(bytes, { now: NOW, ring: others })).toEqual({ ok: false, reason: "nobody in this group signed it, or what it shows was changed" });
    expect(checkGroup(bytes, { now: NOW, ring: GROUP.slice(0, 2) })).toEqual({ ok: false, reason: "it was signed for a group of 3, and this reader knows one of 2" });
    const forged = Uint8Array.from(bytes);
    forged.set(utf8ToBytes("close"), where(bytes, "merge"));
    expect(checkGroup(forged, { now: NOW, ring: GROUP }).ok).toBe(false);
    // How it stands and when are under the signature too.
    for (const at of [1, 5, 6, 40]) {
      const changed = Uint8Array.from(bytes);
      changed[at]! ^= 1;
      expect(checkGroup(changed, { now: NOW, ring: GROUP }).ok).toBe(false);
    }
    expect(checkGroup(bytes.subarray(0, 100), { now: NOW, ring: GROUP }).ok).toBe(false);
    expect(checkGroup(Uint8Array.of(7), { now: NOW, ring: GROUP }).ok).toBe(false);
  });

  it("goes stale, and says when the permission was taken back or has run out", () => {
    expect(checkGroup(seal(), { now: NOW + 70, ring: GROUP })).toMatchObject({ ok: true, now: { good: undefined } });
    expect(checkGroup(seal(SECRETS[0]!, { status: "revoked", at: NOW }), { now: NOW, ring: GROUP })).toMatchObject({ ok: true, now: { good: false, reason: "revoked" } });
    expect(checkGroup(seal(SECRETS[2]!, { status: "active", at: 1761736500 }, ["exp"]), { now: 1761736501, ring: GROUP })).toMatchObject({ ok: true, shown: { exp: 1761736500 }, now: { good: false, reason: "expired" } });
    expect(checkGroup(groupSeal(GROUP, SECRETS[0]!, { status: "active", at: NOW }, salted, []), { now: NOW, ring: GROUP })).toMatchObject({ ok: true, shown: {}, hidden: 8 });
  });
});
