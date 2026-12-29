// How long a moving seal takes to read, as a camera would catch it: run with
// `node packages/weave/test/moving.ts [trials] [size] [hold] [change] [slow] [bytes] [sharper] [shutter]`.
// A clock is kept by hand. The seal holds each weave for `hold` seconds and takes `change` to become the next; the
// camera has a new picture every thirtieth of a second, and the scanner takes the newest one whenever it's free. A
// look costs what it cost here times `slow`, since a phone is slower than this machine. The scanner is shown the views
// it asks for, as a canvas would draw them, of a picture `sharper` times the tests' 640 across. With a `shutter`, in
// seconds, a picture is what the seal showed over that long, so a change that falls inside it is smeared. Drawn
// pictures, not a phone.
import { streamOf, signsAt } from "../src/fountain.ts";
import { between, CUTS, layoutOf, PROFILES } from "../src/layout.ts";
import { Scanner } from "../src/scan.ts";
import { LOOKS, photograph, viewed, type Picture, type Shot } from "./camera.ts";
import { shotFor } from "./harsh.ts";
import { bytes, numbers } from "./numbers.ts";

const LOOK = ["seal", "night", "ember", "paper"];

export interface Moving {
  size: string;
  hold: number;
  change: number;
  slow: number;
  bytes: number;
  sharper?: number;
  /** How long the shutter is open, in seconds. Left out, a picture is one instant. */
  shutter?: number;
  over?: Partial<Shot>;
  /** Stop after this many seconds on the clock. */
  most?: number;
}

/** The mean of a few pictures: what a shutter open across all of them would have caught. */
function exposed(pictures: Picture[]): Picture {
  const first = pictures[0]!;
  if (pictures.length === 1) return first;
  const data = new Uint8ClampedArray(first.data.length);
  for (let i = 0; i < data.length; i++) {
    let sum = 0;
    for (const p of pictures) sum += p.data[i]!;
    data[i] = sum / pictures.length;
  }
  return { data, width: first.width, height: first.height };
}

/** One moving seal read from start to finish: seconds on the clock, looks taken, and how many of them read a weave. */
export function watch(trial: number, m: Moving): { seconds: number; looks: number; read: number; ms: number; done: boolean; pieces: number } {
  const profile = PROFILES.find((p) => p.name === m.size)!;
  const layout = layoutOf(profile, CUTS[trial % CUTS.length]!);
  const message = bytes(numbers(trial + 7), m.bytes);
  const stream = streamOf(layout, message);
  const each = m.hold + m.change;
  const at = (seconds: number) => {
    const n = Math.floor(seconds / each);
    const into = seconds - n * each - m.hold;
    if (into <= 0) return signsAt(layout, stream, n);
    const u = into / m.change;
    return between(signsAt(layout, stream, n), signsAt(layout, stream, n + 1), u * u * (3 - 2 * u));
  };
  const scanner = new Scanner({ within: 350 });
  // The camera starts at no particular moment of the seal's turn.
  let clock = numbers(trial + 90)() * each;
  const start = clock;
  let looks = 0;
  let read = 0;
  let ms = 0;
  while (clock - start < (m.most ?? 30)) {
    // The newest picture is the last thirtieth of a second's.
    const taken = Math.floor(clock * 30) / 30;
    const shot = shotFor(trial, looks, m.over ?? {}, m.sharper ?? 1);
    const open = m.shutter ? [1, 0.5, 0].map((back) => taken - back * m.shutter!) : [taken];
    const p = exposed(open.map((t) => photograph(layout, at(Math.max(0, t)) as never, LOOKS[LOOK[trial % LOOK.length]!]!, shot)));
    const view = scanner.view(p.width, p.height);
    const shown = viewed(p, view);
    const from = performance.now();
    const seen = scanner.see(shown, view);
    const took = (performance.now() - from) * m.slow;
    ms += took;
    looks++;
    if (seen.reading?.frame) read++;
    clock = Math.max(clock + took / 1000, taken + 1 / 30);
    if (seen.message) {
      const same = seen.message.length === message.length && seen.message.every((b, i) => b === message[i]);
      return { seconds: clock - start, looks, read, ms: ms / looks, done: same, pieces: stream.pieces };
    }
  }
  return { seconds: clock - start, looks, read, ms: ms / looks, done: false, pieces: stream.pieces };
}

function run() {
  const trials = Number(process.argv[2] ?? 6);
  const m: Moving = { size: process.argv[3] ?? "open", hold: Number(process.argv[4] ?? 0.07), change: Number(process.argv[5] ?? 0.04), slow: Number(process.argv[6] ?? 2), bytes: Number(process.argv[7] ?? 480), shutter: Number(process.argv[9] ?? 0) || undefined, sharper: Number(process.argv[8] ?? 1) };
  let seconds = 0, looks = 0, read = 0, ms = 0, done = 0, pieces = 0;
  for (let trial = 0; trial < trials; trial++) {
    const w = watch(trial, m);
    seconds += w.seconds;
    looks += w.looks;
    read += w.read;
    ms += w.ms;
    pieces = w.pieces;
    if (w.done) done++;
  }
  console.log(`${m.size} ${m.bytes} B in ${pieces} pieces, ${640 * (m.sharper ?? 1)} across, hold ${m.hold} change ${m.change}, phone ${m.slow}x slower: ${done}/${trials} read, ${(seconds / trials).toFixed(1)} s, ${(looks / trials).toFixed(0)} looks of which ${(read / trials).toFixed(0)} read, ${(ms / trials).toFixed(0)} ms a look, ${((m.bytes * done) / seconds).toFixed(0)} B/s`);
}

if (process.argv[1]?.endsWith("moving.ts")) run();
