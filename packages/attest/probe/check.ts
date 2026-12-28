import { readFileSync } from "node:fs";
import { openKeys, type Signed } from "@okayed/grant";
import { CONFIDENTIAL_SPACE, confidentialSpace, googleSigningKeys } from "../src/index.ts";

// Checks a record saved by run.sh against Google's own published keys:
//   node packages/attest/probe/check.ts okayed-attestation.json
// It checks as of when the record was written, since the token expires an hour later.

const { image, at, record } = JSON.parse(readFileSync(process.argv[2]!, "utf8")) as { image: string; at: number; record: Signed };
const attester = confidentialSpace({ images: [image], keys: googleSigningKeys() });
const said: string[] = [];
const result = await openKeys(record, { now: at, attesters: { [CONFIDENTIAL_SPACE]: async (e, now) => {
  try {
    return await attester(e, now);
  } catch (err) {
    said.push((err as Error).message);
    throw err;
  }
} } });
console.log(JSON.stringify(result, null, 2));
if (said.length) console.log(`The token: ${said.join("; ")}`);
process.exitCode = result.ok ? 0 : 1;
