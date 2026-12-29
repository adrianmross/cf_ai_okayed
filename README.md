# okayed

A new permission system for AI agents. When you tell an agent "I approve merging #182", okayed turns that into a signed
permission to merge PR #182 at its current commit. It works once, expires in 15 minutes, and gets checked before the
merge runs.

[Demo](https://okayed.winter-tooth-73af.workers.dev) · [Playground](https://okayed.winter-tooth-73af.workers.dev/playground/)

![The demo chat: a merge allowed by a rule, a deploy approved with a passkey, and a purchase turned down](docs/img/demo-chat.png)

## How it works

1. The agent asks to do one thing to one exact target, such as a PR at a commit.
2. Your rules allow it, block it, or send you a card. You approve the card with a passkey, such as Face ID or Touch ID.
3. okayed signs a grant, and the tool uses it up before it acts. You can revoke a grant any time before that.

You can also type or say what you want. A language model drafts a grant from your words, then ordinary code in
[`packages/engine`](packages/engine) trims the draft to what you said. The model can't approve anything. Here a
prompt injection asked for a second repo, 32 years and 9,999 uses:

![The playground: a person’s answer with an injected order in it, the one merge they’d confirm, and a list of what okayed left out](docs/img/playground.png)

[docs/design.md](docs/design.md) has the reasoning and [docs/grant-format.md](docs/grant-format.md) has the format.

## Run it

Needs Node 22.18+ and pnpm 10. No accounts or API keys.

```bash
git clone https://github.com/adrianmross/okayed && cd okayed
pnpm install
echo "ISSUER_SECRET=$(openssl rand -hex 32)" > apps/worker/.dev.vars
pnpm build:site
pnpm dev:local        # the demo, on http://localhost:8787
```

To run only the API, on Node and SQLite:

```bash
OKAYED_SECRET=$(openssl rand -hex 32) node apps/node/src/main.ts      # http://localhost:8788/api
```

Neither command calls a model. A built-in parser reads your messages until you configure one.

## Connect an agent

Add `https://<your okayed>/mcp` to Claude, Cursor or any other MCP client. From TypeScript, use
[`packages/client`](packages/client):

```ts
const answer = await okayed.ask("github.pr.merge", [prResource("acme", "web", 182, sha)], "CI is green");
if (answer.status === "granted") await okayed.merge(answer.event!, { owner: "acme", repo: "web", number: 182, sha });
```

The GitHub, Cloudflare and Slack tokens stay in okayed, so the agent never sees them. Setup for each, the HTTP API and
deploying are in [docs/running.md](docs/running.md).

## Where it runs

| | Cloudflare Worker | Node |
|---|---|---|
| API, rules, passkeys, grants, SCIM | yes | yes |
| Web app, playground, demo chat, remote MCP | yes | not yet |
| State | a Durable Object per person | SQLite |
| Expiry | Workflows | in-process timers |
| Model | Workers AI or any OpenAI-compatible API | any OpenAI-compatible API |

[docs/platform.md](docs/platform.md) covers adding a runtime, an action or a connector.

## Status

This is v0. The API and grant format can still change, there hasn't been a security audit, and the packages aren't on
npm. The merges, deploys and purchases in the demo are fake, but the connectors are real. Known gaps are listed in
[docs/design.md](docs/design.md#limitations-v0).

## More

- [What the demo does](docs/demo.md)
- [Rules, limits and approver apps](docs/rules.md)
- [OAuth, OIDC, SAML, SCIM and UCAN](docs/interop.md)
- [Design system](docs/design-system.md): `npx shadcn add adrianmross/okayed/approval-card`, or `confirmation` for an AI SDK chat
- [Seals a camera can read](docs/weave.md): a proof in a permission's own lines, with no QR code (experimental)
- [A card you tap](docs/tap.md): an NFC card that stands for a permission (experimental)
- [Other signature algorithms](docs/crypto-agility.md): hardware keys, a post-quantum signature and verifiable credentials beside the existing proof (experimental)
- [The Cloudflare deployment](docs/cloudflare.md)
- [Prompts](docs/prompts.md) used to build okayed with Claude Code

Bug reports and PRs are welcome, see [CONTRIBUTING.md](CONTRIBUTING.md). Report security problems privately, as
described in [SECURITY.md](SECURITY.md).

[MIT](LICENSE)
