# Security

okayed decides what agents may do, so security reports come first.

## Report a vulnerability

Please **don't open a public issue**. Use
[private vulnerability reporting](https://github.com/adrianmross/okayed/security/advisories/new) on GitHub. Say
what an attacker could do, and how to reproduce it.

## What counts

Above all, anything that breaks one of okayed's promises:

- a grant broader than what the person confirmed, or issued without them or their rules
- a grant used more often than it says, after it expires, or after it's revoked
- one person's or agent's state reached by another
- a credential that reaches an agent
- a forged signature, passkey approval or identity

A model being talked into a bad *proposal* is expected, and the engine is there to cut it. A bad proposal that
survives the engine is a vulnerability.

## Supported versions

okayed is v0. Only the latest release and `main` get fixes. It has not had an independent security audit, and its known
gaps are listed under [limitations](docs/design.md#limitations-v0).
