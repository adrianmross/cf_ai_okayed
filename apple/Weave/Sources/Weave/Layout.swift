import Foundation

// Where the lines of a weave run. A port of packages/weave/src/layout.ts, which explains the choices; the numbers here
// have to stay the same as there. The tests compare the two through Fixtures/.

let tau = Double.pi * 2

/// How much a weave holds: more lines and shorter cells hold more and need a closer or sharper look.
public struct Profile: Hashable, Sendable {
  public let name: String
  /// Lines in each of the two sets.
  public let lines: Int
  /// Cells round each line.
  public let cells: Int

  public init(name: String, lines: Int, cells: Int) {
    self.name = name
    self.lines = lines
    self.cells = cells
  }

  public static let open = Profile(name: "open", lines: 6, cells: 48)
  public static let even = Profile(name: "even", lines: 9, cells: 60)
  public static let fine = Profile(name: "fine", lines: 12, cells: 72)
  public static let dense = Profile(name: "dense", lines: 16, cells: 96)
  public static let all = [open, even, fine, dense]
}

/// What the lines do besides carry bits: how far they swing round how many petals, and whether the two sets cross.
public struct Cut: Hashable, Sendable {
  public let name: String
  /// In gaps between lines.
  public let swing: Double
  public let petals: Int
  public let cross: Bool

  public init(name: String, swing: Double, petals: Int, cross: Bool) {
    self.name = name
    self.swing = swing
    self.petals = petals
    self.cross = cross
  }

  public static let rings = Cut(name: "rings", swing: 0, petals: 12, cross: false)
  public static let lattice = Cut(name: "lattice", swing: 2, petals: 12, cross: true)
  public static let flower = Cut(name: "flower", swing: 1.6, petals: 12, cross: false)
  public static let all = [rings, lattice, flower]
}

/// The middle's edge, and where the lines begin and end, with the whole seal 1 out.
public let hub = 0.4
public let inner = 0.44
public let outer = 0.935
private let leanShare = 0.44

public struct Line: Sendable {
  /// Which set it's in, 1 or -1.
  public let weave: Int
  /// Its radius without its swing or its bits, where in its swing it starts, and the angle its first cell begins at.
  public let base: Double
  public let phase: Double
  public let from: Double
  /// Its first cell among all the weave's bits, or -1 for the line a reader finds its bearings by.
  public let first: Int
}

public struct Layout: Sendable {
  public let profile: Profile
  public let cut: Cut
  public let gap: Double
  public let lean: Double
  public let swing: Double
  /// Innermost first; the two sets alternate.
  public let lines: [Line]
  /// How many bits the lines hold, the bearing line's not among them.
  public let bits: Int
  public var cells: Int { profile.cells }

  public init(_ profile: Profile, _ cut: Cut) {
    self.profile = profile
    self.cut = cut
    let count = profile.lines * 2
    // Room for the first and last lines' own swing and lean.
    let gap = (outer - inner) / (Double(count - 1) + 2 * (cut.swing + leanShare))
    let lean = gap * leanShare
    let swing = gap * cut.swing
    self.gap = gap
    self.lean = lean
    self.swing = swing
    lines = (0..<count).map { j in
      let weave = j % 2 == 0 ? 1 : -1
      return Line(
        weave: weave,
        base: inner + swing + lean + Double(j) * gap,
        phase: weave < 0 && cut.cross ? .pi : 0,
        from: weave < 0 ? .pi / Double(profile.cells) : 0,
        first: j == 0 ? -1 : (j - 1) * profile.cells
      )
    }
    bits = (count - 1) * profile.cells
  }

  /// How thick a line is drawn at most, with the seal 100 out.
  public var ink: Double { min(1.15, 42 * gap) }

  /// A line's radius at an angle counted from the top, clockwise. `sign` is its cells' leans: 1 out, -1 in, or between.
  public func radius(_ line: Line, at t: Double, _ sign: [Float]) -> Double {
    let turn = (t - line.from) / tau
    let u = (turn - turn.rounded(.down)) * Double(cells)
    let cell = min(cells - 1, Int(u))
    let s = sin(.pi * (u - Double(cell)))
    return line.base + swing * cos(Double(cut.petals) * t + line.phase) + lean * s * s * Double(sign[cell])
  }

  /// Bits, 0 or 1, laid along the lines: for each line, innermost first, how each of its cells leans.
  public func signs(_ bits: [UInt8]) -> [[Float]] {
    precondition(bits.count == self.bits, "this weave holds \(self.bits) bits, not \(bits.count)")
    return lines.map { line in
      if line.first < 0 { return bearing(cells).map(Float.init) }
      return (0..<cells).map { bits[line.first + $0] == 0 ? -1 : 1 }
    }
  }

  /// The lines as closed runs of points round (0, 0), `r` out for the whole seal, y down.
  public func paths(_ signs: [[Float]], r: Double = 1, steps: Int = 12) -> [[SIMD2<Double>]] {
    let n = cells * steps
    return zip(lines, signs).map { line, sign in
      (0...n).map { k in
        let t = Double(k) / Double(n) * tau
        let rad = r * radius(line, at: t, sign)
        return SIMD2(rad * sin(t), -rad * cos(t))
      }
    }
  }
}

/// Part of the way from one weave to the next, for a seal that moves: 0 is `from` and 1 is `to`.
public func between(_ from: [[Float]], _ to: [[Float]], _ amount: Float) -> [[Float]] {
  zip(from, to).map { zip($0, $1).map { $0 + ($1 - $0) * amount } }
}

private let bearings: [Int: String] = [
  48: "1690cddf3e8a",
  60: "de9b871fd8a6498",
  72: "270fc05d73e537ddeb",
  96: "6470ccba4b5be0539d07742b",
]

/// The bits of the line a reader finds its bearings by, as 1 and -1.
public func bearing(_ cells: Int) -> [Int] {
  if let known = bearings[cells] {
    let digits = known.map { $0.hexDigitValue! }
    return (0..<cells).map { (digits[$0 >> 2] >> (3 - ($0 & 3))) & 1 == 1 ? 1 : -1 }
  }
  var h = Xorshift(0x2545_f491 ^ UInt32(cells))
  return (0..<cells).map { _ in (h.next() >> 9) & 1 == 1 ? 1 : -1 }
}

/// The same numbers every time, as the TypeScript makes them.
struct Xorshift {
  private var h: UInt32
  init(_ seed: UInt32) { h = seed }
  mutating func next() -> UInt32 {
    h ^= h << 13
    h ^= h >> 17
    h ^= h << 5
    return h
  }
}
