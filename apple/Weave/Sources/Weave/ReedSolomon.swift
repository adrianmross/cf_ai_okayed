// Reed-Solomon over GF(256), as in packages/weave/src/gf.ts. Polynomials are written lowest power first.

private let tables: (exp: [UInt8], log: [Int]) = {
  var exp = [UInt8](repeating: 0, count: 510)
  var log = [Int](repeating: 0, count: 256)
  var x = 1
  for i in 0..<255 {
    exp[i] = UInt8(x)
    exp[i + 255] = UInt8(x)
    log[x] = i
    x <<= 1
    if x & 256 != 0 { x ^= 0x11d }
  }
  return (exp, log)
}()

private func mul(_ a: UInt8, _ b: UInt8) -> UInt8 {
  a == 0 || b == 0 ? 0 : tables.exp[tables.log[Int(a)] + tables.log[Int(b)]]
}
private func inv(_ a: UInt8) -> UInt8 { tables.exp[255 - tables.log[Int(a)]] }

private func times(_ a: [UInt8], _ b: [UInt8]) -> [UInt8] {
  var out = [UInt8](repeating: 0, count: a.count + b.count - 1)
  for i in a.indices { for j in b.indices { out[i + j] ^= mul(a[i], b[j]) } }
  return out
}

private func at(_ p: [UInt8], _ x: UInt8) -> UInt8 {
  var y: UInt8 = 0
  for c in p.reversed() { y = mul(y, x) ^ c }
  return y
}

/// A block of `data` and `parity` more bytes after it.
func protect(_ data: [UInt8], parity: Int) -> [UInt8] {
  precondition(data.count + parity <= 255, "a block holds 255 bytes at most")
  var g: [UInt8] = [1]
  for i in 0..<parity { g = times(g, [tables.exp[i], 1]) }
  var rest = [UInt8](repeating: 0, count: parity)
  for d in data.reversed() {
    let lead = d ^ rest[parity - 1]
    for j in stride(from: parity - 1, to: 0, by: -1) { rest[j] = rest[j - 1] ^ mul(lead, g[j]) }
    rest[0] = mul(lead, g[0])
  }
  return data + rest
}

/// The data of a block, mended, or nil when there's more wrong than its parity can put right. `unsure` lists bytes the
/// reader couldn't see, and `spare` bytes of parity are held back to check the answer with.
func mend(_ block: [UInt8], parity: Int, unsure: [Int] = [], spare: Int = 0) -> (data: [UInt8], fixed: Int)? {
  let n = block.count
  if unsure.count > parity { return nil }
  let power = { (i: Int) in i < n - parity ? parity + i : i - (n - parity) }
  var r = [UInt8](repeating: 0, count: n)
  for i in 0..<n { r[power(i)] = block[i] }
  let s = (0..<parity).map { at(r, tables.exp[$0]) }
  if s.allSatisfy({ $0 == 0 }) { return (Array(block[..<(n - parity)]), 0) }

  // Berlekamp-Massey, started from what is already known to be missing.
  var known: [UInt8] = [1]
  for i in unsure { known = times(known, [1, tables.exp[power(i)]]) }
  let lost = unsure.count
  var c = known
  var b = known
  var length = lost
  var m = 1
  var last: UInt8 = 1
  for k in lost..<parity {
    var d: UInt8 = 0
    for i in 0..<min(c.count, k + 1) { d ^= mul(c[i], s[k - i]) }
    if d == 0 {
      m += 1
      continue
    }
    var next = c
    if b.count + m > next.count { next += [UInt8](repeating: 0, count: b.count + m - next.count) }
    let by = mul(d, inv(last))
    for i in b.indices { next[i + m] ^= mul(by, b[i]) }
    if 2 * length <= k + lost {
      length = k + 1 - length + lost
      b = c
      last = d
      m = 1
    } else {
      m += 1
    }
    c = next
  }
  var degree = c.count - 1
  while degree > 0 && c[degree] == 0 { degree -= 1 }
  let locator = Array(c[...degree])
  if degree != length || 2 * (degree - lost) + lost > parity - spare { return nil }

  // Where it's wrong: the powers whose inverse is a root of the locator. Then by how much (Forney).
  let places = (0..<n).filter { at(locator, tables.exp[(255 - $0) % 255]) == 0 }
  if places.count != degree { return nil }
  let omega = Array(times(s, locator)[..<parity])
  var slope = [UInt8](repeating: 0, count: locator.count)
  for i in stride(from: 1, to: locator.count, by: 2) { slope[i - 1] = locator[i] }
  for p in places {
    let back = tables.exp[(255 - p) % 255]
    let under = at(slope, back)
    if under == 0 { return nil }
    r[p] ^= mul(tables.exp[p], mul(at(omega, back), inv(under)))
  }
  for j in 0..<parity where at(r, tables.exp[j]) != 0 { return nil }
  return (Array(r[parity...]), places.count)
}
