import Dispatch
import Foundation

/// Red, green, blue and alpha for each pixel, row by row.
public struct Picture: Sendable {
  public let width: Int
  public let height: Int
  public let data: [UInt8]

  public init(width: Int, height: Int, data: [UInt8]) {
    precondition(data.count == width * height * 4)
    self.width = width
    self.height = height
    self.data = data
  }
}

/// Numbers in rows. A class over plain memory, since the reader makes many large ones and fills them on several cores:
/// each is written by whoever makes it and only read after that.
final class Plane: @unchecked Sendable {
  let v: UnsafeMutablePointer<Float>
  let w: Int
  let h: Int
  var count: Int { w * h }

  init(_ w: Int, _ h: Int) {
    self.w = w
    self.h = h
    v = .allocate(capacity: max(1, w * h))
  }

  deinit { v.deallocate() }

  /// The value between pixels. Off the picture is 0.
  @inline(__always) func sample(_ x: Float, _ y: Float) -> Float {
    let fx = x - 0.5
    let fy = y - 0.5
    // Written so that a coordinate that isn't a number is off the picture too.
    guard fx >= 0, fy >= 0, fx < Float(w - 1), fy < Float(h - 1) else { return 0 }
    let x0 = Int(fx)
    let y0 = Int(fy)
    let tx = fx - Float(x0)
    let ty = fy - Float(y0)
    let p = v + (y0 * w + x0)
    let top = p[0] + (p[1] - p[0]) * tx
    let low = p[w] + (p[w + 1] - p[w]) * tx
    return top + (low - top) * ty
  }

  /// A picture's brightness: all its colours together (0), or its red, green or blue alone (1 to 3).
  static func of(_ p: Picture, _ colour: Int) -> Plane {
    let out = Plane(p.width, p.height)
    p.data.withUnsafeBufferPointer { d in
      nonisolated(unsafe) let d = d.baseAddress!
      bands(p.height) { rows in
        for i in (rows.lowerBound * p.width)..<(rows.upperBound * p.width) {
          out.v[i] = colour > 0 ? Float(d[i * 4 + colour - 1]) : 0.299 * Float(d[i * 4]) + 0.587 * Float(d[i * 4 + 1]) + 0.114 * Float(d[i * 4 + 2])
        }
      }
    }
    return out
  }

  /// The same four, each pixel the average of `by` by `by` of the picture's.
  static func small(_ p: Picture, by: Int) -> [Plane] {
    let w = p.width / by
    let h = p.height / by
    let out = (0..<4).map { _ in Plane(w, h) }
    let each = 1 / Float(by * by)
    p.data.withUnsafeBufferPointer { d in
      nonisolated(unsafe) let d = d.baseAddress!
      bands(h) { rows in
        for y in rows {
          for x in 0..<w {
            var r = 0, g = 0, b = 0
            for j in 0..<by {
              var at = d + ((y * by + j) * p.width + x * by) * 4
              for _ in 0..<by {
                r += Int(at[0])
                g += Int(at[1])
                b += Int(at[2])
                at += 4
              }
            }
            let k = y * w + x
            let (fr, fg, fb) = (Float(r) * each, Float(g) * each, Float(b) * each)
            out[0].v[k] = 0.299 * fr + 0.587 * fg + 0.114 * fb
            out[1].v[k] = fr
            out[2].v[k] = fg
            out[3].v[k] = fb
          }
        }
      }
    }
    return out
  }

  /// Smaller by a whole number, each pixel the average of those it covers.
  func shrunk(by: Int) -> Plane {
    if by <= 1 { return self }
    let out = Plane(w / by, h / by)
    let each = 1 / Float(by * by)
    for y in 0..<out.h {
      for x in 0..<out.w {
        var s: Float = 0
        for j in 0..<by {
          let row = v + ((y * by + j) * w + x * by)
          for i in 0..<by { s += row[i] }
        }
        out.v[y * out.w + x] = s * each
      }
    }
    return out
  }

  func part(_ x0: Int, _ y0: Int, _ w: Int, _ h: Int) -> Plane {
    let out = Plane(w, h)
    for y in 0..<h { (out.v + y * w).update(from: v + ((y0 + y) * self.w + x0), count: w) }
    return out
  }

  /// Larger by `up`, which needn't be whole, along a curve through the four old pixels nearest each new one.
  func enlarged(by up: Double) -> Plane {
    if up == 1 { return self }
    func taps(_ n: Int, _ to: Int) -> (at: [Int], share: [Float]) {
      var at = [Int](repeating: 0, count: to * 4)
      var share = [Float](repeating: 0, count: to * 4)
      for j in 0..<to {
        let x = (Double(j) + 0.5) / up - 0.5
        let i = x.rounded(.down)
        let t = Float(x - i)
        share[j * 4] = (((2 - t) * t - 1) * t) / 2
        share[j * 4 + 1] = ((3 * t - 5) * t * t) / 2 + 1
        share[j * 4 + 2] = (((4 - 3 * t) * t + 1) * t) / 2
        share[j * 4 + 3] = ((t - 1) * t * t) / 2
        for k in 0..<4 { at[j * 4 + k] = max(0, min(n - 1, Int(i) - 1 + k)) }
      }
      return (at, share)
    }
    let nw = Int((Double(w) * up).rounded())
    let nh = Int((Double(h) * up).rounded())
    let wide = Plane(nw, h)
    let out = Plane(nw, nh)
    let across = taps(w, nw)
    let down = taps(h, nh)
    across.at.withUnsafeBufferPointer { at in
      across.share.withUnsafeBufferPointer { s in
        for y in 0..<h {
          let row = v + y * w
          let to = wide.v + y * nw
          for x in 0..<nw {
            let k = x * 4
            to[x] = s[k] * row[at[k]] + s[k + 1] * row[at[k + 1]] + s[k + 2] * row[at[k + 2]] + s[k + 3] * row[at[k + 3]]
          }
        }
      }
    }
    for y in 0..<nh {
      let k = y * 4
      let (r0, r1, r2, r3) = (wide.v + down.at[k] * nw, wide.v + down.at[k + 1] * nw, wide.v + down.at[k + 2] * nw, wide.v + down.at[k + 3] * nw)
      let (s0, s1, s2, s3) = (down.share[k], down.share[k + 1], down.share[k + 2], down.share[k + 3])
      let to = out.v + y * nw
      for x in 0..<nw { to[x] = s0 * r0[x] + s1 * r1[x] + s2 * r2[x] + s3 * r3[x] }
    }
    return out
  }

  /// A box blur, `times` over: near enough a Gaussian. A sum is kept and moved along, a row at a time both ways.
  func softened(_ reach: Int, times: Int = 3) -> Plane {
    if reach < 1 { return self }
    let mid = Plane(w, h)
    var from = self
    let col = UnsafeMutablePointer<Float>.allocate(capacity: max(1, w))
    defer { col.deallocate() }
    // How many pixels each sum along a row is over, undone.
    let share = (0..<w).map { 1 / Float(min(w, $0 + reach + 1) - max(0, $0 - reach)) }
    for _ in 0..<times {
      share.withUnsafeBufferPointer { share in
        // Four rows at once: each sum waits on the one before it, and four can wait side by side.
        var y = 0
        while y + 4 <= h {
          let r = (from.v + y * w, from.v + (y + 1) * w, from.v + (y + 2) * w, from.v + (y + 3) * w)
          let t = (mid.v + y * w, mid.v + (y + 1) * w, mid.v + (y + 2) * w, mid.v + (y + 3) * w)
          var sum = SIMD4<Float>.zero
          for i in 0..<min(w, reach + 1) { sum += SIMD4(r.0[i], r.1[i], r.2[i], r.3[i]) }
          for x in 0..<w {
            let m = sum * share[x]
            t.0[x] = m[0]
            t.1[x] = m[1]
            t.2[x] = m[2]
            t.3[x] = m[3]
            let a = x + 1 + reach
            let b = x - reach
            if a < w { sum += SIMD4(r.0[a], r.1[a], r.2[a], r.3[a]) }
            if b >= 0 { sum -= SIMD4(r.0[b], r.1[b], r.2[b], r.3[b]) }
          }
          y += 4
        }
        while y < h {
          let r = from.v + y * w
          var sum: Float = 0
          for i in 0..<min(w, reach + 1) { sum += r[i] }
          for x in 0..<w {
            mid.v[y * w + x] = sum * share[x]
            if x + 1 + reach < w { sum += r[x + 1 + reach] }
            if x - reach >= 0 { sum -= r[x - reach] }
          }
          y += 1
        }
      }
      let to = Plane(w, h)
      col.update(repeating: 0, count: w)
      for i in 0..<min(h, reach + 1) { for x in 0..<w { col[x] += mid.v[i * w + x] } }
      for y in 0..<h {
        let each = 1 / Float(min(h, y + reach + 1) - max(0, y - reach))
        let row = to.v + y * w
        for x in 0..<w { row[x] = col[x] * each }
        if y + 1 + reach < h {
          let add = mid.v + (y + 1 + reach) * w
          for x in 0..<w { col[x] += add[x] }
        }
        if y - reach >= 0 {
          let drop = mid.v + (y - reach) * w
          for x in 0..<w { col[x] -= drop[x] }
        }
      }
      from = to
    }
    return from
  }
}

/// Rows shared out between the cores.
func bands(_ rows: Int, _ work: @Sendable (Range<Int>) -> Void) {
  let n = min(4, max(1, rows / 64))
  if n == 1 { return work(0..<rows) }
  DispatchQueue.concurrentPerform(iterations: n) { i in work((rows * i / n)..<(rows * (i + 1) / n)) }
}

/// What `work` makes of each of `count` things, made on several cores and given back in order.
func together<T: Sendable>(_ count: Int, _ work: @Sendable (Int) -> T) -> [T] {
  if count == 1 { return [work(0)] }
  var out = [T?](repeating: nil, count: count)
  out.withUnsafeMutableBufferPointer { p in
    nonisolated(unsafe) let p = p
    DispatchQueue.concurrentPerform(iterations: count) { i in p[i] = work(i) }
  }
  return out.map { $0! }
}
