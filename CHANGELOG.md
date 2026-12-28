# Changelog

Notable changes to okayed. Versions follow [semantic versioning](https://semver.org); before 1.0, a minor version may
break the API or the grant format.

## Unreleased

This will be 0.1.0, the first release.

- **Engine:** plain-language okays become the narrowest exact grant, with rules, limits and layered policy decided by
  pure, tested code.
- **Conditions:** "only if" as a list or a formula, over facts okayed looks up and
  [checks of your own](docs/own-checks.md). A rule can have its own name, color and icon.
- **Gateways:** anything that speaks AuthZEN can ask okayed whether an agent may do something
  ([guide](docs/gateways.md)).
- **Grants:** signed, expiring and revocable, with atomic use counts and signed receipts
  ([format](docs/grant-format.md)).
- **Approvals:** passkeys bound to the exact request, paired approver apps, and swipe, hold and money cards. An
  approver app can pair a second key, in the phone's secure hardware or behind a face or fingerprint, that every allow
  then needs ([standard](docs/approver-standard.md#8-a-second-key-in-hardware)).
- **Agents:** remote MCP over OAuth, MCP over stdio, an HTTP API and a TypeScript client.
- **Connectors:** GitHub merges, Cloudflare Pages and DNS, and Slack posts, plus capability packs for other actions.
- **Organizations:** limits by group from SCIM, OIDC, SAML attributes or Cloudflare Access.
- **Design:** one look for the app, the playground and the home page, with a living figure that shows a request's risk
  and becomes its answer ([design system](docs/design-system.md)).
- **Runtimes:** a Cloudflare Worker, or your own server on Node or Docker with SQLite or Postgres
  ([guide](docs/self-hosting.md)).
- **Access for MCP clients:** a client can be held to certain actions when you connect it.
