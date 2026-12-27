// Writes every asset that needs nothing but Node: node src/build.ts [folder]. The pictures and GIFs, which need a
// browser and ffmpeg, are src/pictures.mjs.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Mood } from "@okayed/design/figure";
import { answerLottie, loopLottie } from "./lottie.ts";
import { plotterSvg, stickersSvg } from "./print.ts";
import { ASKING, spinner } from "@okayed/terminal";
import { ANSWERS, LOOPS } from "./scenes.ts";
import { sealSvg, type SealArt } from "./seal.ts";
import { ahap, CUE_NAMES, render, wav, waveform } from "./sound.ts";
import { answerSvg, loopSvg, stillSvg } from "./svg.ts";

const MERGE = { act: "github.pr.merge", res: ["repo:adrianmross/okayed", "pr:182"], risk: "medium" } as const;
const SEALS: Record<string, SealArt> = {
  merge: MERGE,
  "merge-used": { ...MERGE, used: 1, status: "used" },
  "merge-taken-back": { ...MERGE, status: "revoked" },
  "deploy-high-risk": { act: "site.deploy", res: ["site:example.com/production"], risk: "high" },
  "comment-3-of-5-left": { act: "github.pr.comment", res: ["pr:182"], uses: 5, used: 2 },
  "read-by-a-rule": { act: "github.read", res: ["repo:adrianmross/okayed"], uses: null },
};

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
  for (const mood of ["paused", "low", "high", "allowed", "always", "denied"] satisfies Mood[]) out.set(`svg/still/${mood}.svg`, stillSvg(mood));
  for (const [name, seal] of Object.entries(SEALS)) out.set(`svg/seal/${name}.svg`, sealSvg(seal, name.replaceAll("-", " ")));
  // One line, two characters and one, in the shape cli-spinners and ora read.
  const spinners = [["", 8], ["-short", 2], ["-dot", 1]] as const;
  out.set("terminal/spinners.json", `{\n${ASKING.flatMap((m) => spinners.map(([size, cells]) => `  ${JSON.stringify(`${m}${size}`)}: ${JSON.stringify(spinner(m, { cells }))}`)).join(",\n")}\n}\n`);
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
  for (const part of ["svg", "lottie", "sound", "touch", "print", "terminal"]) rmSync(join(dir, part), { recursive: true, force: true });
  const all = assets();
  for (const [path, content] of all) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  console.log(`okayed assets: ${all.size} files → ${dir}`);
}
