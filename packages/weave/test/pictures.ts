// Draws the harsh bench's pictures into a folder, with what the web reader made of each and how long it took, for the
// iPhone app's reader to be compared on the same ones:
//   node packages/weave/test/pictures.ts <folder> [trials]
//   swift run -c release --package-path apple/Weave weave-bench read <folder>
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { streamOf } from "../src/fountain.ts";
import { frameBits, roomOf } from "../src/frame.ts";
import { CUTS, layoutOf, PROFILES, signsOf } from "../src/layout.ts";
import { readWeave } from "../src/read.ts";
import { LOOKS, photograph } from "./camera.ts";
import { HARSH, shotFor } from "./harsh.ts";
import { bytes, numbers } from "./numbers.ts";

const [folder, trials = "4"] = process.argv.slice(2);
if (!folder) throw new Error("say which folder to draw into");
mkdirSync(folder, { recursive: true });
const LOOK = ["seal", "night", "ember", "paper"];
const all: { file: string; name: string; width: number; height: number; message: string; web: boolean; webMs: number }[] = [];
for (const profile of PROFILES) {
  // The finer two need twice the pixels.
  const sharper = profile.lines > 9 ? 2 : 1;
  for (const [name, over] of HARSH) {
    for (let trial = 0; trial < Number(trials); trial++) {
      const layout = layoutOf(profile, CUTS[trial % CUTS.length]!);
      const message = bytes(numbers(trial + 7), roomOf(layout).whole);
      const p = photograph(layout, signsOf(layout, frameBits(layout, streamOf(layout, message).frame(0))), LOOKS[LOOK[trial % LOOK.length]!]!, shotFor(trial, 0, over, sharper));
      const from = performance.now();
      const got = readWeave(p)?.frame;
      const webMs = performance.now() - from;
      const file = `${all.length}.rgba`;
      writeFileSync(join(folder, file), p.data);
      all.push({ file, name: `${profile.name}: ${name}`, width: p.width, height: p.height, message: Buffer.from(message).toString("hex"), web: got?.kind === "whole" && Buffer.from(got.body).equals(Buffer.from(message)), webMs });
    }
  }
}
writeFileSync(join(folder, "pictures.json"), JSON.stringify(all));
