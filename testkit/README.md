# Test kit

Sample permissions, valid and forged, for anyone building something that issues or checks okayed permissions in
another language. Formats: [docs/grant-format.md](../docs/grant-format.md) and [docs/verify.md](../docs/verify.md).

| File | Each case has | Your code should say |
|---|---|---|
| `jcs.json` | a `value` | its `canonical` JSON and the `sha256` of that |
| `grants.json` | a signed grant `event` | whether it's `valid`, trusting only `issuer` |
| `requests.json` | an HTTP `request`, the time (`now`), and what the API `needs` | `expect` |
| `answers.json` | okayed's `answer` about `request` | whether to `accept` it |
| `ucans.json` | a base64 UCAN `token` | whether it's `valid` |

`expect` is what the API can decide before it asks okayed:

- `ok`: go on and ask okayed.
- `missing`: the request has no permission it can read.
- `invalid`: the permission or the request's signature is forged, malformed, stale or for something else.
- `refused`: the permission is real but doesn't allow this now.

When a request is wrong in two ways, check the grant first, then what it covers, then the request's signature.

`ucans.json` also has the delegation's `payload`, with the nonce in hex. A valid token can still be expired, since the
check is only of its form and signature.

The secret keys are in the files so you can make more cases. Don't use them for anything else.

## Run it

```bash
python3 testkit/check.py                        # a second implementation, standard library only
pnpm --filter @okayed/verify test               # okayed's own code
node testkit/generate.mjs                       # writes the files again; nothing should change
```

`check.py` is short and meant to be read next to the format docs. It isn't hardened for production.

Apps that approve requests have their own samples, in
[packages/approver/vectors.json](../packages/approver/vectors.json). Rules' `if` conditions aren't in the kit yet.

The format is still v0. If it changes, these files change with it.
