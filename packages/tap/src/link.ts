import { bytesToHex, concatBytes, hexToBytes } from "@noble/hashes/utils.js";
import { block, half, mac, open, same, ZERO } from "./aes.ts";

// The link a card gives at a tap (docs/tap.md). Its last 48 characters are written by the chip, new each time: 32 of
// the chip's number and how often it's been read, encrypted, and 16 of a MAC over them. NXP calls this SUN, and the
// worked examples in its AN12196 are in test/link.test.ts.

/** What the chip writes at the end of the link, as 48 characters of hex. */
export const TAP = /^[0-9a-f]{48}$/i;

/** Which card, and how many times it has been read. */
export interface Tapped {
  uid: Uint8Array;
  count: number;
}

/** The end of a tapped link, if it's there. */
export function tapIn(url: string): string | undefined {
  const found = /#tap=([0-9a-f]{48})$/i.exec(url)?.[1];
  return found && !/^0+$/.test(found) ? found : undefined;
}

/** What to write on a card, with zeros where the chip will put its own. Behind a `#`, so it isn't sent to a server by itself. */
export function linkFor(page: string): string {
  const url = new URL(page);
  if (url.protocol !== "https:" || url.hash || url.username) throw new TypeError("a card opens an https page, with nothing after a #");
  const link = `${url.href}#tap=${"0".repeat(48)}`;
  // Its file is 256 bytes and one short command writes at most 255 of them.
  if (link.length > 240) throw new RangeError("the page's address is too long for a card");
  return link;
}

/** Which card says it was tapped. Nothing is proved yet: `checkTap` needs that card's own key. */
export function whoTapped(tap: string, hide: Uint8Array): Tapped {
  if (!TAP.test(tap)) throw new Error("not a card's link");
  const plain = open(hide, ZERO, hexToBytes(tap.toLowerCase().slice(0, 32)));
  // The chip's number and the count are both there, and the number is 7 bytes.
  if (plain[0] !== 0xc7) throw new Error("not one of these cards");
  return { uid: plain.slice(1, 8), count: plain[8]! | (plain[9]! << 8) | (plain[10]! << 16) };
}

const littleEndian = (n: number, bytes: number) => Uint8Array.from({ length: bytes }, (_, i) => (n >> (8 * i)) & 255);

export function tapMac({ uid, count }: Tapped, link: Uint8Array): Uint8Array {
  const session = mac(link, concatBytes(Uint8Array.of(0x3c, 0xc3, 0, 1, 0, 0x80), uid, littleEndian(count, 3)));
  return half(mac(session, new Uint8Array(0)));
}

/**
 * Whether that card's chip made this link. It doesn't say when: the count has to be higher than any seen before, and
 * someone who read the card without using the link still has one that's good until the card is next checked.
 */
export function checkTap(tap: string, tapped: Tapped, link: Uint8Array): boolean {
  return TAP.test(tap) && same(tapMac(tapped, link), hexToBytes(tap.toLowerCase().slice(32)));
}

/** What a chip writes, for one that's only software. */
export function makeTap(tapped: Tapped, keys: { hide: Uint8Array; link: Uint8Array }, noise: Uint8Array): string {
  const plain = concatBytes(Uint8Array.of(0xc7), tapped.uid, littleEndian(tapped.count, 3), noise.subarray(0, 5));
  return bytesToHex(concatBytes(block(keys.hide, plain), tapMac(tapped, keys.link))).toUpperCase();
}
