# Seals a camera can read (weave, v0)

Status: experimental. The format may change and nothing here has had an outside review. The reader is tuned on drawn
pictures and browser screenshots. It has been tried through one phone's camera and not measured there.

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

| Size | Lines | Cells on a line | Bits | Bytes | Of them parity | A still seal holds | With light mending |
|---|---|---|---|---|---|---|---|
| `open` | 12 | 48 | 528 | 66 | 22 | 40 bytes | 48 |
| `even` | 18 | 60 | 1020 | 127 | 44 | 79 bytes | 97 |
| `fine` | 24 | 72 | 1656 | 207 | 70 | 133 bytes | 161 |
| `dense` | 32 | 96 | 2976 | 372, in two blocks | 128 | 239 bytes | 291 |

What a size holds grows with the square of how many pixels the camera puts across the seal, because both the lines
and the cells along them get finer. `open` and `even` read from a phone at arm's length. `fine` wants the seal to
fill a good part of the picture, and `dense` wants it close and in focus: in drawn pictures it needs about 600 pixels
across the seal. A seal takes the coarsest of `open`, `even` and `fine` that holds its bytes; `dense` has to be asked
for (`size="dense"`). A size finer again (40 lines, 120 cells, 382 bytes) was tried and read half the time on clean
drawn pictures, so it isn't offered.

Lines are drawn 1.15 thick with the seal 100 out, and never more than 0.42 of the gap to the next line, so finer
sizes have thinner lines (`inkOf`).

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

A weave of more than 255 bytes (`dense`) is two blocks of equal size, each with its own parity. The data above is
split evenly between them, a whole message's length takes two bytes (3 and 4, the message from 5), and the blocks'
bytes are laid in turn, one from each, so a smudge costs both a little.

The bytes are XORed with a fixed xorshift sequence, so no line is ever plain. A weave reads with a sixth of its
bytes wrong or a third of them marked as unsure. Four parity bytes in each block are never spent on mending. They
are a check, so a picture that isn't a weave doesn't mend into one.

Mending comes in two strengths. `full` spends 0.34 of each block on parity, rounded to an even number of bytes, and
is what a seal gets unless it asks. `light` spends 0.2 and carries a fifth more, for a seal shown large on a clean
screen. Nothing in the weave says which it has: a reader tries `full`, which mends more, then `light`.

A message that doesn't fit makes a seal that moves. Its length (two bytes) and the message are cut into pieces. Weaves
0 to `of - 1` are the pieces in order, and every weave after is the XOR of a set of pieces that anyone can work out
from its number (`piecesOf`). A reader keeps whatever it catches, in any order, and has the message once what it has
pins every piece down: usually one or two weaves more than there are pieces. On a screen each weave is held for 0.07 s
and takes 0.04 s to lean into the next, nine weaves a second. That pace belongs to the screen and not to the format:
a reader takes weaves as they come. A seal that moves is drawn in the `even` size, 77 bytes a weave: a signed
permission of 480 bytes is 7 weaves.

## What a seal says

A seal has no signature format of its own. It shows the grant and the status events okayed signs anyway.

| First byte | Kind | Then | Size |
|---|---|---|---|
| 1 | mark | The grant's id | 33 bytes |
| 2 | stamp | The id's first 8 bytes, the status and uses spent (2 bytes), `at` (4 bytes), and the signature of the issuer's [status event](grant-format.md#codes) | 79 bytes |
| 3 | grant | The signed grant and a status, as [`packGrant`](grant-format.md#codes) writes them | 300 to 600 bytes |
| 4 | answer | A stamp whose status also names a reader's challenge. The signed grant may follow it | 79 bytes, or a moving seal |
| 5 | challenge | Five random bytes, then what the reader calls itself (UTF-8, 34 bytes at most) | 6 to 40 bytes |
| 6 | facts | The grant's id, a status's state, time and signature, then each fact shown with its salt and its way up a hash tree | 197 bytes for one fact, a moving seal |
| 7 | group | The same facts with no grant id, signed so that any one of a group of keys could have | 229 bytes for a group of three |
| 8 | unlinked | The facts shown, and a proof that the issuer signed them and the rest | 532 bytes for one fact |
| 9 | handoff | A hash of a proof too large for a seal, and optionally where to ask for it ([handoff.md](handoff.md)) | 33 bytes, 79 at most |
| 10 | link | On trial. What another device needs to connect to this one directly ([handoff.md](handoff.md#kind-10-link)) | 64 to 79 bytes |

The kind fixes the algorithms. There's no algorithm byte, and a new algorithm would take a new kind. Kinds 1 to 6 use
okayed's own signatures (BIP-340 on secp256k1) and SHA-256. Kinds 7 and 8 are experimental and live in a private
package ([`packages/proofs`](../packages/proofs)).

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
stamp goes stale. A stamp relayed live, over a video call, does not. For that, the reader asks first.

### Asking first

The reader makes a challenge: eight letters and digits nobody could guess, and its own name. It shows them as a seal
of its own (kind 5), or says them aloud to be typed. The holder's okayed signs a status with `for` set to the code and
the name, and shows that as an answer. The reader takes nothing else, so a seal filmed somewhere else fails.

```ts
const asked = newChallenge("Front desk");               // { code: "7K2M9QXA", who: "Front desk" }
challengeSeal(asked);                                   // bytes for the reader's own seal
const status = statusEvent(answerTo(now, asked), key);  // on the holder's side; POST /grants/<id>/stamp does this
checkProof(answerOf(status), { now, trusted, held, challenge: asked });
// { ok: true, kind: "answer", named: true, ... }
```

`named` is false when the code was typed in, since the name didn't travel with it. Someone standing between the two
can still pass the challenge on as their own and the answer back. The name is the only thing against that: the
holder's device shows who is asking before it answers, and a person has to find it plausible.

### Who approved it

`checkProof` also says how the permission was approved, from what the grant itself carries. `passkey` is the
[passkey's signature](grant-format.md#verifying-a-use). `approver` is for a permission approved in a paired app: the
app's signed answer has to verify, say allow, and be about this grant as it was put to the person. `known` is whether
the reader had that app's key before (`approvers`). A key the reader never saw proves only that some app signed.

### One fact at a time

Experimental ([`facts.ts`](../packages/grant/src/facts.ts)).

A seal can show that a permission allows merging and keep back where, for whom and until when. The issuer hashes each
of the grant's eight fields with a salt of its own, builds a hash tree over the hashes, and signs the tree's root
inside a status. The holder shows that status and, for each field it picks, the salt, the value and the three hashes
beside its way up the tree. A reader hashes its way up and has to arrive at the root that was signed. The salted hashes
are SD-JWT's ([RFC 9901](https://www.rfc-editor.org/rfc/rfc9901.html)); the tree is what keeps a seal short.

```ts
const salted = saltFacts(grant);                             // the issuer keeps these with the grant
const status = statusEvent(factStatus(now, salted), key);
const bytes = factsOf(status, showFacts(salted, ["act"]));   // 197 bytes, 6 weaves
checkFacts(read, { now, trusted: [issuer] });
// { ok: true, id, issuer, shown: { act: "github.pr.merge" }, hidden: 7, used: 0, now: { good: true, at } }
```

okayed signs these: `POST /grants/<id>/stamp` with `{ "show": ["act", "exp"] }` returns the status and the facts to
show, and keeps the salts with the grant. In the app a permission's seal can be set to Part, with What, Where, Who and
Until to pick from.

It doesn't hide the grant's id, so two seals of one permission can be matched, or how many uses are spent. A hash is
cut to 16 bytes, which is enough against a holder and not against a lying issuer, who could sign the lie anyway. A
seal's colour, icon and edge come from `act`, `res` and `risk`, so draw one of these from what it shows and nothing
else.

### One of a group

Experimental, and okayed's service doesn't make these ([`group.ts`](../packages/proofs/src/group.ts)).

A seal can say that someone in a group holds a permission that's good now, and not who. It's a seal of facts signed
with a ring signature (Abe, Ohkubo and Suzuki's, over okayed's own keys): 32 bytes a member and 32 more, and no setup.
The reader brings the group's keys and learns that one of them signed. The grant's id is left out, since with it a
reader could ask each member's okayed whose it is.

```ts
const bytes = groupSeal(groupKeys, myKey, { status: "active", at }, salted, ["act"]);
checkGroup(read, { now, ring: groupKeys });
// { ok: true, group: 3, shown: { act: "github.pr.merge" }, hidden: 7, now: { good: true, at } }
```

### Seals that can't be matched

Experimental, and okayed's service doesn't make these ([`unlinked.ts`](../packages/proofs/src/unlinked.ts)).

Every seal above carries a signature that's the same bytes each time it's shown, so two readers who compare notes know
they saw one permission. Here the issuer signs the fields with a BBS signature and the holder never shows it. For each
showing it makes a new proof that it holds such a signature, with the fields it chose in the open. Two proofs have
nothing in common but what they show. The holder can make one for a reader's challenge without going back to the
issuer.

```ts
const vouching = await vouchUnlinked(issuerKey, grant, { status: "active", at });   // the issuer, once a minute
const bytes = await unlinkedSeal(vouching, ["act"], challenge);                     // the holder, each showing
await checkUnlinked(read, { now, trusted: [issuerKey.publicKey], challenge });
```

What still ties two of them together: what they show, the issuer's key, and the minute the issuer signed in. Where
one okayed signs for one person, the key is that person, so this matters for an issuer many people share. BBS is an
[IETF draft](https://datatracker.ietf.org/doc/draft-irtf-cfrg-bbs-signatures/), not a standard yet, on another curve
(BLS12-381), so an issuer needs a second key. Making one takes about 90 ms and checking one 60 ms, against 1 to 4 ms
for the other kinds.

General zero-knowledge proofs don't fit. The ones that need no setup run to kilobytes (Longfellow, about 300 KB;
Crescent, 1 to 15 KB), and the small ones (Groth16, 128 bytes) need a circuit and a setup ceremony for each thing to
prove.

## Drawing and reading

```tsx
import { PlainSeal, ProofSeal, Proving, SealCheck, SealScanner } from "@okayed/design/okayed"; // or: npx shadcn add adrianmross/okayed/proof-seal

<ProofSeal act={grant.act} res={grant.res} risk={grant.risk} bytes={stampOf(status)} />
<Proving mood="allowed" act={grant.act} res={grant.res} risk={grant.risk} bytes={markOf(grant)} />
<PlainSeal bytes={challengeSeal(asked)} />
<SealScanner onRead={(bytes) => setCheck(checkProof(bytes, { now, trusted, held }))} />

// The reader's side in one piece. `check` returns the proof and what it comes to: good, bad, old or named.
<SealCheck
  check={(bytes) => {
    const proof = checkProof(bytes, { now, trusted, held });
    return { proof, verdict: proof.ok && proof.found && proof.known && proof.now.good ? "good" : "bad" };
  }}
>
  {({ proof }) => <Result proof={proof} />}
</SealCheck>
```

`Proving` is the way there: the figure asks with as many lines as the proof has, its lines become the check, the check
bursts back into lines, and each settles as one line of the proof. `PlainSeal` is a seal about no permission, for a
reader's challenge. `proofSvg` in `@okayed/assets/proof` draws the same seal as a file.

`SealCheck` is the reader's side from camera to answer. When a seal is read, its lines light up where they are in the
picture, lift off, turn in the middle of the screen and run into the verdict you give it: a check for `good`, a cross
for `bad`, a fade to grey for `old`, or back into the seal for `named`, which proves nothing yet. Your words come up
under it. `SealScanner` is the camera alone.

Without React, `Scanner` from `@okayed/weave` takes pictures (`{ width, height, data }`, RGBA) and returns the message
once it has all of it. A camera's picture is far larger than finding a seal needs, so the scanner says what it wants
to be shown next:

```ts
const view = scanner.view(video.videoWidth, video.videoHeight); // all of it made small, or just the seal's part
canvas.width = Math.round(view.w / view.by);
canvas.height = Math.round(view.h / view.by);
ctx.drawImage(video, view.x, view.y, view.w, view.h, 0, 0, canvas.width, canvas.height);
const seen = scanner.see(ctx.getImageData(0, 0, canvas.width, canvas.height), view);
```

Until a seal is found that's the whole picture, at most 720 pixels on its longer side, and between those looks the
middle of the picture sharper, since a seal held far off is too small to make out in the whole picture made small
and the person is pointing at it. Once one is found it's only the part the seal is in, as sharp as the camera has it,
so a look costs the same whatever the camera's size and a fine seal gets all the detail there is.
`seen.reading.pose` is always in the camera's own pixels. While a moving seal changes from one weave to the next,
it's where the seal was last read, so whatever is drawn round the seal holds still.

`seen.hint` says what would help when a seal is found and can't be read: `closer`, `centre` (part of it is past the
picture's edge), `steady` or `light`. A camera that can zoom can do `closer` itself: `zoomFor(seen.reading, width,
height)` says by how much, as far as keeps the seal in the picture and no more than 2.5 times at once. Call
`scanner.moved()` after changing the zoom. The seal is looked for afresh, and what was read of a moving one is kept.

`SealScanner` does all of this in a worker, so the page stays smooth, and falls back to the page itself where a
worker can't start. It zooms where the browser lets a page set the camera's zoom, after two unread looks at a seal
that reaches under 0.3 of the picture's shorter side, up to four times the zoom the camera started at, and goes back
when it has seen no seal for a second and a half. Safari has had this since iOS 17. Chrome wants the page to ask for
the camera's zoom when it asks for the camera, which `SealScanner` doesn't do yet. `zoom={false}` leaves it alone.
`SealCheck`'s ring leaves its place for the seal's once one is found, and goes round it.

The reader looks for a calm disc in busy texture, fits an ellipse to the disc's edge for the seal's tilt, matches the
bearing line, then follows each line out from the one before it. A seal that's small in the picture is enlarged
first. In clean drawn camera pictures 1280 by 960, a seal reads every time from 160 px across in `open`, 200 in
`even`, 280 in `fine` and 340 in `dense`. Near the middle of the picture it's found from about 120, which is enough
to ask for it closer or zoom in on it.

To tell the four sizes apart it tries each on its few inner lines only, in a ground just large enough to hold them,
and makes a full ground for the likeliest. Two cheaper ways of guessing the size from the picture were tried first
(counting lines along rays from the middle, and looking for the gap at which a ray agrees with itself) and neither
was right often enough: lines that lean toward each other merge.

In video the scanner starts from where the seal was a frame ago: about 0.02 to 0.08 s, against 0.2 to 0.4 s to find
one afresh on a laptop. If the hand moved half a gap or more, small steps from the old pose stop short, so the old
pose is slid about within a gap every way and the best place is taken. A moving seal can't be read while it leans
from one weave into the next. Once the scanner knows a seal moves it waits those pictures out where the seal is,
instead of searching the whole picture again, which used to cost more than the weave it missed. A picture that's busy all over, as a flickering screen or a screen's own grid of pixels makes it, has
its floor of busyness taken off before the seal is looked for. Pictures of a still seal that each fall short are added up and read together. `within` is a time limit
for one picture, so a page can keep its camera smooth.

## In the app

A permission's signed record in Activity shows its seal, as a mark, a stamp, the whole grant or part of it. "Check a seal" reads
one with the camera and can ask first. `POST /grants/<id>/stamp` returns the status okayed signs at that moment, or an
answer when the body has a `challenge` (`"7K2M9QXA"` or `{ code, who }`), and an answer goes in the record.

[`apps/scan`](../apps/scan) is a small site for trying it with two devices and no account: one screen shows seals of
every kind, good and bad, the other checks them. Its keys are in the page, so it proves nothing about anything real.

```sh
pnpm --filter @okayed/scan dev
```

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
node scripts/e2e-seal.mjs http://localhost:8787   # the app in two windows, one showing a seal to the other's camera
node packages/weave/test/harsh.ts 6     # a bench, not a test: 23 kinds of worse picture, and how many of each read
node packages/weave/test/harsh.ts 6 - dense 2   # the same for one size, in pictures twice as sharp
node packages/weave/test/moving.ts 6 even       # how long a moving seal takes, on a clock kept by hand
```

`moving.ts` draws what a camera would catch of a seal that moves, a new picture every thirtieth of a second, and
charges each look twice what it cost on the machine running it, since a phone may be slower. Its arguments are the
trials, the size, the hold and the change in seconds, how many times slower the phone is, the message's bytes, how
many times sharper than 640 across the camera is, and how long its shutter stays open. With a weave every 0.17 s a
signed permission of 480 bytes took 4.4 s before the reader waited out the changes, 2.9 s after, and 1.9 s in the
`even` size (3.1 s in `open`, 1.8 s in `fine`, 2.6 s in `dense`, whose looks are slow). With a weave every 0.11 s,
as now, it takes 1.6 s, and 1.2 s at the machine's own speed, where it took 1.6 s. A shutter open for a thirtieth of
a second, which smears every change, costs the faster pace nothing on the fast clock and brings it level with the
slower pace on the slow one.

The last one needs the app running (`pnpm dev:local`) and isn't in CI yet. Its camera is a canvas, not a lens.

## Limits

- Tried through one phone's camera and not measured there. Expect the reader to need tuning on real photos.
- On the bench of worse pictures, 94 of 138 read from one picture in `open` and 84 in `even`. What still fails: a
  hand moving 10 pixels during the shot, bands or a grid about as fine as the lines themselves, and a very dim
  picture with heavy grain, where the middle's edge is lost.
- `fine` and `dense` trade reach for room. The same shake or soft focus costs them more, since their lines are closer
  together: on the same bench in pictures twice as sharp, `fine` reads 56 of 138. It reads every clean, tipped and
  banded picture and loses the ones a hand moved in. Nobody has shown either to a real lens yet, where focus at close
  range and a screen's own pixels will matter most.
- The camera's zoom has only been tried with a stand-in for a camera, in a browser on a laptop. On a phone with
  several lenses a page can't say which lens a zoom uses.
- The pace of a moving seal was chosen on the bench. A phone's shutter reads a picture row by row, which the bench
  doesn't draw.
- `SealScanner` asks the camera for 1920 by 1080. A camera that gives four times that would make a size finer than
  `dense` readable; whether phones keep such a stream smooth in a page hasn't been tried.
- Finding a seal that's in view but too small or blurred to read costs 0.2 to 0.4 s a picture on a laptop, and more
  on a phone.
- Asking first doesn't stop someone who passes both the challenge and the answer along, unless the holder reads the
  reader's name and doubts it.
- The reader and the threshold-signing helper (`quorum.ts`) are unreviewed.
- Other people hold patents on data in line screens and guilloche patterns. Nobody has checked this against them.
