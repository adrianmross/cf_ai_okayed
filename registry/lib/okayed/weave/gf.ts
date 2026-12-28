// Reed-Solomon over GF(256): what lets a weave be read with some of its cells wrong, and more of them when the reader
// knows which ones it couldn't see. Polynomials are written lowest power first; byte i of a block is the coefficient
// of x^i.

const EXP = new Uint8Array(510);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = EXP[i + 255] = x;
  LOG[x] = i;
  x <<= 1;
  if (x & 256) x ^= 0x11d;
}

const mul = (a: number, b: number) => (a && b ? EXP[LOG[a]! + LOG[b]!]! : 0);
const inv = (a: number) => EXP[255 - LOG[a]!]!;

function times(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length - 1);
  for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) out[i + j]! ^= mul(a[i]!, b[j]!);
  return out;
}

function at(p: Uint8Array, x: number): number {
  let y = 0;
  for (let i = p.length - 1; i >= 0; i--) y = mul(y, x) ^ p[i]!;
  return y;
}

const generators = new Map<number, Uint8Array>();
function generator(parity: number): Uint8Array {
  let g = generators.get(parity);
  if (!g) {
    g = Uint8Array.of(1);
    for (let i = 0; i < parity; i++) g = times(g, Uint8Array.of(EXP[i]!, 1));
    generators.set(parity, g);
  }
  return g;
}

/** A block of `data` and `parity` more bytes after it. */
export function protect(data: Uint8Array, parity: number): Uint8Array {
  if (data.length + parity > 255) throw new RangeError("a block holds 255 bytes at most");
  const g = generator(parity);
  // The block is a multiple of the generator: its low powers are whatever is left of data * x^parity.
  const rest = new Uint8Array(parity);
  for (let i = data.length - 1; i >= 0; i--) {
    const lead = data[i]! ^ rest[parity - 1]!;
    for (let j = parity - 1; j > 0; j--) rest[j] = rest[j - 1]! ^ mul(lead, g[j]!);
    rest[0] = mul(lead, g[0]!);
  }
  const out = new Uint8Array(data.length + parity);
  out.set(data);
  // Kept in the order they're read off, the highest power last, so byte i of the block is still x^(parity + i) for data.
  for (let j = 0; j < parity; j++) out[data.length + j] = rest[j]!;
  return out;
}

/** The power of x that byte `i` of a block of `n` bytes with `parity` stands at. */
const power = (i: number, n: number, parity: number) => (i < n - parity ? parity + i : i - (n - parity));

/**
 * The data of a block, mended. `unsure` lists bytes the reader couldn't see: each costs one byte of parity to put
 * right, and a wrong byte it didn't know about costs two. Returns undefined when there's more wrong than that.
 *
 * `spare` holds that many bytes of parity back from mending, to check the answer with. The more a block is mended, the
 * likelier it is that something that was never a block gets mended into one; with all its parity spent on bytes it
 * was told were unseen, anything at all would pass.
 */
export function mend(block: Uint8Array, parity: number, unsure: readonly number[] = [], spare = 0): { data: Uint8Array; fixed: number } | undefined {
  const n = block.length;
  if (unsure.length > parity) return undefined;
  const r = new Uint8Array(n);
  for (let i = 0; i < n; i++) r[power(i, n, parity)] = block[i]!;
  const s = new Uint8Array(parity);
  let clean = true;
  for (let j = 0; j < parity; j++) if ((s[j] = at(r, EXP[j]!))) clean = false;
  if (clean) return { data: block.slice(0, n - parity), fixed: 0 };

  // Berlekamp-Massey, started from what is already known to be missing.
  let known: Uint8Array = Uint8Array.of(1);
  for (const i of unsure) known = times(known, Uint8Array.of(1, EXP[power(i, n, parity)]!));
  const lost = unsure.length;
  let c: Uint8Array = known;
  let b: Uint8Array = known;
  let length = lost;
  let m = 1;
  let last = 1;
  for (let k = lost; k < parity; k++) {
    let d = 0;
    for (let i = 0; i < c.length && i <= k; i++) d ^= mul(c[i]!, s[k - i]!);
    if (!d) {
      m++;
      continue;
    }
    const next = new Uint8Array(Math.max(c.length, b.length + m));
    next.set(c);
    const by = mul(d, inv(last));
    for (let i = 0; i < b.length; i++) next[i + m]! ^= mul(by, b[i]!);
    if (2 * length <= k + lost) {
      length = k + 1 - length + lost;
      b = c;
      last = d;
      m = 1;
    } else m++;
    c = next;
  }
  let degree = c.length - 1;
  while (degree > 0 && !c[degree]) degree--;
  const locator = c.slice(0, degree + 1);
  if (degree !== length || 2 * (degree - lost) + lost > parity) return undefined;

  // Where it's wrong: the powers whose inverse is a root of the locator.
  const places: number[] = [];
  for (let p = 0; p < n; p++) if (!at(locator, EXP[(255 - p) % 255]!)) places.push(p);
  if (places.length !== degree) return undefined;
  if (2 * (degree - lost) + lost > parity - spare) return undefined;

  // By how much (Forney): omega = s * locator mod x^parity.
  const omega = times(s, locator).slice(0, parity);
  const slope = new Uint8Array(locator.length);
  for (let i = 1; i < locator.length; i += 2) slope[i - 1] = locator[i]!;
  for (const p of places) {
    const back = EXP[(255 - p) % 255]!;
    const under = at(slope, back);
    if (!under) return undefined;
    r[p]! ^= mul(EXP[p]!, mul(at(omega, back), inv(under)));
  }
  for (let j = 0; j < parity; j++) if (at(r, EXP[j]!)) return undefined;
  const data = new Uint8Array(n - parity);
  for (let i = 0; i < data.length; i++) data[i] = r[parity + i]!;
  return { data, fixed: places.length };
}
