#if canImport(SwiftUI)
    import OkayedExchange
    import SwiftUI

    /// Draws a scene of `Motion` on a dark ground, over the whole of the space it's given.
    public struct SealCanvas: View {
        let threads: SealThreads
        let scene: ExchangeScene
        let takes: TimeInterval
        @Environment(\.accessibilityReduceMotion) private var reduced

        public init(threads: SealThreads, scene: ExchangeScene, takes: TimeInterval = 1.9) {
            self.threads = threads
            self.scene = scene
            self.takes = takes
        }

        public var body: some View {
            GeometryReader { box in
                // It runs up behind the clock, so a line leaves over the real edge of the screen.
                let r = min(box.size.width * 0.41, box.size.height * 0.25)
                let middle = CGPoint(x: box.size.width / 2, y: box.size.height * 0.38)
                let motion = Motion(takes: takes, top: middle.y / r, still: reduced)
                TimelineView(.animation(paused: isStill)) { time in
                    Canvas { context, _ in
                        draw(motion.picture(threads, scene, at: isStill ? .distantFuture : time.date), in: context, middle, r)
                    }
                }
            }
            .ignoresSafeArea()
            .accessibilityHidden(true)
        }

        private var isStill: Bool {
            switch scene {
            case .shown: true
            case .waiting: reduced
            default: false
            }
        }

        private var answer: (Double, Double, Double) {
            guard case let .crossing(c) = scene else { return (255, 255, 255) }
            return switch c.verdict {
            case .good: (69, 191, 130)
            case .bad: (250, 104, 101)
            case .old: (153, 159, 169)
            default: (255, 255, 255)
            }
        }

        private func draw(_ p: SealPicture, in context: GraphicsContext, _ middle: CGPoint, _ r: Double) {
            func circle(_ of: Double) -> Path {
                Path(ellipseIn: CGRect(x: middle.x - of * r, y: middle.y - of * r, width: 2 * of * r, height: 2 * of * r))
            }
            let (red, green, blue) = answer
            func part(_ v: Double) -> Double { mix(255, v, p.tint) / 255 }
            let ink = Color(.sRGB, red: part(red), green: part(green), blue: part(blue))
            if p.ground > 0 {
                context.fill(circle(1), with: .linearGradient(
                    Gradient(colors: [Color(.sRGB, red: 0.30, green: 0.45, blue: 0.90, opacity: p.ground), Color(.sRGB, red: 0.17, green: 0.29, blue: 0.72, opacity: p.ground)]),
                    startPoint: CGPoint(x: middle.x - r, y: middle.y - r), endPoint: CGPoint(x: middle.x + r * 0.6, y: middle.y + r)
                ))
            }
            func stroke(_ s: SealStroke, _ cap: CGLineCap) {
                guard let first = s.points.first else { return }
                var path = Path()
                path.move(to: CGPoint(x: middle.x + first.x * r, y: middle.y + first.y * r))
                for q in s.points.dropFirst() { path.addLine(to: CGPoint(x: middle.x + q.x * r, y: middle.y + q.y * r)) }
                context.stroke(path, with: .color(ink.opacity(s.alpha)), style: StrokeStyle(lineWidth: s.width * r, lineCap: cap, lineJoin: .round))
            }
            p.strokes.forEach { stroke($0, .butt) }
            if p.hub > 0 { context.stroke(circle(threads.hub), with: .color(ink.opacity(p.hub)), lineWidth: threads.ink * r) }
            p.mark.forEach { stroke($0, .round) }
        }
    }
#endif
