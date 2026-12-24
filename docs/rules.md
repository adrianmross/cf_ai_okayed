# Rules, approvers and interpreting people

What the app says, how standing rules and limits work, who can approve, and how well okayed reads people.

## Words

The app speaks in everyday words. The API, the grant format and the docs keep the IAM ones:

| In the app | In the API and docs |
|---|---|
| a **request** ("Assistant wants to…") | request (kind 4840) |
| **Allow** · **Ask me** · **Block** | `allow` · `ask` · `deny` |
| a **rule** | a rule in your layer of the policy |
| a **permission** | a grant (kind 4841) |
| a **receipt** | a use receipt (kind 4843) |
| a **limit**, in uses or points | a budget (`budget`, `budgets`) |
| **Take back** · **Stop everything** | revoke (4842) · emergency stop (4844) |

## Standing rules

A one-time okay is the narrow case. Most of the time you want an agent to get on with things:

> “always allow merges in okayed when checks pass for 2 weeks, up to 30 merges”

That becomes a rule: repo `adrianmross/okayed`, condition `checks.pass`, a 14-day horizon and a limit of 30. Each
merge under it is allowed as its own one-time permission, pinned to the PR's head commit, and the permission names
the rule that allowed it. **Always allow…** on an approval card builds the same kind of rule from a real request.

**Limits are optional.** Put one on a single rule ("up to 30 merges"), or add a limit shared across rules: global
("everything, 100 points this week"), for one action ("merges, 10 a day") or for one agent ("the assistant, 50 points
this week, counting what I allow too"). Points weigh actions by risk. When a limit runs out, the next request asks
you, the card says what used it up, and one tap resets it.

New users start from the **Balanced** preset and no limits: reads, comments, merges with passing checks, and staging
deploys are allowed; production deploys and spending ask. These are ordinary rules you can change in Rules, by
tapping a word, or in words. The model's draft of a rule can't widen what you said.

## Approvers

Every approval signs the same thing: the card, a hash of its exact draft, and a nonce. Today the approver is local, a
passkey in the browser. The approver is a port, so an approval can also go to an app on another device, such as a
phone: pair the app's public key (`POST /approvers`), and okayed keeps what's waiting in an inbox the app reads with
a signed request (NIP-98). The app answers with a signed approval event (kind 4845), which becomes the grant's proof
(`assurance.method: "approver"`). A `Notifier` port can wake the app; the wake carries nothing. okayed's side is
built and tested end to end. No app ships with it yet.

## Interpreting people

The model only drafts, so it never decides, but a better reader asks fewer needless questions. `packages/core`
drafts with Workers AI (Llama 3.3 by default), or any OpenAI-compatible endpoint (`DRAFTER=openai-compatible`), and
falls back to the model-free heuristic. Twenty eval cases, from plain okays to prompt injections, are scored by what
the engine ends up doing with each draft:

```bash
pnpm --filter @okayed/core test interpret                     # the heuristic: 18/20 intent, 17/20 outcome
EVAL_MODELS="cf:@cf/meta/llama-3.3-70b-instruct-fp8-fast,cf:@cf/openai/gpt-oss-120b" \
  CLOUDFLARE_ACCOUNT_ID=… CLOUDFLARE_API_TOKEN=… pnpm --filter @okayed/core test interpret
EVAL_MODELS="openai:gpt-5-mini" OPENAI_API_KEY=… pnpm --filter @okayed/core test interpret
```

Part of the work is a bounded choice (is this an okay, a rule or a question; which pending request; which site), and
the intent column scores it on its own. Decision models fit that part: they answer closed questions with a
probability per option. Set `DECISION_PROVIDER` and one reads every message first, on any runtime:

| `DECISION_PROVIDER` | Runs | Model by default | `DECISION_API_KEY` |
|---|---|---|---|
| `decision-1` | Decision 1.0, open weights, on your own machine (`localhost:8100`) | `Decision-1.0-Kai-0.6B` | none |
| `openai` | OpenAI's Decisions API | `gpt-6-luna` | an OpenAI key |
| `typesafe` | TypeSafe AI's Jev | `jev-latest` | a TypeSafe key |
| `gemini` | Google's Decisions API | `gemini-decision-1` | a Gemini API key |
| `vercel` | Any decision model on Vercel's AI Gateway | `typesafe-ai/jev` | an AI Gateway key |
| `cloudflare` (the Worker only) | Workers AI, on the binding the Worker already has | `@cf/cloudflare/clef-2` | none |
| `openrouter` | Any decision model OpenRouter carries | `typesafe/jev-1.14` | an OpenRouter key |

`DECISION_MODEL` picks another model and `DECISION_URL` another address, such as your own server's. With no provider
named, setting both reaches anything that speaks the System One API, as Decision 1.0 and Jev do. The hosted ones
follow each provider's published API and are tested against a stand-in, so try yours before relying on it.

The Worker uses `cloudflare` unless you change it. On the twenty cases (December 2026):

| Reads the message | Outcome, of 20 | Typical reply |
|---|---|---|
| Clef 2, then Llama 3.3 (the Worker's setup) | 18, 18, 18 | 0.11 s |
| Clef 2, then the heuristic | 18, 18, 18 | 0.10 s |
| Clef-flash, then the heuristic | 17, 17, 17 | 0.13 s |
| The heuristic alone | 17 | under 1 ms |
| Decision 1.0 Kai (0.6B, on a CPU), then the heuristic | 17 | 0.13 s |
| Decision 1.0 Sol (2B, on a CPU), then the heuristic | 16 | 1.8 s |
| Llama 3.3 alone | 11, 11, 11 | 1.5 s |

Llama 3.3 calls most standing rules one-off okays. Twenty cases is a small set, so a difference of one means little.
OpenAI's, TypeSafe's and Google's models haven't been scored.
See [`design.md`](design.md#interpreting-people).
