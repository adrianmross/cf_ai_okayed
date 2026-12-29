// Writes apple/Exchange/Tests/OkayedExchangeTests/vectors.json: the Bluetooth exchange's keys (docs/exchange.md),
// worked out here with other code than the phones use. Run it again after changing the format:
//
//     node packages/grant/test/exchange-vectors.ts
import { p256 } from "@noble/curves/nist.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { createCipheriv } from "node:crypto";
import { writeFileSync } from "node:fs";
import { handoffOf, restHash } from "../src/handoff.ts";

const text = utf8ToBytes;
const rest = text("anything at all");
const hash = restHash(rest);
const reader = sha256(text("reader"));
const holder = sha256(text("holder"));
const readers = p256.getPublicKey(reader, false);
const holders = p256.getPublicKey(holder, false);
const secret = p256.getSharedSecret(reader, holders, true).slice(1);
const transcript = sha256(concatBytes(text("okayed/v0/ble\n"), hash, readers, holders));
const key = (what: string, n: number) => hkdf(sha256, secret, hash, concatBytes(text(`okayed/v0/ble/${what}\n`), transcript), n);
const nonce = new Uint8Array(12);
nonce[11] = 1;
const link = bytesToHex(transcript);
const lock = (k: Uint8Array, message: Uint8Array) => {
  const c = createCipheriv("aes-256-gcm", k, nonce);
  return concatBytes(c.update(message), c.final(), c.getAuthTag());
};

const vectors = {
  rest: bytesToHex(rest),
  seal: bytesToHex(handoffOf(hash)),
  service: bytesToHex(hkdf(sha256, hash, undefined, text("okayed/v0/handoff/ble"), 16)),
  readerPrivate: bytesToHex(reader),
  holderPrivate: bytesToHex(holder),
  promise: bytesToHex(concatBytes(Uint8Array.of(1), sha256(concatBytes(text("okayed/v0/ble/commit\n"), readers)))),
  readerKey: bytesToHex(readers),
  holderKey: bytesToHex(holders),
  link,
  code: String(new DataView(key("code", 4).buffer).getUint32(0) % 1_000_000).padStart(6, "0"),
  /** The reader's second message, and the holder's. */
  message: "hello",
  fromReader: bytesToHex(lock(key("reader", 32), text("hello"))),
  fromHolder: bytesToHex(lock(key("holder", 32), text("hello"))),
  who: 'Front "desk" \\ é/',
  presence: JSON.stringify({ v: 0, link, rest: bytesToHex(hash), who: 'Front "desk" \\ é/' }),
};
writeFileSync(new URL("../../../apple/Exchange/Tests/OkayedExchangeTests/vectors.json", import.meta.url), `${JSON.stringify(vectors, null, 2)}\n`);
