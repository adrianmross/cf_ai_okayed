# Letting a gateway ask okayed

A gateway, a proxy or an app that your agents go through can ask okayed "may this agent do this?" before it lets them.
okayed answers with your rules, and asks you when they say so. The questions are
[AuthZEN](https://openid.net/specs/authorization-api-1_0.html) access evaluations, so anything that speaks AuthZEN can
use okayed as its policy decision point.

## Set it up

Add a gateway under Settings and choose which agents go through it. You get two things to give it:

- **An address**, `https://<your okayed>/api/u/<you>`. Its endpoints are listed at
  `https://<your okayed>/.well-known/authzen-configuration/api/u/<you>`.
- **A token**, shown once. It can ask what those agents may do, and nothing else: it can't act as them, read your
  permissions or change your rules. Remove the gateway and it stops working.

An agent can also ask about itself with its own token.

## Ask

```bash
curl https://<your okayed>/api/u/<you>/access/v1/evaluation \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{
    "subject": { "type": "agent", "id": "agent:assistant" },
    "action": { "name": "site.deploy" },
    "resource": { "type": "site", "id": "site:example.com/production" },
    "context": { "why": "Release 12" }
  }'
```

The action and resource are okayed's own names, the same ones okayed uses when it asks [your checks](own-checks.md).
The resource's type goes with its id: `site`, `github.repo`, `github.pr`, `money`, or the type a capability pack adds.
okayed decides on the subject, action and resource only, so everything that matters has to be in them. It ignores
`properties`. `context.why` is optional and is shown to you if you're asked.

The answer is `{ "decision": true }` or `{ "decision": false, "context": { "reason": "…" } }`. Anything okayed doesn't
recognize is a no. An error status means there was no decision, and the gateway should treat it as a no.

**A yes is for one action, right now.** Each one uses up a permission, is written to your history and counts toward
your limits. So ask just before acting, not to work out which buttons to show. If the agent already holds a permission
for exactly this, that one is used first.

## When it's up to you

AuthZEN only has yes and no, so "ask me" is a no for now:

```json
{
  "decision": false,
  "context": {
    "reason": "Waiting for the person's okay. Ask again once they've answered.",
    "evaluation_id": "r_5f0c…",
    "evaluated_at": "2026-12-25T09:00:00.000Z",
    "access_request": { "endpoint": "https://…/access/v1/requests", "expires_at": "2026-12-25T09:30:00.000Z" }
  }
}
```

By then okayed has already asked you, once, however often the gateway repeats the question. There are two ways to go on:

- **Ask again later.** After your okay, the same question gets a yes, once. This works with any AuthZEN client.
- **Follow the request.** `access_request` comes from AuthZEN's draft
  [Access Request and Approval Profile](https://openid.github.io/authzen/authzen-access-request-approval-profile-1_0.html).
  A client that knows it posts the question to `endpoint` with `"denial": { "evaluation_id": "…", "expires_at": "…" }`,
  follows the `status_endpoint` it gets back, and asks again with the approval in `context.approval`.

If you say no, the same question is a plain no for the rest of the 30 minutes, without asking you again.

## What it doesn't do

- **Several questions at once** (`/access/v1/evaluations`) and **search** aren't offered. A yes here is spent, so
  answering many at once would use up permissions nobody acted on.
- The approval profile is a draft and may change, and okayed will change with it.
- okayed trusts the gateway to say which agent is asking. The gateway has to check that itself.
