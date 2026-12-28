# Seals a camera can read (weave, v0)

Status: experimental. The format may change, nothing here has had an outside review, and it has been read from drawn
pictures and browser screenshots only, not yet through a phone's camera.

A permission's seal can carry a proof in its own lines. There is no QR code in it and no grid of dots: each line leans
a little out or in along its way round, and each lean is a bit. One full set of leans is a **weave**. Only okayed's
scanner reads it, and it holds less than a QR code of the same size.

The code is in [`packages/weave`](../packages/weave) (the lines, the reader, no dependencies),
[`packages/grant/src/proof.ts`](../packages/grant/src/proof.ts) (what the bytes say) and
[`packages/design/src/okayed/proof-seal.tsx`](../packages/design/src/okayed/proof-seal.tsx) (the seal and the camera
as React components).

## Lines

With the whole seal 1 out from its middle:

- The middle is a plain circle at 0.4, drawn with a ring. A reader finds a seal by it.
- Lines run between 0.44 and 0.935. There are two sets, and they alternate going outward.
- Each line is cut into equal cells. Cells of the second set start half a cell later, so where one line leans most its
  neighbours don't lean at all.
- A line's radius at angle `t`, counted clockwise from the top, is
  `base + swing * cos(petals * t + phase) + lean * sin²(π * u) * sign`, where `u` runs from 0 to 1 across the cell and
  `sign` is 1 for a bit that's set and -1 for one that isn't. `lean` is 0.44 of the gap between lines.
- The innermost line is the bearing line. Its cells are always the same, chosen to be unlike themselves turned or
  mirrored. A reader matches it to learn the seal's rotation, whether the picture is mirrored, and whether the lines
  are lighter or darker than what's under them.

| Size | Lines | Cells on a line | Bits | Bytes | Of them parity | A still seal holds | Smallest on a screen |
|---|---|---|---|---|---|---|---|
| `open` | 12 | 48 | 528 | 66 | 22 | 40 bytes | about 180 px |
| `even` | 18 | 60 | 1020 | 127 | 44 | 79 bytes | about 260 px |

A cut is what the lines do besides carry bits. `rings` never touch, `lattice` is the figure's crossing weave and
`flower` is petals inside petals. An app can pass a cut of its own (`swing`, `petals`, `cross`) and must give its
scanner the same one.

## A weave's bytes

Bits are laid along the lines from the second line outward, each byte from its top bit down.

| Bytes | Whole message | One part of a longer message |
|---|---|---|
| 0 | `0x10`: version 1, whole | `0x11`: version 1, part |
| 1, 2 | CRC-16 (CCITT, from `0xffff`) of the message | The same |
| 3 | Length | How many pieces the message is in, 2 to 255 |
| 4, 5 | The message starts at 4 | Which mix of pieces this is |
| then | | The piece or mix, from 6 |
| last | Reed-Solomon parity over GF(256), about a third of the weave | The same |

The whole block is XORed with a fixed xorshift sequence, so no line is ever plain. A weave reads with a sixth of its
bytes wrong or a third of them marked as unsure. Four parity bytes are never spent on mending. They are a check, so a
picture that isn't a weave doesn't mend into one.

A message that doesn't fit makes a seal that moves. Its length (two bytes) and the message are cut into pieces. Weaves
0 to `of - 1` are the pieces in order, and every weave after is the XOR of a set of pieces that anyone can work out
from its number (`piecesOf`). A reader keeps whatever it catches, in any order, and has the message once what it has
pins every piece down: usually one or two weaves more than there are pieces. On a screen each weave is held for 0.11 s
and takes 0.06 s to lean into the next.

## What a seal says

Nothing is signed for a seal. It shows what okayed has already signed.

| First byte | Kind | Then | Size |
|---|---|---|---|
| 1 | mark | The grant's id | 33 bytes |
| 2 | stamp | The id's first 8 bytes, the status and uses spent (2 bytes), `at` (4 bytes), and the signature of the issuer's [status event](grant-format.md#codes) | 79 bytes |
| 3 | grant | The signed grant and a status, as [`packGrant`](grant-format.md#codes) writes them | 300 to 600 bytes |

A mark says exactly which permission this is, and nothing about whether it's still good. A stamp says its issuer
called it good a moment ago. For either, the reader has to hold the grant already or fetch it. The whole grant needs
nothing but the issuer's key, and takes a moving seal.

```ts
import { checkProof, markOf, stampOf, grantProof } from "@okayed/grant";

const bytes = stampOf(status);                     // or markOf(grant), grantProof(event, status)
const check = checkProof(read, { now, trusted: [issuer], held: [event] });
// { ok: true, kind: "stamp", found: true, grant, known: true, passkey, now: { good: true, at, left: 1 } }
```

`checkProof` says what [`checkCode`](grant-format.md#codes) says, and the same warnings hold: a seal shows that a
permission exists, it's never enough to act on, and a use still goes through
[the usual checks](grant-format.md#verifying-a-use). A status older than a minute doesn't count, so a picture of a
stamp goes stale. A stamp relayed live, over a video call, does not.

## Drawing and reading

```tsx
import { ProofSeal, Proving, SealScanner } from "@okayed/design/okayed"; // or: npx shadcn add adrianmross/okayed/proof-seal

<ProofSeal act={grant.act} res={grant.res} risk={grant.risk} bytes={stampOf(status)} />
<Proving mood="allowed" act={grant.act} res={grant.res} risk={grant.risk} bytes={markOf(grant)} />
<SealScanner onRead={(bytes) => setCheck(checkProof(bytes, { now, trusted, held }))} />
```

`Proving` is the way there: the figure asks with as many lines as the proof has, its lines become the check, the check
bursts back into lines, and each settles as one line of the proof. `proofSvg` in `@okayed/assets/proof` draws the same
seal as a file. Without React, `Scanner` from `@okayed/weave` takes pictures (`{ width, height, data }`, RGBA) and
returns the message once it has all of it.

The reader looks for a calm disc in busy texture, fits an ellipse to the disc's edge for the seal's tilt, matches the
bearing line, then follows each line out from the one before it. In video it starts from where the seal was a frame
ago, which takes about 60 ms against 0.2 to 0.7 s to find one afresh.

## Styling

What an app can change, and a camera won't mind:

- every colour, lines lighter or darker than the ground
- filled, or lines only
- the edge's shape and the icon in the middle
- how heavy the lines are, from about 0.7 to 1.6 of the usual, and dashes
- the cut

What it can't: the plain circle round the middle, where the lines run and how far they lean, and the bearing line.
Keep the edge outside the lines, lay nothing over them, and keep them in clear contrast with what's under them.

## Checking it

```sh
pnpm --filter @okayed/weave test        # drawn pictures: tilt, blur, grain, glare, a thumb, poor light
node scripts/seal-check.ts out/         # real seals in Chromium, tipped and out of focus, read back and verified
```

## Limits

- Not yet read through a real camera. Expect the reader to need tuning.
- Finding a seal that's in view but too small or blurred to read costs 0.2 to 0.7 s a frame on a laptop.
- The reader and the threshold-signing helper (`quorum.ts`) are unreviewed.
- Other people hold patents on data in line screens and guilloche patterns. Nobody has checked this against them.
