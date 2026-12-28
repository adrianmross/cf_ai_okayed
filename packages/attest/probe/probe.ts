import { createHash, randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { attestBinding, publicKeyOf, toB64, webCryptoHolder } from "@okayed/grant";
import { attestationToken, attestedKeyRecord } from "../src/enclave.ts";

// The one-hour test (docs/attestation.md). It makes keys that exist only in this VM's memory, has Google vouch for
// them, and prints the key record to the serial console, which run.sh reads. Nothing it prints is secret.

const socket = process.env.PROBE_SOCKET;
const issuerKey = new Uint8Array(randomBytes(32));
const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"])) as CryptoKeyPair;
const holder = await webCryptoHolder(pair);
const at = Math.floor(Date.now() / 1000);
const record = await attestedKeyRecord(issuerKey, [holder], at, socket);
// The same statement with certificates in place of published keys, kept for a checker that works offline.
const pki = await attestationToken({ nonce: toB64(attestBinding(publicKeyOf(issuerKey), { alg: "p256", key: toB64(holder.key) })), type: "PKI", socket }).catch((e: Error) => `error: ${e.message}`);

const out = Buffer.from(JSON.stringify({ at, record, pki }));
const sum = createHash("sha256").update(out).digest("hex");
const lines = out.toString("base64").match(/.{1,160}/g)!;
// A console line can be lost or cut by another, so it's printed several times and checked by its hash.
for (let round = 0; round < Number(process.env.PROBE_ROUNDS ?? 40); round++) {
  console.log(lines.map((l, i) => `\nOKAYED ${round} ${i} ${lines.length} ${sum} ${l} .`).join(""));
  await sleep(Number(process.env.PROBE_PAUSE ?? 15_000));
}
