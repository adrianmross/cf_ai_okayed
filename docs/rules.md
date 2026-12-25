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
the intent column scores it on its own. Fast decision models, such as OpenAI's Decisions API, fit that part. See
[`design.md`](design.md#interpreting-people).
