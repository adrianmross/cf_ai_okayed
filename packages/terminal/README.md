# @okayed/terminal

One line that moves while an agent waits for a person, then becomes the answer.

```
⠔⠉⠢⣀⠔⠉⠢⣀ Merge PR #182 in adrianmross/okayed?  Answer on your phone
⣀⡰⠑⣄⣀⡰⠑⣄ Deploy example.com to production?  High risk
✓ Merge PR #182 in adrianmross/okayed?  Allowed with a passkey
```

```bash
pnpm --filter @okayed/terminal demo          # three requests, answered
pnpm --filter @okayed/terminal demo states   # every state
```

```ts
import { waitForOkay } from "@okayed/terminal";

const wait = waitForOkay({ ask: "Merge PR #182?", note: "Checking your rules", mood: "checking" });
wait.now("waiting", { note: "Answer on your phone" });
await wait.settle("allowed", "Allowed with a passkey");
```

| `mood` | For |
|---|---|
| `low`, `medium`, `high`, `critical` | Asking, at that risk. High risk turns red and pointed. |
| `loading`, `thinking`, `checking`, `waiting`, `signing`, `working`, `paused` | Under way, all in the same soft wave. |

With `of: { act, res, risk }`, the line has that permission's own number of waves, as its seal has petals. `tall: 8` draws
the round figure instead.

It only shows. The person still answers in okayed. In a pipe or in CI it prints two plain lines instead, and it follows
`NO_COLOR`.

`spinner(mood, { cells })` gives the frames as `{ interval, frames }`, for `ora` or anything that takes a spinner. They're
also in [`spinners.json`](../assets/files/terminal/spinners.json), eight, two (`-short`) and one (`-dot`) characters wide.
