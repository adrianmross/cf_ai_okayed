import { createServer, type Server } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { alsoSign, attestBinding, holderOf, keysTemplate, openKeys, publicKeyOf, signEvent, toB64 } from "@okayed/grant";
import { ATTEST_AUDIENCE, CONFIDENTIAL_SPACE, confidentialSpace, googleSigningKeys, type SigningKey } from "../src/index.ts";
import { attestedKeyRecord, enclaveAttest } from "../src/enclave.ts";

// These tokens are made up here, in the shape Google documents and signed by a key of our own. They show that the
// checker refuses what it should; a token from a real VM is what shows that it reads Google's.

const RSA = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) };
const enc = (o: unknown) => toB64(new TextEncoder().encode(JSON.stringify(o)));
const now = 1_800_000_000;
const image = `sha256:${"ab".repeat(32)}`;
const issuerKey = new Uint8Array(32).fill(7);
const iss = publicKeyOf(issuerKey);
const holder = holderOf("p256", new Uint8Array(32).fill(2));
const listed = { alg: "p256", key: toB64(holder.key) };
const nonce = toB64(attestBinding(iss, listed));

let google: CryptoKeyPair;
let stranger: CryptoKeyPair;
let keys: SigningKey[];

const claims = (over: Record<string, unknown> = {}, container: Record<string, unknown> = {}) => ({
  iss: "https://confidentialcomputing.googleapis.com",
  aud: ATTEST_AUDIENCE,
  iat: now,
  nbf: now,
  exp: now + 3600,
  eat_nonce: nonce,
  secboot: true,
  oemid: 11129,
  hwmodel: "GCP_AMD_SEV",
  swname: "CONFIDENTIAL_SPACE",
  swversion: ["261100"],
  dbgstat: "disabled-since-boot",
  submods: {
    confidential_space: { support_attributes: ["LATEST", "STABLE", "USABLE"] },
    container: { image_digest: image, restart_policy: "Never", env: { PATH: "/bin" }, ...container },
    gce: { project_id: "a-project", zone: "us-central1-a" },
  },
  ...over,
});

const token = async (body: unknown, { pair = google, alg = "RS256", kid = "k1" } = {}) => {
  const input = `${enc({ alg, kid, typ: "JWT" })}.${enc(body)}`;
  return `${input}.${toB64(new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, new TextEncoder().encode(input))))}`;
};
const read = (jwt: string, over = {}, at = now) => confidentialSpace({ images: [image], keys, ...over })(new TextEncoder().encode(jwt), at);

beforeAll(async () => {
  google = (await crypto.subtle.generateKey(RSA, true, ["sign", "verify"])) as CryptoKeyPair;
  stranger = (await crypto.subtle.generateKey(RSA, true, ["sign", "verify"])) as CryptoKeyPair;
  const jwk = await crypto.subtle.exportKey("jwk", google.publicKey);
  keys = [{ kid: "k1", kty: "RSA", n: jwk.n!, e: jwk.e!, alg: "RS256" }];
});

describe("a Confidential Space token", () => {
  it("gives the bound field and what was measured", async () => {
    const got = await read(await token(claims()));
    expect(toB64(got!.bound!)).toBe(nonce);
    expect(got!.measured).toEqual({ image, hardware: "GCP_AMD_SEV", os: "261100", project: "a-project" });
    expect(toB64((await read(await token(claims({ eat_nonce: [nonce] }))))!.bound!)).toBe(nonce);
  });

  it("refuses a signature that isn't Google's", async () => {
    const good = await token(claims());
    const [h, , s] = good.split(".");
    await expect(read(await token(claims(), { pair: stranger }))).rejects.toThrow("signature is wrong");
    await expect(read(`${h}.${enc(claims({ hwmodel: "GCP_INTEL_TDX" }))}.${s}`)).rejects.toThrow("signature is wrong");
    await expect(read(await token(claims(), { kid: "k2" }))).rejects.toThrow("doesn't list");
    for (const alg of ["none", "HS256", "PS256"]) await expect(read(await token(claims(), { alg }))).rejects.toThrow("RS256");
    await expect(read("a.b")).rejects.toThrow("not a JWT");
  });

  it.each([
    ["another issuer", { iss: "https://example.com" }, "attestation service"],
    ["another audience", { aud: "https://sts.googleapis.com" }, "audience"],
    ["an audience list", { aud: [ATTEST_AUDIENCE, "x"] }, "audience"],
    ["expired", { exp: now - 61 }, "expired"],
    ["no expiry", { exp: undefined }, "expired"],
    ["from the future", { nbf: now + 61 }, "not valid yet"],
    ["a plain VM", { swname: "GCE" }, "not Confidential Space"],
    ["a debug image", { dbgstat: "enabled" }, "debug"],
    ["no secure boot", { secboot: false }, "secure boot"],
    ["no memory encryption", { hwmodel: "GCP_SHIELDED_VM" }, "hardware"],
    ["no nonce", { eat_nonce: undefined }, "one nonce"],
    ["two nonces", { eat_nonce: [nonce, nonce] }, "one nonce"],
    ["no submods", { submods: undefined }, "no longer supports"],
  ])("refuses %s", async (_what, over, why) => {
    await expect(read(await token(claims(over)))).rejects.toThrow(why);
  });

  it("refuses code the reader doesn't trust, and changes by the VM's owner", async () => {
    await expect(read(await token(claims({}, { image_digest: `sha256:${"cd".repeat(32)}` })))).rejects.toThrow("trusted container");
    await expect(read(await token(claims({}, { cmd_override: ["sh"] })))).rejects.toThrow("command");
    const env = await token(claims({}, { env_override: { PUBLIC_URL: "https://x.test" } }));
    await expect(read(env)).rejects.toThrow("PUBLIC_URL");
    expect((await read(env, { allowEnv: ["PUBLIC_URL"] }))!.measured).toMatchObject({ env: "PUBLIC_URL" });
    expect(() => confidentialSpace({ images: [], keys })).toThrow("digest");
    expect(() => confidentialSpace({ images: ["okayed:latest"], keys })).toThrow("digest");
  });

  it("lets the reader ask for more or for less", async () => {
    await expect(read(await token(claims()), { hardware: ["GCP_INTEL_TDX"] })).rejects.toThrow("hardware");
    const old = await token(claims({ submods: { ...claims().submods, confidential_space: { support_attributes: ["USABLE"] } } }));
    await expect(read(old)).rejects.toThrow("no longer supports");
    expect(await read(old, { supported: false })).toBeTruthy();
  });

  it("fetches Google's keys once an hour", async () => {
    let calls = 0;
    const get = googleSigningKeys({ fetch: (async () => (calls++, Response.json({ keys }))) as typeof fetch });
    expect(await get()).toEqual(keys);
    await get();
    expect(calls).toBe(1);
    await expect(googleSigningKeys({ fetch: (async () => new Response("", { status: 503 })) as typeof fetch })()).rejects.toThrow("503");
  });
});

describe("a key record with a token", () => {
  let launcher: Server;
  const socket = join(mkdtempSync(join(tmpdir(), "okayed-")), "tee.sock");
  const asked: { audience: string; nonces: string[]; token_type: string }[] = [];
  beforeAll(async () => {
    launcher = createServer((req, res) => {
      let body = "";
      req.on("data", (d) => (body += d));
      req.on("end", async () => {
        const r = JSON.parse(body);
        asked.push(r);
        if (req.url !== "/v1/token") return void res.writeHead(404).end();
        res.end(await token(claims({ aud: r.audience, eat_nonce: r.nonces[0] })));
      });
    });
    await new Promise<void>((ok) => launcher.listen(socket, ok));
  });
  afterAll(() => void launcher.close());

  const attesters = () => ({ [CONFIDENTIAL_SPACE]: confidentialSpace({ images: [image], keys }) });

  it("is written inside and opened outside", async () => {
    const record = await attestedKeyRecord(issuerKey, [holder], now, socket);
    expect(asked[0]).toEqual({ audience: ATTEST_AUDIENCE, nonces: [nonce], token_type: "OIDC" });
    expect(await openKeys(record, { now, attesters: attesters() })).toMatchObject({ ok: true, iss, keys: [{ ...listed, attested: { format: CONFIDENTIAL_SPACE, measured: { image } } }] });
    expect(await openKeys(record, { now: now + 7200, attesters: attesters() })).toMatchObject({ ok: false });
  });

  it("asks once for a token it can still use, and again after a failure", async () => {
    const before = asked.length;
    const attest = enclaveAttest({ socket });
    expect(await attest(iss, listed)).toEqual(await attest(iss, listed));
    expect(asked.length).toBe(before + 1);
    const broken = enclaveAttest({ socket: `${socket}.gone` });
    await expect(broken(iss, listed)).rejects.toThrow();
    await expect(broken(iss, listed)).rejects.toThrow();
  });

  it("can't be moved to another issuer", async () => {
    const other = new Uint8Array(32).fill(9);
    const evidence = toB64(new TextEncoder().encode(await token(claims())));
    const moved = await alsoSign(signEvent(keysTemplate([{ ...listed, attest: { format: CONFIDENTIAL_SPACE, evidence } }], now), other), [holder]);
    expect(await openKeys(moved, { now, attesters: attesters() })).toMatchObject({ ok: false, reason: expect.stringContaining("another key") });
  });
});
