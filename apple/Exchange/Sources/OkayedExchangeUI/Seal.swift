import Foundation
import OkayedExchange
import Weave

public extension SealThreads {
    /// A handoff seal's lines, as the web draws them and a camera reads them: the open size, in the lattice cut.
    init(_ seal: Handoff) {
        let layout = Layout(.open, .lattice)
        // 33 bytes always fit: this size holds 40.
        let signs = layout.signs(Weave.Stream(layout, seal.seal)!.frame(0).bits(layout))
        let steps = layout.cells * 8
        let last = Double(layout.profile.lines - 1)
        self.init(lines: layout.lines.enumerated().map { j, line in
            SealThread(way: Double(line.weave), share: Double(j / 2) / last, radii: (0 ... steps).map {
                layout.radius(line, at: Double($0) / Double(steps) * tau, signs[j])
            })
        }, ink: layout.ink / 100, hub: Weave.hub)
    }
}
