// Writes every asset that needs nothing but Node: node src/build.ts [folder]. The pictures and GIFs, which need a
// browser and ffmpeg, are src/pictures.mjs.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Mood } from "@okayed/design/figure";
import { answerLottie, loopLottie } from "./lottie.ts";
import { plotterSvg, stickersSvg } from "./print.ts";
import { ANSWERS, LOOPS } from "./scenes.ts";
import { ahap, CUE_NAMES, render, wav, waveform } from "./sound.ts";
import { answerSvg, loopSvg, stillSvg } from "./svg.ts";

/** Every file by its path, so a test can check what's committed against what this makes. */
export function assets(): Map<string, string | Uint8Array> {
  const out = new Map<string, string | Uint8Array>();
  for (const mood of LOOPS) {
    out.set(`svg/${mood}.svg`, loopSvg(mood));
    out.set(`lottie/${mood}.json`, loopLottie(mood));
  }
  for (const answer of ANSWERS) {
    out.set(`svg/${answer.name}.svg`, answerSvg(answer));
    out.set(`lottie/${answer.name}.json`, answerLottie(answer));
  }
  for (const mood of ["low", "high", "allowed", "always", "denied"] satisfies Mood[]) out.set(`svg/still/${mood}.svg`, stillSvg(mood));
  for (const cue of CUE_NAMES) {
    out.set(`sound/${cue}.wav`, wav(render(cue)));
    out.set(`touch/${cue}.ahap`, ahap(cue));
  }
  out.set("touch/android.json", `${JSON.stringify(Object.fromEntries(CUE_NAMES.map((c) => [c, waveform(c)])), null, 2)}\n`);
  out.set("print/plotter-calm.svg", plotterSvg("low"));
  out.set("print/plotter-high-risk.svg", plotterSvg("high"));
  out.set("print/stickers.svg", stickersSvg());
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), "../files"));
  for (const part of ["svg", "lottie", "sound", "touch", "print"]) rmSync(join(dir, part), { recursive: true, force: true });
  const all = assets();
  for (const [path, content] of all) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  console.log(`okayed assets: ${all.size} files → ${dir}`);
}
