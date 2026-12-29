// One still weave's worth of bytes: a short header, what it carries, and parity, scrambled and laid along the lines.
// A port of packages/weave/src/frame.ts.

/// How much of a weave is parity: about a third, or a fifth for a seal shown large on a clean screen.
public enum Mending: Double, CaseIterable, Sendable {
  case full = 0.34
  case light = 0.2
}

/// Parity never spent on mending: four bytes a block, so one picture in billions that isn't a weave reads as one.
private let spare = 4

/// How much a layout's weave carries: `whole` when a message fits in one, `part` when it's one of several.
public struct Room: Sendable {
  public let bytes: Int
  public let parity: Int
  public let blocks: Int
  public let whole: Int
  public let part: Int

  public init(_ layout: Layout, _ mending: Mending = .full) {
    let all = layout.bits >> 3
    blocks = (all + 254) / 255
    let each = all / blocks
    parity = 2 * Int((Double(each) * mending.rawValue / 2).rounded()) * blocks
    bytes = each * blocks
    whole = bytes - parity - (blocks > 1 ? 5 : 4)
    part = bytes - parity - 6
  }
}

/// CRC-16 (CCITT, from 0xffff).
func check16(_ bytes: [UInt8]) -> Int {
  var c = 0xffff
  for b in bytes {
    c ^= Int(b) << 8
    for _ in 0..<8 { c = c & 0x8000 != 0 ? ((c << 1) ^ 0x1021) & 0xffff : (c << 1) & 0xffff }
  }
  return c
}

private func scramble(_ bytes: [UInt8]) -> [UInt8] {
  var h = Xorshift(0x9e37_79b9)
  return bytes.map { $0 ^ UInt8(truncatingIfNeeded: h.next() >> 11) }
}

public enum Frame: Equatable, Sendable {
  case whole(check: Int, body: [UInt8])
  /// One of `of` pieces, or a mix of some of them: which, `mix` says.
  case part(check: Int, of: Int, mix: Int, body: [UInt8])

  /// The frame as the bits of one weave.
  public func bits(_ layout: Layout, _ mending: Mending = .full) -> [UInt8] {
    let room = Room(layout, mending)
    var data: [UInt8]
    switch self {
    case .whole(let check, let body):
      precondition(body.count <= room.whole, "a \(layout.profile.name) weave carries \(room.whole) bytes, not \(body.count)")
      data = [0x10, UInt8(check >> 8), UInt8(check & 255)]
      if room.blocks > 1 { data.append(UInt8(body.count >> 8)) }
      data.append(UInt8(body.count & 255))
      data += body
    case .part(let check, let of, let mix, let body):
      precondition(body.count <= room.part, "a \(layout.profile.name) weave carries \(room.part) bytes, not \(body.count)")
      data = [0x11, UInt8(check >> 8), UInt8(check & 255), UInt8(of), UInt8(mix >> 8), UInt8(mix & 255)] + body
    }
    data += [UInt8](repeating: 0, count: room.bytes - room.parity - data.count)
    let each = room.bytes / room.blocks
    let held = data.count / room.blocks
    var block = [UInt8](repeating: 0, count: room.bytes)
    for b in 0..<room.blocks {
      let one = protect(Array(data[(b * held)..<((b + 1) * held)]), parity: room.parity / room.blocks)
      for k in 0..<each { block[k * room.blocks + b] = one[k] }
    }
    let mixed = scramble(block)
    return (0..<layout.bits).map { i in
      i < room.bytes * 8 ? (mixed[i >> 3] >> UInt8(7 - (i & 7))) & 1 : UInt8((i * 7) & 1)
    }
  }
}

/// A frame from what a reader made of a weave: for each bit, how sure it is that the line leans out (above 0) or in.
func readFrame(_ layout: Layout, _ soft: [Float]) -> (frame: Frame, fixed: Int)? {
  let bytes = Room(layout).bytes
  var block = [UInt8](repeating: 0, count: bytes)
  var sure = [Float](repeating: .infinity, count: bytes)
  var all: Float = 0
  for i in 0..<(bytes * 8) {
    let v = soft[i]
    if v > 0 { block[i >> 3] |= 128 >> UInt8(i & 7) }
    sure[i >> 3] = min(sure[i >> 3], abs(v))
    all += abs(v)
  }
  let plain = scramble(block)
  let typical = all / Float(bytes * 8)
  for mending in Mending.allCases {
    let room = Room(layout, mending)
    guard let (d, fixed) = mended(room, plain, sure, typical), d[0] >> 4 == 1 else { continue }
    let check = Int(d[1]) << 8 | Int(d[2])
    if d[0] & 15 == 0 {
      let wide = room.blocks > 1
      let length = wide ? Int(d[3]) << 8 | Int(d[4]) : Int(d[3])
      if length > room.whole { continue }
      let from = wide ? 5 : 4
      let body = Array(d[from..<(from + length)])
      if check16(body) == check { return (.whole(check: check, body: body), fixed) }
      continue
    }
    if d[0] & 15 != 1 || d[3] < 2 { continue }
    return (.part(check: check, of: Int(d[3]), mix: Int(d[4]) << 8 | Int(d[5]), body: Array(d[6..<(6 + room.part)])), fixed)
  }
  return nil
}

/// Every block mended, or nothing: first as it is, then with the bytes it could barely tell taken as unseen.
private func mended(_ room: Room, _ plain: [UInt8], _ sure: [Float], _ typical: Float) -> ([UInt8], Int)? {
  let each = room.bytes / room.blocks
  let parity = room.parity / room.blocks
  var data: [UInt8] = []
  var fixed = 0
  for b in 0..<room.blocks {
    let one = (0..<each).map { plain[$0 * room.blocks + b] }
    let doubt = (0..<each).map { sure[$0 * room.blocks + b] }
    let doubtful = (0..<each).sorted { doubt[$0] < doubt[$1] }
    var got: (data: [UInt8], fixed: Int)?
    var seen = -1
    for under: Float in [0, 0.12, 0.25, 0.4] {
      let unsure = Array(doubtful.prefix { doubt[$0] < under * typical }.prefix(parity - spare))
      if unsure.count == seen { continue }
      seen = unsure.count
      got = mend(one, parity: parity, unsure: unsure, spare: spare)
      if got != nil { break }
    }
    guard let got else { return nil }
    data += got.data
    fixed += got.fixed
  }
  return (data, fixed)
}
