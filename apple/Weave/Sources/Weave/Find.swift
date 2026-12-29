import Foundation

// Where in a picture a seal might be: a ring of fine detail, and in it the edge of a plain circle. The first half of
// packages/weave/src/read.ts.

struct Guess: Sendable {
  var x, y: Double
  /// A matrix that takes the seal's unit circle to the picture, up to a turn. It's the same either way across.
  var a, b, d: Double
  var weight: Double
  /// Which of the picture's colours its lines show best in: 0 for all together.
  var colour: Int
  var size: Double { abs(a * d - b * b).squareRoot() }
}

/// Places that are busy with fine detail in the shape of a ring.
func guesses(_ p: Picture, near: Near?) -> [Guess] {
  let by = max(1, Int((Double(max(p.width, p.height)) / 240).rounded()))
  let all = Plane.small(p, by: by)
  let (w, h) = (all[0].w, all[0].h)
  if w < 8 || h < 8 { return [] }
  let reach = max(2, Int((Double(min(w, h)) / 60).rounded()))
  // How busy, in each colour: the difference from a slightly softer picture, squared and spread.
  let busy = together(4) { c -> Plane in
    let smooth = all[c].softened(2, times: 2)
    let fine = Plane(w, h)
    for i in 0..<fine.count {
      let v = all[c].v[i] - smooth.v[i]
      fine.v[i] = v * v
    }
    return fine.softened(reach, times: 2)
  }
  let count = w * h
  var spread = (0..<count).map { max(busy[0].v[$0], busy[1].v[$0], busy[2].v[$0], busy[3].v[$0]) }
  var top = spread.max() ?? 0
  // A flickering screen, its grid of pixels and heavy grain are busy all over: only what stands clear of them counts.
  let order = spread.sorted()
  let quarter = order[count >> 2]
  let floor = quarter + 6 * (quarter - order[count >> 3])
  let plain = floor > top * 0.01 ? spread : nil
  if plain != nil {
    top -= floor
    for i in 0..<count { spread[i] = max(0, spread[i] - floor) }
  }
  var out: [Guess] = []
  var stack: [Int] = []

  // Print beside a seal can be far busier than the seal, so the bar is lowered step by step.
  func look() {
    for share: Float in [0.3, 0.15, 0.07, 0.03] {
      let bar = top * share
      var seen = [Bool](repeating: false, count: count)
      for start in 0..<count {
        if seen[start] || spread[start] < bar { continue }
        // One patch of busy pixels, and its middle and spread.
        var n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0
        stack.append(start)
        seen[start] = true
        while let i = stack.popLast() {
          let (y, x) = i.quotientAndRemainder(dividingBy: w)
          n += 1
          sx += x
          sy += y
          sxx += x * x
          syy += y * y
          sxy += x * y
          if x > 0, !seen[i - 1], spread[i - 1] >= bar { seen[i - 1] = true; stack.append(i - 1) }
          if x < w - 1, !seen[i + 1], spread[i + 1] >= bar { seen[i + 1] = true; stack.append(i + 1) }
          if y > 0, !seen[i - w], spread[i - w] >= bar { seen[i - w] = true; stack.append(i - w) }
          if y < h - 1, !seen[i + w], spread[i + w] >= bar { seen[i + w] = true; stack.append(i + w) }
        }
        if n < 60 { continue }
        let mx = Double(sx) / Double(n)
        let my = Double(sy) / Double(n)
        let vxx = Double(sxx) / Double(n) - mx * mx
        let vyy = Double(syy) / Double(n) - my * my
        let vxy = Double(sxy) / Double(n) - mx * my
        // A band from 0.44 to 0.935 out has this much spread each way when it's 1 out: (a^2 + b^2) / 4.
        let unit = (0.44 * 0.44 + 0.935 * 0.935) / 4
        let scale = Double(by)
        let det = max(1e-9, vxx * vyy - vxy * vxy).squareRoot()
        let k = (vxx + vyy + 2 * det).squareRoot() * unit.squareRoot()
        let a = (vxx + det) / k * scale
        let b = vxy / k * scale
        let d = (vyy + det) / k * scale
        // A ring covers this much of the disc it spans; a streak or a scatter doesn't.
        let ring = Double.pi * (a * d - b * b) * (0.96 * 0.96 - 0.41 * 0.41)
        let fit = Double(n) * scale * scale / ring
        if !(fit >= 0.55 && fit <= 1.6) { continue }
        let x = (mx + 0.5) * scale
        let y = (my + 0.5) * scale
        let r = (a * d - b * b).squareRoot()
        let close = near.map { exp(-((x - $0.x) * (x - $0.x) + (y - $0.y) * (y - $0.y)) / (2 * ($0.r * 0.5) * ($0.r * 0.5))) } ?? 1
        if out.contains(where: { hypot($0.x - x, $0.y - y) < r * 0.1 && abs($0.size / r - 1) < 0.08 }) { continue }
        // Which colour its lines show best in, going by the band they're in.
        var each = [Float](repeating: 0, count: 4)
        let inv = scale * scale / (a * d - b * b)
        let far = (max(a, d) / scale * 0.75).rounded(.up)
        for j in max(0, Int(my - far))...max(0, min(h - 1, Int(my + far))) {
          for i in max(0, Int(mx - far))...max(0, min(w - 1, Int(mx + far))) {
            let dx = Double(i) - mx
            let dy = Double(j) - my
            let at = hypot((d * dx - b * dy) / scale * inv, (a * dy - b * dx) / scale * inv)
            if at > 0.42 && at < 0.66 { for c in 0..<4 { each[c] += busy[c].v[j * w + i] } }
          }
        }
        var colour = 0
        for c in 1..<4 where each[c] > each[colour] * (colour > 0 ? 1 : 1.6) { colour = c }
        out.append(Guess(x: x, y: y, a: a, b: b, d: d, weight: Double(n) * close * (1 - abs(log(fit))), colour: colour))
      }
    }
  }
  look()
  // Nothing stood clear of the floor: as it was, then, in case the floor was the seal's own.
  if let plain, out.isEmpty {
    spread = plain
    top += floor
    look()
  }
  if let near { out.append(Guess(x: near.x, y: near.y, a: near.r, b: 0, d: near.r, weight: 0, colour: 0)) }
  return Array(out.sorted { $0.weight > $1.weight }.prefix(6))
}

// ---------- the middle's edge ----------

struct Ellipse: Sendable {
  var x, y, a, b, d, rough: Double
}

/// The middle of a seal is a plain circle, and in a picture an ellipse, which says where the seal is, how large and
/// how tipped, to within a pixel. Follows edges round the guess's middle and fits an ellipse to each.
func hubs(_ g: Plane, _ about: Guess) -> [Pose] {
  var guess = about
  let r = guess.size
  let x0 = max(0, Int((guess.x - r * 1.2).rounded(.down)))
  let y0 = max(0, Int((guess.y - r * 1.2).rounded(.down)))
  let x1 = min(g.w, Int((guess.x + r * 1.2).rounded(.up)))
  let y1 = min(g.h, Int((guess.y + r * 1.2).rounded(.up)))
  if x1 - x0 < 16 || y1 - y0 < 16 { return [] }
  // A small seal is made larger first: its middle's edge and its first line are a pixel or two apart.
  let up = r < 140 ? min(3, (320 / r).rounded(.up) / 2) : 1
  let by = max(1, Int(r / 180))
  let piece = g.part(x0, y0, x1 - x0, y1 - y0)
  let small = (up > 1 ? piece.enlarged(by: up) : piece.shrunk(by: by)).softened(1, times: 2)
  let (w, h) = (small.w, small.h)
  guess.x = (guess.x - Double(x0)) * up
  guess.y = (guess.y - Double(y0)) * up
  guess.a *= up
  guess.b *= up
  guess.d *= up
  let edge = Plane(w, h)
  edge.v.update(repeating: 0, count: w * h)
  let much = Float(up)
  for y in 1..<(h - 1) {
    for x in 1..<(w - 1) {
      let i = y * w + x
      let dx = small.v[i + 1] - small.v[i - 1]
      let dy = small.v[i + w] - small.v[i - w]
      edge.v[i] = (dx * dx + dy * dy).squareRoot() * much
    }
  }
  // Roughly first, from a middle that may be well off, both led by an edge's heading and plainly.
  let from = guess
  let rough = together(2) { i in
    i == 0 ? rings(edge, by, from, 0.1, 0.62, near: 0.014, share: 0.45, steer: true) : rings(edge, by, from, 0.2, 0.62, near: 0.02, share: 0.45, steer: false)
  }.flatMap { $0 }.sorted { $0.rough < $1.rough }
  var centres: [Guess] = []
  for e in rough {
    if centres.contains(where: { hypot($0.x - e.x, $0.y - e.y) < r * up * 0.012 }) { continue }
    // The same middle and tip, at the guess's size.
    let grow = r * up / (e.a * e.d - e.b * e.b).squareRoot()
    centres.append(Guess(x: e.x, y: e.y, a: e.a * grow, b: e.b * grow, d: e.d * grow, weight: 0, colour: guess.colour))
  }
  // Then again from the middles that found, closely.
  let near = Array(centres.prefix(4))
  var out: [Pose] = []
  if near.isEmpty { return [] }
  for seen in together(near.count, { rings(edge, by, near[$0], 0.2, 0.62, near: 0.006, share: 0.7, steer: false) }).flatMap({ $0 }) {
    if seen.rough > 0.012 { continue }
    let e = Ellipse(x: seen.x / up + Double(x0), y: seen.y / up + Double(y0), a: seen.a / up, b: seen.b / up, d: seen.d / up, rough: seen.rough)
    let size = (e.a * e.d - e.b * e.b).squareRoot()
    if out.contains(where: { hypot($0.x - e.x, $0.y - e.y) < size * 0.02 && abs($0.reach * hub - size) < size * 0.012 }) { continue }
    // The ellipse is the circle 0.4 out; the whole seal is that much larger.
    out.append(Pose(e.a / hub, e.b / hub, e.x, e.b / hub, e.d / hub, e.y, 0, 0))
  }
  // The middle's edge is inside everything else that goes round.
  out.sort { $0.reach < $1.reach }
  // A middle drawn as a ring has two edges, one each side of the line: the line's own middle goes in ahead of the pair.
  var found: [Pose] = []
  var paired = Set<Int>()
  for i in out.indices where !paired.contains(i) {
    let p = out[i]
    let q = out.indices.first { j in
      j > i && !paired.contains(j) && (out[j].reach - p.reach) * hub <= max(5.3 * Double(by), 0.026 * p.reach)
        && hypot(out[j].x - p.x, out[j].y - p.y) <= max(0.6 * Double(by), p.reach * hub * 0.008)
    }
    if let q {
      paired.insert(q)
      var mid = p
      for k in 0..<8 { mid[k] = (p[k] + out[q][k]) / 2 }
      found += [mid, p, out[q]]
    } else {
      found.append(p)
    }
  }
  return Array(found.prefix(5))
}

private struct Peak {
  var at: Double
  var x, y: Double
  var strength: Float
}

/// Edges that go all the way round a guess's middle, each as the ellipse nearest it.
private func rings(_ edge: Plane, _ by: Int, _ guess: Guess, _ from: Double, _ to: Double, near: Double, share: Double, steer: Bool) -> [Ellipse] {
  let r = guess.size
  let rays = 120
  let scale = Double(by)
  let step = 0.5 / (r / scale)
  let count = Int(((to - from) / step).rounded(.up))
  if count < 3 || count > 100_000 { return [] }
  // Every edge each ray crosses, as how far out, with the guess's seal 1 out.
  var peaks: [[Peak]] = []
  var strongest: Float = 0
  var profile = [Float](repeating: 0, count: count)
  for i in 0..<rays {
    let t = Double(i) / Double(rays) * tau
    let dx = (guess.a * sin(t) - guess.b * cos(t)) / scale
    let dy = (guess.b * sin(t) - guess.d * cos(t)) / scale
    for k in 0..<count {
      let out = from + Double(k) * step
      profile[k] = edge.sample(Float(guess.x / scale + dx * out), Float(guess.y / scale + dy * out))
    }
    var found: [Peak] = []
    for k in 1..<(count - 1) {
      let v = profile[k]
      if v <= profile[k - 1] || v < profile[k + 1] { continue }
      // Between samples: the top of the curve through three of them.
      let bend = profile[k - 1] - 2 * v + profile[k + 1]
      let at = from + (Double(k) + (bend != 0 ? Double(0.5 * (profile[k - 1] - profile[k + 1]) / bend) : 0)) * step
      found.append(Peak(at: at, x: guess.x + dx * at * scale, y: guess.y + dy * at * scale, strength: v))
      strongest = max(strongest, v)
    }
    peaks.append(found)
  }
  for i in 0..<rays { peaks[i].removeAll { $0.strength <= strongest * 0.04 || $0.strength <= 0.6 } }

  var out: [Ellipse] = []
  var used = Set<Int>()
  for begin in [0, rays >> 2, rays >> 1, (rays * 3) >> 2] {
    for (index, first) in peaks[begin].enumerated() {
      if used.contains(begin << 16 | index) { continue }
      var track = [first]
      var ids = [begin << 16 | index]
      var last = first.at
      var missed = 0
      // Seen from a middle that's off, a circle comes nearer and goes further steadily: it's looked for where it was
      // heading, and an edge is about as strong all the way round.
      var heading = 0.0
      var usual = first.strength
      for n in 1..<rays {
        let due = last + heading * Double(1 + missed)
        let ray = (begin + n) % rays
        var next: Int?
        var off = near * (1 + 0.5 * Double(missed))
        for (i, p) in peaks[ray].enumerated() where p.strength >= usual * 0.4 && p.strength <= usual * 2.5 && abs(p.at - due) < off {
          next = i
          off = abs(p.at - due)
        }
        guard let next else {
          missed += 1
          if missed > 8 { break }
          continue
        }
        let p = peaks[ray][next]
        // Believed a little at a time: grain moves an edge about from one ray to the next.
        if steer { heading += ((p.at - last) / Double(1 + missed) - heading) * 0.3 }
        missed = 0
        last = p.at
        usual += (p.strength - usual) * 0.2
        track.append(p)
        ids.append(ray << 16 | next)
      }
      if Double(track.count) < Double(rays) * share { continue }
      guard let fit = most(track, guess.x, guess.y, r, least: Double(rays) * share), fit.rough <= 0.03 else { continue }
      used.formUnion(ids)
      out.append(fit)
    }
  }
  return out
}

/// The ellipse through most of a track: fitted, and fitted again without the points that lie furthest off.
private func most(_ points: [Peak], _ x0: Double, _ y0: Double, _ size: Double, least: Double) -> Ellipse? {
  guard let fit = ellipse(points, x0, y0, size) else { return nil }
  let inv = 1 / (fit.a * fit.d - fit.b * fit.b)
  let off = points.map { p in
    let x = p.x - fit.x
    let y = p.y - fit.y
    return abs(hypot((fit.d * x - fit.b * y) * inv, (fit.a * y - fit.b * x) * inv) - 1)
  }
  let bar = max(0.003, off.sorted()[off.count >> 1] * 2.5)
  let kept = zip(points, off).filter { $0.1 <= bar }.map(\.0)
  if kept.count == points.count { return fit }
  return Double(kept.count) >= least ? ellipse(kept, x0, y0, size) : nil
}

/// The ellipse nearest some points, as its middle and the matrix that takes a unit circle to it, and how rough the fit.
private func ellipse(_ points: [Peak], _ x0: Double, _ y0: Double, _ size: Double) -> Ellipse? {
  // A x^2 + B xy + C y^2 + D x + E y = 1, in the guess's own measure so the sums stay small.
  var m = [[Double]](repeating: [Double](repeating: 0, count: 6), count: 5)
  for p in points {
    let x = (p.x - x0) / size
    let y = (p.y - y0) / size
    let row = [x * x, x * y, y * y, x, y, 1]
    for i in 0..<5 { for j in 0..<6 { m[i][j] += row[i] * row[j] } }
  }
  for i in 0..<5 {
    let top = (i..<5).max { abs(m[$0][i]) < abs(m[$1][i]) }!
    if abs(m[top][i]) < 1e-12 { return nil }
    m.swapAt(i, top)
    for k in (i + 1)..<max(i + 1, 5) {
      let f = m[k][i] / m[i][i]
      for j in i..<6 { m[k][j] -= f * m[i][j] }
    }
  }
  var v = [Double](repeating: 0, count: 5)
  for i in stride(from: 4, through: 0, by: -1) {
    v[i] = m[i][5]
    for j in (i + 1)..<max(i + 1, 5) { v[i] -= m[i][j] * v[j] }
    v[i] /= m[i][i]
  }
  let (A, B, C, D, E) = (v[0], v[1], v[2], v[3], v[4])
  let det = 4 * A * C - B * B
  if !(det > 0) || A <= 0 { return nil }
  let cx = (B * E - 2 * C * D) / det
  let cy = (B * D - 2 * A * E) / det
  // About its middle it reads A x^2 + B xy + C y^2 = k.
  let k = 1 + A * cx * cx + B * cx * cy + C * cy * cy
  if k <= 0 { return nil }
  let (a, b, d) = root(k * C / (det / 4), -k * B / 2 / (det / 4), k * A / (det / 4))
  // How far the points are from it, as a share of its size.
  let inv = 1 / (a * d - b * b)
  var rough = 0.0
  for p in points {
    let x = (p.x - x0) / size - cx
    let y = (p.y - y0) / size - cy
    let off = hypot((d * x - b * y) * inv, (a * y - b * x) * inv) - 1
    rough += off * off
  }
  return Ellipse(x: x0 + cx * size, y: y0 + cy * size, a: a * size, b: b * size, d: d * size, rough: (rough / Double(points.count)).squareRoot())
}

/// The matrix whose square is [xx xy; xy yy].
func root(_ xx: Double, _ xy: Double, _ yy: Double) -> (Double, Double, Double) {
  let r = max(0, xx * yy - xy * xy).squareRoot()
  let sum = (xx + yy + 2 * r).squareRoot()
  return ((xx + r) / sum, xy / sum, (yy + r) / sum)
}
