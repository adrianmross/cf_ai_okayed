import { alsoSign, buildGrant, grantEvent, holderOf, publicKeyOf, toB64, type KeyHolder } from "@okayed/grant";
import "@okayed/grant/pq";
import { importJWK, jwtVerify } from "jose";
import { describe, expect, it } from "vitest";
import { checkCredential, didJwk, grantCredential } from "../src/index.ts";
import { NOW, SHA } from "./helpers.ts";

const sk = new Uint8Array(32).fill(5);
const iss = publicKeyOf(sk);
const PR = `github:acme/web/pull/7@${SHA}`;
const g = buildGrant({ aud: "agent:ci", act: "github.pr.merge", res: [PR], when: [{ c: "checks.pass" }], nbf: NOW, exp: NOW + 900, uses: 1, risk: "high", from: { utterance: "merge it", request: "r_1" } }, iss, { method: "web-click", at: NOW }, "00ff00ff00ff00ff");
const holders = [holderOf("ed25519", new Uint8Array(32).fill(1)), holderOf("p256", new Uint8Array(32).fill(2)), holderOf("ml-dsa-44", new Uint8Array(32).fill(3))];
const signed = await alsoSign(grantEvent(g, sk), holders);
const keyOf = (h: KeyHolder) => ({ alg: h.alg, key: toB64(h.key) });

describe("a grant as a verifiable credential", () => {
  it("checks all the way down, in each suite", async () => {
    for (const h of holders) {
      const jwt = await grantCredential(signed, h);
      const check = checkCredential(jwt, { now: NOW + 1, trusted: [iss], keys: holders.map(keyOf), need: "all" });
      expect(check).toMatchObject({ ok: true, alg: h.alg, known: true, algs: ["bip340", "ed25519", "p256", "ml-dsa-44"], grant: { id: g.id } });
    }
  });

  it("is a JWT that a JOSE library with no idea of okayed verifies", async () => {
    for (const h of holders.slice(0, 2)) {
      const jwt = await grantCredential(signed, h);
      const { payload, protectedHeader } = await jwtVerify(jwt, (header) => importJWK(header.jwk!, header.alg), { currentDate: new Date((NOW + 1) * 1000), typ: "vc+jwt" });
      expect(protectedHeader.alg).toBe(h.alg === "p256" ? "ES256" : "EdDSA");
      expect(payload).toMatchObject({ iss: didJwk(keyOf(h)), sub: "agent:ci", type: ["VerifiableCredential", "OkayedGrant"], validUntil: "2025-10-29T11:15:00Z", credentialSubject: { act: "github.pr.merge", res: [PR] } });
    }
  });

  it("can't be made by a key that didn't sign the grant", async () => {
    const stranger = holderOf("ed25519", new Uint8Array(32).fill(9));
    await expect(grantCredential(signed, stranger)).rejects.toThrow(/didn't sign/);
    // Someone wraps another's grant in a credential of their own by adding a signature beside it.
    const wrapped = await grantCredential({ event: signed.event, also: [...signed.also, ...(await alsoSign(signed.event, [stranger])).also] }, stranger);
    expect(checkCredential(wrapped, { now: NOW + 1 })).toMatchObject({ ok: true });
    expect(checkCredential(wrapped, { now: NOW + 1, keys: holders.map(keyOf) })).toEqual({ ok: false, reason: "the credential's key didn't sign the grant inside" });
  });

  it("refuses one that's changed, expired or says more than the grant", async () => {
    const jwt = await grantCredential(signed, holders[0]!);
    expect(checkCredential(jwt, { now: NOW + 900 })).toEqual({ ok: false, reason: "expired" });
    const [h, p, s] = jwt.split(".") as [string, string, string];
    const payload = JSON.parse(Buffer.from(p, "base64url").toString());
    payload.credentialSubject.res = ["github:acme/web"];
    const changed = `${h}.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.${s}`;
    expect(checkCredential(changed, { now: NOW + 1 })).toEqual({ ok: false, reason: "the credential's signature is wrong" });
    expect(checkCredential("a.b", { now: NOW })).toMatchObject({ ok: false });
  });
});
