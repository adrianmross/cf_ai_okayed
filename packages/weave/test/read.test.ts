import { describe, expect, it } from "vitest";
import { Gather, streamOf } from "../src/fountain.ts";
import { frameBits, type Frame } from "../src/frame.ts";
import { frameBits as bitsOf, roomOf } from "../src/frame.ts";
import { between, CUTS, layoutOf, PROFILES, signsOf, type Layout } from "../src/layout.ts";
import { readWeave, type Pose, type Reading } from "../src/read.ts";
import { Scanner, zoomFor } from "../src/scan.ts";
import { LOOKS, photograph, viewed, type Look, type Shot } from "./camera.ts";
import { bytes, numbers } from "./numbers.ts";

// Photographs here are drawn by test/camera.ts, which shares nothing with the reader but the layout. They stand in
// for a phone's camera; they aren't one.

const [open, even] = PROFILES as [(typeof PROFILES)[number], (typeof PROFILES)[number]];
const cut = (name: string) => CUTS.find((c) => c.name === name)!;
const shot = (over: Partial<Shot> = {}): Shot => ({ width: 440, height: 420, x: 222, y: 208, r: 165, blur: 0.7, noise: 2, seed: 1, ...over });

function seal(layout: Layout, frame: Frame, look: string | Look, s: Shot) {
  return photograph(layout, signsOf(layout, frameBits(layout, frame)), typeof look === "string" ? LOOKS[look]! : look, s);
}

function whole(reading: Reading | undefined): Uint8Array | undefined {
  return reading?.frame?.kind === "whole" ? reading.frame.body : undefined;
}

describe("reading a weave from a photograph", () => {
  const message = bytes(numbers(11), 32);

  it.each([
    ["rings", "seal"],
    ["lattice", "night"],
    ["flower", "ember"],
    ["lattice", "dashes"],
  ])("reads %s on the %s look without being told which", (name, look) => {
    const layout = layoutOf(open, cut(name));
    const reading = readWeave(seal(layout, streamOf(layout, message).frame(0), look, shot({ turn: 0.4 })));
    expect(reading?.cut.name).toBe(name);
    expect(reading?.profile.name).toBe("open");
    expect(whole(reading)).toEqual(message);
  });

  it("reads the larger size", () => {
    const layout = layoutOf(even, cut("lattice"));
    const long = bytes(numbers(12), 70);
    const reading = readWeave(seal(layout, streamOf(layout, long).frame(0), "seal", shot({ width: 600, height: 580, x: 300, y: 292, r: 250, turn: 2 })));
    expect(reading?.profile.name).toBe("even");
    expect(whole(reading)).toEqual(long);
  });

  it.each([
    ["open", "rings", 33, 85],
    ["even", "flower", 79, 110],
  ])("reads the %s size small in a camera's picture", (size, name, length, r) => {
    // A seal held at arm's length: a fifth of the way across what the camera sees, its lines three pixels apart.
    const layout = layoutOf(size === "open" ? open : even, cut(name));
    const short = bytes(numbers(13), length);
    for (const seed of [1, 2]) {
      const reading = readWeave(seal(layout, streamOf(layout, short).frame(0), seed === 1 ? "seal" : "night", shot({ width: 640, height: 400, x: 250 + seed * 11.3, y: 190 + seed * 3.7, r, turn: 0.3 * seed, tilt: 0.12, toward: seed, blur: 0.8, seed })));
      expect(reading?.profile.name).toBe(size);
      expect(whole(reading)).toEqual(short);
    }
  });

  it("reads it turned, tipped well away and off to one side", () => {
    const layout = layoutOf(open, cut("flower"));
    const s = shot({ width: 560, height: 460, x: 330, y: 250, turn: 4.1, tilt: 0.5, toward: 1.1, blur: 1, noise: 5, shade: 0.4 });
    expect(whole(readWeave(seal(layout, streamOf(layout, message).frame(0), "seal", s)))).toEqual(message);
  });

  it("knows a mirror's picture from a real one", () => {
    const layout = layoutOf(open, cut("lattice"));
    const frame = streamOf(layout, message).frame(0);
    const straight = readWeave(seal(layout, frame, "seal", shot({ turn: 1 })));
    const mirror = readWeave(seal(layout, frame, "seal", shot({ turn: 1, mirror: true })));
    expect(straight?.mirrored).toBe(false);
    expect(mirror?.mirrored).toBe(true);
    expect(whole(mirror)).toEqual(message);
  });

  it("reads dark lines on light and light on dark, and says which", () => {
    const layout = layoutOf(open, cut("rings"));
    const frame = streamOf(layout, message).frame(0);
    const ink = readWeave(seal(layout, frame, "paper", shot()));
    const glow = readWeave(seal(layout, frame, "night", shot()));
    expect(ink?.dark).toBe(true);
    expect(glow?.dark).toBe(false);
    expect(whole(ink)).toEqual(message);
    expect(whole(glow)).toEqual(message);
  });

  it("reads past a glare and a thumb over the edge", () => {
    const layout = layoutOf(open, cut("lattice"));
    const s = shot({ glare: { x: 260, y: 170, r: 45, strength: 0.6 }, cover: { x: 372, y: 322, r: 80 } });
    const reading = readWeave(seal(layout, streamOf(layout, message).frame(0), "seal", s));
    expect(whole(reading)).toEqual(message);
    expect(reading!.fixed).toBeGreaterThan(0);
  });

  it("reads in poor light when the middle has a ring drawn round it", () => {
    // The edge of a filled middle is the faintest thing in a seal, and the first thing grain hides. A ring in the
    // lines' own colour is as plain as they are: with it, this much grain reads; without it, mostly it doesn't.
    const frameOf = (layout: Layout) => streamOf(layout, message).frame(0);
    for (const [k, name] of ["rings", "lattice", "flower"].entries()) {
      const layout = layoutOf(open, cut(name));
      const dim = shot({ blur: 1.2, noise: 30, tilt: 0.25, toward: 2 * k, turn: k, seed: 40 + k });
      expect(whole(readWeave(seal(layout, frameOf(layout), { ...LOOKS.seal!, ring: true }, dim)))).toEqual(message);
    }
  });

  it.each([
    ["a screen that flickers in bands", { bands: { every: 46, depth: 0.5 } }],
    ["a screen's own grid of pixels", { grid: { pitch: 2.3, turn: 0.21, depth: 0.66 } }],
  ])("finds the seal on %s, which is busy all over", (_, over) => {
    // The whole picture is as busy as a weave is, and the seal still has to be told from the rest of it.
    const layout = layoutOf(open, cut("rings"));
    for (const look of ["seal", "paper"]) {
      const reading = readWeave(seal(layout, streamOf(layout, message).frame(0), look, shot({ width: 640, height: 480, x: 314, y: 246, r: 150, turn: 0.9, tilt: 0.15, blur: 0.8, noise: 3, ...over })));
      expect(whole(reading)).toEqual(message);
    }
  });

  it("finds nothing where there's no weave", () => {
    const next = numbers(5);
    const data = new Uint8ClampedArray(320 * 300 * 4);
    for (let i = 0; i < data.length; i += 4) {
      const v = 120 + 60 * Math.sin(i / 4000) + next() * 30;
      data[i] = data[i + 1] = data[i + 2] = v;
      data[i + 3] = 255;
    }
    expect(readWeave({ data, width: 320, height: 300 })?.frame).toBeUndefined();
  });

  it("doesn't read a plain target of rings as a weave", () => {
    const data = new Uint8ClampedArray(360 * 360 * 4).fill(255);
    for (let y = 0; y < 360; y++)
      for (let x = 0; x < 360; x++) {
        const r = Math.hypot(x - 180, y - 180);
        if (r < 150 && (r < 60 || Math.floor(r / 6) % 2)) data.set([40, 60, 160], (y * 360 + x) * 4);
      }
    expect(readWeave({ data, width: 360, height: 360 })?.frame).toBeUndefined();
  });
});

describe("a moving weave", () => {
  it("gives up a message several frames long, a photograph at a time", () => {
    const layout = layoutOf(open, cut("lattice"));
    const message = bytes(numbers(21), 180);
    const stream = streamOf(layout, message);
    expect(stream.pieces).toBeGreaterThan(3);
    const gather = new Gather();
    let last: Reading | undefined;
    let taken = 0;
    // The camera catches every other frame, starting partway through, and drifts a little as it's held.
    for (let k = 3; !gather.message && taken < 14; k += 2, taken++) {
      const s = shot({ x: 222 + taken, y: 208 - taken * 0.5, turn: 0.3 + taken * 0.01, tilt: 0.2, toward: 2, seed: k });
      const reading = readWeave(seal(layout, stream.frame(k), "seal", s), { last });
      if (reading?.frame) {
        gather.add(reading.frame);
        last = reading;
      }
    }
    expect(gather.message).toEqual(message);
    expect(taken).toBeLessThanOrEqual(stream.pieces + 4);
  });

  it("is followed from one picture to the next far quicker than it's found", () => {
    const layout = layoutOf(open, cut("flower"));
    const stream = streamOf(layout, bytes(numbers(22), 150));
    const first = seal(layout, stream.frame(0), "ember", shot({ tilt: 0.3, toward: 0.5 }));
    const second = seal(layout, stream.frame(1), "ember", shot({ x: 225, y: 206, tilt: 0.31, toward: 0.5, seed: 2 }));
    let at = performance.now();
    const found = readWeave(first);
    const finding = performance.now() - at;
    expect(found?.frame).toBeDefined();
    at = performance.now();
    const followed = readWeave(second, { last: found, tries: 0 });
    const following = performance.now() - at;
    expect(followed?.frame).toEqual(stream.frame(1));
    expect(following).toBeLessThan(finding / 2);
  });
});

describe("a scanner", () => {
  it("has a still seal's message from one picture and a moving seal's from a few", () => {
    const layout = layoutOf(open, cut("rings"));
    const short = bytes(numbers(41), 33);
    const scanner = new Scanner();
    expect(scanner.see(seal(layout, streamOf(layout, short).frame(0), "seal", shot())).message).toEqual(short);
    scanner.reset();
    const long = bytes(numbers(42), 140);
    const stream = streamOf(layout, long);
    let seen = scanner.see(seal(layout, stream.frame(7), "seal", shot()));
    expect(seen.message).toBeUndefined();
    expect(seen.progress).toBeCloseTo(1 / stream.pieces);
    for (let k = 8; !seen.message && k < 20; k++) seen = scanner.see(seal(layout, stream.frame(k), "seal", shot({ x: 222 + k - 7, seed: k })));
    expect(seen.message).toEqual(long);
  });

  it("reads a still seal from two pictures when neither shows all of it", () => {
    const layout = layoutOf(open, cut("lattice"));
    const message = bytes(numbers(45), 30);
    const frame = streamOf(layout, message).frame(0);
    const hidden = (k: number) => shot({ cover: { x: 222 + 190 * Math.cos(0.4 + 2.2 * k), y: 208 + 190 * Math.sin(0.4 + 2.2 * k), r: 115 }, seed: 50 + k });
    const scanner = new Scanner();
    const first = scanner.see(seal(layout, frame, "seal", hidden(0)));
    // Found, so it's outlined and followed, and not read.
    expect(first.reading?.match).toBeGreaterThan(0.5);
    expect(first.message).toBeUndefined();
    expect(scanner.see(seal(layout, frame, "seal", hidden(1))).message).toEqual(message);
  });

  it("doesn't make a message out of a moving seal's pictures added together", () => {
    const layout = layoutOf(open, cut("flower"));
    const long = bytes(numbers(46), 120);
    const stream = streamOf(layout, long);
    const hidden = (k: number) => shot({ cover: { x: 222 + 190 * Math.cos(0.4 + 2.2 * k), y: 208 + 190 * Math.sin(0.4 + 2.2 * k), r: 115 }, seed: 60 + k });
    const scanner = new Scanner();
    for (let k = 0; k < 4; k++) {
      const seen = scanner.see(seal(layout, stream.frame(k), "ember", hidden(k)));
      expect(seen.reading?.frame).toBeUndefined();
      expect(seen.progress).toBe(0);
    }
  });

  it("leaves a picture for the next one once its time is up", () => {
    const layout = layoutOf(open, cut("lattice"));
    const frame = streamOf(layout, bytes(numbers(47), 30)).frame(0);
    // Half of it behind a hand: there to find, and not to read however it's tried.
    const hidden = seal(layout, frame, "seal", shot({ cover: { x: 222 + 190 * Math.cos(0.4), y: 208 + 190 * Math.sin(0.4), r: 115 }, seed: 70 }));
    // A shared machine's clock jumps about, and only ever adds time: each way is timed three times and its quickest kept.
    const quickest = (opts?: { within: number }) =>
      Math.min(
        ...[0, 1, 2].map(() => {
          const at = performance.now();
          expect(readWeave(hidden, opts)?.frame).toBeUndefined();
          return performance.now() - at;
        }),
      );
    // It takes a little over a third of the time. Were the limit ignored, it would take all of it.
    expect(quickest({ within: 0 })).toBeLessThan(quickest() * 0.7);
    // What's being tried is finished first, so a good picture is still read.
    expect(readWeave(seal(layout, frame, "seal", shot()), { within: 0 })?.frame).toEqual(frame);
  });

  it("starts over when it's shown another seal", () => {
    const layout = layoutOf(open, cut("flower"));
    const one = streamOf(layout, bytes(numbers(43), 100));
    const other = bytes(numbers(44), 100);
    const two = streamOf(layout, other);
    const scanner = new Scanner();
    scanner.see(seal(layout, one.frame(0), "ember", shot()));
    scanner.see(seal(layout, one.frame(1), "ember", shot()));
    let seen = scanner.see(seal(layout, two.frame(0), "ember", shot()));
    expect(seen.progress).toBeCloseTo(1 / two.pieces);
    for (let k = 1; !seen.message && k < 12; k++) seen = scanner.see(seal(layout, two.frame(k), "ember", shot()));
    expect(seen.message).toEqual(other);
  });
});

describe("the finer sizes", () => {
  const profile = (name: string) => PROFILES.find((p) => p.name === name)!;

  it.each([
    ["fine", "rings", "seal", 1],
    ["fine", "lattice", "paper", 1],
    ["dense", "flower", "night", 2],
    ["dense", "rings", "ember", 2],
  ] as const)("reads a %s weave of %s on the %s look, full, in a picture %i times as sharp", (size, cutName, look, by) => {
    const layout = layoutOf(profile(size), cut(cutName));
    const message = bytes(numbers(51), roomOf(layout).whole);
    const s = shot({ width: 440 * by, height: 420 * by, x: 222 * by, y: 208 * by, r: 165 * by, turn: 0.7, tilt: 0.2, toward: 2 });
    const got = readWeave(seal(layout, streamOf(layout, message).frame(0), look, s));
    expect(got?.profile.name).toBe(size);
    expect(whole(got)).toEqual(message);
  });

  it("reads a weave that's mended lightly, which holds a fifth more", () => {
    const layout = layoutOf(profile("even"), cut("lattice"));
    const message = bytes(numbers(52), roomOf(layout, "light").whole);
    const signs = signsOf(layout, bitsOf(layout, streamOf(layout, message, "light").frame(0), "light"));
    expect(whole(readWeave(photograph(layout, signs, LOOKS.seal!, shot({ turn: 2.1, tilt: 0.25 }))))).toEqual(message);
  });
});

describe("a camera much sharper than a seal needs", () => {
  // What a canvas would draw for each view the scanner asks for, from a camera picture 1280 by 960.
  const through = (layout: Layout, frames: (look: number) => ReturnType<typeof signsOf> | Float32Array[], look: string, most: number) => {
    const scanner = new Scanner();
    const seen: { by: number; across: number; read: boolean; off: number; hint?: string }[] = [];
    let message: Uint8Array | undefined;
    for (let k = 0; k < most && !message; k++) {
      const at = { x: 700 + k, y: 430 - k };
      const p = photograph(layout, frames(k) as never, LOOKS[look]!, shot({ width: 1280, height: 960, ...at, r: 230, turn: 1.1, tilt: 0.2, toward: 4, seed: 60 + k }));
      const view = scanner.view(p.width, p.height);
      const got = scanner.see(viewed(p, view), view);
      message = got.message;
      seen.push({ by: view.by, across: Math.round(view.w / view.by), read: !!got.reading?.frame, off: got.reading ? Math.hypot(got.reading.pose[2] - at.x, got.reading.pose[5] - at.y) : Infinity, hint: got.hint });
    }
    return { seen, message };
  };

  it("finds an open seal in the whole picture made small, and says where it is in the camera's own picture", () => {
    const layout = layoutOf(PROFILES[0]!, cut("rings"));
    const message = bytes(numbers(61), 33);
    const signs = signsOf(layout, frameBits(layout, streamOf(layout, message).frame(0)));
    const { seen, message: got } = through(layout, () => signs, "seal", 2);
    expect(got).toEqual(message);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.across).toBeLessThanOrEqual(720);
    expect(seen[0]!.off).toBeLessThan(3);
  });

  it("reads a dense seal, too fine for the small picture, from the part of the sharp one it's in", () => {
    const layout = layoutOf(PROFILES.find((p) => p.name === "dense")!, cut("lattice"));
    const message = bytes(numbers(62), roomOf(layout).whole);
    const signs = signsOf(layout, frameBits(layout, streamOf(layout, message).frame(0)));
    const { seen, message: got } = through(layout, () => signs, "night", 3);
    expect(got).toEqual(message);
    // The whole picture first, made smaller; then a part of it as the camera has it.
    expect(seen[0]!.by).toBeGreaterThan(1.5);
    expect(seen.at(-1)!.by).toBeLessThan(1.2);
    expect(seen.at(-1)!.off).toBeLessThan(3);
  });

  it("waits out a moving seal that's caught between two weaves, and reads the next", () => {
    const layout = layoutOf(PROFILES[0]!, cut("flower"));
    const message = bytes(numbers(63), 150);
    const stream = streamOf(layout, message);
    const at = (n: number) => signsOf(layout, frameBits(layout, stream.frame(n)));
    // Weaves 0 and 1, then halfway to 2, then 2 and on.
    const { seen, message: got } = through(layout, (k) => (k < 2 ? at(k) : k === 2 ? between(at(1), at(2), 0.5) : at(k - 1)), "ember", 12);
    expect(got).toEqual(message);
    expect(seen[2]!.read).toBe(false);
    expect(seen[3]!.read).toBe(true);
    // Meanwhile it's shown where it was last read, and there's nothing to tell the person.
    expect(seen[2]!.off).toBeLessThan(3);
    expect(seen[2]!.hint).toBeUndefined();
  });
});

describe("a seal that's small in the picture, or partly out of it", () => {
  const [W, H] = [1280, 960];
  // What the page does with a camera that can zoom: after two unread looks at something like a seal, it zooms as
  // far as `zoomFor` says, which grows the picture about its middle, and tells the scanner the picture has moved.
  const watch = (layout: Layout, signs: (look: number) => unknown, from: { x: number; y: number; r: number }, most: number, zooms = true) => {
    const scanner = new Scanner();
    const hints: (string | undefined)[] = [];
    const found: boolean[] = [];
    let zoom = 1;
    let wanting = 0;
    let got: ReturnType<Scanner["see"]> | undefined;
    for (let k = 0; k < most && !got?.message; k++) {
      const at = { x: W / 2 + (from.x - W / 2) * zoom, y: H / 2 + (from.y - H / 2) * zoom, r: from.r * zoom };
      const p = photograph(layout, signs(k) as never, LOOKS.seal!, shot({ width: W, height: H, ...at, turn: 0.4, tilt: 0.15, toward: 2, seed: 9 + k }));
      const view = scanner.view(W, H);
      got = scanner.see(viewed(p, view), view);
      hints.push(got.hint);
      found.push(!!got.reading);
      if (got.reading?.frame) wanting = 0;
      if (got.reading && got.hint) wanting++;
      const by = zooms && wanting >= 2 && got.reading ? zoomFor(got.reading, W, H) : 1;
      if (by === 1) continue;
      zoom *= by;
      wanting = 0;
      scanner.moved();
    }
    return { message: got?.message, progress: got?.progress ?? 0, hints, found, zoom };
  };
  const still = (name: string, seed: number) => {
    const layout = layoutOf(PROFILES.find((p) => p.name === name)!, cut("lattice"));
    const message = bytes(numbers(seed), roomOf(layout).whole);
    return { layout, message, signs: signsOf(layout, frameBits(layout, streamOf(layout, message).frame(0))) };
  };

  it("is found a ninth of the picture's height across, in the middle looked at sharper, and asks to come closer", () => {
    const { layout, signs } = still("even", 71);
    const { message, hints, found } = watch(layout, () => signs, { x: 560, y: 420, r: 60 }, 6, false);
    expect(message).toBeUndefined();
    // Not in the whole picture made small, which is looked at first.
    expect(found[0]).toBe(false);
    expect(found.some(Boolean)).toBe(true);
    expect(hints.filter(Boolean).every((h) => h === "closer")).toBe(true);
    expect(hints).toContain("closer");
  });

  it("is brought nearer by a camera that can zoom, and read there", () => {
    const { layout, message, signs } = still("even", 72);
    const got = watch(layout, () => signs, { x: 560, y: 420, r: 60 }, 12);
    expect(got.message).toEqual(message);
    expect(got.zoom).toBeGreaterThan(2);
  }, 30000);

  it("keeps what it has of a moving seal when the camera's zoom changes", () => {
    const layout = layoutOf(even, cut("rings"));
    const message = bytes(numbers(73), 200);
    const stream = streamOf(layout, message);
    const at = (n: number) => signsOf(layout, frameBits(layout, stream.frame(n)));
    const scanner = new Scanner();
    const look = (k: number, r: number) => {
      const p = photograph(layout, at(k) as never, LOOKS.night!, shot({ width: W, height: H, x: 640, y: 480, r, seed: 80 + k }));
      const view = scanner.view(W, H);
      return scanner.see(viewed(p, view), view);
    };
    expect(look(0, 200).progress).toBeGreaterThan(0);
    const before = look(1, 200).progress;
    scanner.moved();
    // Half as large again, as after a zoom: found afresh, and the two pieces it had still count.
    let got = look(2, 300);
    expect(got.progress).toBeGreaterThan(before);
    for (let k = 3; k < 9 && !got.message; k++) got = look(k, 300);
    expect(got.message).toEqual(message);
  });

  it("asks for a seal that's cut off by the picture's edge to be brought to the middle", () => {
    const { layout, signs } = still("open", 74);
    const { message, hints } = watch(layout, () => signs, { x: 120, y: 300, r: 230 }, 2, false);
    expect(message).toBeUndefined();
    expect(hints).toEqual(["centre", "centre"]);
  });

  it("zooms no nearer than keeps a seal off to one side in the picture, and back out when it spills", () => {
    const at = (x: number, y: number, r: number) => ({ pose: [r, 0, x, 0, r, y, 0, 0] as unknown as Pose }) as Reading;
    // In the middle: as far as fills the picture well, a step at a time.
    expect(zoomFor(at(640, 480, 60), W, H)).toBeCloseTo(2.5);
    expect(zoomFor(at(640, 480, 200), W, H)).toBeCloseTo((0.38 * 960) / 200);
    // Large enough already.
    expect(zoomFor(at(640, 480, 300), W, H)).toBe(1);
    // Off to the left: only until its edge would reach the picture's.
    expect(zoomFor(at(340, 480, 100), W, H)).toBeCloseTo(640 / (300 + 115));
    expect(zoomFor(at(150, 480, 100), W, H)).toBe(1);
    // Past the picture's top and bottom.
    expect(zoomFor(at(640, 480, 520), W, H)).toBeCloseTo((0.38 * 960) / 520);
  });
});

describe("a still weave half hidden", () => {
  it("is read by adding up pictures that each see a different half", () => {
    const layout = layoutOf(open, cut("lattice"));
    const message = bytes(numbers(31), 30);
    const frame = streamOf(layout, message).frame(0);
    // A hand in the way, in a different place each time.
    const hidden = (k: number) => shot({ cover: { x: 222 + 190 * Math.cos(0.4 + 2.2 * k), y: 208 + 190 * Math.sin(0.4 + 2.2 * k), r: 115 }, seed: 40 + k });
    const first = readWeave(seal(layout, frame, "seal", hidden(0)));
    expect(first).toBeDefined();
    expect(first!.frame).toBeUndefined();
    const second = seal(layout, frame, "seal", hidden(1));
    expect(readWeave(second, { last: first, tries: 0 })?.frame).toBeUndefined();
    expect(whole(readWeave(second, { last: first, with: first!.soft, tries: 0 }))).toEqual(message);
  });
});
