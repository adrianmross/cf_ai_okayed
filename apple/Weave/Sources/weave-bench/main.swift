import Drawn
import Foundation
import Weave

// How the reader does, in numbers. Two ways to run it:
//
//   weave-bench read <folder>    pictures that `node packages/weave/test/pictures.ts <folder>` drew, the same ones it
//                                timed the web reader on
//   weave-bench moving [size] [bytes] [hold] [change] [camera's pictures a second] [slower]
//                                how long a moving seal takes on a clock kept by hand, as packages/weave/test/moving.ts
//
// Drawn pictures, not a phone's.

let args = Array(CommandLine.arguments.dropFirst())

func ms(_ work: () -> Void) -> Double {
  let took = ContinuousClock().measure(work)
  return Double(took.components.seconds) * 1000 + Double(took.components.attoseconds) / 1e15
}

func read(_ folder: String) throws {
  struct Shown: Decodable { let file: String; let name: String; let width: Int; let height: Int; let message: String; let web: Bool; let webMs: Double }
  let at = URL(filePath: folder)
  let all = try JSONDecoder().decode([Shown].self, from: Data(contentsOf: at.appending(path: "pictures.json")))
  var totals: [(name: String, n: Int, web: Int, swift: Int, webMs: Double, swiftMs: Double)] = []
  for one in all {
    let data = try Data(contentsOf: at.appending(path: one.file))
    let picture = Picture(width: one.width, height: one.height, data: [UInt8](data))
    var got: Reading?
    let took = ms { got = readWeave(picture) }
    var right = false
    if case .whole(_, let body)? = got?.frame { right = body.map { String(format: "%02x", $0) }.joined() == one.message }
    if totals.last?.name != one.name { totals.append((one.name, 0, 0, 0, 0, 0)) }
    let i = totals.count - 1
    totals[i].n += 1
    totals[i].web += one.web ? 1 : 0
    totals[i].swift += right ? 1 : 0
    totals[i].webMs += one.webMs
    totals[i].swiftMs += took
  }
  func row(_ name: String, _ a: String, _ b: String, _ c: String, _ d: String) {
    print(name.padding(toLength: 40, withPad: " ", startingAt: 0) + [a, b, c, d].map { String(repeating: " ", count: max(0, 10 - $0.count)) + $0 }.joined())
  }
  row("", "web", "swift", "web ms", "swift ms")
  for t in totals { row(t.name, "\(t.web)/\(t.n)", "\(t.swift)/\(t.n)", String(format: "%.0f", t.webMs / Double(t.n)), String(format: "%.0f", t.swiftMs / Double(t.n))) }
  let n = totals.reduce(0) { $0 + $1.n }
  row("all", "\(totals.reduce(0) { $0 + $1.web })/\(n)", "\(totals.reduce(0) { $0 + $1.swift })/\(n)", String(format: "%.0f", totals.reduce(0) { $0 + $1.webMs } / Double(n)), String(format: "%.0f", totals.reduce(0) { $0 + $1.swiftMs } / Double(n)))
}

func moving() {
  func arg(_ i: Int, _ or: Double) -> Double { args.count > i ? Double(args[i]) ?? or : or }
  let profile = Profile.all.first { $0.name == (args.count > 1 ? args[1] : "even") } ?? .even
  let (bytes, hold, change, rate, slower) = (Int(arg(2, 480)), arg(3, 0.11), arg(4, 0.06), arg(5, 60), arg(6, 1.5))
  let each = hold + change
  var (seconds, looks, reads, spent, done) = (0.0, 0, 0, 0.0, 0)
  let trials = 8
  var pieces = 0
  for trial in 0..<trials {
    var random = Numbers(UInt64(trial + 7))
    let layout = Layout(profile, Cut.all[trial % 3])
    let message = (0..<bytes).map { _ in UInt8.random(in: 0...255, using: &random) }
    let stream = Stream(layout, message)!
    pieces = stream.count
    var shot = Shot()
    let sharper = 2.0
    shot.width = Int(640 * sharper)
    shot.height = Int(480 * sharper)
    shot.r = 150 * sharper
    shot.turn = Double.random(in: 0...6.28, using: &random)
    shot.tilt = 0.15
    shot.toward = Double.random(in: 0...6.28, using: &random)
    var scanner = SealScanner()
    let start = Double.random(in: 0...each, using: &random)
    var clock = start
    while clock - start < 20 {
      // The newest picture is the last one the camera finished, and a little of the time went on taking it.
      let taken = (clock * rate).rounded(.down) / rate
      let n = Int(taken / each)
      let into = max(0, taken - Double(n) * each - hold) / max(change, 1e-9)
      let signs = { layout.signs(stream.frame($0).bits(layout)) }
      shot.x = 320 * sharper + Double.random(in: -2...2, using: &random)
      shot.y = 240 * sharper + Double.random(in: -2...2, using: &random)
      shot.seed = random.next()
      let picture = photograph(layout, into > 0 ? between(signs(n), signs(n + 1), Float(into * into * (3 - 2 * into))) : signs(n), [Look.seal, .night, .paper][trial % 3], shot)
      let view = scanner.view(picture.width, picture.height)
      let shown = viewed(picture, view)
      var seen: Seen?
      let took = ms { seen = scanner.see(shown, view) } * slower
      spent += took
      looks += 1
      if seen!.reading?.frame != nil { reads += 1 }
      clock = max(clock + took / 1000, taken + 1 / rate)
      if let got = seen!.message {
        if got == message { done += 1 }
        break
      }
    }
    seconds += clock - start
  }
  let t = Double(trials)
  print(String(format: "\(profile.name) %d B in %d pieces, hold %.3f change %.3f, %.0f pictures a second, %.1fx slower: %d/%d read, %.2f s, %.0f looks of which %.0f read, %.1f ms a look", bytes, pieces, hold, change, rate, slower, done, trials, seconds / t, Double(looks) / t, Double(reads) / t, spent / Double(looks)))
}

switch args.first {
case "read" where args.count > 1: try read(args[1])
case "moving": moving()
default: print("weave-bench read <folder> | moving [size] [bytes] [hold] [change] [pictures a second] [slower]")
}
