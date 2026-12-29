# The approver standard, v0

How any app can show a person what their agents ask for and sign the answer. A phone app, a watch app, a menu bar app
or a chat bot can all be approvers. okayed is one service that speaks this. Others can too.

Status: draft. It can still change, and the event kinds aren't registered with the Nostr NIPs repository.

Two parties:

- The **service** (okayed) holds the requests and issues permissions.
- The **app** (the approver) holds its own key, shows each request and signs the answer.

`@okayed/approver` in [`packages/approver`](../packages/approver) implements the app's side in TypeScript.
[`apps/approver`](../apps/approver) is a small working app built on it. If you write your own in another language, check
it against [`vectors.json`](../packages/approver/vectors.json).

## 1. Keys

The app makes a secp256k1 key and signs with BIP-340. Its public key is 32 bytes, written as 64 lowercase hex
characters. All signed messages are [NIP-01](https://github.com/nostr-protocol/nips/blob/master/01.md) events, used
only as a signing format. No relay is involved.

- Use a new key for each service. An answer given to one service then can't be passed to another.
- Keep keys in the system's secure storage.
- Ask for a fingerprint, face or passcode before each **allow**. The service can't tell whether you did, unless the app
  pairs a [second key](#8-a-second-key-in-hardware) that shows it.

A secp256k1 key can't live in a phone's secure hardware, which holds P-256 keys. That's what the second key is for.

## 2. Pairing

1. The app shows its public key.
2. The person adds it in the service, while signed in there. In okayed that's Settings, Approver apps.
3. The person gives the app their address, such as `https://okayed.example/api/u/<id>`.
4. The app reads its inbox (below) to check that it worked. `403` means the key isn't paired.

### By code

Copying a key by hand is slow, so a service can let the app hand over its own key instead:

1. The person asks the service for a code. In okayed that's **Pair a phone** in Settings, or
   `POST <address>/approvers/invite` as the person, which answers `{ "code", "exp" }`.
2. The service shows `<address>#pair=<code>`, usually as a QR code. The app scans it.
3. The app sends `POST <address>/approvers/join` with `{ "code": "…", "name": "My iPhone" }`, signed with NIP-98 as in
   section 3, plus a `["payload", "<sha256 of the body, hex>"]` tag. The key that signs is the key that's paired.
4. `201` answers `{ "pubkey", "name" }`. `403` means the code was used, replaced or has expired.

A code works once, for ten minutes, and only the newest one works. Whoever reads it first gets paired, so the service
shows it only to the signed-in person, and lists each paired app where they can remove it.

The address must be `https`, except for `localhost` during development. It isn't a secret on its own: without a paired key
or a fresh code it opens nothing.

Only requests made after pairing reach the app.

## 3. Reading the inbox

`GET <address>/approvers/inbox`, signed with [NIP-98](https://github.com/nostr-protocol/nips/blob/master/98.md):

```
Authorization: Nostr <base64 of a signed event>

{ "kind": 27235, "created_at": <now>, "tags": [["u", "<the full URL>"], ["method", "GET"]], "content": "", … }
```

The service refuses a signature more than 60 seconds from its own clock. It answers with a list, one item for each
request waiting:

```json
{
  "v": 0,
  "card": "c_5b0e6f1a2c3d4e5f",
  "binding": { "v": 0, "card": "c_5b0e6f1a2c3d4e5f", "draft": "397f2d39…", "nonce": "b3a9e0f1c2d34e5f" },
  "draft": {
    "aud": "agent:assistant",
    "act": "github.pr.merge",
    "res": ["github:acme/web/pull/182@3f9a1c2e4b5d6f708192a3b4c5d6e7f801234567"],
    "when": [{ "c": "checks.pass" }],
    "nbf": 1761735600,
    "exp": 1761736500,
    "uses": 1,
    "risk": "high",
    "from": { "utterance": "", "request": "r_7d1e0a92c4b85f36" }
  },
  "sentence": "Lets assistant merge PR #182 in acme/web at 3f9a1c2, only if its checks pass, once, within the next 15 minutes.",
  "why": "Reviewed, CI is green",
  "at": 1761735600,
  "exp": 1761737400
}
```

| Field | Signed | |
|---|---|---|
| `binding` | yes | What the app signs. `binding.draft` is `sha256(JCS(draft))`, in hex. |
| `draft` | through its hash | The whole request. An object is a one-time permission, with the fields of a [grant](grant-format.md#grant). A list is rules to add, with the fields of a [`Rule`](grant-format.md#other-objects). |
| `sentence` | no | The service's own wording of the draft. |
| `why` | no | The agent's reason, in the agent's words. |
| `at` | no | When it was asked, in Unix seconds. |
| `exp` | no | When the request stops waiting, in Unix seconds. The permission's own life is `draft.exp - draft.nbf`, counted from the answer. |

`act`, `res` and `risk` may be repeated beside `draft` for older apps. Ignore them and read the draft.

JCS is [RFC 8785](https://www.rfc-editor.org/rfc/rfc8785).

## 4. Checking and showing it

This is why the draft is sent. An app that shows `sentence` and signs `binding` is trusting that the two match. For
each item, the app:

1. **Must** check that `binding.card` is `card`, that `exp` is in the future and that `sha256(JCS(draft))` is
   `binding.draft`. If any check fails, or there's no draft, it must not offer **allow**.
2. **Must** show words it made from the draft: who (`aud`), what (`act`), on which exact targets (`res`), how many
   times (`uses`), for how long and under which conditions (`when`). For rules, it shows each one, with its end date.
3. **Must** show any field, condition or action it doesn't know exactly as written, or not offer **allow**.
4. **Must** refuse names and targets with control characters or invisible formatting, which can make one target look
   like another.
5. **Must** present `why` as the agent's claim.
6. **Should** say so when its own words differ from `sentence`. That happens when the service is newer, or knows an
   action the app doesn't, so it isn't an error by itself.

okayed's own wording is `sentenceFor` and `describeRule` in
[`packages/engine/src/explain.ts`](../packages/engine/src/explain.ts), if you want yours to match.

## 5. Answering

The app signs an event of kind 4845:

```json
{
  "kind": 4845,
  "pubkey": "<the app's public key>",
  "created_at": 1761735605,
  "tags": [["x", "<sha256(JCS(binding))>"], ["card", "c_5b0e6f1a2c3d4e5f"], ["verdict", "allow"]],
  "content": "<JCS({ v: 0, binding, verdict: \"allow\" })>",
  "id": "…",
  "sig": "…"
}
```

`verdict` is `allow` or `deny`. The app sends it as `POST <address>/approvals` with `{ "event": … }`. That request
needs no other authorization, because the event is the proof.

| Status | Means |
|---|---|
| `200` | The answer counted. |
| `401` | The signature, the key or the binding is wrong. |
| `409` | Nothing is waiting: it was answered elsewhere, changed or expired. Read the inbox again. |

There's no "always allow" answer. An app allows or denies exactly what it was sent.

An app with a [second key](#8-a-second-key-in-hardware) sends `{ "event": …, "also": [ … ] }` for an allow.

## 6. What the service checks

Before an answer counts, the service checks that the signature is valid, the key is paired with this person, the
binding is the one it sent, the draft hasn't changed since, and the request is still open. Each request can be answered
once. If the app was paired with a second key, an allow must carry its signature too.

The event is then stored in the permission as its proof ([format](grant-format.md#approver-app-assurance)), so anyone
holding the permission can see which key approved it.

## 7. Waking the app

An app can poll the inbox. Every few seconds while it's open is fine. To be woken instead, it gives the service an
`https` URL when it's paired (`wake` in `POST /approvers`). The service sends that URL an empty `POST` whenever
something is waiting, with no details about the request. The app then reads its inbox as usual.

## 8. A second key, in hardware

Optional. An app can pair a P-256 key beside its own, one that never leaves the phone's secure hardware or that asks for
a face or fingerprint each time. From then on **an allow counts only if that key signed it too**. Copying the app's own
key off the phone is no longer enough to allow anything. A deny needs only the app's own key, so saying no never waits
for a fingerprint.

| `alg` | The key | `sig` |
|---|---|---|
| `p256` | One the app holds, in a Secure Enclave or an Android keystore | ECDSA with SHA-256, `r` then `s`, 32 bytes each |
| `webauthn-p256` | A passkey (ES256), for an app in a browser | The UTF-8 JSON `{ "authenticatorData", "clientDataJSON", "signature" }`, as WebAuthn returned them, each in base64url |

Keys are the 33-byte compressed point. Keys and signatures are written in base64url without padding.

### Pairing it

Only [by code](#by-code). The app makes the key first, then adds it to the body it sends to `join`:

```json
{ "code": "…", "name": "My iPhone", "keys": [{ "alg": "p256", "key": "…", "attest": { "format": "android-key", "evidence": "…" } }] }
```

`attest` is what the phone itself says about the key. It must be made for this challenge, 32 bytes, so it can't be reused
for another pairing:

```
sha256("okayed/v0/pair\n" + <the join URL> + "\n" + <the app's public key, hex> + "\n" + <code> + "\n" + alg)
```

| `format` | `evidence`, in base64url | |
|---|---|---|
| `android-key` | JSON list of the certificates from `getCertificateChain`, each DER in base64url | Optional, for `p256` |
| `webauthn` | JSON `{ "attestationObject", "clientDataJSON" }` from `create()`, each in base64url | Required, for `webauthn-p256` |

A `400` says why a key wasn't taken, and leaves the code usable. The service keeps the keys it accepted. Pairing the same
app again can't drop them (`409`): the person has to unpair it first.

### Signing with it

The key signs the whole answer event, not only its id. For an event `e`, the message is these UTF-8 bytes:

```
"okayed/v0/also\n" + alg + "\n" + JSON.stringify([0, e.pubkey, e.created_at, e.kind, e.tags, e.content])
```

`p256` signs the message. A passkey gets `sha256(message)` as its WebAuthn challenge, with `userVerification: "required"`.
The app then sends one entry for each paired key:

```json
{ "event": { "kind": 4845, "…": "…" }, "also": [{ "alg": "p256", "key": "…", "sig": "…" }] }
```

If a signature is missing or wrong, the answer is `401` and the request stays open.

### What the service can know

| The app | The key can't leave the phone | A face, fingerprint or passcode each time |
|---|---|---|
| Android, native | Shown, by a chain that ends at Google | Shown, if the key was made to need it |
| Android, in Chrome | Shown, by the same chain | Shown |
| iPhone, native | Not shown. The app says so | Not shown. The app says so |
| iPhone, in a browser | No. iCloud Keychain copies passkeys to the person's other devices | Shown |

Apple gives an app no statement about a Secure Enclave key. Its App Attest can vouch for the app that made the key, which
helps only a service that knows which app to expect, so okayed doesn't read it yet.

okayed says a key is in secure hardware only after checking the chain, that the key was made there, and Google's list of
withdrawn certificates. Otherwise it says that nothing shows it. The key has to sign either way.

### In a native app

These follow Apple's and Google's documentation. They haven't been run on a phone, because this repository has no native
app yet.

- **iPhone.** Make a `SecureEnclave.P256.Signing.PrivateKey` with an access control of `.privateKeyUsage` and
  `.biometryCurrentSet`. Send `publicKey.compressedRepresentation`, and sign with `signature(for:).rawRepresentation`.
- **Android.** Make an EC key on `secp256r1` in `AndroidKeyStore`, with `setDigests(DIGEST_SHA256)`,
  `setUserAuthenticationRequired(true)`, `setAttestationChallenge(<the challenge above>)` and, where there is one,
  `setIsStrongBoxBacked(true)`. Sign with `SHA256withECDSA`, then turn the DER signature into `r` and `s`.

`secondKey` in [`vectors.json`](../packages/approver/vectors.json) has a key, both challenges, a message and its signature.
In TypeScript, give `Approver` the key as `also`. `@okayed/approver/passkey` makes and uses a passkey.

## What this doesn't protect against

- **A dishonest service.** It holds the key that issues permissions, so it could issue one without asking. The proof
  shows which permissions the person's app really signed.
- **A stolen, unlocked device.** Unpair its key in the service. With a second key that asks for a face or fingerprint,
  the thief can deny requests but not allow them, unless they also know the passcode.
- **A phone that lies on its screen.** The second key proves which key signed and that the phone asked. It can't prove what
  the app showed.
- **A true request with a bad reason.** The app can prove what is being asked, not whether it's wise.
