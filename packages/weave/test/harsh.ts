// How the reader does on pictures worse than the tests': run with
// `node packages/weave/test/harsh.ts [trials] [part of a name, or -] [open or even]`.
// These are drawn pictures, as everything in test/camera.ts is. They show what breaks first, not what a phone does.
import { streamOf } from "../src/fountain.ts";
import { frameBits } from "../src/frame.ts";
import { CUTS, layoutOf, PROFILES, signsOf } from "../src/layout.ts";
import { readWeave } from "../src/read.ts";
import { Scanner } from "../src/scan.ts";
import { LOOKS, photograph, type Shot } from "./camera.ts";
import { bytes, numbers } from "./numbers.ts";

const TRIALS = Number(process.argv[2] ?? 12);
const ONLY = process.argv[3] === "-" ? undefined : process.argv[3];
const SIZE = process.argv[4];
const LOOK = ["seal", "night", "ember", "paper"];

export const HARSH: [string, Partial<Shot>][] = [
  ["as the tests have it", {}],
  ["hand moving, 3 px", { streak: { by: 3, toward: 0.6 } }],
  ["hand moving, 6 px", { streak: { by: 6, toward: 0.6 } }],
  ["hand moving, 10 px", { streak: { by: 10, toward: 0.6 } }],
  ["out of focus, 1.6 px", { blur: 1.6 }],
  ["out of focus, 2.4 px", { blur: 2.4 }],
  ["flicker bands, a fifth", { bands: { every: 46, depth: 0.2, lean: 0.03 } }],
  ["flicker bands, half", { bands: { every: 46, depth: 0.5, lean: 0.03 } }],
  ["narrow flicker bands, half", { bands: { every: 11, depth: 0.5, lean: 0.03 } }],
  ["screen grid, a third", { grid: { pitch: 2.3, turn: 0.21, depth: 0.33 } }],
  ["screen grid, two thirds", { grid: { pitch: 2.3, turn: 0.21, depth: 0.66 } }],
  ["coarse screen grid, half", { grid: { pitch: 5.5, turn: 0.4, depth: 0.5 } }],
  ["tipped 35 degrees", { tilt: 0.61 }],
  ["tipped 50 degrees", { tilt: 0.87 }],
  ["tipped 60 degrees", { tilt: 1.05 }],
  ["grain 12", { noise: 12 }],
  ["grain 25", { noise: 25 }],
  ["dim and veiled", { dim: 0.45, veil: 0.45 }],
  ["very dim, veiled, grain 10", { dim: 0.3, veil: 0.6, noise: 10 }],
  ["small, 95 px out", { r: 95 }],
  ["small and moving 3 px", { r: 95, streak: { by: 3, toward: 2 } }],
  ["a bit of everything", { streak: { by: 3, toward: 1 }, blur: 1.2, bands: { every: 46, depth: 0.25 }, grid: { pitch: 2.3, turn: 0.21, depth: 0.3 }, tilt: 0.45, noise: 8, dim: 0.7, veil: 0.2 }],
  ["a lot of everything", { streak: { by: 5, toward: 1 }, blur: 1.5, bands: { every: 46, depth: 0.4 }, grid: { pitch: 2.3, turn: 0.21, depth: 0.45 }, tilt: 0.6, noise: 12, dim: 0.55, veil: 0.3 }],
];

export function shotFor(trial: number, picture: number, over: Partial<Shot>): Shot {
  const next = numbers(1000 + trial * 31 + picture);
  // The hand holding it drifts a little from one picture to the next.
  const pose = numbers(500 + trial);
  return { width: 640, height: 480, x: 320 + (pose() - 0.5) * 30 + (next() - 0.5) * 4, y: 240 + (pose() - 0.5) * 20 + (next() - 0.5) * 4, r: 150, turn: pose() * 6.28, tilt: 0.15, toward: pose() * 6.28, blur: 0.8, noise: 3, seed: trial * 97 + picture, ...over };
}

function run() {
  console.log(`${"".padEnd(30)} ${"one picture".padStart(14)} ${"four pictures".padStart(14)} ${"ms each".padStart(8)}`);
  for (const profile of PROFILES) {
    if (SIZE && profile.name !== SIZE) continue;
    for (const [name, over] of HARSH) {
      if (ONLY && !name.includes(ONLY)) continue;
      let one = 0;
      let four = 0;
      let ms = 0;
      let seen = 0;
      for (let trial = 0; trial < TRIALS; trial++) {
        const layout = layoutOf(profile, CUTS[trial % CUTS.length]!);
        const message = bytes(numbers(trial + 7), profile.name === "open" ? 33 : 79);
        const signs = signsOf(layout, frameBits(layout, streamOf(layout, message).frame(0)));
        const same = (got: Uint8Array | undefined) => !!got && got.length === message.length && got.every((b, i) => b === message[i]);
        const scanner = new Scanner();
        let read = false;
        for (let picture = 0; picture < 4 && !read; picture++) {
          const p = photograph(layout, signs, LOOKS[LOOK[trial % LOOK.length]!]!, shotFor(trial, picture, over));
          const from = performance.now();
          if (picture === 0) {
            const alone = readWeave(p);
            if (alone?.frame?.kind === "whole" && same(alone.frame.body)) one++;
          }
          const s = scanner.see(p);
          ms += performance.now() - from;
          seen++;
          read = same(s.message);
        }
        if (read) four++;
      }
      console.log(`${(profile.name + ": " + name).padEnd(36)} ${`${one}/${TRIALS}`.padStart(8)} ${`${four}/${TRIALS}`.padStart(14)} ${(ms / seen).toFixed(0).padStart(8)}`);
    }
  }
}

if (process.argv[1]?.endsWith("harsh.ts")) run();
