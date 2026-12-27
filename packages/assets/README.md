# okayed's figure, in other mediums

The star pattern from the web app, as files you can use anywhere. They're all drawn from the same model
([`figure-model.ts`](../design/src/okayed/figure-model.ts)), so they move and look the same.

![An approval: red thorns close into a green check](files/svg/high-to-allowed.svg)

| Folder | For |
|---|---|
| `files/svg` | READMEs, docs and web pages. They move inside an `<img>`. Loops follow light and dark. |
| `files/lottie` | iOS, Android, React Native and Flutter. Loops have no seam, and answers play once. |
| `files/emoji` | Slack and Discord, 128 px and under 128 KB. |
| `files/social` | Link preview, X header, square posts and a divider. |
| `files/sound`, `files/touch` | A WAV, an iOS haptic pattern (AHAP) and an Android waveform for each moment. |
| `files/print` | Stickers with a `CutContour` layer, and single-line art for a two-pen plotter. |

`src/seal.ts` draws a pattern from a permission's id. The same id always gives the same one. It helps someone recognize a
permission and proves nothing about it; check the signature for that.

For a terminal, see [`packages/terminal`](../terminal).

## Change them

```bash
pnpm --filter @okayed/assets assets                       # SVG, Lottie, sound, touch, print
node packages/assets/src/pictures.mjs                     # emoji, social and wallpapers (needs ffmpeg)
```

Wallpapers go to `out/` and aren't committed. A test fails if the first group is out of date.
