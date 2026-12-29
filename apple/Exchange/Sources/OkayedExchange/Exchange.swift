import Foundation
import Observation

/// One meeting of two phones, from the seal to both of them showing how a proof checked out.
///
/// The phone that showed the seal gives first. After that either can ask the other, over the same connection. Nothing
/// is given until its person says yes to a name.
@MainActor @Observable public final class Exchange {
    public enum Start: Sendable {
        /// This phone shows the seal of a proof.
        case show(Give)
        /// This phone read the seal, and wants what's behind it.
        case read(Handoff)
    }

    /// A proof on its way from one phone to the other. Both show it at the same moments.
    public struct Crossing: Equatable, Sendable {
        /// From this phone to the other, or the other way.
        public var leaving: Bool
        /// The proof's seal, which both phones draw.
        public var seal: Handoff
        /// When its lines set off, by this phone's clock.
        public var start: Date
        /// How much of it has gone or come, from 0 to 1.
        public var share: Double
        /// What the check came to, and when that shows.
        public var verdict: Verdict?
        public var lands: Date?

        public init(leaving: Bool, seal: Handoff, start: Date, share: Double, verdict: Verdict? = nil, lands: Date? = nil) {
            self.leaving = leaving
            self.seal = seal
            self.start = start
            self.share = share
            self.verdict = verdict
            self.lands = lands
        }
    }

    public enum Trouble: Equatable, Sendable {
        case radio(RadioTrouble)
        /// Nobody was found in time.
        case nobody
        /// The other phone said something this can't read, or somebody changed it on the way.
        case garbled
        /// This proof is too large to send.
        case tooLarge
    }

    public enum Phase: Equatable, Sendable {
        /// Looking for the other phone, or waiting to be found.
        case meeting
        /// This phone asked, and the other's person hasn't answered.
        case asking
        /// The other phone asked. `answer` with what to give, or nothing.
        case asked
        case crossing(Crossing)
        case landed(Crossing)
        case refused(byMe: Bool)
        case failed(Trouble)
    }

    public private(set) var phase: Phase = .meeting
    /// What the other phone calls itself. Nobody has checked it.
    public private(set) var other = ""
    /// Six digits that are the same on both phones when nobody stands between them.
    public private(set) var code: String?
    /// The other phone is still there.
    public private(set) var connected = false
    /// The other phone has a proof this one hasn't asked for yet.
    public private(set) var canAsk = false
    /// What came from the other phone, and what checking it came to.
    public private(set) var arrived: (what: Arrived, verdict: Verdict)?

    public let start: Start
    /// What to call this phone when it asks.
    public let name: String

    /// How long a proof's lines take to cross, and how much notice the other phone gets before the answer shows.
    @ObservationIgnored public var crossingTakes: TimeInterval = 1.9
    @ObservationIgnored public var notice: TimeInterval = 0.3
    /// How long to look for the phone whose seal was read.
    @ObservationIgnored public var patience: TimeInterval = 20

    @ObservationIgnored private let radio: any Radio
    @ObservationIgnored private let check: @MainActor (Arrived) async -> Verdict
    @ObservationIgnored private let hasMore: Bool
    @ObservationIgnored private let hash: Data
    @ObservationIgnored private var hands: Handshake
    @ObservationIgnored private var keys: Keys?
    @ObservationIgnored private var step = 0
    @ObservationIgnored private var spoke = Date()
    /// There and back, by how long the other phone took to answer the first message.
    @ObservationIgnored private var trip: TimeInterval = 0.06
    @ObservationIgnored private var askedBy = ""
    @ObservationIgnored private var answering = false
    @ObservationIgnored private var limit: Task<Void, Never>?
    @ObservationIgnored private var ended = false

    /// `hasMore` says that this phone's person could show a proof too, when it's the one that read the seal.
    public init(_ start: Start, name: String, hasMore: Bool = false, radio: any Radio, check: @escaping @MainActor (Arrived) async -> Verdict) {
        self.start = start
        self.name = Said.name(name)
        self.hasMore = hasMore
        self.radio = radio
        self.check = check
        switch start {
        case let .show(give): hash = Handoff(rest: give.rest).hash
        case let .read(seal): hash = seal.hash
        }
        hands = Handshake(hash: hash)
    }

    private var isReader: Bool { if case .read = start { true } else { false } }

    public func begin() {
        radio.onEvent = { [weak self] in self?.heard($0) }
        if isReader { within(patience, else: .nobody) }
        radio.start()
    }

    /// Leaves. The other phone sees that nobody's there any more.
    public func end() {
        ended = true
        connected = false
        canAsk = false
        limit?.cancel()
        radio.onEvent = nil
        radio.stop()
    }

    /// Asks the other phone for its proof.
    public func ask() {
        guard canAsk, connected else { return }
        canAsk = false
        request()
    }

    /// Answers the other phone's question: with a proof, or with a no.
    public func answer(_ give: Give?) {
        guard phase == .asked, !answering else { return }
        guard let give else {
            say(.no)
            phase = .refused(byMe: true)
            return
        }
        guard give.rest.count <= Said.mostRest else { return fail(.tooLarge) }
        answering = true
        Task {
            defer { answering = false }
            let who = askedBy
            guard let link = keys?.link else { return }
            let here = await give.presence?(presenceText(link: link, rest: give.rest, who: who))
            guard phase == .asked else { return }
            guard let whole = try? Said.rest(give.rest, status: give.status, here: here).data(), whole.count + 16 <= mostInAMessage else { return fail(.tooLarge) }
            let seal = Handoff(rest: give.rest)
            say(.coming(seal.hash))
            say(whole)
            guard !ended else { return }
            // They see the first line half a trip from now, so this phone's leave now.
            phase = .crossing(Crossing(leaving: true, seal: seal, start: Date(), share: 0))
            within(30, else: .radio(.lost))
        }
    }

    // MARK: the radio

    private func heard(_ event: RadioEvent) {
        guard !ended else { return }
        switch event {
        case .open:
            hands = Handshake(hash: hash)
            keys = nil
            step = 0
            spoke = Date()
            if isReader {
                radio.send(hands.promise)
            } else {
                // Somebody who only holds the connection open is in the way of whoever read the seal.
                within(8) { [weak self] in self?.radio.again() }
            }
        case let .message(m):
            do {
                if keys == nil { try meet(m) } else { try hear(Said(keys!.unlock(m))) }
            } catch {
                // Before there are keys it may just be someone else. After, something is wrong.
                if keys == nil, !isReader { radio.again() } else { fail(.garbled) }
            }
        case let .partway(length, share):
            // The rest is the only long thing that's sent.
            if case var .crossing(c) = phase, !c.leaving, c.verdict == nil, length > 200 {
                c.share = max(c.share, share)
                phase = .crossing(c)
            }
        case let .gone(length, share):
            if case var .crossing(c) = phase, c.leaving, length > 200 {
                c.share = max(c.share, share)
                phase = .crossing(c)
            }
        case let .closed(why):
            connected = false
            canAsk = false
            switch phase {
            // Both already know how it went: it only means there's no asking for more.
            case .landed, .refused, .failed: break
            case let .crossing(c) where c.lands != nil: break
            default: fail(.radio(why))
            }
        }
    }

    private func meet(_ m: Data) throws {
        switch (isReader, step) {
        case (true, 0):
            trip = Date().timeIntervalSince(spoke)
            let (key, keys) = try hands.answer(to: m)
            radio.send(key)
            met(keys)
            request()
        case (false, 0):
            radio.send(try hands.promised(m))
            spoke = Date()
            step = 1
        case (false, 1):
            trip = Date().timeIntervalSince(spoke)
            met(try hands.opened(by: m))
        default:
            throw Handshake.Failure.notThis
        }
    }

    private func met(_ keys: Keys) {
        limit?.cancel()
        trip = min(0.5, trip)
        self.keys = keys
        code = keys.code
        connected = true
        radio.trust()
    }

    private func hear(_ said: Said) throws {
        switch (said, phase) {
        case let (.who(who, has), _):
            switch phase {
            case .meeting where !isReader, .landed, .refused: break
            // Both asked at once. The one that read the seal goes first.
            case .asking where !isReader: canAsk = arrived == nil
            case .asking: return
            default: throw Handshake.Failure.notThis
            }
            limit?.cancel()
            askedBy = who
            other = who
            if !isReader, has, arrived == nil { canAsk = true }
            phase = .asked
        case (.no, .asking):
            limit?.cancel()
            phase = .refused(byMe: false)
        case let (.coming(hash), .asking):
            within(60, else: .radio(.lost))
            phase = .crossing(Crossing(leaving: false, seal: Handoff(hash: hash), start: Date(), share: 0))
        case let (.rest(rest, status, here), .crossing(c)) where !c.leaving && c.verdict == nil && arrived == nil:
            limit?.cancel()
            took(rest, status, here, c)
        case let (.verdict(v, after), .crossing(c)) where c.leaving && c.verdict == nil:
            limit?.cancel()
            land(c, v, at: Date().addingTimeInterval(max(0, after - trip / 2)))
        default:
            throw Handshake.Failure.notThis
        }
    }

    // MARK: the proof

    private func request() {
        phase = .asking
        say(.who(name, has: isReader && hasMore))
        within(180, else: .nobody)
    }

    private func took(_ rest: Data, _ status: Data?, _ here: Data?, _ crossing: Crossing) {
        var c = crossing
        c.share = 1
        phase = .crossing(c)
        // The first proof has to be the one whose seal was read. Any proof has to be the one that was announced.
        let meant = Handoff(rest: rest) == c.seal && (!isReader || c.seal.hash == hash)
        let signed = here.map { signs($0, presenceText(link: keys?.link ?? "", rest: rest, who: name)) } ?? true
        let what = Arrived(rest: rest, status: status, present: here)
        // Taken for now, so that a second one is refused.
        arrived = (what, .bad)
        Task {
            let verdict = meant && signed ? await check(what) : .bad
            guard !ended, case let .crossing(now) = phase, now.start == c.start else { return }
            arrived = (what, verdict)
            // The lines finish weaving first, and the other phone hears in time to land with this one.
            let lands = max(c.start.addingTimeInterval(crossingTakes), Date()).addingTimeInterval(notice)
            say(.verdict(verdict, after: lands.timeIntervalSinceNow))
            guard !ended, case let .crossing(still) = phase else { return }
            land(still, verdict, at: lands)
        }
    }

    private func signs(_ event: Data, _ text: String) -> Bool {
        guard let e = try? JSONSerialization.jsonObject(with: event) as? [String: Any] else { return false }
        return e["kind"] as? Int == 4847 && e["content"] as? String == text
    }

    private func land(_ crossing: Crossing, _ verdict: Verdict, at: Date) {
        var c = crossing
        c.verdict = verdict
        c.lands = at
        c.share = 1
        phase = .crossing(c)
        Task {
            try? await Task.sleep(for: .seconds(max(0, at.timeIntervalSinceNow)))
            guard !ended, case .crossing = phase else { return }
            phase = .landed(c)
        }
    }

    // MARK: saying things

    private func say(_ said: Said) {
        guard let data = try? said.data() else { return fail(.garbled) }
        say(data)
    }

    private func say(_ data: Data) {
        guard !ended, let locked = try? keys?.lock(data) else { return fail(.garbled) }
        radio.send(locked)
    }

    private func fail(_ why: Trouble) {
        guard !ended else { return }
        phase = .failed(why)
        end()
    }

    private func within(_ seconds: TimeInterval, else trouble: Trouble) {
        within(seconds) { [weak self] in self?.fail(trouble) }
    }

    private func within(_ seconds: TimeInterval, _ then: @escaping @MainActor () -> Void) {
        limit?.cancel()
        limit = Task {
            try? await Task.sleep(for: .seconds(seconds))
            if !Task.isCancelled { then() }
        }
    }
}
