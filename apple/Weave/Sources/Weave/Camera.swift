/// A camera's picture as phones give one: how light each pixel is, and a colour for every four, two bytes together.
/// Only looked at while it's made into a `Picture`, so the camera can have its memory back.
public struct CameraPicture: @unchecked Sendable {
  public let width, height: Int
  let luma, chroma: UnsafePointer<UInt8>
  let lumaRow, chromaRow: Int

  /// Full range, and BT.709's colours, as an iPhone's `420f` video has them.
  public init(width: Int, height: Int, luma: UnsafePointer<UInt8>, lumaRow: Int, chroma: UnsafePointer<UInt8>, chromaRow: Int) {
    (self.width, self.height, self.luma, self.lumaRow, self.chroma, self.chromaRow) = (width, height, luma, lumaRow, chroma, chromaRow)
  }

  /// The part of it a scanner asked for, as small as it asked: each pixel the average of those it covers.
  public func shown(_ view: View) -> Picture {
    let w = max(1, Int((Double(view.w) / view.by).rounded()))
    let h = max(1, Int((Double(view.h) / view.by).rounded()))
    let columns = Self.spans(from: view.x, view.w, into: w, most: width)
    let rows = Self.spans(from: view.y, view.h, into: h, most: height)
    let data = [UInt8](unsafeUninitializedCapacity: w * h * 4) { out, count in
      nonisolated(unsafe) let to = out.baseAddress!
      bands(h) { some in
        for y in some {
          let (y0, y1) = rows[y]
          var at = to + y * w * 4
          for (x0, x1) in columns {
            var sum = 0
            for j in y0..<y1 {
              let row = luma + j * lumaRow
              for i in x0..<x1 { sum += Int(row[i]) }
            }
            let l = Float(sum) / Float((x1 - x0) * (y1 - y0))
            // One colour for each new pixel is plenty: the lines are read by light, and colour only tells which to use.
            let c = chroma + ((y0 + y1) / 2 / 2) * chromaRow + ((x0 + x1) / 2 / 2) * 2
            let cb = Float(c[0]) - 128
            let cr = Float(c[1]) - 128
            at[0] = Self.byte(l + 1.5748 * cr)
            at[1] = Self.byte(l - 0.1873 * cb - 0.4681 * cr)
            at[2] = Self.byte(l + 1.8556 * cb)
            at[3] = 255
            at += 4
          }
        }
      }
      count = w * h * 4
    }
    return Picture(width: w, height: h, data: data)
  }

  @inline(__always) private static func byte(_ v: Float) -> UInt8 { UInt8(max(0, min(255, v + 0.5))) }

  /// Which old pixels each new one covers.
  private static func spans(from: Int, _ length: Int, into n: Int, most: Int) -> [(Int, Int)] {
    (0..<n).map { k in
      let a = min(most - 1, from + k * length / n)
      return (a, max(a + 1, min(most, from + (k + 1) * length / n)))
    }
  }
}
