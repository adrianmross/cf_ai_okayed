import Foundation
import OkayedExchange

// Where every line is at every moment of a crossing, worked out from the clock alone. Nothing here draws. Two phones
// given the same moments get the same picture, so the lines that leave one are the lines that arrive on the other.
//
// A seal's lines are threads wound round its middle: one set clockwise from the right, the other the other way from
// the left. Leaving, each is pulled off over the top of the screen. Arriving, each comes down from the top and winds
// itself on, leans and all, so the seal is woven where it will stand. The rest is the web's (figure-model.ts): the
// lines run together into a check or a cross, and the timing is the same.

/// Everything is in seal widths: the middle is (0, 0), the seal reaches 1, and y grows downward.
public struct SealSpot: Equatable, Sendable {
    public var x, y: Double
    public init(_ x: Double, _ y: Double) { self.x = x; self.y = y }
}

/// One of a seal's lines: its radius at even steps round, clockwise from the top. The last step is the first again.
public struct SealThread: Sendable {
    /// 1 for the set that winds clockwise, -1 for the other.
    public let way: Double
    /// Where it is in its set, from 0 for the innermost to 1.
    public let share: Double
    public let radii: [Double]

    public init(way: Double, share: Double, radii: [Double]) {
        self.way = way
        self.share = share
        self.radii = radii
    }

    /// Its radius `turns` of the way round, which may be any number.
    func radius(_ turns: Double) -> Double {
        let u = (turns - turns.rounded(.down)) * Double(radii.count - 1)
        let i = min(radii.count - 2, Int(u))
        return radii[i] + (radii[i + 1] - radii[i]) * (u - Double(i))
    }
}

/// A seal's lines, innermost first, with what else is drawn of it.
public struct SealThreads: Sendable {
    public var lines: [SealThread]
    /// How thick a line is, and the radius of the plain circle round the middle.
    public var ink: Double
    public var hub: Double

    public init(lines: [SealThread], ink: Double, hub: Double) {
        self.lines = lines
        self.ink = ink
        self.hub = hub
    }
}

public struct SealStroke: Sendable {
    public var points: [SealSpot]
    public var alpha: Double
    public var width: Double
}

/// One instant of a phone's screen.
public struct SealPicture: Sendable {
    public var strokes: [SealStroke] = []
    /// The finished check or cross, over the lines that ran into it.
    public var mark: [SealStroke] = []
    /// The filled round the seal is shown on, and the circle round its middle: how much of each is seen.
    public var ground = 0.0
    public var hub = 0.0
    /// How far the lines' white has gone over to the answer's colour.
    public var tint = 0.0
}

/// What a phone's screen is showing, with the moments it needs.
public enum ExchangeScene: Equatable, Sendable {
    /// The seal, for the other phone to scan.
    case shown
    /// Faint, and breathing: waiting for a person or for the other phone.
    case waiting(since: Date)
    case crossing(Exchange.Crossing)
    /// Fading from wherever it was.
    case gone(since: Date)
}

let tau = Double.pi * 2
func clamp(_ v: Double) -> Double { min(1, max(0, v)) }
func mix(_ a: Double, _ b: Double, _ t: Double) -> Double { a + (b - a) * t }
func smooth(_ v: Double) -> Double { let t = clamp(v); return t * t * (3 - 2 * t) }

public struct Motion: Sendable {
    /// How long a crossing takes on both phones together: `Exchange.crossingTakes`.
    public var takes: TimeInterval
    /// How far above the middle the top of the screen is.
    public var top: Double
    /// Reduced motion: no threads and no turning. The seal fades over, and the mark appears.
    public var still: Bool

    public init(takes: TimeInterval = 1.9, top: Double = 1.6, still: Bool = false) {
        self.takes = takes
        self.top = top
        self.still = still
    }

    /// How faint the seal is where its lines aren't.
    static let ghost = 0.14
    /// The leaving phone has the first part of the crossing and the arriving one the last, with this much in common.
    static let leaves = 0.0 ... 0.74
    static let arrives = 0.24 ... 1.0
    /// How much later the last line sets off than the first, as a share of a line's own time.
    static let after = 0.7

    /// How long the lines take to run into their mark, once they start.
    public static let forms = log(1 + 2.6 / 0.9) / 2.6

    public func picture(_ threads: SealThreads, _ scene: ExchangeScene, at now: Date) -> SealPicture {
        var p = SealPicture()
        switch scene {
        case .shown:
            p.strokes = threads.lines.map { SealStroke(points: wound($0), alpha: 1, width: threads.ink) }
            p.ground = 1
            p.hub = 1
        case let .waiting(since):
            let t = still ? 0 : now.timeIntervalSince(since)
            let alpha = Self.ghost * (1.35 - 0.35 * cos(t * 1.7))
            p.strokes = threads.lines.map { SealStroke(points: wound($0, turned: $0.way * t * 0.02), alpha: alpha, width: threads.ink) }
            p.hub = alpha
        case let .gone(since):
            let alpha = Self.ghost * (1 - smooth(now.timeIntervalSince(since) / 0.6))
            p.strokes = threads.lines.map { SealStroke(points: wound($0), alpha: alpha, width: threads.ink) }
            p.hub = alpha
        case let .crossing(c):
            crossing(threads, c, now, &p)
        }
        return p
    }

    private func crossing(_ threads: SealThreads, _ c: Exchange.Crossing, _ now: Date, _ p: inout SealPicture) {
        let t = now.timeIntervalSince(c.start)
        // Never ahead of the proof itself, which on a slow radio is what takes the time.
        let on = min(clamp(t / takes), c.lands == nil ? max(0.02, c.share) : 1)
        let part = c.leaving ? Self.leaves : Self.arrives
        let run = clamp((on - part.lowerBound) / (part.upperBound - part.lowerBound))
        let landing = c.lands.map { now.timeIntervalSince($0) } ?? -1

        // Woven and waiting for the answer, the two sets turn against each other, on both phones alike.
        let waited = still ? 0 : max(0, t - takes)
        let turned = 0.16 * waited * waited / (waited + 0.5)

        let shape: Mark? = switch c.verdict { case .good: .check; case .bad: .cross; default: nil }
        let form = landing <= 0 ? 0 : still ? 1 : min(1, 0.9 / 2.6 * (exp(2.6 * landing) - 1))
        let into = shape == nil ? 0 : form
        // The kick as the answer lands.
        let r = landing <= 0 ? 1 : mix(1, 0.92, smooth(landing / 0.5)) * (1 + (still ? 0 : 0.1) * exp(-3.4 * landing) * smooth(landing / 0.08))
        p.tint = landing <= 0 ? 0 : 1 - exp(-8 * landing)
        p.ground = c.leaving ? 1 - smooth(on / 0.3) : 0
        p.hub = mix(c.leaving ? max(Self.ghost, 1 - run) : max(Self.ghost, run), 1, clamp(landing / 0.2)) * (1 - smooth(into * 1.3))
        if c.verdict == .old { p.hub *= 1 - 0.55 * smooth(landing / 0.5) }

        // Outermost first off, innermost first on, so the lines never pull through each other.
        let last = Double(max(1, threads.lines.count - 1))
        for (j, line) in threads.lines.enumerated() {
            let order = c.leaving ? 1 - Double(j) / last : Double(j) / last
            let own = clamp(run * (1 + Self.after) - Self.after * order)
            // Pulled off it gathers speed; winding on it slows.
            let wind = c.leaving ? 1 - own * own * (1.6 - 0.6 * own) : 1 - (1 - own) * (1 - own)

            // The faint seal it leaves, or comes to fill, becomes the whole of it as the answer lands.
            let back = c.leaving ? smooth(landing / 0.18) : 0
            let resting = c.leaving ? mix(Self.ghost, 1, back) : Self.ghost * (1 - smooth((wind - 0.6) / 0.4))
            let f = line.way > 0 ? pow(clamp(into * 1.5 - line.share * 0.5), 1.5) : 0
            let ringed = line.way < 0 ? 1 - smooth(into * 1.3) : 1
            var alpha = ringed * (1 - smooth((f - 0.7) / 0.3))
            if c.verdict == .old { alpha *= 1 - 0.55 * smooth(landing / 0.5) }
            let standing = wound(line, turned: line.way * turned, r: r, into: shape, f)
            if resting * alpha > 0.004 { p.strokes.append(SealStroke(points: standing, alpha: resting * alpha, width: threads.ink)) }

            if c.leaving {
                if own < 1, landing < 0 {
                    p.strokes.append(SealStroke(points: still ? standing : winding(line, wind), alpha: still ? 1 - own : 1, width: threads.ink))
                }
            } else if own > 0 {
                let bright = still ? own : 1
                p.strokes.append(SealStroke(points: wind >= 1 || still ? standing : winding(line, wind), alpha: bright * alpha, width: threads.ink))
            }
        }

        // The mark on its own, as the lines arrive in it: it fills out to its full weight, and is all that's left.
        let solid = clamp((into - 0.5) / 0.5)
        if let shape, solid > 0 {
            p.mark = shape.strokes.map { SealStroke(points: $0.map { SealSpot($0.x * 2 * r, $0.y * 2 * r) }, alpha: smooth(solid * 2), width: 0.4 * r * pow(solid, 1.5)) }
        }
    }

    /// A line where it stands in the seal, turned a little, or on its way into a mark.
    func wound(_ line: SealThread, turned: Double = 0, r: Double = 1, into mark: Mark? = nil, _ f: Double = 0) -> [SealSpot] {
        let n = line.radii.count - 1
        return (0 ... n).map { k in
            let a = (Double(k) / Double(n) + turned * (1 - f)) * tau
            let rad = line.radii[k] * r
            var x = rad * sin(a), y = -rad * cos(a)
            if f > 0, let mark {
                let g = mark.spot(Double(k) / Double(n) - 0.25)
                x = mix(x, g.x * 2 * r, f)
                y = mix(y, g.y * 2 * r, f)
            }
            return SealSpot(x, y)
        }
    }

    /// A line partly wound on: 1 is all of it, and at 0 it's all above the top of the screen, just out of sight.
    func winding(_ line: SealThread, _ wind: Double) -> [SealSpot] {
        let n = line.radii.count - 1
        // Clockwise from the right, or the other way from the left: there, straight down runs straight into the ring.
        let from = line.way > 0 ? 0.25 : 0.75
        let round = tau * line.radius(from)
        let off = (1 - wind) * (1 + (top + 0.05) / round)
        var out: [SealSpot] = []
        out.reserveCapacity(n + 1)
        for k in 0 ... n {
            let at = Double(k) / Double(n) - off
            let turns = from + line.way * at
            let rad = line.radius(turns)
            if at < 0 {
                let y = at * round
                // Past the top nothing is seen, but one point there keeps the line whole.
                if y < -top - 0.4 { continue }
                out.append(SealSpot(line.way * rad, y))
            } else {
                out.append(SealSpot(rad * sin(turns * tau), -rad * cos(turns * tau)))
            }
        }
        return out
    }
}

/// What the lines run into: the web's own check and cross, on a circle of radius 1.
enum Mark: Sendable {
    case check, cross

    private static let arm = 0.33
    private static let tick = [SealSpot(-0.42, 0.04), SealSpot(-0.124, 0.336), SealSpot(0.44, -0.296)]

    var strokes: [[SealSpot]] {
        let a = Self.arm
        return switch self {
        case .check: [Self.tick]
        case .cross: [[SealSpot(-a, -a), SealSpot(a, a)], [SealSpot(a, -a), SealSpot(-a, a)]]
        }
    }

    /// Where the point `turns` round a closed line lands, counted clockwise from the right.
    func spot(_ turns: Double) -> SealSpot {
        let turn = turns - turns.rounded(.down)
        switch self {
        case .check:
            // Out along the check and back, starting on the left.
            let u = 1 - abs((turn + 0.5).truncatingRemainder(dividingBy: 1) * 2 - 1)
            let p = Self.tick
            let a = hypot(p[1].x - p[0].x, p[1].y - p[0].y), b = hypot(p[2].x - p[1].x, p[2].y - p[1].y)
            let d = u * (a + b)
            let (from, to, s) = d <= a ? (p[0], p[1], d / a) : (p[1], p[2], (d - a) / b)
            return SealSpot(mix(from.x, to.x, s), mix(from.y, to.y, s))
        case .cross:
            // Out to each corner and back through the middle.
            let reach = pow(abs(cos(2 * (turn * tau - .pi / 4))), 1.5) * Self.arm * 2.0.squareRoot()
            let quarter = .pi / 4 + (turn * 4).rounded(.down) * .pi / 2
            return SealSpot(cos(quarter) * reach, sin(quarter) * reach)
        }
    }
}
