#if canImport(SwiftUI)
    import OkayedExchange
    import SwiftUI

    /// Both phones of a meeting on one screen, joined in memory in place of Bluetooth: for trying the exchange in a
    /// simulator, which has none, and for showing someone what the other phone sees.
    public struct TwoPhones: View {
        private let mine: Offer
        private let theirs: Offer?
        private let threads: (Handoff) -> SealThreads
        private let check: @MainActor (Arrived) async -> Verdict
        @State private var run = 0
        @State private var radios = LoopbackRadio.pair()

        public init(mine: Offer, theirs: Offer? = nil, threads: @escaping (Handoff) -> SealThreads = SealThreads.init, check: @escaping @MainActor (Arrived) async -> Verdict) {
            self.mine = mine
            self.theirs = theirs
            self.threads = threads
            self.check = check
        }

        public var body: some View {
            HStack(spacing: 2) {
                ExchangeView(offers: [mine], threads: threads) {
                    Exchange(.show(mine.give), name: "Ada", radio: radios.0, check: check)
                } onDone: { _, _ in again() }
                ExchangeView(offers: theirs.map { [$0] } ?? [], threads: threads) {
                    Exchange(.read(Handoff(rest: mine.give.rest)), name: "Front desk", hasMore: theirs != nil, radio: radios.1, check: check)
                } onDone: { _, _ in again() }
            }
            .id(run)
        }

        private func again() {
            radios = LoopbackRadio.pair()
            run += 1
        }
    }
#endif
