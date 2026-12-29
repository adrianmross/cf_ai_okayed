#if canImport(SwiftUI)
    import OkayedExchange
    import SwiftUI

    /// A proof this phone can give, and how to name it to its own person before they say yes.
    public struct Offer: Identifiable, Sendable {
        public let id: String
        public var title: String
        public var detail: String
        /// An SF Symbol for the kind of action.
        public var symbol: String
        public var give: Give

        public init(id: String, title: String, detail: String, symbol: String, give: Give) {
            self.id = id
            self.title = title
            self.detail = detail
            self.symbol = symbol
            self.give = give
        }
    }

    /// The whole of a meeting between two phones, on one of them. It fills the screen.
    ///
    ///     // The phone that shows a permission:
    ///     ExchangeView(offers: [offer]) {
    ///         Exchange(bluetooth: .show(offer.give), name: "Ada", check: check)
    ///     } onDone: { arrived, verdict in … }
    ///
    ///     // The phone whose camera read a seal of kind 9:
    ///     ExchangeView(offers: mine) {
    ///         Exchange(bluetooth: .read(Handoff(seal: bytes)!), name: "Front desk", hasMore: !mine.isEmpty, check: check)
    ///     } onDone: { arrived, verdict in … }
    public struct ExchangeView: View {
        private let offers: [Offer]
        private let threads: (Handoff) -> SealThreads
        private let make: @MainActor () -> Exchange
        private let onDone: @MainActor (Arrived?, Verdict?) -> Void
        @State private var exchange: Exchange?
        /// When this meeting began, for the breathing, and when the phase it's in did.
        @State private var began = Date()
        @State private var since = Date()
        @Environment(\.dynamicTypeSize) private var size
        @State private var chosen: String?
        /// The seal on show, and its lines, worked out once.
        @State private var drawn: (seal: Handoff, threads: SealThreads)?
        @State private var spoken = false

        /// `offers` is what this person can give, the one on show first. `threads` draws a seal's lines,
        /// as a camera reads them unless said. `make` starts
        /// a meeting, and is called again when the person tries again. `onDone` gets what came from the other phone,
        /// if anything did.
        public init(offers: [Offer], threads: @escaping (Handoff) -> SealThreads = SealThreads.init, make: @escaping @MainActor () -> Exchange, onDone: @escaping @MainActor (Arrived?, Verdict?) -> Void) {
            self.offers = offers
            self.threads = threads
            self.make = make
            self.onDone = onDone
        }

        public var body: some View {
            ZStack(alignment: .bottom) {
                Color(.sRGB, red: 0.043, green: 0.047, blue: 0.063).ignoresSafeArea()
                if let exchange {
                    if let drawn {
                        SealCanvas(threads: drawn.threads, scene: scene(exchange), takes: exchange.crossingTakes)
                            // Large words need the seal's room. By now it has been scanned.
                            .opacity(size.isAccessibilitySize && exchange.phase == .asked ? 0.12 : 1)
                    }
                    words(exchange)
                        .padding(.horizontal, 20)
                        .padding(.bottom, 12)
                        .frame(maxWidth: 480)
                        .animation(.smooth(duration: 0.35), value: exchange.phase.name)
                        .animation(.smooth(duration: 0.35), value: spoken)
                }
            }
            .foregroundStyle(.white)
            .environment(\.colorScheme, .dark)
            .onAppear { if exchange == nil { begin() } }
            .onDisappear { exchange?.end() }
            .onChange(of: exchange?.phase) { _, now in
                guard let now else { return }
                if case let .crossing(c) = now, drawn?.seal != c.seal { drawn = (c.seal, threads(c.seal)) }
            }
            .onChange(of: exchange?.phase.name) { _, now in
                since = Date()
                spoken = false
                guard now == "landed" else { return }
                // The mark forms first, then what it means.
                Task {
                    try? await Task.sleep(for: .seconds(Motion.forms * 0.8))
                    spoken = true
                }
            }
            .sensoryFeedback(trigger: spoken) { _, now in
                guard now, case let .landed(c) = exchange?.phase else { return nil }
                return c.verdict == .good ? .success : c.verdict == .bad ? .error : .warning
            }
            .keepsAwake()
        }

        private func begin() {
            exchange?.end()
            let e = make()
            let seal = switch e.start { case let .show(give): Handoff(rest: give.rest); case let .read(seal): seal }
            drawn = (seal, threads(seal))
            began = Date()
            since = began
            exchange = e
            e.begin()
        }

        private func isHolder(_ e: Exchange) -> Bool { if case .show = e.start { true } else { false } }

        private func scene(_ e: Exchange) -> ExchangeScene {
            switch e.phase {
            case .meeting: isHolder(e) ? .shown : .waiting(since: began)
            case .asked: isHolder(e) && e.arrived == nil ? .shown : .waiting(since: began)
            case .asking: .waiting(since: began)
            case let .crossing(c), let .landed(c): .crossing(c)
            case .refused, .failed: .gone(since: since)
            }
        }

        // MARK: words

        @ViewBuilder private func words(_ e: Exchange) -> some View {
            VStack(spacing: 18) {
                switch e.phase {
                case .meeting:
                    Words(isHolder(e) ? "Let them scan this" : "Looking for the other phone")
                    Quiet("Cancel") { leave(e) }
                case .asking:
                    Words("Waiting for them to agree")
                    Code(e.code)
                    Quiet("Cancel") { leave(e) }
                case .asked:
                    asked(e)
                case .crossing:
                    EmptyView()
                case let .landed(c):
                    if spoken {
                        Words(result(c))
                        if e.canAsk { Main("Ask for theirs") { e.ask() } }
                        if e.canAsk { Quiet("Done") { leave(e) } } else { Main("Done") { leave(e) } }
                    }
                case let .refused(byMe):
                    Words(byMe ? "Nothing was sent" : "They said no")
                    Main("Done") { leave(e) }
                case let .failed(why):
                    let (what, help) = trouble(why)
                    Words(what, help)
                    Main("Try again") { begin() }
                    Quiet("Cancel") { leave(e) }
                }
            }
            // The old words are gone before the new ones come.
            .id(e.phase.name)
            .transition(.asymmetric(insertion: .opacity.animation(.easeOut(duration: 0.25).delay(0.14)), removal: .opacity.animation(.easeOut(duration: 0.12))))
        }

        @ViewBuilder private func asked(_ e: Exchange) -> some View {
            let offer = offers.first { $0.id == chosen } ?? offers.first
            // The seal that was scanned is this one's, so only a later proof is a choice.
            let picks = !(isHolder(e)) && offers.count > 1
            // With large text the question scrolls, and the answers stay where they are.
            if size.isAccessibilitySize {
                ScrollView { question(e, offer, picks) }.scrollBounceBehavior(.basedOnSize)
            } else {
                question(e, offer, picks)
            }
            let buttons = size.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 12)) : AnyLayout(HStackLayout(spacing: 12))
            buttons {
                Soft("Don’t show") { e.answer(nil) }
                Main("Show it") { e.answer(offer?.give) }.disabled(offer == nil)
            }
        }

        private func question(_ e: Exchange, _ offer: Offer?, _ picks: Bool) -> some View {
            let who = "\(e.other.isEmpty ? "Someone" : e.other) is asking"
            let what = "They’ll see all of it, with the words you approved it with."
            return VStack(spacing: 18) {
                if size.isAccessibilitySize {
                    // What they'd be showing comes first, where it's seen without scrolling.
                    Words(who)
                    choice(offer, picks)
                    Text(what).multilineTextAlignment(.center)
                    Code(e.code)
                } else {
                    Words(who, what)
                    Code(e.code)
                    choice(offer, picks)
                }
            }
        }

        @ViewBuilder private func choice(_ offer: Offer?, _ picks: Bool) -> some View {
            if let offer {
                if picks {
                    Menu {
                        ForEach(offers) { o in Button(o.title, systemImage: o.symbol) { chosen = o.id } }
                    } label: { row(offer, picks: true) }
                        .buttonStyle(.plain)
                } else {
                    row(offer, picks: false)
                }
            }
        }

        private func row(_ o: Offer, picks: Bool) -> some View {
            HStack(spacing: 12) {
                Image(systemName: o.symbol)
                    .font(.system(size: 18, weight: .semibold))
                    .frame(width: 40, height: 40)
                    .background(accent, in: .rect(cornerRadius: 12))
                VStack(alignment: .leading, spacing: 1) {
                    Text(o.title).fontWeight(.medium)
                    Text(o.detail).font(.subheadline).foregroundStyle(.white.opacity(0.65))
                }
                Spacer(minLength: 0)
                if picks { Image(systemName: "chevron.up.chevron.down").font(.footnote).foregroundStyle(.white.opacity(0.65)) }
            }
            .padding(14)
            .background(.white.opacity(0.08), in: .rect(cornerRadius: 20))
            .accessibilityElement(children: .combine)
        }

        private func result(_ c: Exchange.Crossing) -> String {
            switch (c.verdict, c.leaving) {
            case (.good, true): "They checked it"
            case (.good, false): "Still good"
            case (.named, _): "Named, not proved"
            case (.old, _): "Too old to go by"
            case (_, true): "It didn’t check out"
            case (_, false): "Not good"
            }
        }

        private func trouble(_ why: Exchange.Trouble) -> (String, String?) {
            switch why {
            case .radio(.off): ("Bluetooth is off", "Turn it on in Control Center.")
            case .radio(.notAllowed): ("Bluetooth isn’t allowed", "Allow it for this app in Settings.")
            case .radio(.none): ("There’s no Bluetooth here", nil)
            case .radio(.lost): ("The other phone left", "Nothing was checked.")
            case .nobody: ("No answer", "Keep both phones close, with their screens on.")
            case .garbled: ("Not connected", "What came couldn’t be read, so nothing was checked.")
            case .tooLarge: ("Too large to send", nil)
            }
        }

        private func leave(_ e: Exchange) {
            e.end()
            onDone(e.arrived?.what, e.arrived?.verdict)
        }
    }

    private let accent = Color(.sRGB, red: 0.208, green: 0.361, blue: 0.831)

    private struct Words: View {
        let what: String
        let more: String?
        init(_ what: String, _ more: String? = nil) { self.what = what; self.more = more }
        var body: some View {
            VStack(spacing: 6) {
                Text(what).font(.title2.weight(.semibold))
                if let more { Text(more).font(.subheadline).foregroundStyle(.white.opacity(0.65)) }
            }
            .multilineTextAlignment(.center)
            .accessibilityElement(children: .combine)
        }
    }

    /// The six digits that are the same on both phones.
    private struct Code: View {
        let code: String?
        init(_ code: String?) { self.code = code }
        var body: some View {
            if let code {
                VStack(spacing: 2) {
                    Text("\(code.prefix(3)) \(code.suffix(3))").font(.system(.title3, design: .monospaced).weight(.medium))
                    Text("Same on both phones").font(.caption).foregroundStyle(.white.opacity(0.65))
                }
                .multilineTextAlignment(.center)
                .accessibilityElement(children: .combine)
            }
        }
    }

    private struct Main: View {
        let title: String, action: () -> Void
        init(_ title: String, _ action: @escaping () -> Void) { self.title = title; self.action = action }
        var body: some View { Wide(title: title, ground: accent, action: action) }
    }

    private struct Soft: View {
        let title: String, action: () -> Void
        init(_ title: String, _ action: @escaping () -> Void) { self.title = title; self.action = action }
        var body: some View { Wide(title: title, ground: .white.opacity(0.12), action: action) }
    }

    private struct Wide: View {
        let title: String, ground: Color, action: () -> Void
        var body: some View {
            Button(action: action) {
                Text(title).font(.body.weight(.semibold)).frame(maxWidth: .infinity, minHeight: 50).padding(.horizontal, 12).background(ground, in: .capsule).contentShape(.capsule)
            }
            .buttonStyle(.plain)
        }
    }

    private struct Quiet: View {
        let title: String, action: () -> Void
        init(_ title: String, _ action: @escaping () -> Void) { self.title = title; self.action = action }
        var body: some View {
            Button(action: action) { Text(title).foregroundStyle(.white.opacity(0.75)).frame(minWidth: 88, minHeight: 44).contentShape(.rect) }.buttonStyle(.plain)
        }
    }

    private extension View {
        /// A seal that's waiting to be scanned shouldn't go dark.
        @ViewBuilder func keepsAwake() -> some View {
            #if os(iOS)
                onAppear { UIApplication.shared.isIdleTimerDisabled = true }.onDisappear { UIApplication.shared.isIdleTimerDisabled = false }
            #else
                self
            #endif
        }
    }

    extension Exchange.Phase {
        /// Which phase it is, without what's in it: a crossing changes many times a second.
        var name: String {
            switch self {
            case .meeting: "meeting"
            case .asking: "asking"
            case .asked: "asked"
            case .crossing: "crossing"
            case .landed: "landed"
            case .refused: "refused"
            case .failed: "failed"
            }
        }
    }
#endif
