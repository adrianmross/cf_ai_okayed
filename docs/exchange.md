# Between two iPhones (v0)

Status: experimental, not reviewed by anyone outside, and not yet tried on two phones.

One phone shows a seal. The other reads it, and the proof comes over Bluetooth, with no internet and no pairing. Then
either can ask the other for one back. The code is a Swift package, [`apple/Exchange`](../apple/Exchange).

| Library | What |
|---|---|
| `OkayedExchange` | The meeting (`Exchange`), its keys, and both ends of the radio. No screens. |
| `OkayedExchangeUI` | `ExchangeView`, the whole screen on one phone. `TwoPhones`, both on one screen, for a simulator. |

It doesn't check a proof. The app passes a `check`, and what it answers shows on both phones.

## Meeting

The seal is a [handoff](handoff.md#kind-9-handoff) with no host: 33 bytes, and `hash` is 32 of them. The phone that shows it
is the holder and advertises. The one that reads it connects.

| | UUID |
|---|---|
| Service | `HKDF-SHA256(hash, info "okayed/v0/handoff/ble")`, 16 bytes |
| Reader to holder, write without response | `D2F8D7F4-7B00-4B1D-8953-CA6D795E7D42` |
| Holder to reader, notify | `AA234C44-27C8-4BF5-9487-11B4FCE55919` |

A message is its length in four bytes, then itself, cut into packets as long as the connection allows. The longest is
128,000 bytes, and 256 until there are keys.

## Keys

| | Message |
|---|---|
| Reader | `1`, then `sha256("okayed/v0/ble/commit\n" + readerKey)` |
| Holder | `holderKey` |
| Reader | `readerKey` |

Keys are P-256, new for each meeting, written uncompressed (65 bytes). With `x` the shared secret:

```
transcript = sha256("okayed/v0/ble\n" + hash + readerKey + holderKey)
key(what)  = HKDF-SHA256(x, salt hash, info "okayed/v0/ble/" + what + "\n" + transcript)
```

`key("reader")` locks what the reader sends and `key("holder")` what the holder sends, with AES-256-GCM. The nonce is
the message's number, from 0, in 12 bytes. The transcript in hex is the meeting's `link`.

Both phones show the same six digits: the first four bytes of `key("code")`, modulo a million. The reader's first
message promises its key before it sees the holder's, so someone between the two can't try keys until the digits match.

`node packages/grant/test/exchange-vectors.mjs` works all of this out with other code, and the Swift tests compare.

## What they say

JSON, as over a [link](handoff.md#kind-10-link), with bytes in base64url.

| Message | From | |
|---|---|---|
| `{ who, has }` | Who's asking | A name, and whether they have a proof to show in turn |
| `{ no: true }` | The one asked | |
| `{ coming }` | The one asked | The hash of the rest that follows, so its seal can be drawn as it arrives |
| `{ rest, status?, here? }` | The one asked | As over a link. `here` signs this meeting's `link` |
| `{ verdict, in }` | Who asked | `good`, `named`, `old` or `bad`, and in how many milliseconds it shows |

The first proof has to hash to the seal that was read. Any proof has to hash to what `coming` said. If it doesn't, the
verdict is `bad` and `check` isn't asked.

`here` is only matched to this meeting and this proof. `check` has to check its signature, and that its key is the
approver named in the grant, before a screen says the approving device is present.

## On both screens

The holder's seal is wound threads. Once its person says yes, they come off over the top of the screen, outermost
first. On the other phone they come down from the top and wind on, innermost first, until the same seal stands there.
They run into a check or a cross on both phones at once.

- The seal is drawn from the proof's own hash, so both phones have it without sending a picture.
- The answer waits for the last line to be woven. The reader then says `in`, and the holder takes off half the time a
  message took to come and go.
- The lines never get ahead of the bytes. If the connection drops, they stop and fade, and there's no mark.
- With Reduce Motion on, the seal fades across and the mark appears.

`Motion` works out every line from the clock and draws nothing, so another screen can use it.

## What it doesn't do

- **The name is whatever the other phone says.** Nobody checked it.
- **The digits only help if people compare them.** Without that, someone who photographed the seal and stands near
  could pass messages between the two.
- **Two phones passing messages over a longer distance look like two phones close together.**
- **A verdict on the holder's phone is the other phone's word.** It's there to be seen, and proves nothing.
- **Offline, a revoke since the last status doesn't show.** [Why](handoff.md#offline-what-can-be-said).
- **Both apps have to be open.** iOS hides what an app advertises once it's in the background.

## Trying it

```sh
cd apple/Exchange && swift test
```

The tests run on Linux too. The simulator has no Bluetooth: `TwoPhones` joins both ends in memory there.
