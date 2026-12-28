/** Repeatable numbers from 0 to 1, so a test that fails once fails again. */
export function numbers(seed: number): () => number {
  let h = seed | 0;
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

export const bytes = (next: () => number, length: number) => Uint8Array.from({ length }, () => Math.floor(next() * 256));
