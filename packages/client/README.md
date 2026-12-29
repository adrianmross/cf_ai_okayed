# @okayed/client

For agents: ask a person's [okayed](https://github.com/adrianmross/okayed) before acting, and wait for the answer.

```ts
import { OkayedClient } from "@okayed/client";

const okayed = new OkayedClient({ api: "https://okayed.example.com", user, token });
const a = await okayed.ask("site.deploy", ["site:example.com/staging"], "Tests pass");
if (a.status === "granted") await okayed.deploy(a.event!, { site: "example.com", env: "staging" });
```

The person creates the token in okayed's Settings.

To use a permission at another API, sign the request with the agent's key:

```ts
await okayed.fetch(a.event!, "https://api.example.com/deploy/staging", { method: "POST" });
```

The client works the key out from the agent's token and registers it before the first request, so a copied permission is
no use to anyone else. To use a key okayed never sees, pass `key: agentKey(savedSecret)` from `@okayed/client/signed`.
