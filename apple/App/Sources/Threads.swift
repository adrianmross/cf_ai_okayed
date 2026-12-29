import OkayedExchangeUI
import Weave

extension SealThreads {
  /// Any seal's lines, as they were read, or as they'd be drawn when nothing was: the coarsest size that holds it. A
  /// moving seal is stood still at its first weave.
  init(_ bytes: [UInt8], profile: Profile? = nil, cut: Cut = .lattice) {
    let profile = profile ?? [Profile.open, .even, .fine].first { Room(Layout($0, cut)).whole >= bytes.count } ?? .even
    let layout = Layout(profile, cut)
    let signs = layout.signs((Weave.Stream(layout, bytes) ?? Weave.Stream(layout, [0])!).frame(0).bits(layout))
    let steps = layout.cells * 8
    let last = Double(max(1, profile.lines - 1))
    self.init(
      lines: layout.lines.enumerated().map { j, line in
        SealThread(way: Double(line.weave), share: Double(j / 2) / last, radii: (0...steps).map { layout.radius(line, at: Double($0) / Double(steps) * 2 * .pi, signs[j]) })
      }, ink: layout.ink / 100, hub: Weave.hub)
  }
}
