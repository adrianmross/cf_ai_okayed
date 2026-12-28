import { hexToBytes } from "@noble/hashes/utils.js";
import type { GrantDraft } from "@okayed/engine";
import { describe, expect, it } from "vitest";
import {
  answerOf, answerTo, buildGrant, challengeFor, challengeSeal, checkApprover, checkCode, checkProof, dealQuorum, grantEvent, grantProof, grantTemplate, markOf, newChallenge, openGrantEvent, packGrant, publicKeyOf, quorumCommit,
  quorumPart, quorumSign, readChallenge, readProof, stampOf, statusEvent, statusTemplate, verifyEvent, type Challenge, type Grant, type GrantStatus, type NostrEvent,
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

describe("who approved it", () => {
  it("says no approver app was used when none was, and reads a broken proof as no proof", () => {
    const seen = checkProof(stampOf(said()), { now: NOW, held: [signed], trusted: [ISS] });
    expect(seen).toMatchObject({ ok: true, approver: { ok: false, reason: "no approver app was used" } });
    const claimed = { ...grant, assurance: { method: "approver" as const, at: grant.assurance.at, proof: { approver: ISS, event: { kind: 4845 } } } };
    expect(checkApprover(claimed)).toEqual({ ok: false, reason: "the app's approval isn't a signed approval" });
    expect(checkApprover({ ...claimed, assurance: { ...claimed.assurance, proof: undefined } }).ok).toBe(false);
  });
});

describe("a challenge and its answer", () => {
  const asked: Challenge = { code: "K7QM2X9D", who: "Front desk" };
  const answer = (c: Challenge = asked, over: Partial<GrantStatus> = {}, key = SK) => statusEvent(answerTo({ v: 0, grant: grant.id, status: "active", used: 1, at: NOW - 2, ...over }, c), key);

  it("is good for the reader that asked, and as short as a stamp", () => {
    const bytes = answerOf(answer());
    expect(bytes.length).toBe(79);
    expect(checkProof(bytes, { now: NOW, held: [signed], trusted: [ISS], challenge: asked })).toMatchObject({ ok: true, kind: "answer", found: true, known: true, id: grant.id, now: { good: true, at: NOW - 2, left: 1 } });
  });

  it("says whether it names the reader: a code that was typed in has no name with it", () => {
    const check = (bytes: Uint8Array, challenge: Challenge) => checkProof(bytes, { now: NOW, held: [signed], challenge });
    expect(check(answerOf(answer()), asked)).toMatchObject({ ok: true, named: true });
    // The holder typed the eight characters, so their device never saw who was asking.
    const typed = answerOf(answer(readChallenge("k7qm 2x9d")));
    expect(check(typed, asked)).toMatchObject({ ok: true, kind: "answer", named: false, now: { good: true } });
    expect(check(typed, { code: "K7QM2X9D" })).toMatchObject({ ok: true, named: false });
    expect(check(typed, { code: "K7QM2X9E", who: "Front desk" }).ok).toBe(false);
  });

  it("is no good to any other reader: a seal filmed in one place doesn't pass in another", () => {
    const bytes = answerOf(answer());
    for (const other of [{ code: "K7QM2X9E", who: "Front desk" }, { code: "K7QM2X9D" }, { code: "K7QM2X9D", who: "Back door" }]) {
      expect(checkProof(bytes, { now: NOW, held: [signed], challenge: other })).toEqual({ ok: false, reason: "the answer isn't its issuer's, or it's to another challenge" });
    }
    expect(checkProof(bytes, { now: NOW, held: [signed] })).toEqual({ ok: false, reason: "it answers a challenge, and this reader set none" });
  });

  it("is the only thing a reader that asked will take", () => {
    const said1 = said({ used: 1 });
    for (const bytes of [markOf(grant), stampOf(said1), grantProof(signed, said1)]) {
      expect(checkProof(bytes, { now: NOW, held: [signed], trusted: [ISS], challenge: asked })).toEqual({ ok: false, reason: "it doesn't answer this reader's challenge" });
    }
    expect(checkProof(challengeSeal(asked), { now: NOW, held: [signed], challenge: asked }).ok).toBe(false);
  });

  it("can't be made from a stamp, or a stamp from it", () => {
    // The same facts and time as an answer, signed without the challenge.
    const plain = stampOf(said({ used: 1, at: NOW - 2 }));
    const dressed = plain.slice();
    dressed[0] = 4;
    expect(checkProof(dressed, { now: NOW, held: [signed], challenge: asked }).ok).toBe(false);
    expect(() => answerOf(said())).toThrow();
    expect(() => stampOf(answer())).toThrow();
    const undressed = answerOf(answer()).slice();
    undressed[0] = 2;
    expect(checkProof(undressed, { now: NOW, held: [signed] })).toEqual({ ok: false, reason: "the stamp isn't its issuer's" });
  });

  it("is refused from anyone but the issuer, and goes stale like a stamp", () => {
    expect(checkProof(answerOf(answer(asked, {}, hexToBytes("55".repeat(32)))), { now: NOW, held: [signed], challenge: asked }).ok).toBe(false);
    expect(checkProof(answerOf(answer()), { now: NOW + 300, held: [signed], challenge: asked })).toMatchObject({ now: { good: undefined, reason: "this code is old" } });
    expect(checkProof(answerOf(answer(asked, { status: "revoked" })), { now: NOW, held: [signed], challenge: asked })).toMatchObject({ now: { good: false, reason: "revoked" } });
  });

  it("can bring the grant with it, for a reader that has never seen the permission", () => {
    const bytes = answerOf(answer(), signed);
    expect(readProof(bytes)).toMatchObject({ kind: "answer", event: signed });
    expect(checkProof(bytes, { now: NOW, trusted: [ISS], challenge: asked })).toMatchObject({ ok: true, kind: "answer", found: true, known: true, grant, now: { good: true, left: 1 } });
    expect(checkProof(bytes, { now: NOW, challenge: { code: "00000000" } }).ok).toBe(false);
    for (const at of [3, 20, 60, 100, 180, bytes.length - 3]) {
      const edited = bytes.slice();
      edited[at]! ^= 4;
      const check = checkProof(edited, { now: NOW, trusted: [ISS], challenge: asked });
      expect(check.ok && check.found && check.now.good === true).toBe(false);
    }
  });

  it("travels as a small seal or as eight characters someone types", () => {
    const c = newChallenge("  Front\tdesk ");
    expect(c.code).toMatch(/^[0-9A-HJKMNP-TV-Z]{8}$/);
    expect(c.who).toBe("Front desk");
    expect(newChallenge().code).not.toBe(c.code);
    // The smallest still seal holds 40 bytes.
    expect(challengeSeal({ code: c.code, who: "x".repeat(34) }).length).toBe(40);
    expect(() => newChallenge("x".repeat(35))).toThrow();
    expect(readChallenge(challengeSeal(c))).toEqual(c);
    expect(readChallenge(challengeSeal({ code: c.code }))).toEqual({ code: c.code });
    expect(readChallenge("k7qm-2x9d")).toEqual({ code: "K7QM2X9D" });
    expect(readChallenge(" kl0o 1i2z ")).toEqual({ code: "K100112Z" });
    expect(challengeFor(asked)).toBe("K7QM2X9D Front desk");
    for (const bad of ["K7QM2X9", "K7QM2X9DD", "K7QM2X9U", ""]) expect(() => readChallenge(bad)).toThrow();
    expect(() => readChallenge(markOf(grant))).toThrow();
    for (let i = 0; i < 200; i++) {
      const five = Uint8Array.from({ length: 5 }, (_, k) => (i * 37 + k * 91 + (i >> k)) & 255);
      const made = newChallenge(undefined, (b) => (b.set(five), b));
      expect(challengeSeal(made).subarray(1, 6)).toEqual(five);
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
