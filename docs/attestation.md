# Proving where okayed's key lives

Status: draft. The checker works on tokens made in our tests. It hasn't read one from a real machine yet.

okayed signs permissions with a key on a server, and whoever runs that server could copy the key. A confidential
machine changes that: the CPU encrypts its memory, nobody can log in, and the cloud signs a statement of which
program is running. okayed attaches that statement to its key, and a reader can check it.

This fills in the `attest` field of the [key record](crypto-agility.md#key-record). The code is in
[`packages/attest`](../packages/attest).

## What it proves

For a key whose attestation checks:

- a program with a container digest the reader trusts asked for this key to be vouched for,
- in a VM with encrypted memory, booted from Google's locked image with debugging off,
- in the last hour.

The key is safe only if that program never lets it out. That is a property of the code, so the reader has to say
which digests it trusts, and someone has to be able to match a digest to source.

It doesn't prove:

- **That the data was honest.** The database sits outside the VM. Its owner can edit a rule there, and okayed would
  sign by the edited rule.
- **Anything about okayed's main BIP-340 key.** That key derives from `OKAYED_SECRET`, which the operator sets. A
  reader has to need the attested key (`need: ["p256"]`) to gain from this.
- **That Google is honest.** Google makes the statement. AMD's or Intel's own reports would remove some of that
  trust, and are more work to check.

## Which cloud

Google Confidential Space first.

| | Google Confidential Space | Azure confidential containers |
|---|---|---|
| Statement | a JWT from Google | a JWT from Azure Attestation |
| How okayed's code gets it | one call to a local socket | through a helper container that runs beside it |
| okayed's binding is | the token's nonce, as is | hashed into the hardware report |
| Which code is running | the container's digest | the hash of a policy generated from the container |
| Extra cost over a normal VM | about $0.02 an hour for 2 vCPUs | not checked |

Google's names the container directly, so there is less to explain and check. Azure can follow as a second
`Attester`. Cloudflare Workers can't do this.

## Checking a record

```ts
import { openKeys } from "@okayed/grant";
import { CONFIDENTIAL_SPACE, confidentialSpace, googleSigningKeys } from "@okayed/attest";

const attester = confidentialSpace({ images: ["sha256:…"], keys: googleSigningKeys() });
const result = await openKeys(record, { now, attesters: { [CONFIDENTIAL_SPACE]: attester } });
// result.keys[0].attested → { format, measured: { image, hardware, os, project } }
```

A key can be listed without `attested`, when its record carries no statement or one this reader has no attester
for. A reader that wants hardware has to look for `attested`, not only for `ok`.

The checker fixes the algorithm, issuer and audience, and refuses debug images, plain VMs, retired images, a changed
command, and environment variables it wasn't told to allow. `hardware: ["GCP_INTEL_TDX"]` asks for TDX, which also
protects memory from being changed.

## Running okayed this way

Partly there: `KeySigner` takes keys held anywhere and, as its third argument, `enclaveAttest()`, which puts a token
beside each key in the record that `GET /issuer` returns. Starting the Node runtime this way isn't built. What
differs from [an ordinary server]:

1. **The secret can't be an environment variable.** Google's token lists the variables the operator set, with their
   values, and a key record is public. `OKAYED_SECRET` set that way would be published. okayed should read it from
   Secret Manager instead.
2. **The P-256 key is made at start-up** and never written down. Storing it in the operator's own KMS would survive
   restarts, but the operator controls that KMS and could let another program use the key.
3. **After a restart there is a new key.** Permissions still in force carry the old key's signature. okayed would
   check that signature against the old key record, then sign them again with the new key. The old token has expired
   by then, so this needs Google's certificate form of the token, which outlives its published keys.
4. **The key record is written again** with a new token every 30 minutes, because a token lasts an hour. If okayed stops, its
   key stops being vouched for within the hour.
5. **One token covers one issuer's key.** Every person on an okayed server is an issuer, and Google allows five
   tokens a second for a project in a region. That suits thousands of people, not millions.
6. **The image has to be public and traceable to source**, or its digest means nothing to a reader.

The record also shows the Google project's name and number, the VM's name and zone, and its service account. Use a
project whose name can be public.

[an ordinary server]: https://github.com/adrianmross/cf_ai_okayed/pull/17

## The one-hour test

[`probe/run.sh`](../packages/attest/probe/run.sh) gets one real token. In
[Google Cloud Shell](https://shell.cloud.google.com), with a project that has billing on:

```bash
git clone --depth 1 -b work/project-thread-gqcn4p https://github.com/adrianmross/cf_ai_okayed okayed-attest
bash okayed-attest/packages/attest/probe/run.sh YOUR_PROJECT_ID
```

It starts one `n2d-standard-2` VM, waits for a small program in it to make a key and print its key record, saves that
to `okayed-attestation.json`, and deletes the VM, the image and the service account. It leaves three Google APIs
turned on. The VM costs about $0.10 an hour, runs for about ten minutes, and deletes itself after 30 whatever happens.
Use a new project, and delete it afterwards.

Then `node packages/attest/probe/check.ts okayed-attestation.json` checks the record against Google's published keys.
A copy goes into the tests, along with the public key it was signed with, since Google rotates its keys.

## Sources

- [Token claims](https://docs.cloud.google.com/confidential-computing/confidential-space/docs/reference/token-claims)
  and [how to ask for a token](https://docs.cloud.google.com/confidential-computing/confidential-space/docs/connect-external-resources)
- [The launcher's source](https://github.com/google/go-tpm-tools/tree/main/launcher), for what an operator may change
- [Confidential VM prices](https://cloud.google.com/confidential-computing/confidential-vm/pricing); the service itself is free
- [Azure's helper container](https://github.com/microsoft/confidential-sidecar-containers/blob/main/cmd/skr/README.md)
  and [its token's claims](https://learn.microsoft.com/en-us/azure/container-instances/confidential-containers-attestation-concepts)
