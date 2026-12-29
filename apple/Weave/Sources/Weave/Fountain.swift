// A message longer than one weave holds, as an endless run of weaves that can be caught in any order. A port of
// packages/weave/src/fountain.ts.

/// Which pieces weave number `mix` of a message in `of` pieces is made from.
func pieces(of: Int, mix: Int) -> [Int] {
  if mix < of { return [mix] }
  var h = Xorshift(((UInt32(truncatingIfNeeded: mix + 1) &* 0x9e37_79b1) ^ (UInt32(of) &* 0x85eb_ca6b)) | 1)
  let out = (0..<of).filter { _ in (h.next() >> 15) & 1 == 1 }
  return out.isEmpty ? [mix % of] : out
}

/// A message as weaves. One that fits is a single weave, which every `frame(n)` is.
public struct Stream: Sendable {
  /// How many weaves hold the whole message when none is missed.
  public let count: Int
  private let check: Int
  private let message: [UInt8]
  private let parts: [[UInt8]]

  /// Nil when the message is too long for a weave of this size.
  public init?(_ layout: Layout, _ message: [UInt8], _ mending: Mending = .full) {
    let room = Room(layout, mending)
    self.message = message
    check = check16(message)
    if message.count <= room.whole {
      count = 1
      parts = []
      return
    }
    guard message.count <= 65535 else { return nil }
    // Its length goes first, since the last piece is filled out.
    var all = [UInt8(message.count >> 8), UInt8(message.count & 255)] + message
    count = (all.count + room.part - 1) / room.part
    guard count <= 255 else { return nil }
    all += [UInt8](repeating: 0, count: count * room.part - all.count)
    parts = (0..<count).map { Array(all[($0 * room.part)..<(($0 + 1) * room.part)]) }
  }

  /// Weave number `n`, for as long as anyone is looking.
  public func frame(_ n: Int) -> Frame {
    if parts.isEmpty { return .whole(check: check, body: message) }
    let mix = n % 65536
    var body = [UInt8](repeating: 0, count: parts[0].count)
    for i in pieces(of: count, mix: mix) { for k in body.indices { body[k] ^= parts[i][k] } }
    return .part(check: check, of: count, mix: mix, body: body)
  }
}

/// Gathers weaves as they're read, in any order, until the message is whole.
struct Gather {
  private struct Row {
    var has: [Bool]
    var body: [UInt8]
    var lead: Int

    mutating func take(_ from: Row) {
      for i in has.indices { has[i] = has[i] != from.has[i] }
      for i in body.indices { body[i] ^= from.body[i] }
    }
  }
  private var rows: [Row] = []
  private var of = 0
  private var check = -1
  private var seen: Set<Int> = []
  private(set) var message: [UInt8]?

  var progress: Double { message != nil ? 1 : of > 0 ? Double(rows.count) / Double(of) : 0 }

  /// Takes a frame. A frame from another message starts over.
  mutating func add(_ frame: Frame) {
    guard case .part(let check, let of, let mix, let body) = frame else {
      if case .whole(_, let body) = frame { message = body }
      return
    }
    if check != self.check || of != self.of || rows.first.map({ $0.body.count != body.count }) == true {
      self = Gather()
      self.check = check
      self.of = of
    }
    if message != nil || !seen.insert(mix).inserted { return }
    var mine = Row(has: [Bool](repeating: false, count: of), body: body, lead: 0)
    for i in pieces(of: of, mix: mix) { mine.has[i] = true }
    for row in rows where mine.has[row.lead] { mine.take(row) }
    guard let lead = mine.has.firstIndex(of: true) else { return }
    mine.lead = lead
    for i in rows.indices where rows[i].has[lead] { rows[i].take(mine) }
    rows.append(mine)
    if rows.count < of { return }
    let all = rows.sorted { $0.lead < $1.lead }.flatMap(\.body)
    let length = Int(all[0]) << 8 | Int(all[1])
    if length <= all.count - 2 {
      let whole = Array(all[2..<(2 + length)])
      if check16(whole) == check {
        message = whole
        return
      }
    }
    // A weave was read wrong and passed its own check, which is rare: forget it all and gather again.
    rows = []
    seen = []
  }
}
