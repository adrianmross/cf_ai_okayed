import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { concatBytes, hexToBytes } from "@noble/hashes/utils.js";
import type { Random, Talk } from "./chip.ts";

/** A talk with a chip between two requests: what its random numbers come from, and what the chip has said so far. */
export interface TalkState {
  seed: string;
  heard: string[];
}

/** No talk here is longer. */
const MOST = 24;

const randomFrom = (seed: Uint8Array): Random => {
  let n = 0;
  return (length) => {
    const out: Uint8Array[] = [];
    for (let have = 0; have < length; have += 32) out.push(hmac(sha256, seed, Uint8Array.of(n++)));
    return concatBytes(...out).slice(0, length);
  };
};

/**
 * Where a talk has got to: the next command, or what it came to. It's run again from the start with what the chip has
 * said, so a server keeps a few hundred bytes between requests and no session's keys.
 */
export function resume<T>(start: (random: Random) => Talk<T>, { seed, heard }: TalkState): { send: Uint8Array } | { done: T } {
  if (heard.length > MOST) throw new Error("this has gone on too long");
  const talk = start(randomFrom(hexToBytes(seed)));
  let step = talk.next();
  for (const said of heard) {
    if (step.done) throw new Error("this was already finished");
    step = talk.next(hexToBytes(said));
  }
  return step.done ? { done: step.value } : { send: step.value };
}
