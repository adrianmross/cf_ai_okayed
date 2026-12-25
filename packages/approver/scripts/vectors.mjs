// Writes vectors.json: pnpm --filter @okayed/approver vectors
import { writeFileSync } from "node:fs";
import { vectors } from "../test/vectors.ts";

writeFileSync(new URL("../vectors.json", import.meta.url), `${JSON.stringify(vectors(), null, 2)}\n`);
