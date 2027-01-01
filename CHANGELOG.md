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
- **Approvals:** passkeys bound to the exact request, paired approver apps, and swipe, hold and money cards.
- **Agents:** remote MCP over OAuth, MCP over stdio, an HTTP API and a TypeScript client.
- **Your own API:** `@okayed/verify` checks a permission and the agent's signature on each request, so a copied
  permission is no use to anyone else ([guide](docs/verify.md)). There's a [test kit](testkit/README.md) for other
  languages.
- **UCAN:** an agent you allow can take a permission as a signed UCAN ([details](docs/interop.md)).
- **Connectors:** GitHub merges, Cloudflare Pages and DNS, and Slack posts, plus capability packs for other actions.
- **Organizations:** limits by group from SCIM, OIDC, SAML attributes or Cloudflare Access.
- **Design:** one look for the app, the playground and the home page, with a living figure that shows a request's risk
  and becomes its answer ([design system](docs/design-system.md)).
- **Runtimes:** a Cloudflare Worker, or your own server on Node or Docker with SQLite or Postgres
  ([guide](docs/self-hosting.md)).
- **Server credentials:** a server's GitHub, Cloudflare and Slack tokens work only for the accounts in `TOOL_ACCOUNTS`. With
  Access or OIDC set up, starting an account takes a sign-in.
- **What gets sent:** an approval for a message, an email or a DNS change shows what the agent wants to send, and
  okayed's own tools send only that.
- **Stopping and removing:** stopping everything also cancels anything allowed a moment before. Removing an agent takes
  back its permissions and open questions, and its id is never used again.
- **Receipts:** a receipt says which conditions okayed checked itself and which it took the caller's word for.
- **Access for MCP clients:** a client can be held to certain actions when you connect it.
