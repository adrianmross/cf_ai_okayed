import Foundation
import Synchronization

// Reads a weave out of a picture: works out how a seal lies in front of the camera, and for each cell of each line
// measures whether the line runs where "out" would put it or where "in" would. The second half of
// packages/weave/src/read.ts, with the same steps and the same thresholds, so that what's learned about one reader
// holds for the other. What differs is that the slow parts run on several cores.

/// Roughly where a seal is: its middle and how far out it reaches.
public struct Near: Sendable {
  public var x, y, r: Double
  public init(x: Double, y: Double, r: Double) {
    self.x = x
    self.y = y
    self.r = r
  }
}

public struct Reading: Sendable {
  public let profile: Profile
  public let cut: Cut
  public internal(set) var pose: Pose
  /// The picture is a mirror's, or a front camera's.
  public let mirrored: Bool
  /// Lines darker than what's under them.
  public let dark: Bool
  /// Which of the picture's colours the lines were read in: 0 for all together, then red, green and blue.
  public internal(set) var colour: Int
  /// How well the bearing line matched, from 0 to 1. Above about 0.5 there's a weave here, read or not.
  public let match: Double
  /// For each bit, how sure: above 0 the line leans out.
  public let soft: [Float]
  public internal(set) var frame: Frame?
  /// Bytes it had to mend.
  public internal(set) var fixed: Int?
}

public struct ReadOptions: Sendable {
  public var profiles = Profile.all
  public var cuts = Cut.all
  public var near: Near?
  /// What the last picture from the same camera was read as: looked for there first, which is much quicker.
  public var last: Reading?
  /// With `last`: if the seal is still about where it was and can't be read, leave it at that.
  public var stay = false
  /// How many places and ways to try in full before giving up.
  public var tries = 8
  /// Seconds to spend on this picture. What's being tried is finished first.
  public var within: Double?
  public init() {}
}

// ---------- how a weave's cells lie ----------

/// Points a reader looks at in each cell, where "out" and "in" are furthest apart.
private let looks: [Double] = [0.26, 0.38, 0.5, 0.62, 0.74]
private let weights = looks.map { Float(pow(sin(.pi * $0), 2)) }

/// For every line, cell and look: the seal's own x and y of the line leaning out, then leaning in.
final class Model: Sendable {
  let layout: Layout
  let points: [SIMD4<Float>]

  init(_ profile: Profile, _ cut: Cut) {
    let layout = Layout(profile, cut)
    self.layout = layout
    points = layout.lines.flatMap { line in
      (0..<layout.cells).flatMap { k in
        looks.map { f in
          let t = line.from + (Double(k) + f) / Double(layout.cells) * tau
          let mid = line.base + layout.swing * cos(Double(cut.petals) * t + line.phase)
          let lean = layout.lean * pow(sin(.pi * f), 2)
          return SIMD4(Float((mid + lean) * sin(t)), Float(-(mid + lean) * cos(t)), Float((mid - lean) * sin(t)), Float(-(mid - lean) * cos(t)))
        }
      }
    }
  }

  private struct Key: Hashable {
    let profile: Profile
    let cut: Cut
  }
  private static let made = Mutex<[Key: Model]>([:])
  static func of(_ profile: Profile, _ cut: Cut) -> Model {
    made.withLock { made in
      let key = Key(profile: profile, cut: cut)
      if let m = made[key] { return m }
      let m = Model(profile, cut)
      made[key] = m
      return m
    }
  }
}

/// For each cell, how much more there is of a line where "out" would be than where "in" would be (`lean`, when it's
/// wanted). Returns how much line there is in the better of the two, and in the worse, turned over.
@inline(__always)
private func measure(_ m: Model, _ ridge: Plane, _ pose: Pose, _ scale: Double, lines: Int, every: Int = 1, lean: UnsafeMutablePointer<Float>? = nil) -> (light: Float, dark: Float) {
  let (a, b, x0) = (Float(pose.a * scale), Float(pose.b * scale), Float(pose.x * scale))
  let (c, d, y0) = (Float(pose.c * scale), Float(pose.d * scale), Float(pose.y * scale))
  let (g, h) = (Float(pose.g), Float(pose.h))
  let cells = m.layout.cells
  var found: Float = 0
  var least: Float = 0
  return m.points.withUnsafeBufferPointer { points in
    weights.withUnsafeBufferPointer { wt in
      for j in 0..<lines {
        var k = 0
        while k < cells {
          var out: Float = 0
          var inn: Float = 0
          let from = (j * cells + k) * 5
          for l in 0..<5 {
            let p = points[from + l]
            let us = SIMD2(p.x, p.z)
            let vs = SIMD2(p.y, p.w)
            let z = 1 / (1 + g * us + h * vs)
            let xs = (a * us + b * vs + x0) * z
            let ys = (c * us + d * vs + y0) * z
            out += wt[l] * ridge.sample(xs.x, ys.x)
            inn += wt[l] * ridge.sample(xs.y, ys.y)
          }
          if let lean { lean[j * cells + k] = out - inn }
          found += max(out, inn)
          least += min(out, inn)
          k += every
        }
      }
      // Dark lines are light ones with the picture turned over, so what they'd have found comes at no cost.
      return (found, -least)
    }
  }
}

// ---------- how a seal lies ----------

/// How the seal lies, from its middle's edge as it was seen, how much smaller its far side looks, how it's turned and
/// how much larger it is than the edge says. Whatever those are, the edge stays where it was seen.
private func posed(_ e: Ellipse, _ g: Double, _ h: Double, _ turn: Double, _ size: Double) -> Pose {
  let rho = hub * hub
  let A = 1 - rho * g * g
  let B = -2 * rho * g * h
  let C = 1 - rho * h * h
  let D = 2 * rho * g
  let E = 2 * rho * h
  let det = 4 * A * C - B * B
  let cx = (B * E - 2 * C * D) / det
  let cy = (B * D - 2 * A * E) / det
  let k = A * cx * cx + B * cx * cy + C * cy * cy + rho
  let (pa, pb, pd) = root(k * C / (det / 4), -k * B / 2 / (det / 4), k * A / (det / 4))
  let inv = 1 / (pa * pd - pb * pb)
  let (ia, ib, id) = (pd * inv, -pb * inv, pa * inv)
  // Turned, then laid on the ellipse that was seen.
  let c = cos(turn) * size
  let s = sin(turn) * size
  let (ra, rb, rc, rd) = (c * ia + s * ib, c * ib + s * id, -s * ia + c * ib, -s * ib + c * id)
  let (la, lb, lc, ld) = (e.a * ra + e.b * rc, e.a * rb + e.b * rd, e.b * ra + e.d * rc, e.b * rb + e.d * rd)
  let tx = e.x - (la * cx + lb * cy)
  let ty = e.y - (lc * cx + ld * cy)
  return Pose(la + tx * g, lb + tx * h, tx, lc + ty * g, ld + ty * h, ty, g, h)
}

/// The part of a picture a seal is in, at a size that suits its lines, with only its lines left in it.
private final class Ground: @unchecked Sendable {
  let ridge: Plane
  /// A pixel of the picture is this many of the ground's, and the ground's corners are here in the picture.
  let scale: Double
  let x0, y0, x1, y1: Int
  let reach: Int
  /// How strong a line is.
  let strength: Double
  private let turned = Mutex<Plane?>(nil)

  init(ridge: Plane, scale: Double, x0: Int, y0: Int, x1: Int, y1: Int, reach: Int, strength: Double) {
    (self.ridge, self.scale, self.x0, self.y0, self.x1, self.y1, self.reach, self.strength) = (ridge, scale, x0, y0, x1, y1, reach, strength)
  }

  /// Its lines, or with light and dark changed over, for lines darker than their ground.
  func lines(dark: Bool) -> Plane {
    if !dark { return ridge }
    return turned.withLock { other in
      if let other { return other }
      let made = Plane(ridge.w, ridge.h)
      for i in 0..<made.count { made.v[i] = -ridge.v[i] }
      other = made
      return made
    }
  }

  func cut(_ p: Pose) -> Pose { p.placed(dx: -Double(x0), dy: -Double(y0)) }
  func back(_ p: Pose) -> Pose { p.placed(dx: Double(x0), dy: Double(y0)) }
}

/// The grounds cut from one picture, kept while it's read.
private final class Grounds: @unchecked Sendable {
  private let picture: Picture
  private var planes: [Plane?] = [nil, nil, nil, nil]
  private var kept: [[Ground]] = [[], [], [], []]
  private let lock = NSLock()

  init(_ picture: Picture) { self.picture = picture }

  func plane(_ colour: Int) -> Plane {
    lock.withLock {
      if let p = planes[colour] { return p }
      let p = Plane.of(picture, colour)
      planes[colour] = p
      return p
    }
  }

  /// Lines nearer each other than 2.2 pixels aren't looked for: there's nothing of them to read. One ground does for
  /// every cut of a size and for a seal a little larger or smaller, since making one is most of the work of a look.
  func ground(_ colour: Int, _ start: Pose, _ layout: Layout, out: Double = 1.3) -> Ground? {
    let g = plane(colour)
    let r = start.reach
    if !(layout.gap * r >= 2.2) { return nil }
    let gapPx = (outer - inner) / Double(layout.lines.count) * pow(1.1, (log(r) / log(1.1)).rounded())
    // Work at a size where the lines are about seven pixels apart.
    let by = gapPx < 9 ? 1 : Int((gapPx / 7).rounded(.up))
    let up = gapPx < 6 ? min(3, (13 / gapPx).rounded(.up) / 2) : gapPx < 9 ? 1 : 7 * Double(by) / gapPx
    let scale = up / Double(by)
    let reach = max(2, Int((gapPx * scale * 0.45).rounded()))
    let edge = { (out: Double) in
      (max(0, Int((start.x - r * out).rounded(.down))), max(0, Int((start.y - r * out).rounded(.down))),
       min(g.w, Int((start.x + r * out).rounded(.up))), min(g.h, Int((start.y + r * out).rounded(.up))))
    }
    let need = edge(out)
    if let same = lock.withLock({ kept[colour].first { $0.scale == scale && $0.reach == reach && $0.x0 <= need.0 && $0.y0 <= need.1 && $0.x1 >= need.2 && $0.y1 >= need.3 } }) { return same }
    // A little more than this one needs, so the next one near it fits inside.
    let (x0, y0, x1, y1) = edge(out * 1.09)
    if x1 - x0 < 16 * by || y1 - y0 < 16 * by { return nil }
    let small = g.part(x0, y0, x1 - x0, y1 - y0).shrunk(by: by).enlarged(by: up)
    // Lines stand out from what's a little wider than they are: a fine blur less a coarser one.
    let two = together(2) { $0 == 0 ? small.softened(1, times: 1) : small.softened(reach, times: 3) }
    let ridge = Plane(small.w, small.h)
    var power: Float = 0
    for y in 0..<ridge.h {
      var row: Float = 0
      for i in (y * ridge.w)..<((y + 1) * ridge.w) {
        let v = two[0].v[i] - two[1].v[i]
        ridge.v[i] = v
        row += v * v
      }
      power += row
    }
    let ground = Ground(ridge: ridge, scale: scale, x0: x0, y0: y0, x1: x1, y1: y1, reach: reach, strength: Double(power / Float(ridge.count)).squareRoot())
    lock.withLock { kept[colour].append(ground) }
    return ground
  }
}

/// How far the far side is made smaller across and down, how it's turned and how large it is.
private typealias Tip = SIMD4<Double>

private struct Start: Sendable {
  let m: Model
  let ground: Ground
  /// Whether this start takes the lines to be darker than what's under them.
  let dark: Bool
  let hub: Ellipse
  let at: Tip
  let score: Float
  /// How well the inner lines fit, in a measure that's the same for every way a weave is laid out.
  let quality: Double
}

/// Far sides to try: square on and nearly, then every way a hand might tip it.
private let near: [SIMD2<Double>] = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]
private let wide: [SIMD2<Double>] = (-2...2).flatMap { g in (-2...2).filter { g * g + $0 * $0 <= 5 }.map { SIMD2(Double(g), Double($0)) } }

/// Tries how a seal is turned and tipped coarsely against its inner lines, with the lines taken as light and as dark,
/// and returns the best few of each, best first.
private func begin(_ grounds: Grounds, _ colour: Int, _ start: Pose, _ m: Model, far: [SIMD2<Double>], dark: Bool? = nil, only: Bool = false) -> [Start] {
  let layout = m.layout
  let count = layout.lines.count
  let few = max(4, count >> 2)
  // `only` is for telling sizes and cuts apart, which the inner lines do: the ground needn't reach past them.
  guard let ground = grounds.ground(colour, start, layout, out: only ? (layout.lines[few - 1].base + layout.swing + 3 * layout.gap) * 1.1 : 1.3), ground.strength >= 0.4 else { return [] }
  let edge = Ellipse(x: start.x - Double(ground.x0), y: start.y - Double(ground.y0), a: start.a * hub, b: start.b * hub, d: start.d * hub, rough: 0)
  // A sixth of a cell at a time, as far as the lines take to repeat. Every other cell is plenty to tell a fit from none.
  let period = tau / Double(layout.cut.swing > 0 ? layout.cut.petals : layout.cells)
  let turns = Int((period / (tau / Double(layout.cells))).rounded()) * 6
  let full = Double(few * ((layout.cells + 1) / 2)) * Double(weights.reduce(0, +)) * ground.strength
  let best = together(far.count) { i -> (Start, Start) in
    var light = (score: -Float.infinity, at: Tip.zero)
    var under = light
    for t in 0..<turns {
      let at = Tip(far[i].x * 0.09, far[i].y * 0.09, Double(t) / Double(turns) * period, 1)
      let score = measure(m, ground.ridge, posed(edge, at.x, at.y, at.z, at.w), ground.scale, lines: few, every: 2)
      if score.light > light.score { light = (score.light, at) }
      if score.dark > under.score { under = (score.dark, at) }
    }
    let made = { (dark: Bool, s: (score: Float, at: Tip)) in Start(m: m, ground: ground, dark: dark, hub: edge, at: s.at, score: s.score, quality: Double(s.score) / full) }
    return (made(false, light), made(true, under))
  }
  var out: [Start] = []
  if dark != true { out += best.map(\.0).sorted { $0.score > $1.score }.prefix(3) }
  if dark != false { out += best.map(\.1).sorted { $0.score > $1.score }.prefix(3) }
  return out.filter { $0.score > 0 }.sorted { $0.quality > $1.quality }
}

/// Small steps along each of some numbers in turn, keeping what finds more line; then smaller ones.
@inline(__always)
private func climb(_ at: inout [Double], _ steps: [Double], rounds: Int, _ score: ([Double]) -> Float) {
  var steps = steps
  var top = score(at)
  for _ in 0..<rounds {
    var moved = false
    for i in at.indices where steps[i] != 0 {
      let was = at[i]
      for way in [1.0, -1.0] {
        at[i] = was + way * steps[i]
        let s = score(at)
        if s > top {
          top = s
          moved = true
          break
        }
        at[i] = was
      }
    }
    if !moved { for i in steps.indices { steps[i] *= 0.5 } }
  }
}

/// From a coarse start to the pose itself: finer, taking lines in from the middle outward, with the middle's edge
/// staying where it was seen; then everything at once, a little at a time.
private func follow(_ start: Start) -> Pose {
  let layout = start.m.layout
  let ridge = start.ground.lines(dark: start.dark)
  let count = layout.lines.count
  var at = [start.at.x, start.at.y, start.at.z, start.at.w]
  var lines = max(4, count >> 2)
  while true {
    let far = layout.lines[lines - 1].base
    let gap = layout.gap
    let all = lines == count
    climb(&at, [0.3 * gap / (far * far), 0.3 * gap / (far * far), 0.3 * gap / far, 0.2 * gap], rounds: all ? 10 : 4) {
      measure(start.m, ridge, posed(start.hub, $0[0], $0[1], $0[2], $0[3]), start.ground.scale, lines: lines, every: all ? 1 : 2).light
    }
    if all { break }
    lines = min(count, lines + (count > 14 ? 2 : 1))
  }
  return polish(start.m, start.ground, ridge, posed(start.hub, at[0], at[1], at[2], at[3]), step: 0.12, rounds: 10)
}

/// The pose a moment after one that was read: slides, turns, grows and tips the old pose to find the lines again,
/// inner ones first.
private func chase(_ m: Model, _ ground: Ground, _ ridge: Plane, _ from: Pose) -> Pose {
  let layout = m.layout
  let count = layout.lines.count
  let r = from.reach
  // Slid across and down, turned, grown, and its far side made smaller across and down.
  var at = [0.0, 0, 0, 1, 0, 0]
  let moved = { (v: [Double]) -> Pose in
    let t = from.turned(v[2])
    let g = t.g * v[3] + v[4]
    let h = t.h * v[3] + v[5]
    return Pose(t.a * v[3] + v[0] * g, t.b * v[3] + v[0] * h, t.x + v[0], t.c * v[3] + v[1] * g, t.d * v[3] + v[1] * h, t.y + v[1], g, h)
  }
  let first = max(4, count >> 2)
  var lines = first
  while true {
    let far = layout.lines[lines - 1].base
    let gap = layout.gap
    let all = lines == count
    climb(&at, [0.3 * gap * r, 0.3 * gap * r, 0.3 * gap / far, 0.2 * gap, 0.3 * gap / (far * far), 0.3 * gap / (far * far)], rounds: lines == first ? 8 : all ? 6 : 3) {
      measure(m, ridge, moved($0), ground.scale, lines: lines, every: all ? 1 : 2).light
    }
    if all { break }
    lines = min(count, lines + (count > 14 ? 2 : 1))
  }
  return polish(m, ground, ridge, moved(at), step: 0.12, rounds: 8)
}

/// The old pose slid to wherever, within a gap any way, most line is found: small steps stop short when the hand
/// moved half a gap or more.
private func slid(_ m: Model, _ ground: Ground, _ ridge: Plane, _ from: Pose) -> Pose {
  let step = m.layout.gap * from.reach * 0.25
  let rows = together(9) { i -> (Float, Pose) in
    var top = (-Float.infinity, from)
    for j in -4...4 {
      let pose = from.placed(dx: Double(i - 4) * step, dy: Double(j) * step)
      let score = measure(m, ridge, pose, ground.scale, lines: m.layout.lines.count, every: 2).light
      if score > top.0 { top = (score, pose) }
    }
    return top
  }
  return rows.max { $0.0 < $1.0 }!.1
}

private func polish(_ m: Model, _ ground: Ground, _ ridge: Plane, _ pose: Pose, step: Double, rounds: Int, every: Int = 1) -> Pose {
  let px = m.layout.gap * pose.reach * step
  let far = m.layout.gap * step * 0.5
  var at = (0..<8).map { pose[$0] }
  climb(&at, [px, px, px, px, px, px, far, far], rounds: rounds) {
    measure(m, ridge, Pose($0[0], $0[1], $0[2], $0[3], $0[4], $0[5], $0[6], $0[7]), ground.scale, lines: m.layout.lines.count, every: every).light
  }
  return Pose(at[0], at[1], at[2], at[3], at[4], at[5], at[6], at[7])
}

/// A bearing line that matches this well is a seal that's still there, whatever its other lines are doing.
private let stayed = 0.35

private struct Try: Sendable {
  var reading: Reading
  var score: Double
}

/// What a pose makes of the picture: which cell is first, whether it's a mirror's picture, and the bits.
private func finish(_ m: Model, _ ground: Ground, dark under: Bool, _ fit: Pose, colour: Int) -> Try {
  let layout = m.layout
  let ridge = ground.lines(dark: under)
  let cells = layout.cells
  var lean = [Float](repeating: 0, count: layout.lines.count * cells)
  func score(_ p: Pose) { lean.withUnsafeMutableBufferPointer { _ = measure(m, ridge, p, ground.scale, lines: layout.lines.count, lean: $0.baseAddress!) } }
  let known = bearing(cells).map(Float.init)
  func match(back: Bool) -> (shift: Int, value: Float, inverse: Bool) {
    let total = lean[..<cells].reduce(0) { $0 + abs($1) }
    var top: (shift: Int, value: Float) = (0, 0)
    for shift in 0..<cells {
      var v: Float = 0
      for k in 0..<cells { v += lean[back ? (shift - k + cells) % cells : (k + shift) % cells] * known[k] }
      // Dark lines read as light ones leaning the other way, every one of them: the sign of the match says which.
      if abs(v) > abs(top.value) { top = (shift, v) }
    }
    return (top.shift, total > 0 ? abs(top.value) / total : 0, top.value < 0)
  }
  score(fit)
  var found = match(back: false)
  let other = match(back: true)
  var mirrored = false
  var pose = fit.turned(Double(found.shift) / Double(cells) * tau)
  if other.value > found.value {
    // Seen in a mirror, its cells run the other way round. Laid out mirrored, they're where they should be again.
    found = other
    mirrored = true
    let turn = Double(other.shift + 1) / Double(cells) * tau + 2 * layout.lines[0].from
    pose = polish(m, ground, ridge, fit.flipped.turned(-turn), step: 0.06, rounds: 8)
  }
  score(pose)
  if found.inverse { for i in lean.indices { lean[i] = -lean[i] } }
  var again: Float = 0
  var total: Float = 0
  for k in 0..<cells {
    again += lean[k] * known[k]
    total += abs(lean[k])
  }
  // Even out how strongly each picture speaks, so several can be added.
  let rest = lean[cells...]
  var typical = rest.reduce(0) { $0 + abs($1) } / Float(rest.count)
  if typical == 0 { typical = 1 }
  let soft = rest.map { $0 / typical }
  let good = total > 0 ? Double(max(0, again / total)) : 0
  let got = good > 0.35 ? readFrame(layout, soft) : nil
  let reading = Reading(
    profile: layout.profile, cut: layout.cut, pose: ground.back(pose), mirrored: mirrored, dark: found.inverse != under, colour: colour,
    match: good, soft: soft, frame: got?.frame, fixed: got?.fixed)
  return Try(reading: reading, score: good + (got == nil ? 0 : 1))
}

/// Looks for a weave in a picture. Returns what it made of the best place it found, with a `frame` if it could read
/// one, or nothing if no place looked like a weave at all.
public func readWeave(_ picture: Picture, _ options: ReadOptions = ReadOptions()) -> Reading? {
  let grounds = Grounds(picture)
  let started = ContinuousClock.now
  var best: Try?
  func take(_ t: Try) -> Bool {
    if best == nil || t.score > best!.score { best = t }
    return t.reading.frame != nil
  }
  // Where it was a moment ago, it most likely still is.
  if let last = options.last {
    let m = Model.of(last.profile, last.cut)
    if let ground = grounds.ground(last.colour, last.pose, m.layout) {
      let ridge = ground.lines(dark: last.dark)
      let pose = ground.cut(last.mirrored ? last.pose.flipped : last.pose)
      let done = { (p: Pose) in finish(m, ground, dark: last.dark, p, colour: last.colour) }
      // Close by first, steering by every other cell; then slid about; then chased from the inner lines out.
      if take(done(polish(m, ground, ridge, pose, step: 0.25, rounds: 6, every: 2))) { return best!.reading }
      if take(done(polish(m, ground, ridge, slid(m, ground, ridge, pose), step: 0.12, rounds: 8))) { return best!.reading }
      // Still there and not readable: a moving seal between two weaves, most likely. The next picture is the cure.
      if options.stay && best!.reading.match > stayed { return best!.reading }
      if take(done(chase(m, ground, ridge, pose))) { return best!.reading }
      if options.stay && best!.reading.match > stayed { return best!.reading }
    }
  }
  var tries = 0
  let models = options.profiles.flatMap { p in options.cuts.map { Model.of(p, $0) } }
  for guess in guesses(picture, near: options.near) {
    // The middle's edge is looked for in all colours together first, then in the one the lines show best in.
    var middles = hubs(grounds.plane(0), guess)
    if middles.isEmpty && guess.colour > 0 { middles = hubs(grounds.plane(guess.colour), guess) }
    for middle in middles {
      // Which size it is, which way it's laid out, and light or dark: the inner lines say well enough to try the
      // likeliest first.
      let likely = models.flatMap { begin(grounds, guess.colour, middle, $0, far: near, only: true) }.sorted { $0.quality > $1.quality }
      var seen: [Start] = []
      for one in likely where !seen.contains(where: { $0.m === one.m && $0.dark == one.dark }) {
        if seen.count == 3 { break }
        seen.append(one)
        // The best two are followed side by side. In the order they'd be tried one after the other, the first counts.
        let two = Array(begin(grounds, guess.colour, middle, one.m, far: wide, dark: one.dark).prefix(2))
        if two.isEmpty { continue }
        for t in together(two.count, { finish(two[$0].m, two[$0].ground, dark: two[$0].dark, follow(two[$0]), colour: guess.colour) }) {
          if take(t) { return best!.reading }
          tries += 1
        }
        if tries >= options.tries { return best?.reading }
        if let within = options.within, started.duration(to: .now) > .seconds(within) { return best?.reading }
      }
    }
  }
  return best?.reading
}

/// Where the middle's edge is in a picture, for drawing over what was found.
public func hubPoints(_ pose: Pose, steps: Int = 48) -> [SIMD2<Double>] {
  (0..<steps).map { k in
    let t = Double(k) / Double(steps) * tau
    return pose.at(hub * sin(t), -hub * cos(t))
  }
}
