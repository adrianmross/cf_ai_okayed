import Foundation
import Testing

@testable import OkayedExchange

@MainActor private func wait(_ what: String, _ seconds: Double = 5, until: () -> Bool) async throws {
    let end = Date().addingTimeInterval(seconds)
    while !until() {
        if Date() > end { Issue.record("never: \(what)"); throw CancellationError() }
        try await Task.sleep(for: .milliseconds(4))
    }
}

@MainActor private struct Pair {
    let holder: Exchange
    let reader: Exchange
    let radios: (LoopbackRadio, LoopbackRadio)

    init(_ give: Give, seal: Handoff? = nil, hasMore: Bool = false, delay: Duration = .milliseconds(2), holderChecks: Verdict = .good, readerChecks: @escaping @MainActor (Arrived) async -> Verdict = { _ in .good }) {
        radios = LoopbackRadio.pair(packet: 150, delay: delay)
        holder = Exchange(.show(give), name: "Ada", radio: radios.0, check: { _ in holderChecks })
        reader = Exchange(.read(seal ?? Handoff(rest: give.rest)), name: "Front desk", hasMore: hasMore, radio: radios.1, check: readerChecks)
        for e in [holder, reader] { e.crossingTakes = 0.2; e.notice = 0.05 }
        holder.begin()
        reader.begin()
    }
}

private func bytes(_ n: Int, _ seed: UInt8 = 7) -> Data { Data((0 ..< n).map { UInt8(truncatingIfNeeded: $0 &* 31 &+ Int(seed)) }) }

private func crossing(_ p: Exchange.Phase) -> Exchange.Crossing? {
    switch p { case let .crossing(c), let .landed(c): c; default: nil }
}
private func landed(_ p: Exchange.Phase) -> Bool { if case .landed = p { true } else { false } }

@MainActor @Suite(.serialized) struct ExchangeTests {
    @Test func aProofCrossesAndBothLandTogether() async throws {
        let rest = bytes(5766)
        let status = Data(#"{"kind":4846,"created_at":1798505506,"content":"a/b"}"#.utf8)
        let p = Pair(Give(rest: rest, status: status))
        try await wait("asked") { p.holder.phase == .asked }
        #expect(p.holder.other == "Front desk")
        #expect(p.holder.code != nil && p.holder.code == p.reader.code)
        #expect(p.reader.phase == .asking)
        p.holder.answer(Give(rest: rest, status: status))
        try await wait("a verdict on both") { crossing(p.holder.phase)?.lands != nil && crossing(p.reader.phase)?.lands != nil }
        let h = crossing(p.holder.phase)!, r = crossing(p.reader.phase)!
        #expect(h.leaving && !r.leaving && h.seal == r.seal)
        #expect(abs(h.lands!.timeIntervalSince(r.lands!)) < 0.05)
        try await wait("landed") { landed(p.holder.phase) && landed(p.reader.phase) }
        #expect(p.reader.arrived?.what.rest == rest && p.reader.arrived?.verdict == .good)
        let came = try JSONSerialization.jsonObject(with: p.reader.arrived!.what.status!) as! NSDictionary
        #expect(came == (try JSONSerialization.jsonObject(with: status) as! NSDictionary))
        #expect(!p.holder.canAsk)
    }

    @Test func aFailedCheckShowsOnBoth() async throws {
        let p = Pair(Give(rest: bytes(400)), readerChecks: { _ in .bad })
        try await wait("asked") { p.holder.phase == .asked }
        p.holder.answer(Give(rest: bytes(400)))
        try await wait("landed") { landed(p.holder.phase) && landed(p.reader.phase) }
        #expect(crossing(p.holder.phase)?.verdict == .bad && crossing(p.reader.phase)?.verdict == .bad)
    }

    @Test func somethingElseThanTheSealMeantIsBadWithoutBeingChecked() async throws {
        var checked = false
        let p = Pair(Give(rest: bytes(400)), readerChecks: { _ in checked = true; return .good })
        try await wait("asked") { p.holder.phase == .asked }
        p.holder.answer(Give(rest: bytes(400, 8)))
        try await wait("landed") { landed(p.holder.phase) && landed(p.reader.phase) }
        #expect(crossing(p.holder.phase)?.verdict == .bad && p.reader.arrived?.verdict == .bad && !checked)
    }

    @Test func nothingIsSentAfterANo() async throws {
        let p = Pair(Give(rest: bytes(400)))
        try await wait("asked") { p.holder.phase == .asked }
        p.holder.answer(nil)
        try await wait("refused") { p.reader.phase == .refused(byMe: false) }
        #expect(p.holder.phase == .refused(byMe: true) && p.reader.arrived == nil)
    }

    @Test func theOtherWayAfterwards() async throws {
        let p = Pair(Give(rest: bytes(400)), hasMore: true, holderChecks: .old)
        try await wait("asked") { p.holder.phase == .asked }
        p.holder.answer(Give(rest: bytes(400)))
        try await wait("landed") { landed(p.holder.phase) && landed(p.reader.phase) }
        #expect(p.holder.canAsk && !p.reader.canAsk)
        p.holder.ask()
        try await wait("asked back") { p.reader.phase == .asked }
        #expect(p.reader.other == "Ada")
        p.reader.answer(Give(rest: bytes(900, 3)))
        try await wait("landed again") { landed(p.holder.phase) && landed(p.reader.phase) }
        #expect(p.holder.arrived?.what.rest == bytes(900, 3))
        #expect(crossing(p.reader.phase)?.verdict == .old && crossing(p.reader.phase)?.leaving == true)
        #expect(!p.holder.canAsk && !p.reader.canAsk)
    }

    @Test func anotherSealDoesntConnect() async throws {
        let p = Pair(Give(rest: bytes(400)), seal: Handoff(rest: bytes(3)))
        try await wait("failed") { if case .failed = p.reader.phase { true } else { false } }
        #expect(p.holder.phase != .asked || p.reader.arrived == nil)
    }

    @Test func leavingHalfwayFailsOnTheOther() async throws {
        let p = Pair(Give(rest: bytes(60_000)), delay: .milliseconds(3))
        try await wait("asked") { p.holder.phase == .asked }
        p.holder.answer(Give(rest: bytes(60_000)))
        try await wait("partway") { (crossing(p.reader.phase)?.share ?? 0) > 0.05 }
        #expect(crossing(p.reader.phase)!.share < 1)
        p.holder.end()
        try await wait("lost") { p.reader.phase == .failed(.radio(.lost)) }
        #expect(p.reader.arrived == nil)
    }

    @Test func presenceIsForThisMeetingOnly() async throws {
        for honest in [true, false] {
            let p = Pair(Give(rest: bytes(400)))
            try await wait("asked") { p.holder.phase == .asked }
            p.holder.answer(Give(rest: bytes(400), presence: { text in
                try? JSONSerialization.data(withJSONObject: ["kind": 4847, "content": honest ? text : text + " "])
            }))
            try await wait("landed") { landed(p.reader.phase) }
            #expect(p.reader.arrived?.verdict == (honest ? .good : .bad))
            #expect(p.reader.arrived?.what.present != nil)
        }
    }
}

@Suite struct Pieces {
    @Test func aSealIsReadBack() {
        let h = Handoff(rest: bytes(40))
        #expect(h.seal.count == 33 && h.seal[0] == 9 && Handoff(seal: h.seal) == h)
        #expect(Handoff(seal: [UInt8](repeating: 1, count: 33)) == nil && Handoff(seal: [9, 1]) == nil)
    }

    @Test func packetsGoBackTogether() throws {
        for size in [1, 5, 20, 182, 5000] {
            var out = Outbox(), come = Inbox()
            come.most = mostInAMessage
            let all = [bytes(3), Data(), bytes(4000), bytes(1)]
            all.forEach { out.add($0) }
            var got: [Data] = []
            while let p = out.next(size) { _ = out.sent(p); got += try come.take(p).messages }
            #expect(got == all)
        }
        var strict = Inbox()
        #expect(throws: (any Error).self) { try strict.take(Data([0, 0, 2, 0])) }
    }

    @Test func aChangedOrRepeatedMessageDoesntOpen() throws {
        let hash = Data(repeating: 4, count: 32)
        let reader = Handshake(hash: hash)
        var holder = Handshake(hash: hash)
        let theirs = try holder.promised(reader.promise)
        var (key, r) = try reader.answer(to: theirs)
        var h = try holder.opened(by: key)
        #expect(r.code == h.code && r.link == h.link && r.code.count == 6)
        let one = try r.lock(Data("one".utf8)), two = try r.lock(Data("two".utf8))
        #expect(throws: (any Error).self) { try h.unlock(two) }
        #expect(try h.unlock(one) == Data("one".utf8))
        #expect(throws: (any Error).self) { try h.unlock(one) }
        #expect(try h.unlock(two) == Data("two".utf8))
        key[10] ^= 1
        #expect(throws: (any Error).self) { try holder.opened(by: key) }
    }

    @Test func someoneBetweenGetsTwoCodes() throws {
        let hash = Data(repeating: 4, count: 32)
        let reader = Handshake(hash: hash), toHolder = Handshake(hash: hash)
        var holder = Handshake(hash: hash), toReader = Handshake(hash: hash)
        let r = try reader.answer(to: toReader.promised(reader.promise)).keys
        let holders = try holder.promised(toHolder.promise)
        let h = try holder.opened(by: toHolder.answer(to: holders).key)
        #expect(r.link != h.link)
    }

    @Test func aNameIsOneShortLine() {
        #expect(Said.name(" Front\u{202E}\ndesk ") == "Front  desk")
        #expect(Said.name(String(repeating: "a", count: 90)).count == 60)
    }

    @Test func junkIsRefused() {
        for s in ["", "[]", "{}", #"{"coming":"AA"}"#, #"{"verdict":"great","in":1}"#, #"{"rest":5}"#] {
            #expect(throws: (any Error).self) { try Said(Data(s.utf8)) }
        }
    }
}
