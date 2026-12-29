import Foundation
import Testing
@testable import OkayedTap
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

private let tap = "EF963FF7828658A599F3041510671E8894EED9EE65337086"

/// A server that gives prepared answers and keeps what it was asked.
private actor Pretend {
    private var answers: [(String, Int)]
    private(set) var asked: [(path: String, body: String)] = []
    init(_ answers: [(String, Int)]) { self.answers = answers }

    func take(_ request: URLRequest) -> (Data, Int) {
        asked.append((request.url!.path(), String(decoding: request.httpBody ?? Data(), as: UTF8.self)))
        let (body, status) = answers.isEmpty ? ("{}", 500) : answers.removeFirst()
        return (Data(body.utf8), status)
    }
}

private struct Echo: Card {
    func send(_ command: [UInt8]) async throws -> [UInt8] { command + [0x91, 0x00] }
}

private func client(_ server: Pretend) -> TapClient {
    TapClient(base: URL(string: "https://okayed.example.com/api/u/ab")!) { await server.take($0) }
}

private let talk = String(repeating: "ab", count: 16)
private let link = TapLink(URL(string: "https://okayed.example.com/card#tap=\(tap)")!)!

@Test func readsTheLinkOfASigningCardAndNoOther() {
    #expect(link.page.absoluteString == "https://okayed.example.com/card")
    #expect(link.tap == tap)
    for bad in ["https://okayed.example.com/card", "https://okayed.example.com/#sticker=0", "http://okayed.example.com/#tap=\(tap)", "https://okayed.example.com/#tap=\(tap.dropLast())", "https://okayed.example.com/#tap=\(String(repeating: "0", count: 48))"] {
        #expect(TapLink(URL(string: bad)!) == nil, "\(bad)")
    }
}

@Test func carriesTheCardsAnswersAndReturnsTheProof() async throws {
    let server = Pretend([(#"{"talk":"\#(talk)","send":"00a4"}"#, 200), (#"{"talk":"\#(talk)","send":"9071"}"#, 200), (#"{"proof":"Bv_-","live":true}"#, 200)])
    let got = try await client(server).check(link, with: Echo())
    #expect(got == TapProof(bytes: [6, 255, 254], live: true))
    let asked = await server.asked
    #expect(asked.map(\.path) == ["/api/u/ab/tap", "/api/u/ab/tap/\(talk)", "/api/u/ab/tap/\(talk)"])
    #expect(asked[1].body == #"{"heard":"00a49100"}"#)
}

@Test func neverTakesALinkAloneWhenTheCardWasAsked() async {
    let server = Pretend([(#"{"proof":"Bv_-","live":false}"#, 200)])
    await #expect(throws: TapError.refused("The card didn't answer for itself")) { try await client(server).check(link, with: Echo()) }
}

@Test func passesOnWhyItWasRefused() async {
    let server = Pretend([(#"{"error":"this tap was already used"}"#, 409)])
    await #expect(throws: TapError.refused("this tap was already used")) { try await client(server).check(link, with: nil) }
}

@Test func wontLetAServerTalkForever() async {
    let server = Pretend(Array(repeating: (#"{"talk":"\#(talk)","send":"00a4"}"#, 200), count: 60))
    await #expect(throws: TapError.noAnswer) { try await client(server).check(link, with: Echo()) }
    #expect(await server.asked.count == 25)
}

@Test func setsUpACard() async throws {
    let server = Pretend([(#"{"talk":"\#(talk)","send":"00a4"}"#, 201), (#"{"tag":{"uid":"04010203040506"}}"#, 200)])
    try await client(server).setUp(Echo(), uid: [4, 1, 2, 3, 4, 5, 6], at: "grants/ff/tags", page: URL(string: "https://okayed.example.com/card")!, token: "t")
    let asked = await server.asked
    #expect(asked.map(\.path) == ["/api/u/ab/grants/ff/tags", "/api/u/ab/tags/\(talk)"])
    #expect(asked[0].body.contains(#""uid":"04010203040506""#))
}
