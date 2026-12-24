<p align="center"><img src="apps/web/public/favicon.svg" width="72" alt=""></p>
<h1 align="center">okayed</h1>
<p align="center"><b>A new permission system for AI agents.</b><br>Your okay, made exact: a signed permission for one action, which expires and is yours to take back.</p>
<p align="center">
  <a href="https://github.com/adrianmross/okayed/actions/workflows/ci.yml"><img src="https://github.com/adrianmross/okayed/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license"></a>
</p>
<p align="center">
  <a href="https://okayed.winter-tooth-73af.workers.dev"><b>Try the demo</b></a> ·
  <a href="https://okayed.winter-tooth-73af.workers.dev/playground/">Playground</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#documentation">Docs</a>
</p>

People tell their agents things like *"I approve merging #182"* or *"go ahead and deploy the website"*. Nothing can
verify a sentence like that. okayed turns it into the **narrowest exact, signed, expiring grant** it can mean, shows
that grant to the person to confirm, and lets any tool verify it before acting.

> "I approve merging #182" → **Lets assistant merge PR #182 in adrianmross/okayed at 3f9a1c2, once, within the next 15
> minutes.** It does not cover any other PR, a newer commit, a second use, or any other agent.

- **A permission system, not another AI model.** A model can help read what you said. Plain, tested code decides what's
  allowed.
- **Approve with a passkey.** Face ID, Touch ID or a security key signs that exact request.
- **Rules for the rest.** Allow, ask or block by agent, action and target, with limits and an end date.
- **Works with your agent.** Connect any MCP client, or call the HTTP API or the small TypeScript client.
- **Agents never hold your credentials.** okayed's connectors swap in the real token only under a live grant.

## The demo

Chat with an assistant that can merge pull requests, deploy sites, comment and buy things. Its tools are simulated:
nothing real happens. Every tool call still goes through okayed, and the permissions it signs are real.

- If your rules allow the call, it goes ahead with a one-time permission. The chat shows it as one line, with how it
  was allowed and its receipt a tap away.
- If they ask you, an approval card appears under that line: the service, the question in plain words ("Allow
  Assistant to deploy example.com to production?"), the agent's reason, and the details a tap away. **Swipe to
  allow** signs a WebAuthn assertion (Face ID, Touch ID) over that exact request, and the assertion travels with the
  permission. A purchase asks with a money card instead: the amount big, what it's for, **Swipe to pay** or Not now.
- If a rule blocks it, the assistant is refused and says so.

Nothing is decided by a tap. **Hold Always**, rest on how long (a day, 30 days, or until you remove it), slide up into
the track and swipe: that makes the narrowest rule that covers requests like this one and allows this one with the
same Face ID. **Hold Deny** to swipe left, resting on how long on the way to block requests like it. Tap Deny and it
waits for a left swipe; tap Always and its choices replace the pills. Prefer buttons? Pick them in Settings, stacked
or in a row. You can also **say** what you want: the mic is transcribed by Whisper when the server has it, and the words land
in the box for you to read before sending.

Each conversation has three views: **Chat** (one line per action and the replies), **Receipts**, and **Transcript**
(every tool input and output, okayed request and grant, as data). **Rules** is a library you build like Siri
Shortcuts. **Activity** has what's waiting, the permissions agents hold right now (take any of them back), and a
history of signed receipts.

| The assistant asks; you swipe, with Face ID | Hold Always: rest on how long, then swipe |
|---|---|
| ![An approval card under the assistant's deploy: the question, the reason, Swipe to allow, Always and Deny](docs/img/demo-approval.png) | ![Always held, with 1d, 30d and ∞ chips over the pills and ∞ picked](docs/img/demo-hold.png) |

| A purchase is a money card | The chat: one line per action |
|---|---|
| ![A money card for $12.00 with Swipe to pay and Not now](docs/img/demo-money.png) | ![A merge your rules allowed and a deploy you allowed with Face ID, each one line with its receipt](docs/img/demo-chat.png) |

| Make a rule… opens the narrowest rule | Your rules, on a phone |
|---|---|
| ![The rule editor, prefilled from a production deploy request](docs/img/demo-always-allow.png) | ![Rule tiles on a phone](docs/img/demo-rules-mobile.png) |

The app speaks in everyday words (rules, permissions, receipts); the API and docs keep the IAM ones. See
[docs/rules.md](docs/rules.md#words).

## Why

Agents act under borrowed authority. Today that authority is a long-lived token plus a sentence in a chat log. The
agent decides what the sentence meant, and the tool trusts the agent. okayed makes the authority explicit and
answers three questions in miniature:

1. **Who is the agent acting for?** The grant is issued by the person's key (`iss`) to one agent (`aud`).
2. **What can it touch?** One action on exact targets: repo + PR + commit SHA, or site + environment. No wildcards.
3. **How do you take it back?** Every grant expires on its own. You can revoke any grant at any time, and an
   emergency stop revokes them all.

## How it works

```mermaid
sequenceDiagram
    autonumber
    participant A as Agent
    participant O as okayed
    participant M as Model
    participant P as Person
    participant T as Tool (GitHub merge)

    A->>O: request {action, exact target, why}
    O->>O: engine checks the person's rules: allow, ask or block
    O-->>P: card: one sentence, what it allows and doesn't, risk
    P->>O: "I approve merging #182"
    O->>M: draft a grant
    M-->>O: proposal (untrusted)
    O->>O: engine cuts it to what was said, and shows what it cut
    P->>O: confirm with Face ID
    O-->>A: signed grant, with an expiry
    A->>T: merge #182 with the grant
    T->>O: verify and spend it (atomic, so once means once)
    T->>T: swap in the real token, merge at the pinned commit
```

**The model drafts; a deterministic engine decides.** The model does two things: it turns plain language into a
*proposed* grant or rule, and it explains requests in plain words. Allow and deny, narrowing, risk, lifetimes and use
counts all come from pure, tested TypeScript in [`packages/engine`](packages/engine). The engine treats the model's
output as hostile input. A prompt injection can at most make the model propose something the engine then cuts, and the
cut is shown on the card ("asked for X, granted Y, refused Z because …").

![The playground: a prompt-injected draft asks for another repo, 32 years and 9,999 uses; the card offers one merge, once, for 15 minutes, and lists what was left out](docs/img/playground.png)

The grant format (JSON, JCS-hashed id, signed as a Nostr event, kinds 4840–4844 and 34840) is specified in
[`docs/grant-format.md`](docs/grant-format.md). The design notes, and where each design rule lives in the code, are
in [`docs/design.md`](docs/design.md).

## Quick start

You need Node 22.18 or later and pnpm 10 (or `direnv allow` with [devenv](https://devenv.sh)). No account or API key.

**The whole demo**, served by a local simulator of the Cloudflare Worker:

```bash
git clone https://github.com/adrianmross/okayed && cd okayed
pnpm install
echo "ISSUER_SECRET=$(openssl rand -hex 32)" > apps/worker/.dev.vars
pnpm build:site
pnpm dev:local                                             # http://localhost:8787
```

**Just the API**, on plain Node and SQLite, with no build step:

```bash
OKAYED_SECRET=$(openssl rand -hex 32) node apps/node/src/main.ts      # http://localhost:8788/api
```

Without a model configured, okayed reads people with a built-in, model-free interpreter, so both work offline.

**Connect an agent.** okayed is a remote MCP server at `/mcp`: add `https://<your okayed>/mcp` to Claude, Cursor or any
MCP client. For your own code, [`packages/client`](packages/client) is one call:

```ts
const answer = await okayed.ask("github.pr.merge", [prResource("acme", "web", 182, sha)], "CI is green");
if (answer.status === "granted") await okayed.merge(answer.event!, { owner: "acme", repo: "web", number: 182, sha });
```

[Running okayed](docs/running.md) covers MCP over stdio, the API by hand, secrets and deploying.

## Where it runs

The core is plain TypeScript on the Fetch API and knows nothing about where it runs. Storage, waiting, models and
sign-in plug in behind small interfaces.

| | Cloudflare Worker (`apps/worker`) | Node (`apps/node`) |
|---|---|---|
| HTTP API, rules, passkeys, signed grants, SCIM | ✓ | ✓ |
| Web app, playground, chat demo, remote MCP | ✓ | not yet |
| State | a Durable Object per person | SQLite |
| Waiting and expiry | Workflows, durable across restarts | in-process timers |
| Model | Workers AI, or any OpenAI-compatible endpoint | any OpenAI-compatible endpoint |

CI runs the same API test against both. [Built to plug into anything](docs/platform.md) shows how to add a runtime, an
action, a connector or an identity provider, and [okayed on Cloudflare](docs/cloudflare.md) explains that deployment.

## Status

okayed is **v0**: it works end to end, and its API and grant format may still change.

- It has not had an independent security audit. Please don't make it the only thing protecting production yet.
- The demo's tools are simulated. The GitHub, Cloudflare and Slack connectors are real and take the same grants.
- The packages aren't on npm yet, so use okayed from this repository.
- The full list is in [limitations](docs/design.md#limitations-v0).

## Documentation

| | |
|---|---|
| [Running okayed](docs/running.md) | locally, as an agent, over MCP, deployed, and the repository layout |
| [Rules, approvers and interpreting people](docs/rules.md) | the words okayed uses, standing rules and limits, approver apps, model evals |
| [Built to plug into anything](docs/platform.md) | runtimes, capability packs, connectors, identity |
| [Grant format](docs/grant-format.md) · [Design](docs/design.md) | what gets signed, and why it's built this way |
| [Other permission systems](docs/interop.md) | OAuth scopes, OIDC and SAML groups, SCIM, RFC 9396, UCAN |
| [Design system](docs/design-system.md) | the approval card and the rest, installable into any shadcn app |
| [okayed on Cloudflare](docs/cloudflare.md) | Durable Objects, every binding, a request's path |

## Contributing

Issues and pull requests are welcome: start with [CONTRIBUTING.md](CONTRIBUTING.md). Report a vulnerability privately,
as [SECURITY.md](SECURITY.md) describes. okayed was built with an AI coding assistant, and
[the prompts](docs/prompts.md) are public too.

## License

[MIT](LICENSE) © 2026 Adrian Ross
