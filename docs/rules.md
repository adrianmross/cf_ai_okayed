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

**Limits (beta) are optional,** and how they work may still change. Put one on a single rule ("up to 30 merges"), or
add a limit shared across rules: global ("everything, 100 points this week"), for one action ("merges, 10 a day") or
for one agent ("the assistant, 50 points this week, counting what I allow too"). Points weigh actions by risk. When a
limit runs out, the next request asks you, the card says what used it up, and one tap resets it.

New users start from the **Balanced** preset and no limits: reads, comments, merges with passing checks, and staging
deploys are allowed; production deploys and spending ask. These are ordinary rules you can change in Rules, by
tapping a word, or in words. The model's draft of a rule can't widen what you said.

## Conditions

"Only if" is a list. Each line compares one fact with a value, and you choose whether all of them have to be true or
any one is enough:

> only if **all** of these are true: **amount** is **at most** **$25** · **day** is **a weekday** · **On call** **says yes**

The same list can be edited as a formula:

```
amount <= 25 && weekday && check.on_call
```

Formulas are a small part of [CEL](https://cel.dev): comparisons joined with `&&`, `||`, `!` and brackets, plus
`in` for lists (`env in ["staging", "preview"]`, `"urgent" in pr.labels`). There are no functions, loops or
variables, so a formula always ends and can't do anything except answer.

| Fact | For | |
|---|---|---|
| `amount` | payments | In US dollars. Another currency can't be told, so it asks. |
| `spent.today`, `spent.week` | payments | What this agent spent, with this payment. A week is the last 7 days. |
| `checks.pass` | merges | The commit's checks are green. |
| `pr.author`, `pr.base` | merges, comments | Text: a GitHub name, a branch. |
| `pr.files`, `pr.lines`, `pr.approvals` | merges, comments | Numbers. Only approvals of the current commit count, from people with access to the repository. |
| `pr.labels`, `pr.draft` | merges, comments | A list, and a yes or no. |
| `env` | deploys | `production`, `staging` or `preview`. |
| `times.today`, `times.week` | everything | How often this agent did this, with this time. |
| `weekday`, `day`, `hour` | everything | Your time zone. `day` is `mon` to `sun`, `hour` is 0 to 23. |
| `check.<name>` | everything | [A check of your own](own-checks.md). |

okayed looks every fact up itself. What an agent says about its request is never used.

**When a condition isn't met**, an Allow rule asks you, and the card says which condition it was. You can have it
block instead. It can't be set to allow. A fact okayed can't look up counts as not met.

**Ask me and Block rules can have conditions too:** "block deploys if it's Friday". While its condition holds, such a
rule comes before any Allow rule, even one for a narrower case. It also applies when its condition can't be checked.

An Allow rule's conditions are checked when the agent asks and again just before it acts, except for what can't change,
such as the amount.

## Looks

A rule's tile has its action's color and icon. You can give it a name, one of ten colors and an icon instead. That
only changes the tile: it always says whether the rule allows, asks or blocks, rules that block stay grey, and approval
cards keep the action's own icon.

## Approvers

Every approval signs the same thing: the card, a hash of its exact draft, and a nonce. Today the approver is local, a
passkey in the browser. The approver is a port, so an approval can also go to an app on another device, such as a
phone: pair the app's public key (Settings, or `POST /approvers`), and okayed keeps what's waiting in an inbox the app reads with
a signed request (NIP-98). The app answers with a signed approval event (kind 4845), which becomes the grant's proof
(`assurance.method: "approver"`). A `Notifier` port can wake the app; the wake carries nothing. okayed's side is
built and tested end to end.

Any app can be an approver. [The approver standard](approver-standard.md) says how, and
[`apps/approver`](../apps/approver) is a small sample to try or copy.

## Interpreting people

The model only drafts, so it never decides, but a better reader asks fewer needless questions. `packages/core`
first asks a decision model what kind of message it is (Clef 2 on the Worker), then drafts what that leaves with Llama
3.3 on Workers AI, or any OpenAI-compatible endpoint (`DRAFTER=openai-compatible`), and falls back to the model-free
heuristic. Twenty eval cases, from plain okays to prompt injections, are scored by what
the engine ends up doing with each draft:

```bash
pnpm --filter @okayed/core test interpret                     # the heuristic: 18/20 intent, 17/20 outcome
```

Llama 3.3 on its own reads people worse than the heuristic it falls back to, which is why a decision model now goes
first ([scores below](#decision-models)). Three runs on Workers AI, 24 December 2026:

| Drafter | Intent | Outcome | Typical reply |
|---|---|---|---|
| Heuristic alone | 18/20 | 17/20 | under 1 ms |
| Llama 3.3 70B alone | 12/20, 13/20, 12/20 | 11/20, 11/20, 11/20 | 1.5 s |

It handles okays as well as the heuristic does, and misses all six standing rules. Its replies, printed in a fourth run
(13/20 and 11/20), show why: it labels almost everything a grant. For four of the rules it wrote out a rule and still
called the message a grant, so the rule was dropped. Every miss ended in a question, a refusal or a proposed rule for
the person to check, never in a broader grant.

To repeat it, log in to Cloudflare in your own terminal and run the eval. It calls Llama through the
Worker's own drafter, without the decision model, and no token has to be copied anywhere:

```bash
pnpm install
pnpm --filter @okayed/worker exec wrangler login              # opens the browser; once
pnpm eval:interpret                                           # the heuristic, then Llama 3.3 three times
```

With more than one Cloudflare account, put `CLOUDFLARE_ACCOUNT_ID=…` in front of the last command. The calls run on
your account and count toward Workers AI's daily free allocation.

Any other model is scored on the same cases, side by side. `EVAL_RUNS` sets how many times each one runs:

```bash
EVAL_MODELS="workers-ai:@cf/meta/llama-3.3-70b-instruct-fp8-fast,workers-ai:@cf/openai/gpt-oss-120b" pnpm eval:interpret
EVAL_MODELS="openai:gpt-5-mini" OPENAI_API_KEY=… EVAL_RUNS=1 pnpm eval:interpret
EVAL_MODELS="compat:llama3.3" OPENAI_BASE_URL=http://localhost:11434/v1 pnpm eval:interpret
```

Each run is reported on its own, because a model's answers can vary even at temperature 0. A reply that isn't a usable
draft misses both columns, although in the app the heuristic would answer instead. If a call fails (no login, a rate
limit, the network), the model gets no score rather than a low one, and the command exits with an error. `EVAL_RAW=1`
prints each Workers AI reply word for word.

### Decision models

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

Twenty cases is a small set, so a difference of one means little.
OpenAI's, TypeSafe's and Google's models haven't been scored.
See [`design.md`](design.md#interpreting-people).
