import Foundation
import OkayedExchange
import Testing
import Weave

@testable import OkayedExchangeUI

@Suite struct MotionTests {
    let threads = SealThreads(lines: (0 ..< 12).map(Self.line), ink: 0.0115, hub: 0.4)

    static func line(_ j: Int) -> SealThread {
        let base = 0.45 + Double(j) * 0.04
        let radii: [Double] = (0 ... 96).map { k in base + 0.01 * cos(Double(k) / 8 * tau) }
        return SealThread(way: j % 2 == 0 ? 1 : -1, share: Double(j / 2) / 5, radii: radii)
    }

    let start = Date(timeIntervalSince1970: 1000)
    let seal = Handoff(hash: Data(count: 32))

    func at(_ t: Double, leaving: Bool, _ verdict: Verdict? = nil, share: Double = 1, still: Bool = false) -> SealPicture {
        Motion(still: still).picture(threads, .crossing(.init(leaving: leaving, seal: seal, start: start, share: share, verdict: verdict, lands: verdict.map { _ in start.addingTimeInterval(2.2) })), at: start.addingTimeInterval(t))
    }
    func seen(_ p: SealPicture) -> Int { p.strokes.count { s in s.alpha > 0.5 && s.points.contains { $0.y > -1.6 } } }

    @Test func theLinesGoFromOnePhoneToTheOther() {
        #expect(seen(at(0, leaving: true)) == 12 && seen(at(0, leaving: false)) == 0)
        #expect(seen(at(1.5, leaving: true)) == 0)
        #expect(seen(at(1.9, leaving: false)) == 12)
        let middle = at(0.95, leaving: true), other = at(0.95, leaving: false)
        #expect(seen(middle) > 0 && seen(other) > 0)
    }

    @Test func aLineIsWoundWhereTheSealHasIt() {
        let m = Motion()
        for line in threads.lines {
            for p in m.winding(line, 1) {
                let turns = atan2(p.x, -p.y) / tau
                #expect(abs(hypot(p.x, p.y) - line.radius(turns)) < 1e-6)
            }
            #expect(m.winding(line, 0).allSatisfy { $0.y < -m.top })
            // It never breaks on its way.
            for w in stride(from: 0.05, through: 1, by: 0.05) {
                let run = m.winding(line, w)
                #expect(zip(run, run.dropFirst()).allSatisfy { hypot($0.x - $1.x, $0.y - $1.y) < 0.12 })
            }
        }
    }

    @Test func aSealsOwnLinesAreTheOnesWound() throws {
        let threads = SealThreads(seal)
        #expect(threads.lines.count == 12 && threads.lines[0].share == 0 && threads.lines[11].share == 1)
        let layout = Layout(.open, .lattice)
        let stream = Weave.Stream(layout, seal.seal)
        let paths = layout.paths(layout.signs(try #require(stream).frame(0).bits(layout)), steps: 8)
        for (line, path) in zip(threads.lines, paths) {
            for (a, b) in zip(Motion().wound(line), path) { #expect(hypot(a.x - b.x, a.y - b.y) < 1e-9) }
        }
    }

    @Test func bothEndInTheSamePicture() {
        for (verdict, strokes) in [(Verdict.good, 1), (.bad, 2)] {
            let a = at(3.2, leaving: true, verdict), b = at(3.2, leaving: false, verdict)
            #expect(a.mark.count == strokes && a.mark.map(\.points) == b.mark.map(\.points))
            #expect(a.strokes.allSatisfy { $0.alpha < 0.01 } && b.strokes.allSatisfy { $0.alpha < 0.01 })
        }
        for verdict in [Verdict.named, .old] {
            let a = at(4, leaving: true, verdict), b = at(4, leaving: false, verdict)
            #expect(a.mark.isEmpty && b.mark.isEmpty)
            let bright = { (p: SealPicture) in p.strokes.filter { $0.alpha > 0.2 }.map(\.points) }
            #expect(bright(a).count == 12 && bright(a) == bright(b))
        }
    }

    @Test func theSealIsNotWovenAheadOfTheProof() {
        #expect(seen(at(5, leaving: false, share: 0.5)) < 12)
    }

    @Test func nothingFliesWithReducedMotion() {
        for t in stride(from: 0, through: 3, by: 0.1) {
            for leaving in [true, false] {
                #expect(at(t, leaving: leaving, .good, still: true).strokes.allSatisfy { $0.points.allSatisfy { hypot($0.x, $0.y) < 1.1 } })
            }
        }
    }
}
