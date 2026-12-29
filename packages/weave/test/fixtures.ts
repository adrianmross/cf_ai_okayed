// Writes the weaves the iPhone app's tests check themselves against: `node packages/weave/test/fixtures.ts`.
// Run it again when the format changes; frame.test.ts fails until it has been.
import { writeFileSync } from "node:fs";
import { streamOf } from "../src/fountain.ts";
import { frameBits, MENDINGS } from "../src/frame.ts";
import { CUTS, layoutOf, PROFILES, radiusAt, signsOf } from "../src/layout.ts";
import { bytes, numbers } from "./numbers.ts";

export function fixtures() {
  return PROFILES.flatMap((profile, i) =>
    MENDINGS.flatMap((mending) =>
      [20, 480].map((length, j) => {
        const layout = layoutOf(profile, CUTS[(i + j) % CUTS.length]!);
        const message = bytes(numbers(i * 2 + j), length);
        const stream = streamOf(layout, message, mending);
        const weaves = (length === 20 ? [0] : [0, 1, stream.pieces, stream.pieces + 5]).map((n) => ({ n, bits: Array.from(frameBits(layout, stream.frame(n), mending)).join("") }));
        const signs = signsOf(layout, frameBits(layout, stream.frame(0), mending));
        const radii = layout.lines.map((line, k) => radiusAt(layout, line, k * 0.7, signs[k]!));
        return { size: profile.name, cut: layout.cut.name, mending, message: Buffer.from(message).toString("hex"), pieces: stream.pieces, weaves, radii };
      }),
    ),
  );
}

export const FILE = new URL("../../../apple/Weave/Tests/WeaveTests/Fixtures/weaves.json", import.meta.url);
if (process.argv[1]?.endsWith("fixtures.ts")) writeFileSync(FILE, `${JSON.stringify(fixtures())}\n`);
