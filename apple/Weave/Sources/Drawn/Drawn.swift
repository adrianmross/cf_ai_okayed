import Dispatch
import Foundation
import Weave

// Draws a seal as a camera would see it: tipped, out of focus, grainy. A smaller cousin of
// packages/weave/test/camera.ts, for tests that need many pictures and can't wait for Node.

public struct Look: Sendable {
  public var ground, fill, hub, ink: SIMD3<Float>
  public var width = 1.1
  /// White lines on an indigo seal, and pale blue on near black.
  public static let seal = Look(ground: [244, 245, 248], fill: [96, 98, 226], hub: [58, 60, 190], ink: [255, 255, 255])
  public static let night = Look(ground: [12, 14, 22], fill: [24, 30, 52], hub: [40, 52, 96], ink: [150, 180, 255])
  /// Dark lines on paper.
  public static let paper = Look(ground: [250, 249, 245], fill: [250, 249, 245], hub: [120, 124, 140], ink: [20, 24, 40])
}

public struct Shot: Sendable {
  public var width = 640
  public var height = 480
  public var x = 320.0
  public var y = 240.0
  /// How many pixels out the seal reaches.
  public var r = 150.0
  public var turn = 0.0
  public var tilt = 0.0
  public var toward = 0.0
  public var mirror = false
  public var blur = 0.8
  public var noise: Float = 3
  public var seed: UInt64 = 1
  public init() {}

  func at(_ u: Double, _ v: Double) -> SIMD2<Double> {
    let mu = mirror ? -u : u
    let px = (mu * cos(turn) - v * sin(turn)) * r
    let py = (mu * sin(turn) + v * cos(turn)) * r
    let along = px * cos(toward) + py * sin(toward)
    let across = -px * sin(toward) + py * cos(toward)
    let focal = 1.2 * Double(height)
    let near = along * cos(tilt)
    let z = (focal + along * sin(tilt)) / focal
    return SIMD2(x + (near * cos(toward) - across * sin(toward)) / z, y + (near * sin(toward) + across * cos(toward)) / z)
  }
}

private struct Raw: @unchecked Sendable {
  let p: UnsafeMutablePointer<Float>
}

/// How much of each pixel some strokes cover, `half` pixels either side of their middles.
private func stroked(_ runs: [[SIMD2<Double>]], half: Double, _ w: Int, _ h: Int) -> [Float] {
  var out = [Float](repeating: 0, count: w * h)
  out.withUnsafeMutableBufferPointer { buffer in
    let raw = Raw(p: buffer.baseAddress!)
    // By bands of rows, so two never write one pixel.
    DispatchQueue.concurrentPerform(iterations: 8) { band in
      let rows = (h * band / 8)..<(h * (band + 1) / 8)
      for run in runs {
        for (a, b) in zip(run, run.dropFirst()) {
          let y0 = max(rows.lowerBound, Int(min(a.y, b.y) - half - 1)), y1 = min(rows.upperBound - 1, Int(max(a.y, b.y) + half + 1))
          let x0 = max(0, Int(min(a.x, b.x) - half - 1)), x1 = min(w - 1, Int(max(a.x, b.x) + half + 1))
          if y0 > y1 || x0 > x1 { continue }
          let d = b - a
          let len = (d * d).sum()
          if len == 0 { continue }
          for y in y0...y1 {
            for x in x0...x1 {
              let p = SIMD2(Double(x) + 0.5, Double(y) + 0.5) - a
              let t = min(1, max(0, (p * d).sum() / len))
              let off = p - t * d
              let cover = Float(min(1, max(0, half + 0.5 - (off * off).sum().squareRoot())))
              if cover > raw.p[y * w + x] { raw.p[y * w + x] = cover }
            }
          }
        }
      }
    }
  }
  return out
}

/// How much of each pixel a disc on the seal covers, near enough: its edge is found along each ray from its middle.
private func disc(_ out: Double, _ shot: Shot) -> [Float] {
  let n = 720
  let mid = shot.at(0, 0)
  var edge = [Double](repeating: 0, count: n)
  for k in 0..<(n * 4) {
    let t = Double(k) / Double(n * 4) * 2 * .pi
    let p = shot.at(out * cos(t), out * sin(t)) - mid
    let angle = (atan2(p.y, p.x) / (2 * .pi) + 1).truncatingRemainder(dividingBy: 1)
    edge[Int(angle * Double(n)) % n] = (p * p).sum().squareRoot()
  }
  var cover = [Float](repeating: 0, count: shot.width * shot.height)
  for y in 0..<shot.height {
    for x in 0..<shot.width {
      let p = SIMD2(Double(x) + 0.5, Double(y) + 0.5) - mid
      let angle = (atan2(p.y, p.x) / (2 * .pi) + 1).truncatingRemainder(dividingBy: 1)
      cover[y * shot.width + x] = Float(min(1, max(0, edge[Int(angle * Double(n)) % n] - (p * p).sum().squareRoot() + 0.5)))
    }
  }
  return cover
}

private func blurred(_ a: [Float], _ w: Int, _ h: Int, _ sigma: Double) -> [Float] {
  if sigma <= 0 { return a }
  let reach = Int((sigma * 3).rounded(.up))
  var kernel = (-reach...reach).map { Float(exp(-Double($0 * $0) / (2 * sigma * sigma))) }
  let all = kernel.reduce(0, +)
  kernel = kernel.map { $0 / all }
  var mid = a
  var out = a
  for y in 0..<h {
    for x in 0..<w {
      var v: Float = 0
      for k in -reach...reach { v += a[y * w + min(w - 1, max(0, x + k))] * kernel[k + reach] }
      mid[y * w + x] = v
    }
  }
  for y in 0..<h {
    for x in 0..<w {
      var v: Float = 0
      for k in -reach...reach { v += mid[min(h - 1, max(0, y + k)) * w + x] * kernel[k + reach] }
      out[y * w + x] = v
    }
  }
  return out
}

/// Repeatable numbers (splitmix64).
public struct Numbers: RandomNumberGenerator, Sendable {
  private var s: UInt64
  public init(_ seed: UInt64) { s = seed }
  public mutating func next() -> UInt64 {
    s &+= 0x9e37_79b9_7f4a_7c15
    var z = s
    z = (z ^ (z >> 30)) &* 0xbf58_476d_1ce4_e5b9
    z = (z ^ (z >> 27)) &* 0x94d0_49bb_1331_11eb
    return z ^ (z >> 31)
  }
}

public func photograph(_ layout: Layout, _ signs: [[Float]], _ look: Look = .seal, _ shot: Shot = Shot()) -> Picture {
  let (w, h) = (shot.width, shot.height)
  let lines = stroked(layout.paths(signs).map { $0.map { shot.at($0.x, $0.y) } }, half: min(look.width, layout.ink) * shot.r / 200, w, h)
  let body = disc(1, shot)
  let middle = disc(hub, shot)
  let planes = (0..<3).map { c in
    blurred((0..<(w * h)).map { i in
      var v = look.ground[c]
      v += (look.fill[c] - v) * body[i]
      v += (look.hub[c] - v) * middle[i]
      return v + (look.ink[c] - v) * lines[i]
    }, w, h, shot.blur)
  }
  var random = Numbers(shot.seed)
  var data = [UInt8](repeating: 255, count: w * h * 4)
  for i in 0..<(w * h) {
    // Close to a bell curve: three even draws added up.
    let grain = shot.noise * (Float.random(in: -1...1, using: &random) + Float.random(in: -1...1, using: &random) + Float.random(in: -1...1, using: &random))
    for c in 0..<3 { data[i * 4 + c] = UInt8(min(255, max(0, planes[c][i] + grain))) }
  }
  return Picture(width: w, height: h, data: data)
}

/// Part of a picture, made smaller: what the app cuts from a camera's picture when a scanner asks for a view.
public func viewed(_ p: Picture, _ view: View) -> Picture {
  let w = max(1, Int((Double(view.w) / view.by).rounded()))
  let h = max(1, Int((Double(view.h) / view.by).rounded()))
  var data = [UInt8](repeating: 255, count: w * h * 4)
  let (sx, sy) = (Double(view.w) / Double(w), Double(view.h) / Double(h))
  for y in 0..<h {
    let y0 = view.y + Int(Double(y) * sy)
    let y1 = min(p.height, max(y0 + 1, view.y + Int(Double(y + 1) * sy)))
    for x in 0..<w {
      let x0 = view.x + Int(Double(x) * sx)
      let x1 = min(p.width, max(x0 + 1, view.x + Int(Double(x + 1) * sx)))
      var sum = SIMD3<Int>.zero
      for j in y0..<y1 { for i in x0..<x1 { let at = (j * p.width + i) * 4; sum &+= SIMD3(Int(p.data[at]), Int(p.data[at + 1]), Int(p.data[at + 2])) } }
      let n = max(1, (y1 - y0) * (x1 - x0))
      for c in 0..<3 { data[(y * w + x) * 4 + c] = UInt8(sum[c] / n) }
    }
  }
  return Picture(width: w, height: h, data: data)
}
