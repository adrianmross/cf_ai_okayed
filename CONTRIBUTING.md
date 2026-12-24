# Contributing to okayed

Bug reports, ideas and pull requests are all welcome. For anything larger than a small fix, open an issue first so we
can agree on the shape before you spend time on it.

## Set up

You need Node 22.18 or later and pnpm 10. `direnv allow` with [devenv](https://devenv.sh) pins both.

```bash
pnpm install
pnpm test         # unit tests in every package
pnpm typecheck
pnpm build
```

To run the end-to-end checks, start the local Worker as the [quick start](README.md#quick-start) shows, then:

```bash
pnpm exec playwright install chromium   # once
pnpm e2e                                # the API, remote MCP over OAuth, then the demo in a browser
```

CI runs all of these on every pull request. None of them needs an account or an API key.

## Where things go

[The repository layout](docs/running.md#repository-layout) says what each package is for. Three rules hold it together:

- **The model drafts, the engine decides.** Anything that allows, denies or narrows belongs in `packages/engine`, as
  pure code with no I/O, no clock and no randomness, and with tests. Model output is untrusted input everywhere.
- **Grants only get narrower.** One action, exact targets, no wildcards. If a change could make a grant broader than
  what the person said, it needs a test that tries to abuse it.
- **The core stays portable.** Only `apps/worker` may import Cloudflare APIs. Everything else goes through the
  interfaces in `packages/core/src/ports.ts`.

Good first contributions: a [capability pack](docs/platform.md#any-action-as-data) for a service you use, a connector,
or a sentence okayed reads wrongly, added to `packages/core/test/interpret.cases.ts`.

## Pull requests

- Keep each one to a single change, with tests for behaviour that changes.
- Write commit subjects like the existing ones: `feat(engine): …`, `fix(web): …`, `docs: …`.
- Update the docs, and [CHANGELOG.md](CHANGELOG.md) under "Unreleased", when people using okayed would notice.

Be kind, and assume good faith. Contributions are released under the [MIT license](LICENSE).
