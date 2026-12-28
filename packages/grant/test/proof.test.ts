import { hexToBytes } from "@noble/hashes/utils.js";
import type { GrantDraft } from "@okayed/engine";
import { describe, expect, it } from "vitest";
import {
  buildGrant, checkCode, checkProof, dealQuorum, grantEvent, grantProof, grantTemplate, markOf, openGrantEvent, packGrant, publicKeyOf, quorumCommit, quorumPart, quorumSign, readProof, stampOf,
  statusEvent, statusTemplate, verifyEvent, type Grant, type GrantStatus, type NostrEvent,
} from "../src/index.ts";

const SK = hexToBytes("22".repeat(32));
const ISS = publicKeyOf(SK);
const NOW = 1761735640;
const draft: GrantDraft = {
  aud: "agent:assistant", act: "github.pr.merge", res: ["github:adrianmross/okayed/pull/182@3f9a1c2e4b5d6f708192a3b4c5d6e7f801234567"], when: [{ c: "checks.pass" }],
  nbf: 1761735600, exp: 1761736500, uses: 2, risk: "high", from: { utterance: "I approve merging #182 once CI passes", request: "r_7d1e2f3a4b5c6d7e" },
};
const grant = buildGrant(draft, ISS, { method: "web-click", at: 1761735598 }, "b3a9e0f1c2d34e5f");
const signed = grantEvent(grant, SK);
const said = (over: Partial<GrantStatus> = {}, key = SK) => statusEvent({ v: 0, grant: grant.id, status: "active", used: 0, at: NOW - 5, ...over }, key);

describe("what a seal's lines say", () => {
  it("each kind fits the seal it's meant for", () => {
    // A still seal holds 40 bytes at its small size and 79 at its larger one (packages/weave).
    expect(markOf(grant).length).toBeLessThanOrEqual(40);
    expect(stampOf(said()).length).toBeLessThanOrEqual(79);
    expect(grantProof(signed, said()).length).toBeGreaterThan(79);
  });

  it("comes apart as it was put together", () => {
    expect(readProof(markOf(grant))).toEqual({ kind: "mark", grant: grant.id });
    expect(readProof(markOf(grant.id))).toEqual({ kind: "mark", grant: grant.id });
    const status = said({ status: "used", used: 2 });
    expect(readProof(stampOf(status))).toEqual({ kind: "stamp", grant: grant.id.slice(0, 16), status: "used", used: 2, at: NOW - 5, sig: status.sig });
    expect(readProof(grantProof(signed, status))).toEqual({ kind: "grant", event: signed, status });
    expect(readProof(grantProof(signed))).toEqual({ kind: "grant", event: signed });
  });

  it("refuses what isn't one", () => {
    expect(() => readProof(Uint8Array.of(9, 1, 2))).toThrow();
    expect(() => readProof(markOf(grant).subarray(0, 20))).toThrow();
    expect(() => markOf("9f2c")).toThrow();
    expect(() => stampOf(said({ used: 20000 }))).toThrow();
    expect(checkProof(Uint8Array.of(), { now: NOW }).ok).toBe(false);
    expect(checkProof(Uint8Array.of(2, 1, 2, 3), { now: NOW }).ok).toBe(false);
  });
});

describe("a mark", () => {
  it("names a permission the reader holds, and says nothing about whether it's still good", () => {
    const check = checkProof(markOf(grant), { now: NOW, held: [signed], trusted: [ISS] });
    expect(check).toMatchObject({ ok: true, kind: "mark", found: true, known: true, id: grant.id, grant, now: { good: undefined } });
  });

  it("is only an id to a reader who doesn't hold the permission", () => {
    expect(checkProof(markOf(grant), { now: NOW })).toEqual({ ok: true, kind: "mark", id: grant.id, found: false });
    const other = grantEvent(buildGrant(draft, ISS, { method: "web-click", at: 1 }, "0000000000000001"), SK);
    expect(checkProof(markOf(grant), { now: NOW, held: [other] })).toMatchObject({ found: false });
  });

  it("can't be for a permission that was changed after it was drawn", () => {
    const wider = grantEvent(buildGrant({ ...draft, uses: 50 }, ISS, { method: "web-click", at: 1761735598 }, "b3a9e0f1c2d34e5f"), SK);
    expect(checkProof(markOf(grant), { now: NOW, held: [wider] })).toMatchObject({ found: false });
  });

  it("knows when the permission has run out by itself", () => {
    expect(checkProof(markOf(grant), { now: grant.exp, held: [signed] })).toMatchObject({ now: { good: false, reason: "expired" } });
  });
});

describe("a stamp", () => {
  it("shows the permission was good a moment ago, on its issuer's word", () => {
    const check = checkProof(stampOf(said({ used: 1 })), { now: NOW, held: [signed], trusted: [ISS] });
    expect(check).toMatchObject({ ok: true, kind: "stamp", found: true, known: true, id: grant.id, now: { good: true, at: NOW - 5, left: 1 } });
  });

  it("says the same as the whole grant would", () => {
    for (const status of [said(), said({ used: 2, status: "used" }), said({ status: "revoked" }), said({ at: NOW - 600 })]) {
      for (const now of [NOW, NOW + 120, grant.exp + 1, grant.nbf - 600]) {
        const whole = checkCode(packGrant(signed, status), { now, trusted: [ISS] });
        const stamp = checkProof(stampOf(status), { now, held: [signed], trusted: [ISS] });
        const moving = checkProof(grantProof(signed, status), { now, trusted: [ISS] });
        expect(whole.ok && stamp.ok && stamp.found && moving.ok && moving.found).toBe(true);
        if (!whole.ok || !stamp.ok || !stamp.found || !moving.ok || !moving.found) continue;
        expect(stamp.now).toEqual(whole.now);
        expect(moving.now).toEqual(whole.now);
        expect(stamp.grant).toEqual(whole.grant);
      }
    }
  });

  it("goes stale: a photograph of a seal isn't the seal", () => {
    expect(checkProof(stampOf(said()), { now: NOW + 300, held: [signed] })).toMatchObject({ now: { good: undefined, reason: "this code is old" } });
  });

  it("is refused when anyone but the issuer signed it, or a byte of it was changed", () => {
    const forged = stampOf(said({}, hexToBytes("55".repeat(32))));
    expect(checkProof(forged, { now: NOW, held: [signed] })).toEqual({ ok: false, reason: "the stamp isn't its issuer's" });
    const real = stampOf(said({ status: "revoked" }));
    // Revoked, made to read as active.
    const edited = real.slice();
    edited[9] = edited[9]! & 0x3f;
    expect(checkProof(real, { now: NOW, held: [signed] })).toMatchObject({ now: { good: false, reason: "revoked" } });
    expect(checkProof(edited, { now: NOW, held: [signed] })).toEqual({ ok: false, reason: "the stamp isn't its issuer's" });
    const later = real.slice();
    later[14]! ^= 1;
    expect(checkProof(later, { now: NOW, held: [signed] }).ok).toBe(false);
  });

  it("is only the start of an id to a reader who doesn't hold the permission", () => {
    expect(checkProof(stampOf(said()), { now: NOW })).toEqual({ ok: true, kind: "stamp", id: grant.id.slice(0, 16), found: false });
  });

  it("is the status event's own signature, not a new one", () => {
    const status = said();
    const read = readProof(stampOf(status));
    expect(read.kind === "stamp" && read.sig).toBe(status.sig);
    const again: NostrEvent = { ...statusTemplate(JSON.parse(status.content) as GrantStatus), pubkey: ISS, id: status.id, sig: status.sig };
    expect(verifyEvent(again)).toBe(true);
  });
});

describe("the whole grant", () => {
  it("is checked with nothing else in hand", () => {
    const check = checkProof(grantProof(signed, said()), { now: NOW, trusted: [ISS] });
    expect(check).toMatchObject({ ok: true, kind: "grant", found: true, known: true, grant, now: { good: true, left: 2 } });
    expect(checkProof(grantProof(signed, said()), { now: NOW })).toMatchObject({ known: false });
  });

  it("is refused with a byte changed", () => {
    const bytes = grantProof(signed, said());
    for (const at of [1, 40, 70, 120, bytes.length - 70, bytes.length - 2]) {
      const edited = bytes.slice();
      edited[at]! ^= 4;
      const check = checkProof(edited, { now: NOW, trusted: [ISS] });
      expect(check.ok && check.found && check.now.good === true && JSON.stringify(check.grant) !== JSON.stringify(grant)).toBe(false);
      if (check.ok && check.found) expect(check.grant).toEqual(grant);
    }
  });
});

describe("a key held in parts", () => {
  it("signs a grant that's checked and drawn like any other", () => {
    for (let round = 0; round < 6; round++) {
      const quorum = dealQuorum(2, ["phone", "laptop", "okayed"]);
      const g: Grant = buildGrant(draft, quorum.pubkey, { method: "web-click", at: 1761735598 }, "b3a9e0f1c2d34e5f");
      const template = grantTemplate(g);
      const signers = round % 2 ? ["phone", "okayed"] : ["laptop", "phone"];
      const first = signers.map((name) => ({ name, ...quorumCommit(quorum.shares[name]!) }));
      const commitments = first.map((f) => f.commitment);
      const parts = Object.fromEntries(first.map((f) => [f.commitment.identifier, quorumPart(template, quorum, quorum.shares[f.name]!, f.nonces, commitments)]));
      const event = quorumSign(template, quorum, commitments, parts);
      expect(verifyEvent(event)).toBe(true);
      expect(openGrantEvent(event, [quorum.pubkey])).toMatchObject({ ok: true });
      expect(event.sig).toHaveLength(128);
      expect(checkProof(grantProof(event), { now: NOW, trusted: [quorum.pubkey] })).toMatchObject({ ok: true, known: true });
      expect(checkProof(markOf(g), { now: NOW, held: [event] })).toMatchObject({ found: true });
    }
  });

  it("can't be signed by fewer than it takes", () => {
    const quorum = dealQuorum(2, ["phone", "laptop", "okayed"]);
    const template = grantTemplate(buildGrant(draft, quorum.pubkey, { method: "web-click", at: 1 }, "b3a9e0f1c2d34e5f"));
    const alone = quorumCommit(quorum.shares.phone!);
    expect(() => {
      const part = quorumPart(template, quorum, quorum.shares.phone!, alone.nonces, [alone.commitment]);
      const event = quorumSign(template, quorum, [alone.commitment], { [alone.commitment.identifier]: part });
      if (!verifyEvent(event)) throw new Error("not a signature");
    }).toThrow();
  });

  it("is refused if one signer's part is for another grant", () => {
    const quorum = dealQuorum(2, ["phone", "laptop", "okayed"]);
    const template = grantTemplate(buildGrant(draft, quorum.pubkey, { method: "web-click", at: 1 }, "b3a9e0f1c2d34e5f"));
    const wider = grantTemplate(buildGrant({ ...draft, uses: 50 }, quorum.pubkey, { method: "web-click", at: 1 }, "b3a9e0f1c2d34e5f"));
    const a = quorumCommit(quorum.shares.phone!);
    const b = quorumCommit(quorum.shares.laptop!);
    const commitments = [a.commitment, b.commitment];
    const parts = {
      [a.commitment.identifier]: quorumPart(wider, quorum, quorum.shares.phone!, a.nonces, commitments),
      [b.commitment.identifier]: quorumPart(template, quorum, quorum.shares.laptop!, b.nonces, commitments),
    };
    expect(() => {
      const event = quorumSign(wider, quorum, commitments, parts);
      if (!verifyEvent(event)) throw new Error("not a signature");
    }).toThrow();
  });
});
