// Writes an online seal and what a server answers for it, made by the TypeScript, for the Swift tests to fetch.
// Run it again when the handoff's format changes: `node vectors.ts`.
import { writeFileSync } from "node:fs";
import { alsoSign, bytesToHex, handOver, handoffAddress, handoffOf, packRest, restHash, statusEvent } from "@okayed/grant";
import { KEY, PERMISSIONS } from "../../../apps/scan/src/data.ts";

const [merge] = PERMISSIONS;
const rest = packRest(await alsoSign(merge!.event, []));
const hash = restHash(rest);
const user = "0123456789abcdef0123456789abcdef";
const given = await handOver(rest, statusEvent({ v: 0, grant: merge!.grant.id, status: "active", used: 1, at: 1_790_000_000 }, KEY));
const out = { seal: bytesToHex(handoffOf(hash)), named: bytesToHex(handoffOf(hash, { host: "okayed.example.com", user })), user, address: handoffAddress(hash), given, rest: bytesToHex(rest) };
writeFileSync(new URL("../Tests/ProofTests/online.json", import.meta.url), `${JSON.stringify(out)}\n`);
