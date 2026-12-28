import { AsnConvert, OctetString } from "@peculiar/asn1-schema";
import { AuthorizationList, id_ce_keyDescription, IntegerSet, KeyDescription, SecurityLevel } from "@peculiar/asn1-android";
import { decodeAttestationObject } from "@simplewebauthn/server/helpers";
import { Extension, X509CertificateGenerator } from "@peculiar/x509";
import { pairChallenge } from "@okayed/approver";
import { fromB64, toB64, webCryptoHolder } from "@okayed/grant";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { readAndroidKey, readSecondKeys } from "../src/attest.ts";
import { pixels } from "./pixels.json" with { type: "json" };

const chainOf = (p: { attestationObject: string }) => decodeAttestationObject(new Uint8Array(fromB64(p.attestationObject))).get("attStmt").get("x5c")!;

describe("keys from real Pixel phones", () => {
  afterEach(() => void vi.useRealTimers());

  it.each(pixels)("reads the chain made in $at", async (p) => {
    vi.useFakeTimers({ now: new Date(p.at), toFake: ["Date"] });
    const said = await readAndroidKey(chainOf(p));
    expect(said.hardware).toBe("tee");
    // A browser gives the hash of its own JSON as the challenge.
    expect(toB64(said.challenge)).toBe(toB64(new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(fromB64(p.clientDataJSON))))));
    expect(said.point).toHaveLength(65);
    expect(said.serials[0]).toBe("1");
  });

  it("refuses a chain that has run out, was changed, or lost its root", async () => {
    const [p] = pixels;
    const chain = chainOf(p!);
    await expect(readAndroidKey(chain)).rejects.toThrow(/validity/);
    vi.useFakeTimers({ now: new Date(p!.at), toFake: ["Date"] });
    // One bit of the key description, which the chip signed.
    const changed = new Uint8Array(chain[0]!);
    changed[400]! ^= 1;
    await expect(readAndroidKey([changed, ...chain.slice(1)])).rejects.toThrow();
    await expect(readAndroidKey(chain.slice(0, -1))).rejects.toThrow(/isn't signed by Google/);
  });

  it("won't take a real phone's passkey for another pairing", async () => {
    const [p] = pixels;
    const evidence = toB64(new TextEncoder().encode(JSON.stringify(p)));
    const said = await readKey(p!);
    await expect(readSecondKeys([{ alg: "webauthn-p256", key: said, attest: { format: "webauthn", evidence } }], JOIN)).rejects.toThrow(/another pairing/);
  });
});

async function readKey(p: { at: string; attestationObject: string }): Promise<string> {
  vi.useFakeTimers({ now: new Date(p.at), toFake: ["Date"] });
  const { point } = await readAndroidKey(chainOf(p));
  return toB64(new Uint8Array([2 + (point[64]! & 1), ...point.subarray(1, 33)]));
}

const JOIN = { url: "https://okayed.example/api/u/u1/approvers/join", pubkey: "ab".repeat(32), code: "cd".repeat(16) };
const EC = { name: "ECDSA", namedCurve: "P-256", hash: "SHA-256" } as const;
const pair = () => crypto.subtle.generateKey(EC, true, ["sign", "verify"]) as Promise<CryptoKeyPair>;

/** A phone maker of our own, to try what no real phone would write. */
describe("a native app's keystore key", () => {
  let root: CryptoKeyPair, maker: CryptoKeyPair, phone: CryptoKeyPair;
  let rootCert: Uint8Array, makerCert: Uint8Array;
  let key: string;

  async function cert(subject: string, serialNumber: string, publicKey: CryptoKey, issuer: string, signingKey: CryptoKey, said?: KeyDescription): Promise<Uint8Array> {
    const c = await X509CertificateGenerator.create({
      serialNumber,
      subject,
      issuer,
      notBefore: new Date(Date.now() - 86_400_000),
      notAfter: new Date(Date.now() + 86_400_000),
      publicKey,
      signingKey,
      signingAlgorithm: EC,
      extensions: said ? [new Extension(id_ce_keyDescription, false, AsnConvert.serialize(said))] : [],
    });
    return new Uint8Array(c.rawData);
  }
  const description = (over: Partial<KeyDescription> = {}, tee: Partial<AuthorizationList> = {}) =>
    new KeyDescription({
      attestationVersion: 300,
      attestationSecurityLevel: SecurityLevel.strongBox,
      keymasterVersion: 300,
      keymasterSecurityLevel: SecurityLevel.strongBox,
      attestationChallenge: new OctetString(pairChallenge({ ...JOIN, alg: "p256" })),
      uniqueId: new OctetString(new Uint8Array(0)),
      softwareEnforced: new AuthorizationList(),
      teeEnforced: new AuthorizationList({ purpose: new IntegerSet([2]), origin: 0, userAuthType: 2, ...tee }),
      ...over,
    });
  const leaf = (said = description()) => cert("CN=Android Keystore Key", "01", phone.publicKey, "CN=Maker", maker.privateKey, said);
  const join = async (chain: Uint8Array[], { gone = [] as string[], status = 200, k = key } = {}) =>
    readSecondKeys([{ alg: "p256", key: k, attest: { format: "android-key", evidence: toB64(new TextEncoder().encode(JSON.stringify(chain.map(toB64)))) } }], JOIN, {
      roots: [rootCert],
      fetch: async () => Response.json({ entries: Object.fromEntries(gone.map((s) => [s, { status: "REVOKED" }])) }, { status }),
    });

  beforeAll(async () => {
    [root, maker, phone] = await Promise.all([pair(), pair(), pair()]);
    rootCert = await cert("CN=Root", "0a", root.publicKey, "CN=Root", root.privateKey);
    makerCert = await cert("CN=Maker", "00c0de", maker.publicKey, "CN=Root", root.privateKey);
    key = toB64((await webCryptoHolder(phone)).key);
  });

  it("is called hardware when the chain, the key and the pairing all fit", async () => {
    expect(await join([await leaf(), makerCert, rootCert])).toEqual([{ alg: "p256", key, hardware: "strongbox", asks: true }]);
    const quiet = description({}, { userAuthType: undefined, noAuthRequired: null });
    expect(await join([await leaf(quiet), makerCert, rootCert])).toEqual([{ alg: "p256", key, hardware: "strongbox" }]);
  });

  it("isn't, if Google's list can't be read, and is refused if the list names it", async () => {
    const chain = [await leaf(), makerCert, rootCert];
    expect(await join(chain, { status: 503 })).toEqual([{ alg: "p256", key }]);
    await expect(join(chain, { gone: ["c0de"] })).rejects.toThrow(/no longer vouches/);
  });

  it("is refused for another pairing, another key, or a key made outside the chip", async () => {
    const chain = async (d: KeyDescription) => [await leaf(d), makerCert, rootCert];
    await expect(join(await chain(description({ attestationChallenge: new OctetString(pairChallenge({ ...JOIN, code: "ee".repeat(16), alg: "p256" })) })))).rejects.toThrow(/another pairing/);
    await expect(join(await chain(description()), { k: toB64((await webCryptoHolder(maker)).key) })).rejects.toThrow(/another key/);
    await expect(join(await chain(description({ attestationSecurityLevel: SecurityLevel.software })))).rejects.toThrow(/isn't in the phone's hardware/);
    await expect(join(await chain(description({}, { origin: 2 })))).rejects.toThrow(/wasn't made/);
  });

  it("is refused if an attested key wrote the certificate for it", async () => {
    // The phone's real key signs a certificate for one the attacker holds, copying the description.
    const own = await pair();
    const fake = await cert("CN=Fake", "02", own.publicKey, "CN=Android Keystore Key", phone.privateKey, description());
    await expect(join([fake, await leaf(), makerCert, rootCert], { k: toB64((await webCryptoHolder(own)).key) })).rejects.toThrow(/isn't for this key/);
  });

  it("is refused from a root okayed doesn't know", async () => {
    const chain = [await leaf(), makerCert, rootCert];
    await expect(readAndroidKey(chain)).rejects.toThrow(/isn't signed by Google/);
  });

  it("can come without a statement, and then nothing is claimed", async () => {
    expect(await readSecondKeys([{ alg: "p256", key }], JOIN)).toEqual([{ alg: "p256", key }]);
    expect(await readSecondKeys([{ alg: "p256", key, attest: { format: "apple-app-attest", evidence: "AA" } }], JOIN)).toEqual([{ alg: "p256", key }]);
  });

  it("must be a P-256 key okayed takes", async () => {
    for (const bad of [{ alg: "ed25519", key }, { alg: "p256", key: `B${key.slice(1)}` }, { alg: "p256", key: "" }, { alg: "webauthn-p256", key }, null]) {
      await expect(readSecondKeys([bad], JOIN)).rejects.toThrow();
    }
    await expect(readSecondKeys([{ alg: "p256", key }, { alg: "p256", key }], JOIN)).rejects.toThrow(/twice/);
    await expect(readSecondKeys("p256", JOIN)).rejects.toThrow(/list/);
  });
});
