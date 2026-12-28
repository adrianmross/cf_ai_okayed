import { p256 } from "@noble/curves/nist.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { describe, expect, it } from "vitest";
import { alsoMessage, checkAlso, signEvent, toB64 } from "../src/index.ts";
import { assertionChallenge, packAssertion, webauthnP256 } from "../src/webauthn.ts";

const SECRET = new Uint8Array(32).fill(3);
const key = webauthnP256.publicKey(SECRET);
const event = signEvent({ kind: 4845, created_at: 1_761_735_600, tags: [["verdict", "allow"]], content: "{}" }, new Uint8Array(32).fill(7));
const message = alsoMessage(event, "webauthn-p256");

function assertion({ flags = 0x05, type = "webauthn.get", over = message } = {}) {
  const clientData = new TextEncoder().encode(JSON.stringify({ type, challenge: toB64(assertionChallenge(over)), origin: "https://app.example", crossOrigin: false }));
  const authData = new Uint8Array(37);
  authData.set(sha256(new TextEncoder().encode("app.example")));
  authData[32] = flags;
  const signature = p256.sign(new Uint8Array([...authData, ...sha256(clientData)]), SECRET, { format: "der" });
  return packAssertion({ authenticatorData: toB64(authData), clientDataJSON: toB64(clientData), signature: toB64(signature) });
}
const check = (sig: Uint8Array, need = ["webauthn-p256"]) => checkAlso({ event, also: [{ alg: "webauthn-p256", key: toB64(key), sig: toB64(sig) }] }, { keys: [{ alg: "webauthn-p256", key: toB64(key) }], need });

describe("a passkey signing beside an event", () => {
  it("counts like any other key", () => {
    expect(check(assertion())).toMatchObject({ ok: true, algs: ["bip340", "webauthn-p256"] });
  });

  it("doesn't count if the phone didn't check who was there", () => {
    expect(check(assertion({ flags: 0x01 })).ok).toBe(false);
  });

  it("doesn't count for another message, or as a registration", () => {
    expect(check(assertion({ over: alsoMessage(event, "p256") })).ok).toBe(false);
    expect(check(assertion({ type: "webauthn.create" })).ok).toBe(false);
  });

  it("refuses junk without throwing", () => {
    for (const junk of ["", "{}", "null", '{"authenticatorData":1}']) expect(webauthnP256.verify(new TextEncoder().encode(junk), message, key)).toBe(false);
  });
});
