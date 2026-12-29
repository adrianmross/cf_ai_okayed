import { bytesToHex, hexToBytes, randomBytes } from "@noble/hashes/utils.js";
import { expect, it } from "vitest";
import { cardKeys, checkTap, linkFor, makeTap, tapIn, whoTapped } from "../src/index.ts";

const ZERO = new Uint8Array(16);

it("reads and checks the link in NXP's AN12196, 3.4.2.2 and 3.4.4.2.1", () => {
  const tap = "EF963FF7828658A599F3041510671E88" + "94EED9EE65337086";
  const tapped = whoTapped(tap, ZERO);
  expect(bytesToHex(tapped.uid)).toBe("04de5f1eacc040");
  expect(tapped.count).toBe(0x3d);
  expect(checkTap(tap, tapped, ZERO)).toBe(true);
  expect(checkTap(tap.slice(0, -1) + "7", tapped, ZERO)).toBe(false);
  expect(checkTap(tap, { ...tapped, count: 0x3e }, ZERO)).toBe(false);
});

it("tells one card from another, and doesn't take another okayed's", () => {
  const root = randomBytes(32);
  const uid = hexToBytes("04958caa5c5e80");
  const keys = cardKeys(root, uid);
  const tap = makeTap({ uid, count: 70_000 }, keys, randomBytes(5));
  const tapped = whoTapped(tap, keys.hide);
  expect(tapped).toEqual({ uid, count: 70_000 });
  expect(checkTap(tap, tapped, keys.link)).toBe(true);
  expect(checkTap(tap, tapped, cardKeys(root, hexToBytes("04958caa5c5e81")).link)).toBe(false);
  const other = cardKeys(randomBytes(32), uid);
  expect(checkTap(tap, tapped, other.link)).toBe(false);
});

it("writes a link the chip can fill in, and finds what it filled in", () => {
  const link = linkFor("https://okayed.example.com/card");
  expect(tapIn(link)).toBeUndefined();
  expect(tapIn(link.replace(/0{48}$/, "AB".repeat(24)))).toBe("AB".repeat(24));
  for (const bad of ["http://okayed.example.com/", "https://okayed.example.com/#x", `https://okayed.example.com/${"a".repeat(200)}`]) expect(() => linkFor(bad)).toThrow();
});
