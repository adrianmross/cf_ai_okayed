# A card you tap (v0)

Status: experimental, not reviewed by anyone outside, and not yet tried with a real chip or phone. The code is in
[`packages/tap`](../packages/tap) (the chip) and [`packages/core/src/tags.ts`](../packages/core/src/tags.ts) (okayed's
side), and [`apple/Tap`](../apple/Tap) reads and sets up cards on an iPhone. The [trial site](../apps/scan) has a card made of software to try it with. okayed's own app has no screens for it.

An NFC card can stand for a permission. Someone holds a phone to it, the phone opens a link, and the page shows the
permission's seal and whether it's still good. An iPhone XS or later does this [with no app](https://developer.apple.com/documentation/corenfc/adding-support-for-background-tag-reading.md):
it shows a notification, and tapping that opens the link. It doesn't while the camera is in use.

## A copied card

A plain sticker holds one link and gives it to everybody. Copying it takes a phone and a few seconds, so all it can
do is name a permission. okayed uses the NTAG 424 DNA, whose chip holds keys that can't be read out. It writes the
end of its link again at every tap:

```
https://okayed.example.com/card#tap=EF963FF7828658A599F3041510671E8894EED9EE65337086
                                    which card, and its count       a MAC over them
```

NXP calls this SUN ([AN12196](https://www.nxp.jp/docs/en/application-note/AN12196.pdf)). okayed checks the MAC, and takes
a count only if it's higher than the last one. It's all behind the `#`, so opening the link doesn't send it anywhere.
The page has to post it, which means a link preview can't use a tap up.

| Someone | A plain sticker | A chip's link | A live check |
|---|---|---|---|
| copies the card, or a link that was used | Works | Refused | Refused |
| reads the card in your pocket and uses that link later | Works | Works once, if the card hasn't been checked since | Refused |
| passes radio messages between your card and a far-off reader, live | Works | Works | Works |
| makes a card that opens a page of their own | Works | Works | The app only asks an okayed it knows |

**A live check** needs a native app; `apple/Tap` is the part of okayed's that does it. okayed picks a random number, the chip answers it with
its key, and the phone carries the messages without learning anything. A web page can't do it.

Nothing here stops the third row. A person looking at who's holding the card does.

The last row matters most with no app: the page that says "still good" is whatever page the card named. A person has to
look at the address. An app checks the issuer's signature against keys it already has.

When a count skips, somebody read the card without asking okayed. Its owner sees that in Activity. Phones also read a
card twice by accident, so it's a hint.

## What a tap shows

A tap brings back the same bytes a [seal](weave.md) carries, so the same code checks them and any screen can draw them.

- By default, [facts](weave.md#one-fact-at-a-time) (kind 6): what it's for, where, how risky and until when. The
  person's words, the agent and the other terms stay back, since anyone near enough to tap can read this.
- With `show: "all"`, the whole grant (kind 3). Such a card can also answer a [reader's code](weave.md#asking-first)
  (kind 4, with the grant after it). A card that shows part can't yet.

`SealArrive` draws a seal that no camera saw: its lines weave together, turn, and run into the answer. Give it the same
bytes on two screens and both show the same thing. On the trial site the second screen waits for a tap and shows it
too.

## Calls

All under `/api/u/<user>`.

| | Who | |
|---|---|---|
| `POST /tap` | anyone | `{ tap, challenge?, live? }` returns `{ proof, live: false }`. With `live`, `{ talk, send }` |
| `POST /tap/<talk>` | the same phone | `{ heard }`, what the card answered. Returns the next `send`, or `{ proof, live: true }` |
| `POST /grants/<id>/tags` | owner | `{ uid, page, name?, show? }` starts setting up a blank card. Returns `{ talk, send }` |
| `POST /tags/<talk>` | owner | `{ heard }`. Returns the next `send`, or `{ tag }` |
| `GET /tags`, `PUT` or `DELETE /tags/<uid>` | owner | Lists cards, points one at another permission, removes one |

`tap` is the 48 characters at the end of the link, `send` and `heard` are hex, and `proof` is base64url.

`live: true` is okayed's word to the phone that asked. It isn't in the signed bytes, so don't pass it on as proof.

## Setting up a card

The phone passes commands along here too, so it never holds the card's keys. okayed writes the link, gives the chip
three keys, and turns the signing on. The master key goes last, so a card pulled away halfway can be done again.

Keys come from one 32-byte secret and the chip's number (HKDF-SHA256), and each card has its own, apart from the one that
hides which card it is. That secret is in okayed's store. Somebody who can read the store can make links for every card, and
somebody who can write to it can change any permission's record anyway.

A removed card stops working at once and keeps its keys, so the same okayed can set it up again and no other can.

## Later

- **Android as the card.** An Android app can answer as a card does, with a key in the phone's hardware. The iPhone app
  would read it.
- **iPhone as the card.** Apple limits this to [developers in the EEA](https://developer.apple.com/support/hce-transactions-in-apps)
  and [approved uses elsewhere](https://developer.apple.com/support/nfc-se-platform).
- **Without okayed's server.** NXP's [NTAG X DNA](https://www.nxp.com/docs/en/data-sheet/NTAG_X_DNA.pdf) can sign with
  ECDSA, so a reader could check the card with a public key. It still wouldn't know about a revoke.

## Checking it

```sh
pnpm --filter @okayed/tap test       # NXP's worked examples, and a card made of software
pnpm --filter @okayed/core test
pnpm --filter @okayed/scan build && node scripts/e2e-tap.mjs
swift test --package-path apple/Tap   # everything but the antenna
```

The link's encryption and MAC, the session's keys, the file's settings and the new key's checksum match NXP's worked
examples. The software card shares this package's reading of the rest, so a real chip could still disagree.
