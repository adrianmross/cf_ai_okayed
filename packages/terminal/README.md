# @okayed/terminal

Shows okayed's figure in a terminal while an agent waits for a person, then turns it into the answer.

```bash
pnpm --filter @okayed/terminal demo
```

```ts
import { waitForOkay } from "@okayed/terminal";

const wait = waitForOkay({ ask: "Deploy example.com to production?", note: "Answer on your phone", risk: "high" });
const answer = await okayed.ask(/* … */);
await wait.settle(answer.status === "granted" ? "allowed" : "denied");
```

It only shows. The person still answers in okayed. In a pipe or in CI it prints two plain lines instead, and it follows
`NO_COLOR`.
