# @okayed/grant

Reads, checks and signs [okayed](https://github.com/adrianmross/okayed) permissions and the requests made under them.

```ts
import { openGrantEvent } from "@okayed/grant";

const opened = openGrantEvent(event, [issuer]);
if (opened.ok) console.log(opened.grant.act, opened.grant.res);
```

This only shows who signed the permission and that it's intact. To decide whether a request may go ahead, use
[`@okayed/verify`](https://www.npmjs.com/package/@okayed/verify).

The [format](https://github.com/adrianmross/okayed/blob/main/docs/grant-format.md) is v0 and can still change.
