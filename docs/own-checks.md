# Your own checks

A rule can ask something you run: "allow deploys, only if **On call** says yes". Add a check under Settings, then pick
it from the list of conditions, or write `check.on_call` in a formula.

There are two kinds. Use the first when okayed can reach your check over the internet, and the second when it can't.

## okayed asks it

okayed posts a question to your address each time a rule needs the answer. The question is an
[AuthZEN](https://openid.net/specs/authorization-api-1_0.html) access evaluation, so an existing policy engine that
speaks AuthZEN can answer it as it is. It works the other way too: [a gateway can ask okayed](gateways.md).

```json
{
  "subject": { "type": "agent", "id": "agent:assistant" },
  "action": { "name": "site.deploy" },
  "resource": { "type": "site", "id": "site:example.com/production", "properties": { "label": "example.com (production)" } },
  "context": { "time": "2026-12-24T21:00:00.000Z", "check": "on_call" }
}
```

Answer with status 200 and `{ "decision": true }` or `{ "decision": false }`, within 3 seconds and in under 4 KB.
A request with several targets is asked about one target at a time, and every answer has to be yes.

The address must be public and use https. okayed doesn't follow redirects. Your check sees which agent asked, for
what, and on which target, so only use one you trust with that.

## It tells okayed

For a script on your laptop, a CI job, or anything else without a public address. It posts its answer when that
changes, and okayed uses the last one until it runs out. Settings shows you where to post when you add the check.

```bash
#!/usr/bin/env bash
# ./tell-okayed.sh true        URL and SECRET come from Settings
set -euo pipefail
body="{\"decision\":$1,\"ttl\":3600}"
id="msg_$(openssl rand -hex 12)"
now=$(date +%s)
key=$(printf %s "${SECRET#whsec_}" | openssl base64 -d -A | od -An -tx1 | tr -d ' \n')
sig=$(printf %s "$id.$now.$body" | openssl dgst -sha256 -mac HMAC -macopt "hexkey:$key" -binary | openssl base64 -A)
curl -fsS "$URL" -H "webhook-id: $id" -H "webhook-timestamp: $now" -H "webhook-signature: v1,$sig" -d "$body"
```

`ttl` is how many seconds the answer holds: an hour if you leave it out, and 7 days at most. A
[CloudEvent](https://cloudevents.io) works too, with the same two fields in its `data`.

Anything that can run a command can use this: a cron job, a git hook, or a terminal with scripting such as
[Rex](https://www.superlogical.com/rex). okayed doesn't depend on any of them.

## Signatures

Both kinds are signed the way [Standard Webhooks](https://www.standardwebhooks.com) describes, so its libraries can
sign and verify for you. The secret is shown once, when you add the check. For a check that okayed asks, verify the
signature before you answer, or anyone could ask it.

okayed refuses a message that is more than 5 minutes old, repeated, or older than the last one it took.

## When there's no answer

A check that is slow, down or unclear counts as neither yes nor no, and the stricter side wins:

- An **Allow** rule asks you instead, or blocks if you chose that.
- An **Ask me** or **Block** rule still applies.

For an Allow rule, okayed asks when the agent does, and again just before it acts. If the answer is no by then, the
permission doesn't work.
