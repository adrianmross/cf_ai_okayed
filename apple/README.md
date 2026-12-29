# okayed on an iPhone

Experimental. The app reads okayed's seals with the phone's camera, checks them on the phone, and is where the
Bluetooth and NFC parts plug in. Every folder is a Swift package of its own, but `App`, which is the Xcode project.

| Folder | What it is |
|---|---|
| [`Weave`](Weave) | A seal's lines and the reader, as in [`packages/weave`](../packages/weave), in Swift. No dependencies, runs on Linux too |
| [`Proof`](Proof) | Checks a seal with okayed's own checker, `packages/grant` and `packages/proofs`, bundled and run in JavaScriptCore |
| [`Exchange`](Exchange) | A proof from one phone to another over Bluetooth, and the screen both show ([docs/exchange.md](../docs/exchange.md)) |
| [`Tap`](Tap) | Reads an NFC card that stands for a permission |
| [`App`](App) | The app: camera, result, and the parts above |

iOS 18 or later, Swift 6.

## Running it

Open `App/okayed.xcodeproj`. Your team, a name for the app and the trial site's address go in `App/Local.xcconfig`,
which git leaves out; `App/App.xcconfig` lists what can go there. Reading cards needs a paid developer account; the rest
doesn't. The simulator has no camera, so the scanner needs a phone.

`Proof/Sources/Proof/Resources/check.js` is built from `Proof/script`: `pnpm --filter @okayed/apple-check build`.

## Drawing a seal

```swift
import Weave

let layout = Layout(.even, .lattice)
let stream = Stream(layout, bytes)!                         // one weave, or several for a long message
let signs = layout.signs(stream.frame(0).bits(layout))      // how each cell of each line leans
let lines = layout.paths(signs, r: 100, steps: 8)           // points round (0, 0), y down, innermost line first
between(signs, next, 0.5)                                   // part of the way to the next weave
```

`layout.lines[i].weave` is which of the two sets a line is in.

## Checking it

```sh
swift test --package-path Weave
node ../packages/weave/test/pictures.ts /tmp/pictures 2                          # hard pictures, read by the web's reader
swift run -c release --package-path Weave weave-bench read /tmp/pictures         # the same ones, read by this one
swift run -c release --package-path Weave weave-bench moving even 480 0.11 0.06  # how long a moving seal takes
```

`packages/weave` is where the format is decided. `packages/weave/test/fixtures.ts` writes weaves that both sides'
tests have to agree on.
