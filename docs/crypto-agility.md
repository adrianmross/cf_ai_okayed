# Changing what okayed signs with

Status: draft and off by default. Set `ISSUER_ALSO` (Worker) or `OKAYED_ALSO` (Node) to a list such as
`p256,ml-dsa-44` and okayed signs every event with those too, returns them on the event as `also`, and serves
its key record at `GET /issuer` as `keys`. The other keys derive from the same secret as the BIP-340 one.

Every okayed proof is a Nostr event signed with BIP-340 Schnorr on secp256k1, hashed with SHA-256. That is one
algorithm, fixed in the format. It can't live in a phone's Secure Enclave, a TPM or most cloud HSMs, software that
reads JWTs or verifiable credentials can't check it, and a large quantum computer would break it.

This adds three things without changing a signed byte of what exists:

1. **Suites.** A signature scheme is a name and three functions ([`suite.ts`](../packages/grant/src/suite.ts)).
2. **Signatures beside the event's own.** Other keys sign the same event, and a reader chooses which it needs
   ([`also.ts`](../packages/grant/src/also.ts)).
3. **A key record.** The issuer lists its other keys, and can attach what the hardware says about each.

A grant can then also be handed out as a W3C verifiable credential ([`vc.ts`](../packages/interop/src/vc.ts)).

## Suites

| Name | Scheme | Key | Signature | Where a key can live |
|---|---|---|---|---|
| `bip340` | Schnorr, secp256k1 | 32 | 64 | software |
| `ed25519` | EdDSA, RFC 8032 | 32 | 64 | most KMSs, WebCrypto |
| `p256` | ECDSA, SHA-256 (ES256) | 33 | 64 | Secure Enclave, StrongBox, TPM, passkeys, every cloud HSM, WebCrypto |
| `ml-dsa-44` | ML-DSA, FIPS 204 | 1,312 | 2,420 | software today |
| `falcon-512` | Falcon, round 3, padded. Experimental: NIST's FN-DSA (FIPS 206) isn't final | 897 | 666 | software. Don't sign where someone can time it |

Sizes are bytes. `ml-dsa-44` and `falcon-512` load only on `import "@okayed/grant/pq"`. `addSuite` adds another; a name is never
reused.

## More than one signature

```ts
const signed = await alsoSign(grantEvent(grant, issuerKey), [
  await webCryptoHolder(p256Pair),      // can't be exported
  holderOf("ml-dsa-44", seed),
]);
// { event, also: [{ alg, key, sig }, …] }

checkAlso(signed, { keys: issuersOtherKeys, need: ["ml-dsa-44"] });
```

The event is untouched, so anything that reads okayed today still does. Each other key signs
`"okayed/v0/also\n" + alg + "\n" + <the event as NIP-01 serializes it>`, not the event id. A `KeyHolder` is a
public key and an async `sign`, so the secret can stay in a KMS, an HSM or an enclave.

`need` is the reader's policy:

- nothing: as before, BIP-340 alone.
- `["p256"]`: also signed by the issuer's hardware key.
- `["ml-dsa-44"]`: holds if secp256k1 is broken.
- `"all"`: every key the reader knows for the issuer.

A signature that is present and wrong fails the check. With `keys` given, a signature by any other key doesn't
count, so stripping one or adding a stranger's gains nothing. A suite the reader can't check is listed in `unread`
and fails only if needed.

Moving to a new algorithm is then: add a key, sign with both, have readers need the new one, and stop caring
about the old. No permission stops verifying on a given day.

### What this doesn't cover

- A grant's `id` and an event's `id` are SHA-256. Changing the hash is a new format version (`v`).
- Readers must already hold the issuer's other keys when the old algorithm breaks. A key record fetched after
  that could be forged.
- The two signatures aren't bound to each other. Someone can remove one; a reader that needs it refuses.
- BBS, ring signatures and selective disclosure (`facts.ts`, `packages/proofs`) have their own keys and aren't
  suites. They are proofs about a grant, not signatures on an event.

## Key record

Kind `34841` (placeholder, not registered), addressable with `d` = `"keys"`. Content:

```json
{ "v": 0, "at": 1761735600, "keys": [
  { "alg": "p256", "key": "<base64url>", "attest": { "format": "aws-nitro", "evidence": "<base64url>" } },
  { "alg": "ml-dsa-44", "key": "<base64url>" }
] }
```

It is signed by the issuer's BIP-340 key and by every key it lists, which shows each is held by whoever wrote the
record. `openKeys` checks that and returns the keys, ready to pass as `keys` above.

### Attestation

`attest` is the hardware's statement about a key: an enclave or confidential VM's attestation document, a TPM
quote, a phone's key attestation. Each format has a field the caller fills in (Nitro `user_data`, SEV-SNP and
TDX report data, a key attestation's challenge). It must hold

```
sha256("okayed/v0/attest\n" + iss + "\n" + alg + "\n" + key)
```

so a document can't be moved to another issuer or key. A phone's key attestation (Android, Apple) takes its
challenge before the key exists, so it can't hold this; there the certificate names the key, the attester returns
that key, and the key's own signature on the record shows it is held. okayed doesn't parse any format. A reader passes an
`Attester` per format it trusts: a function that verifies the document back to the vendor's root and returns the
bound field or the named key, and what was measured (image hash, boot chain, app id). `openKeys` compares the field and reports
`attested: { format, measured }`. Whether the measurement is the right one is the reader's call.

Two things follow for whoever runs an attested issuer. Attestation documents are short-lived (a cloud's token
lasts about an hour), so the record has to be published again before the last one runs out. And every listed key
signs the record, so a key made at boot is gone after a restart and grants it signed stop meeting a reader's
`need`. An attested key has to outlive restarts, sealed to the enclave's measurement.

A wrong attestation fails the record. A format with no attester leaves the key listed without `attested`.

**No real attester ships yet.** One for Nitro, SEV-SNP or TDX needs a document from a real enclave to test
against. Cloudflare Workers aren't a confidential computing environment; the Node runtime in a confidential VM
is where an attested issuer key would run.

## As a verifiable credential

```ts
const jwt = await grantCredential(signed, p256Holder);   // typ: vc+jwt, alg: ES256
checkCredential(jwt, { now, trusted, keys, need });
```

`grantCredential` writes a grant as a W3C VC (data model 2.0) secured as a JWT, signed `ES256`, `EdDSA` or
`ML-DSA-44` by one of the keys that also signed the event. The issuer is a `did:jwk`. A JOSE library verifies it
with no okayed code; the tests do this with `jose`.

The credential carries the signed event. `checkCredential` verifies the JWT, the event underneath, that the claims
match the grant, and that the JWT's key signed the event. A credential doesn't count uses or know about a revoke:
acting on one still goes through the issuer.

## Seals

A seal holds 33 to 79 bytes still and about 38 a frame moving, so it carries no algorithm identifier and no
second signature. The rule instead: **a seal's first byte, its kind, fixes its algorithms.** A new algorithm takes
a new kind. A reader that doesn't know a kind refuses it.

| Kinds | Algorithms |
|---|---|
| 1 mark | SHA-256 only. No signature, so nothing to break; it points at a grant checked as above. |
| 2 stamp, 3 grant, 4 answer | BIP-340 |
| 6 facts | SHA-256 cut to 16 bytes, root in a BIP-340 status |
| 7 group, 8 unlinked (experimental) | Schnorr ring on secp256k1; BBS on BLS12-381 |

A stamp is good for a minute, so its signature only has to hold that long. The grant it points at is where the
longer-lived signatures go. An ML-DSA signature won't fit any seal; a reader that needs one reads a mark or a
stamp and fetches the grant with its `also`.

## Background

Oracle Labs published two prototypes for
[crypto-agile verifiable credentials](https://blogs.oracle.com/blockchain/two-open-source-projects-from-oracle-for-crypto-agile-verifiable-credentials).
VCA puts one credential API over interchangeable backends, chosen at run time. CCC lets one proof combine parts
under different schemes, for example a BBS credential on BLS12-381 bound to a P-256 device key. The suite
registry is the first idea applied to okayed's signatures. The second would let an unlinkable seal (kind 8) prove
it is held by a hardware P-256 key without showing the key; that isn't built.
