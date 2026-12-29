import Foundation

/// From the seal's own measure (1 out, y down) to a picture's pixels:
/// x = (a u + b v + x0) / (1 + g u + h v), y = (c u + d v + y0) / (1 + g u + h v).
public struct Pose: Equatable, Sendable {
  public var a, b, x, c, d, y, g, h: Double

  public init(_ a: Double, _ b: Double, _ x: Double, _ c: Double, _ d: Double, _ y: Double, _ g: Double, _ h: Double) {
    (self.a, self.b, self.x, self.c, self.d, self.y, self.g, self.h) = (a, b, x, c, d, y, g, h)
  }

  /// Where a point of the seal is in the picture.
  public func at(_ u: Double, _ v: Double) -> SIMD2<Double> {
    let z = 1 + g * u + h * v
    return SIMD2((a * u + b * v + x) / z, (c * u + d * v + y) / z)
  }

  /// How many pixels out the seal reaches, going by how the picture grows round the seal's middle. For a tipped seal
  /// that isn't the same as a, b, c and d alone say, which take in how far the seal is from the picture's corner.
  public var reach: Double { abs((a - x * g) * (d - y * h) - (b - x * h) * (c - y * g)).squareRoot() }

  /// The same pose once the picture is made `by` times larger and then moved by (`dx`, `dy`).
  public func placed(by k: Double = 1, dx: Double = 0, dy: Double = 0) -> Pose {
    Pose(a * k + dx * g, b * k + dx * h, x * k + dx, c * k + dy * g, d * k + dy * h, y * k + dy, g, h)
  }

  /// The seal turned first, then placed as before.
  func turned(_ by: Double) -> Pose {
    let (k, s) = (cos(by), sin(by))
    return Pose(a * k + b * s, -a * s + b * k, x, c * k + d * s, -c * s + d * k, y, g * k + h * s, -g * s + h * k)
  }

  /// The seal turned over, as a mirror shows it.
  var flipped: Pose { Pose(-a, b, x, -c, d, y, -g, h) }

  /// One of the eight numbers, for taking small steps along each.
  subscript(_ i: Int) -> Double {
    get { switch i { case 0: a; case 1: b; case 2: x; case 3: c; case 4: d; case 5: y; case 6: g; default: h } }
    set {
      switch i {
      case 0: a = newValue
      case 1: b = newValue
      case 2: x = newValue
      case 3: c = newValue
      case 4: d = newValue
      case 5: y = newValue
      case 6: g = newValue
      default: h = newValue
      }
    }
  }
}
