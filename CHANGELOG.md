# Changelog

Notable changes to okayed. Versions follow [semantic versioning](https://semver.org); before 1.0, a minor version may
break the API or the grant format.

## Unreleased

This will be 0.1.0, the first release.

- **Engine:** plain-language okays become the narrowest exact grant, with rules, limits and layered policy decided by
  pure, tested code.
- **Grants:** signed, expiring and revocable, with atomic use counts and signed receipts
  ([format](docs/grant-format.md)).
- **Approvals:** passkeys bound to the exact request, paired approver apps, and swipe, hold and money cards.
- **Agents:** remote MCP over OAuth, MCP over stdio, an HTTP API and a TypeScript client.
- **Connectors:** GitHub merges, Cloudflare Pages and DNS, and Slack posts, plus capability packs for other actions.
- **Organizations:** limits by group from SCIM, OIDC, SAML attributes or Cloudflare Access.
- **Design system:** ink on paper with one blue for approving, a serif for what you okay, a front page with a card to
  try, and a registry any shadcn app can install from ([design system](docs/design-system.md)).
- **Runtimes:** a Cloudflare Worker with the full demo, and the API on Node with SQLite.
