// The figure in your terminal, with nothing behind it: pnpm --filter @okayed/terminal demo [states]
import { ASKING, loopOf, waitForOkay, type Asking } from "./index.ts";

const pause = (seconds: number) => new Promise((r) => setTimeout(r, seconds * 1000));

if (process.argv[2] === "states") {
  for (const mood of ASKING) {
    const show = waitForOkay({ ask: mood, mood });
    await pause(Math.max(1.6, loopOf(mood)));
    show.stop();
  }
} else {
  const merge = waitForOkay({ ask: "Merge PR #182 in adrianmross/okayed?", note: "Checking your rules", mood: "checking" });
  await pause(2);
  merge.now("waiting", { note: "Answer on your phone" });
  await pause(3.4);
  merge.now("signing", { note: "Passkey" });
  await pause(1.2);
  await merge.settle("allowed", "Allowed with a passkey");

  const comment = waitForOkay({ ask: "Comment on PRs in adrianmross/okayed?", note: "Answer on your phone" });
  await pause(2.4);
  await comment.settle("always", "Always, for 30 days");

  const deploy = waitForOkay({ ask: "Deploy example.com to production?", note: "High risk. Answer on your phone", mood: "high" satisfies Asking });
  await pause(3);
  await deploy.settle("denied");
}
