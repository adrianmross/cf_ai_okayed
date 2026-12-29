# Checking permissions in your own API

`@okayed/verify` lets an API accept okayed permissions. An agent sends the permission its person signed, and signs the
request with its own key. Your API checks both, then asks that person's okayed whether the permission was taken back or
used up.

It isn't on npm yet. Use it from a checkout of this repository.

## In the API

```ts
import { Verifier, refuse } from "@okayed/verify";

const okayed = new Verifier({ packs: [invoices] });

async function sendInvoice(req: Request, account: Account, number: string) {
  const check = await okayed.check(req, account.okayed, { act: "invoice.send", res: `invoice:${account.id}/${number}` });
  if (!check.ok) return refuse(check);
  // Do it. check.receipt is okayed's signed record of this use.
}
```

- `packs` describes your actions and targets ([platform.md](platform.md#any-action-as-data)). The person's okayed needs
  the same pack, in `CAPABILITY_PACKS_JSON`.
- `account.okayed` is `{ issuer, url }`: the person's public key and the address of their okayed. Save it when they
  connect okayed to their account, while they're signed in to your API. Never read it from the request, since anyone can
  run an okayed that says yes.
- Work out `act` and `res` from your own route and body, not from anything the agent says about the permission.
- Call `check` right before acting. It spends a use even if your action then fails.

`refuse` answers 401 when there's no permission, 403 when it doesn't cover the request, and 503 when okayed can't be
reached. The body has `needs: { act, res }`, so the agent knows what to ask for.

With Node's `http` or Express, pass the parts and your public origin. The body must be the raw bytes, from before any
JSON parsing:

```ts
const okayed = new Verifier({ origin: "https://api.example.com" });
await okayed.check({ method: req.method, url: req.originalUrl, headers: req.headers, body: rawBody }, link, needs);
```

## In the agent

```ts
import { OkayedClient } from "@okayed/client";
import { agentKey, fetchWithGrant } from "@okayed/client/signed";

const key = agentKey(savedSecret);        // or agentKey() for a new one; save key.secret
await okayed.useKey(key.public);          // once
const a = await okayed.ask("invoice.send", ["invoice:acme/7"], "It's due today");
if (a.status === "granted") await fetchWithGrant(a.event!, key, "https://api.example.com/invoices/7/send", { method: "POST" });
```

Python agents do the same with [`okayed.signed`](../python/README.md#call-another-api).

An agent sets its key once. After that only the owner can change it (`PUT /agents/:agent/key`), which takes back every
permission the old key held. Removing the agent does the same.

## What is checked where

| Your API, on its own | okayed |
|---|---|
| The person's signature, and that it's the person you linked | Whether it was taken back, or everything was stopped |
| The action, the target, the expiry, and conditions it can answer | Conditions it can't, such as the person's [own checks](own-checks.md) |
| | How many uses are left, counted once even under a race |
| The agent's signature over this method, URL and body, in the last minute | That this signed request wasn't used before |

okayed's yes is signed too, and names the exact request. An answer without that signature is refused.

For low-risk actions, `offline: true` skips okayed. A permission that was taken back then works until it expires, and
uses aren't counted. Each server remembers signed requests only for itself, so another server could accept a repeat
within a minute. Anything above low risk still asks okayed.

## Limits

- The API sees the whole permission, including the words the person approved it with (`from.utterance`).
- Permissions issued before the agent had a key are refused here. Agents without a key can still use okayed's own tools.
- An agent can't pass a narrower permission to another agent yet.
- An API that has a valid request in hand can spend that use without doing the work. The receipt shows that it did.
