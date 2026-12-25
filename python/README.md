# okayed for Python

Lets a Python agent ask [okayed](https://github.com/adrianmross/cf_ai_okayed) for permission before it acts.

It isn't on PyPI yet. Install it from the repository (Python 3.10 or later):

```bash
pip install "okayed[signed] @ git+https://github.com/adrianmross/cf_ai_okayed#subdirectory=python"
```

## Ask, then act

In okayed, open Settings → Add agent and copy the token. Then:

```python
from okayed import Okayed, pr_resource

okayed = Okayed(api="https://okayed.example.com", user="<user id>", token="agt_…")

answer = okayed.ask("github.pr.merge", pr_resource("acme", "web", 182, sha), "CI is green")
if answer:
    okayed.merge(answer, "acme", "web", 182, sha)
else:
    print(answer.status, answer.reason)  # denied, expired, or still pending
```

- `ask` returns at once if a rule decides, and otherwise waits for the person, for 5 minutes unless you pass `timeout`.
  An answer is true only when it was granted.
- If it's still `pending`, call `okayed.wait_for(answer.request)` later.
- To retry safely, pass your own id as `ref`, such as the tool call's. The same `ref` gets the same request back.
- `merge` and `deploy` run inside okayed, so the agent never sees the GitHub or Cloudflare token. `okayed.tool` calls any
  other connector your okayed has.
- A person saying no is an answer. A wrong token, an unknown action or a refused tool call raises `OkayedError`.

`Okayed()` with no arguments reads `OKAYED_API`, `OKAYED_USER` and `OKAYED_TOKEN`.

With asyncio, use `AsyncOkayed`, which has the same methods:

```python
async with AsyncOkayed() as okayed:
    answer = await okayed.ask("site.deploy", "site:example.com/staging", "New pricing page")
```

## Call another API

An API that checks permissions with [`@okayed/verify`](https://github.com/adrianmross/cf_ai_okayed/blob/main/docs/verify.md) also wants each request signed by the
agent's own key. This needs the `signed` extra.

```python
from okayed.signed import AgentKey, request_with_grant

key = AgentKey(saved_secret)  # or AgentKey() for a new one; save key.secret
okayed.use_key(key.public)  # before the first ask

answer = okayed.ask("invoice.send", "invoice:acme/7", "It's due today")
if answer:
    r = request_with_grant(answer, key, "POST", "https://api.example.com/invoices/7/send", json={"to": "ada"})
```

It returns an `httpx.Response`. Your own `headers`, including `Authorization`, go through as usual. Pass `http=` to reuse
an `httpx.Client`, or use `async_request_with_grant` with an `httpx.AsyncClient`. For another HTTP library,
`grant_headers` gives you the two headers to add.

An agent sets its key once, and setting the same one again does nothing. Only the owner can replace it.

## Work on it

```bash
pnpm install          # at the root of the repository: the tests run a real okayed on Node
cd python
uv sync --all-extras
uv run pytest
uv run mypy && uv run ruff check && uv run ruff format --check
```
