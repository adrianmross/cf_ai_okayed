# A small seal for a large proof (v0)

Status: experimental, not reviewed by anyone outside. The trial site ([`apps/scan`](../apps/scan)) shows both kinds; okayed's own app doesn't yet.

A still seal holds 79 bytes. A signed permission is 300 to 600, and with a hardware key's signature, a post-quantum
one and a credential it runs to several thousand. So the seal carries 32 bytes, and everything else, **the rest**,
travels another way and is checked against them.

| The reader is | Seal | The rest comes from |
|---|---|---|
| online | one, kind 9 | the issuer's okayed, or anywhere else that kept it |
| offline, both are web pages | two, kind 10 | the other page, over WebRTC on the same network |
| offline, both are native apps | one, kind 9 | the other phone, over Bluetooth. [Designed below](#bluetooth-between-native-apps), not built |

## The rest

One version byte, 16 random bytes, then parts: a type byte, a length (4 bytes) and the bytes.

| Type | Part |
|---|---|
| 1 | The signed grant, as [`packGrant`](grant-format.md#codes) writes it |
| 2 | The signed grant as JSON, when it's too long for that |
| 3 | One [signature beside the grant](crypto-agility.md): its suite, key and signature, each as a part of type 0 |
| 4 | A [verifiable credential](crypto-agility.md#as-a-verifiable-credential) |

A reader refuses a part it doesn't know. The rest is at most 64 KB. The random bytes make each seal different, and
keep anyone from finding a seal's hash by guessing at what's behind it.

## Kind 9: handoff

| Bytes | |
|---|---|
| 0 | `9` |
| 1 to 32 | `sha256("okayed/v0/handoff\n" + rest)` |
| 33 to 48, optional | The user id at the issuer's okayed |
| 49 on, with the above | The host, 4 to 30 characters |

33 bytes fit the smaller still seal and 79 the larger one. The hash does three jobs:

- **It finds the rest.** The address is `HKDF-SHA256(hash, info "okayed/v0/handoff/address")`, 16 bytes. The reader
  asks `GET https://<host>/api/u/<user>/handoff/<address>`.
- **It unlocks it.** The key is the same with `/key`, 32 bytes, for AES-256-GCM. Whoever keeps the rest without
  having seen the seal can't read it.
- **It checks it.** What comes back has to hash to it, so it doesn't matter who kept it.

```ts
const { hash } = await okayed("POST", `/grants/${id}/handoff`);              // the owner; kept ten minutes
const seal = handoffOf(hexToBytes(hash), { host: "okayed.example.com", user });

const got = await fetchHandoff(seal, { allow: (host) => mine.has(host) });   // the reader
checkHandoff(seal, got, { now, trusted, keys, need: ["falcon-512"] });
// what checkProof says, and `also`: which other keys signed it. The status has to meet `need` too
```

`POST …/handoff` puts in the grant and whatever [other signatures](crypto-agility.md) okayed made. okayed's service
doesn't make credentials, so there's none in it. It signs a new status with every answer, so a revoke shows at the next look. If the rest can't be fetched, the
seal has proved nothing, and a screen should say "not checked".

`allow` has no default. A seal can name any server, and asking it tells that server somebody at this address read the
seal. A host has to be a name with a dot in it, a redirect isn't followed, and no cookies are sent.

### What it doesn't do

- **It doesn't show who is holding it.** A photo of the seal works as well as the seal until the ten minutes are up. A reader
  that cares [asks first](weave.md#asking-first). okayed never answers a challenge at this address, because the answer
  would then come for a photo too.
- **It gives away the whole grant**, including the person's words, to whoever reads the seal, as a grant's own moving
  seal does. Until okayed checks who is spending a use, a reader could also spend one
  ([why](design.md#limitations-v0)).
- **It tells the issuer that someone is checking**, and from which address.

## Kind 10: link

On trial. In [`packages/link`](../packages/link), private.

Two pages on one network can open a WebRTC connection with no server, once each knows the hash of the other's
certificate, its connection name and password, and an address. Usually a server passes those on. Here each page shows
them as a seal.

1. The reader shows its seal. The holder's camera reads it, as it reads a challenge today.
2. The holder shows one back, and the reader's camera reads that.
3. They connect. The reader says who it is, the holder's person sees that and agrees, and the rest comes over.

| Bytes | |
|---|---|
| 0, 1 | `10`, then `0` for the reader's or `1` for the holder's |
| 2 to 33 | SHA-256 of this connection's certificate, new for each link |
| then | The connection's name and password: a byte with how each is written (text 0, base64 64, hex 128) plus its length, then its bytes |
| then | Addresses: `4`, `6` or `1` (a `.local` name), the port, and 4 or 16 bytes. As many as fit 79 |

64 bytes with one IPv4 address, 76 with one `.local` name.

It can't be one scan. A browser won't accept a connection from a page whose certificate it hasn't been told, so each
side has to learn the other's.

### Offline, what can be said

The issuer's key is on okayed's server, so with no internet nobody can sign that a permission is still good. The reader
gets the last status the holder had and its age. A revoke since then doesn't show.

What can be shown is that the device that approved is present. If an [approver app](grant-format.md#approver-app-assurance)
said yes, the grant names its key, and that key signs an event (kind 4847, placeholder) with
`{ v: 0, link, rest, who }`: a hash of both certificates, the rest's hash, and who asked. Someone passing messages
between two links has other certificates, so it doesn't match. `take` returns that key as `present`. For a permission
approved with a passkey, the passkey could sign the same thing. That isn't built.

## What phones can do

Checked December 2026.

| | A web page on iPhone | A web page on Android (Chrome) | A native app |
|---|---|---|---|
| Bluetooth | No. WebKit [lists it](https://webkit.org/tracking-prevention/) among what it hasn't built, and every iPhone browser without its own Bluetooth stack is the same | It can [connect to a device](https://developer.chrome.com/docs/capabilities/bluetooth), after the person picks it from a list. It can't be the device | Both sides |
| NFC | No, same list | [Tags only](https://www.testmuai.com/learning-hub/web-nfc-browser-support/), not another phone | On iPhone, acting as a card is for [licensed uses in Europe](https://developer.apple.com/support/hce-transactions-in-apps) |
| WebRTC on one network | Yes; Safari gives its address to a page that's [using the camera](https://bugs.webkit.org/show_bug.cgi?id=189503) | Yes | Yes |

So two web pages can never meet over Bluetooth, whichever phones they're on, since neither can be found.

A link needs both devices on one network that lets them talk to each other. Guest Wi-Fi often doesn't. One phone's
hotspot should do. Chrome has [proposed](https://groups.google.com/a/chromium.org/g/blink-dev/c/CDy8LAs-DoA) asking the
person before a page connects this way.

## Bluetooth, between native apps

Not built: okayed has no native app. It follows [ISO 18013-5](https://italia.github.io/eid-wallet-it-docs/versione-corrente/en/proximity-flow.html),
the mobile driving licence, where the holder's phone is the peripheral and the reader connects to it.

1. The holder shows a kind 9 seal with no host, and advertises the service UUID
   `HKDF-SHA256(hash, info "okayed/v0/handoff/ble")`, 16 bytes. Only someone who read the seal knows what to look for.
2. The reader connects and sends a new P-256 public key. The holder answers with one of its own. The session's keys come
   from both and from the seal's hash, so a photo of the seal and a recording of the radio don't add up to the rest.
3. The rest is the same as over a link: who's asking, a yes, then the rest, a status, and the approver's signature
   over both public keys in place of the certificates.

Between two phones, NFC adds nothing the seal doesn't do, and an iPhone can't act as the card for okayed. A phone and a
card is another matter: [tap.md](tap.md).

## Checking it

```sh
pnpm --filter @okayed/grant test
pnpm --filter @okayed/link test
node scripts/e2e-link.ts                  # two browsers, their seals read off screenshots
sudo node scripts/e2e-link.ts --apart     # the same, each on its own network with no internet (Linux)
```

```sh
pnpm --filter @okayed/scan build && node scripts/e2e-scan.mjs   # the trial site in two windows, each seeing the other's screen
```

In both runs of `e2e-link` a rest of 5,766 bytes with four signatures came over in under 0.1 s once the seals were read. That was
Chromium on both ends, over a virtual cable. It hasn't been tried in Safari, on a phone or over Wi-Fi.
