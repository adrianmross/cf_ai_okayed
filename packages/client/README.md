# @okayed/client

For agents: ask a person's [okayed](https://github.com/adrianmross/okayed) before acting, and wait for the answer.

```ts
import { OkayedClient } from "@okayed/client";

const okayed = new OkayedClient({ api: "https://okayed.example.com", user, token });
const a = await okayed.ask("site.deploy", ["site:example.com/staging"], "Tests pass");
if (a.status === "granted") await okayed.deploy(a.event!, { site: "example.com", env: "staging" });
```

The person creates the token in okayed's Settings.

To use a permission at another API, give the agent a key and sign the request with it:

```ts
import { agentKey, fetchWithGrant } from "@okayed/client/signed";

const key = agentKey(savedSecret);
await okayed.useKey(key.public);     // once, before asking
await fetchWithGrant(a.event!, key, "https://api.example.com/deploy/staging", { method: "POST" });
```
