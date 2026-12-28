import { describe, expect, it } from "vitest";
import { mend, protect } from "../src/gf.ts";
import { bytes, numbers } from "./numbers.ts";

describe("Reed-Solomon", () => {
  it("gives back data that was never damaged", () => {
    const data = bytes(numbers(1), 40);
    expect(mend(protect(data, 20), 20)).toEqual({ data, fixed: 0 });
  });

  it("mends any damage its parity covers: a wrong byte costs two, one known to be unseen costs one", () => {
    const next = numbers(2);
    for (let trial = 0; trial < 400; trial++) {
      const parity = 2 + 2 * Math.floor(next() * 30);
      const data = bytes(next, 10 + Math.floor(next() * 150));
      const block = protect(data, parity);
      const unseen = Math.floor(next() * (parity + 1));
      const wrong = Math.floor(next() * (Math.floor((parity - unseen) / 2) + 1));
      const places = [...block.keys()].sort(() => next() - 0.5);
      for (const p of places.slice(0, unseen + wrong)) block[p]! ^= 1 + Math.floor(next() * 255);
      const got = mend(block, parity, places.slice(0, unseen));
      expect(got?.data, `trial ${trial}`).toEqual(data);
    }
  });

  it("refuses rather than guess when far more is wrong than it can mend", () => {
    const next = numbers(3);
    let wrong = 0;
    for (let trial = 0; trial < 200; trial++) {
      const data = bytes(next, 44);
      const block = protect(data, 22);
      for (const p of [...block.keys()].sort(() => next() - 0.5).slice(0, 20)) block[p]! ^= 1 + Math.floor(next() * 255);
      const got = mend(block, 22);
      if (got && got.data.some((v, i) => v !== data[i])) wrong++;
    }
    expect(wrong).toBe(0);
  });
});
