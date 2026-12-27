// The figure in your terminal, with nothing behind it: pnpm --filter @okayed/terminal demo
import { waitForOkay } from "./index.ts";

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

const merge = waitForOkay({ ask: "Merge PR #182 in adrianmross/okayed?", note: "Answer on your phone" });
await pause(2600);
await merge.settle("allowed", "Allowed with a passkey");

const deploy = waitForOkay({ ask: "Deploy example.com to production?", note: "High risk. Answer on your phone", risk: "high" });
await pause(3200);
await deploy.settle("denied");
