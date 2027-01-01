# Running okayed on your own servers

okayed runs in full in one container: the API, the web app and its chat, live updates, the playground, the component
registry and the remote MCP server. It needs no Cloudflare account. There are two ways to store its data:

| | SQLite | Postgres |
|---|---|---|
| For | one server: a laptop, a VPS, a home lab, one container with a volume | several servers behind a load balancer, or a platform whose disks don't last |
| Set | nothing (`OKAYED_DB` moves the file) | `DATABASE_URL` |
| One writer per person | a queue in the process, which locks the file so a second process can't open it | an advisory lock held for each transaction, across every server |
| Live updates between servers | not needed | `LISTEN` / `NOTIFY` |

Start with SQLite. Moving to Postgres later means starting with empty data: there's no import yet.

## Docker

```bash
git clone https://github.com/adrianmross/okayed okayed && cd okayed
echo "OKAYED_SECRET=$(openssl rand -hex 32)" >> .env     # keep this: it signs every permission
docker compose up --build                                # http://localhost:8080
```

For Postgres, add this to `.env` and use `docker compose --profile postgres up --build`:

```bash
DATABASE_URL=postgres://okayed:okayed@postgres:5432/okayed
```

Compose passes every setting in `.env` to okayed.

Any host that runs a container works the same way: build the `Dockerfile`, set `OKAYED_SECRET` and `PUBLIC_URL`, and
either mount a volume at `/data` or set `DATABASE_URL`. `GET /healthz` answers 200 when the database does.

## Without Docker

Node 22.18 or later runs the TypeScript as it is:

```bash
pnpm install && pnpm build:site
OKAYED_SECRET=$(openssl rand -hex 32) node apps/node/src/main.ts      # http://localhost:8788
```

`pnpm --filter @okayed/node build` makes `apps/node/dist/server.mjs`, one file with nothing to install. Point `SITE_DIR`
at the built site (`apps/web/dist`) when you run it from somewhere else.

## On a public address

Put a proxy that handles TLS in front (Caddy, nginx, your platform's own) and set two things:

- **`PUBLIC_URL`**, e.g. `https://okayed.example.com`. Passkeys, MCP sign-in and approver apps are bound to this address.
  Browsers allow passkeys only on `https` or `localhost`.
- **`TRUST_PROXY=1`** (or however many proxies there are). Otherwise every visitor looks like the proxy, and they share
  one sign-up limit. Leave it unset with no proxy, since then anyone could claim any address.

Anyone who can reach the server can create an account of their own. To keep it to your people, set up OIDC below, or
put it behind your own sign-in or VPN. With OIDC, starting an account takes a sign-in.

Tokens you give the server, such as `GITHUB_TOKEN`, are off until you say whose agents may act with them. Set
`TOOL_ACCOUNTS` to account ids from Settings, separated by commas, or to `signed-in` for everyone your OIDC provider signs
in. `everyone` includes strangers, so keep it for a server only you can reach.

## Settings

Only `OKAYED_SECRET` is required.

| Setting | What it does |
|---|---|
| `OKAYED_SECRET` | 64 hex characters. Each person's signing key derives from it. Changing it changes every key, and existing permissions stop verifying |
| `DATABASE_URL` | Postgres. Connect directly or through a pooler in session mode; transaction-mode pooling breaks `LISTEN` |
| `OKAYED_DB` | The SQLite file (`okayed.sqlite`; `/data/okayed.sqlite` in Docker) |
| `PORT` | 8788, or 8080 in Docker |
| `PUBLIC_URL`, `TRUST_PROXY` | above |
| `SITE_DIR` | The built site. With none there, only the API and MCP are served |
| `WEB_ORIGINS` | Other origins the web app is served from, comma-separated |
| `DRAFT_BASE_URL`, `MODEL`, `DRAFT_API_KEY` | Any OpenAI-compatible model, for drafting and for the demo chat. Without one, drafting uses the built-in heuristic and the chat is scripted |
| `DECISION_PROVIDER`, `DECISION_API_KEY`, `DECISION_MODEL`, `DECISION_URL` | A decision model that reads what kind of message each one is, before drafting ([rules.md](rules.md)) |
| `OIDC_ISSUER`, `OIDC_AUDIENCE` | Accept ID tokens from your provider, sent as the bearer token, in place of owner tokens. New accounts then need one |
| `OPEN_SIGNUP=1` | With OIDC, still lets anyone start an account without signing in |
| `TOOL_ACCOUNTS` | Whose agents may act with the tokens below: account ids, `signed-in` or `everyone`. Nobody by default |
| `ORG_POLICY`, `SCIM_TOKEN`, `SCIM_SUBJECT` | An organization's limits and directory ([interop.md](interop.md)) |
| `CAPABILITY_PACKS`, `CAPABILITY_PACKS_JSON` | More actions to approve ([platform.md](platform.md)) |
| `GITHUB_TOKEN`, or `GITHUB_APP_ID`, `GITHUB_APP_KEY` and `GITHUB_APP_INSTALLATION` | Real merges |
| `SLACK_BOT_TOKEN`, `SLACK_WORKSPACE`, `CF_ACCOUNT_ID`, `CF_API_TOKEN`, `CF_PAGES_SITES`, `CF_DNS_ZONES` | The other connectors, as in [running.md](running.md#deploy-cloudflare) |
| `SIGNUP_LIMIT`, `AGENT_LIMIT`, `CHAT_LIMIT`, `VERIFY_LIMIT` | Calls a minute: new accounts per address (5), requests per agent (60), messages per person (10), checks of one person's permissions per address (300). Each server counts its own |
| `ALLOW_PRIVATE_URLS=1` | Lets the wake URLs and identity providers that people enter be on private addresses. Off, so an account can't make this server call into your network |
| `DEMO=0` | New accounts start without the demo's repos and sites |

## Compared with Cloudflare

The decisions, the signatures and the API are the same code on both. Differences:

| | Cloudflare | Your servers |
|---|---|---|
| Voice in the chat | Whisper on Workers AI | not yet; the mic is hidden |
| Archive of signed events | R2 | not yet; `GET /api/u/:user/events` returns the recent ones |
| Turnstile, Access, Analytics Engine | yes | no; use your proxy's own, or OIDC |
| Requests that wait | Workflows | kept in the database, and carried on by any server after a restart |

Back up the database and the secret together; neither is enough alone.
