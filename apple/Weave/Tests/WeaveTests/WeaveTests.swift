import Drawn
import Foundation
import Testing
@testable import Weave

/// Weaves made by the TypeScript (packages/weave/test/fixtures.ts): the two have to agree to the bit.
private struct Made: Decodable {
  struct One: Decodable { let n: Int; let bits: String }
  let size, cut, mending, message: String
  let pieces: Int
  let weaves: [One]
  let radii: [Double]

  var layout: Layout { Layout(Profile.all.first { $0.name == size }!, Cut.all.first { $0.name == cut }!) }
  var strength: Mending { mending == "full" ? .full : .light }
  var bytes: [UInt8] {
    let digits = message.map { UInt8($0.hexDigitValue!) }
    return stride(from: 0, to: digits.count, by: 2).map { digits[$0] << 4 | digits[$0 + 1] }
  }

  static let all = try! JSONDecoder().decode([Made].self, from: Data(contentsOf: Bundle.module.url(forResource: "weaves", withExtension: "json", subdirectory: "Fixtures")!))
}

@Test func `makes the same weaves as the web`() throws {
  for made in Made.all {
    let stream = try #require(Stream(made.layout, made.bytes, made.strength))
    #expect(stream.count == made.pieces)
    for one in made.weaves { #expect(stream.frame(one.n).bits(made.layout, made.strength).map(String.init).joined() == one.bits) }
    let signs = made.layout.signs(stream.frame(0).bits(made.layout, made.strength))
    for (k, line) in made.layout.lines.enumerated() { #expect(abs(made.layout.radius(line, at: Double(k) * 0.7, signs[k]) - made.radii[k]) < 1e-6) }
  }
}

@Test func `mends a weave with bytes wrong, and refuses one with too many`() {
  var random = Numbers(3)
  for profile in Profile.all {
    let layout = Layout(profile, .rings)
    let room = Room(layout)
    let body = (0..<room.whole).map { _ in UInt8.random(in: 0...255, using: &random) }
    var soft = Stream(layout, body)!.frame(0).bits(layout).map { $0 == 1 ? Float(1) : -1 }
    for byte in 0..<(room.bytes / 11) { soft[byte * 88] *= -1 }
    #expect(readFrame(layout, soft)?.frame == .whole(check: check16(body), body: body))
    for i in soft.indices where i % 3 == 0 { soft[i] *= -1 }
    #expect(readFrame(layout, soft) == nil)
  }
}

@Test func `has a long message from any weaves, in any order`() {
  var random = Numbers(5)
  let layout = Layout(.even, .rings)
  let message = (0..<480).map { _ in UInt8.random(in: 0...255, using: &random) }
  let stream = Stream(layout, message)!
  for _ in 0..<30 {
    var gather = Gather()
    var taken = 0
    for n in (0..<60).shuffled(using: &random) where gather.message == nil {
      gather.add(stream.frame(n))
      taken += 1
    }
    #expect(gather.message == message)
    #expect(taken < 20)
  }
}

@Test func `reads every size, tipped, turned, dark on light and in a mirror`() {
  var random = Numbers(9)
  for (i, profile) in Profile.all.enumerated() {
    for (j, cut) in Cut.all.enumerated() {
      let layout = Layout(profile, cut)
      let body = (0..<Room(layout).whole).map { _ in UInt8.random(in: 0...255, using: &random) }
      var shot = Shot()
      if profile.lines > 9 { (shot.width, shot.height, shot.x, shot.y, shot.r) = (1280, 960, 640, 480, 300) }
      shot.turn = Double(i * 3 + j)
      shot.tilt = 0.2
      shot.toward = Double(j) * 2
      shot.mirror = (i + j) % 4 == 3
      let picture = photograph(layout, layout.signs(Stream(layout, body)!.frame(0).bits(layout)), [Look.seal, .night, .paper][(i + j) % 3], shot)
      let got = readWeave(picture)
      #expect(got?.frame == .whole(check: check16(body), body: body), "\(profile.name) \(cut.name)")
      #expect(got?.mirrored == shot.mirror)
      // Where it says the seal is, it is.
      if let pose = got?.pose { #expect(abs(pose.x - shot.x) < 2 && abs(pose.y - shot.y) < 2 && abs(pose.reach / shot.r - 1) < 0.03) }
    }
  }
}

@Test func `follows a moving seal and says where it is in the whole picture`() {
  var random = Numbers(11)
  let layout = Layout(.even, .lattice)
  let message = (0..<300).map { _ in UInt8.random(in: 0...255, using: &random) }
  let stream = Stream(layout, message)!
  var scanner = SealScanner()
  var got: Seen?
  for n in 0..<12 where got?.message == nil {
    var shot = Shot()
    (shot.width, shot.height, shot.r) = (1280, 960, 240)
    // Off to one side, and the hand drifts.
    (shot.x, shot.y) = (800 + Double(n) * 3, 420 - Double(n) * 2)
    shot.seed = UInt64(n)
    let picture = photograph(layout, layout.signs(stream.frame(n).bits(layout)), .seal, shot)
    let view = scanner.view(shot.width, shot.height)
    #expect((view.w < shot.width) == (n > 0))
    got = scanner.see(viewed(picture, view), view)
    if let pose = got?.reading?.pose { #expect(abs(pose.x - shot.x) < 2 && abs(pose.y - shot.y) < 2) }
  }
  #expect(got?.message == message)
  scanner.reset()
  #expect(scanner.found == nil)
}

@Test func `finds nothing where there's nothing, in pictures of any size`() {
  var random = Numbers(13)
  for (w, h) in [(1, 1), (7, 300), (64, 64), (640, 480)] {
    let plain = Picture(width: w, height: h, data: [UInt8](repeating: 200, count: w * h * 4))
    let noisy = Picture(width: w, height: h, data: (0..<(w * h * 4)).map { _ in UInt8.random(in: 0...255, using: &random) })
    for p in [plain, noisy] {
      var scanner = SealScanner()
      for _ in 0..<2 {
        let view = scanner.view(w, h)
        #expect(scanner.see(viewed(p, view), view).message == nil)
      }
    }
  }
}

@Test func `reads a seal in a phone's own kind of picture`() {
  var random = Numbers(17)
  let layout = Layout(.even, .flower)
  let body = (0..<79).map { _ in UInt8.random(in: 0...255, using: &random) }
  var shot = Shot()
  (shot.width, shot.height, shot.x, shot.y, shot.r) = (1920, 1080, 1100, 500, 300)
  let drawn = photograph(layout, layout.signs(Stream(layout, body)!.frame(0).bits(layout)), .seal, shot)
  // Rows with a little room at their ends, as a camera's have.
  let row = 1984
  var luma = [UInt8](repeating: 0, count: row * 1080)
  var chroma = [UInt8](repeating: 0, count: row * 540)
  for y in 0..<1080 {
    for x in 0..<1920 {
      let at = (y * 1920 + x) * 4
      let (r, g, b) = (Float(drawn.data[at]), Float(drawn.data[at + 1]), Float(drawn.data[at + 2]))
      let l = 0.2126 * r + 0.7152 * g + 0.0722 * b
      luma[y * row + x] = UInt8(l)
      if x % 2 == 0 && y % 2 == 0 {
        chroma[y / 2 * row + x] = UInt8(max(0, min(255, (b - l) / 1.8556 + 128)))
        chroma[y / 2 * row + x + 1] = UInt8(max(0, min(255, (r - l) / 1.5748 + 128)))
      }
    }
  }
  luma.withUnsafeBufferPointer { l in
    chroma.withUnsafeBufferPointer { c in
      let picture = CameraPicture(width: 1920, height: 1080, luma: l.baseAddress!, lumaRow: row, chroma: c.baseAddress!, chromaRow: row)
      let whole = picture.shown(View(x: 0, y: 0, w: 1920, h: 1080, by: 1))
      // A light, plain corner comes back the colour it was, near enough.
      for c in 0..<3 { #expect(abs(Int(whole.data[(20 * 1920 + 20) * 4 + c]) - Int(drawn.data[(20 * 1920 + 20) * 4 + c])) < 14) }
      var scanner = SealScanner()
      var got: Seen?
      for _ in 0..<2 where got?.message == nil {
        let view = scanner.view(1920, 1080)
        got = scanner.see(picture.shown(view), view)
      }
      #expect(got?.message == body)
    }
  }
}
