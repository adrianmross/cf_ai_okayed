import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Gather, streamOf } from "../src/fountain.ts";
import { frameBits, readFrame, roomOf } from "../src/frame.ts";
import { CUTS, layoutOf, PROFILES } from "../src/layout.ts";
import { FILE, fixtures } from "./fixtures.ts";
import { bytes, numbers } from "./numbers.ts";

const soft = (bits: Uint8Array) => Float32Array.from(bits, (b) => (b ? 1 : -1));

describe.each(PROFILES)("a $name weave", (profile) => {
  const layout = layoutOf(profile, CUTS[0]!);
  const room = roomOf(layout);

  it("carries what fits in one, and says how much that is", () => {
    const body = bytes(numbers(4), room.whole);
    const got = readFrame(layout, soft(frameBits(layout, streamOf(layout, body).frame(0))));
    expect(got?.frame).toMatchObject({ kind: "whole", body });
    expect(() => frameBits(layout, { kind: "whole", check: 0, body: new Uint8Array(room.whole + 1) })).toThrow(/carries/);
  });

  it("reads with a tenth of its bytes wrong, and with a quarter of them out of sight", () => {
    const next = numbers(5);
    const body = bytes(next, room.whole);
    const bits = frameBits(layout, streamOf(layout, body).frame(0));
    const wrong = soft(bits);
    for (let i = 0; i < room.bytes / 10; i++) wrong[Math.floor(next() * room.bytes) * 8 + 3]! *= -1;
    expect(readFrame(layout, wrong)?.frame).toMatchObject({ body });
    // Glare: a run of cells that say nothing either way.
    const unseen = soft(bits);
    for (let i = 0; i < (room.bytes / 4) * 8; i++) unseen[80 + i] = (next() - 0.5) * 0.05;
    expect(readFrame(layout, unseen)?.frame).toMatchObject({ body });
  });

  it("carries a fifth more with light mending, and is read without being told which it has", () => {
    const light = roomOf(layout, "light");
    expect(light.whole).toBeGreaterThan(room.whole * 1.15);
    const body = bytes(numbers(9), light.whole);
    const got = readFrame(layout, soft(frameBits(layout, streamOf(layout, body, "light").frame(0), "light")));
    expect(got).toMatchObject({ mending: "light", frame: { kind: "whole", body } });
    // A piece of a moving seal has no check of its own, so neither mending may be taken for the other.
    for (const mending of ["full", "light"] as const) {
      const piece = streamOf(layout, bytes(numbers(10), 900), mending).frame(3);
      expect(readFrame(layout, soft(frameBits(layout, piece, mending)))).toMatchObject({ mending, frame: piece });
    }
  });

  it("is refused when it isn't a weave's bits at all", () => {
    const next = numbers(6);
    for (let trial = 0; trial < 50; trial++) expect(readFrame(layout, Float32Array.from({ length: layout.bits }, () => next() - 0.5))).toBeUndefined();
  });

  it("carries a long message over many weaves, read in any order with some missed", () => {
    const next = numbers(7);
    const message = bytes(next, 700);
    const stream = streamOf(layout, message);
    expect(stream.pieces).toBe(Math.ceil(702 / room.part));
    let most = 0;
    for (let run = 0; run < 40; run++) {
      const gather = new Gather();
      let read = 0;
      for (let n = Math.floor(next() * 5000); !gather.message; n++) {
        if (next() < 0.35) continue;
        gather.add(readFrame(layout, soft(frameBits(layout, stream.frame(n))))!.frame);
        read++;
      }
      expect(gather.message).toEqual(message);
      most = Math.max(most, read);
    }
    // Any pieces will do, so it takes few more weaves than there are pieces.
    expect(most).toBeLessThan(stream.pieces + 12);
  });

  it("starts over when another message's weaves come by", () => {
    const next = numbers(8);
    // Long enough to be in more pieces than the two that are caught.
    const one = streamOf(layout, bytes(next, room.part * 4));
    const two = bytes(next, room.part * 4);
    const gather = new Gather();
    gather.add(one.frame(0));
    gather.add(one.frame(1));
    const stream = streamOf(layout, two);
    for (let n = 0; !gather.message; n++) gather.add(stream.frame(n));
    expect(gather.message).toEqual(two);
  });
});

it("still makes the weaves the iPhone app checks itself against", () => {
  expect(JSON.parse(readFileSync(FILE, "utf8"))).toEqual(JSON.parse(JSON.stringify(fixtures())));
});
