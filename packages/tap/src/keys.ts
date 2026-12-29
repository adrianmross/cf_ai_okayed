import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { concatBytes, utf8ToBytes } from "@noble/hashes/utils.js";

/** The three keys a card is given. Every card has its own `master` and `link`. */
export interface CardKeys {
  /** Changes the card. */
  master: Uint8Array;
  /** Signs the link at each tap, and answers a live check. */
  link: Uint8Array;
  /** Hides which card it is in the link. One okayed's cards share it, since it has to be used before the card is known. */
  hide: Uint8Array;
}

const derive = (root: Uint8Array, what: string, uid: Uint8Array = new Uint8Array(0)) => hkdf(sha256, root, undefined, concatBytes(utf8ToBytes(`okayed/v0/tap/${what}`), uid), 16);

export const hideKey = (root: Uint8Array): Uint8Array => derive(root, "hide");

/** A card's keys, made from one 32-byte secret and the chip's own number, so none of them has to be kept. */
export function cardKeys(root: Uint8Array, uid: Uint8Array): CardKeys {
  if (root.length !== 32 || uid.length !== 7) throw new TypeError("a card's keys come from a 32-byte secret and its 7-byte number");
  return { master: derive(root, "master", uid), link: derive(root, "link", uid), hide: hideKey(root) };
}
