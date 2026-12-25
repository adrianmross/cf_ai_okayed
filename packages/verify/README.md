# @okayed/verify

For APIs: check that a request comes with an [okayed](https://github.com/adrianmross/okayed) permission for exactly
what it's about to do.

```ts
import { Verifier, refuse } from "@okayed/verify";

const okayed = new Verifier();
const check = await okayed.check(req, account.okayed, { act: "site.deploy", res: "site:example.com/staging" });
if (!check.ok) return refuse(check);
```

`account.okayed` is the `{ issuer, url }` you saved when the person connected their okayed. Never take it from the
request.

The [guide](https://github.com/adrianmross/okayed/blob/main/docs/verify.md) covers setup, Node servers and the limits.
