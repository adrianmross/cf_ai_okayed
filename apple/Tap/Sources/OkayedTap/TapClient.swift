import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// A card that's held to the phone: it's sent a command and answers, status bytes and all.
public protocol Card {
    func send(_ command: [UInt8]) async throws -> [UInt8]
}

public enum TapError: Error, Equatable {
    /// A link that any phone could have copied, so it proves nothing.
    case notASigningCard
    /// The card names an okayed that this app wasn't told to ask.
    case unknownPlace(String)
    /// okayed said no, in words for a person.
    case refused(String)
    case noAnswer
}

/// What a tap came to.
public struct TapProof: Sendable, Equatable {
    /// A seal's bytes: check them as if a camera had read them. Nothing in them has been checked yet.
    public let bytes: [UInt8]
    /// The card itself answered just now. It's okayed's word over this connection, and isn't in the signed bytes.
    public let live: Bool
}

/// A reader's own code, which the answer then has to name. Only a card that shows its whole permission can answer one.
public struct TapChallenge: Sendable, Equatable, Encodable {
    public let code: String
    public let who: String?
    public init(code: String, who: String? = nil) {
        self.code = code
        self.who = who
    }
}

/// Talks to one okayed about a card. The phone passes the card's messages along and never holds its keys.
public struct TapClient: Sendable {
    public typealias Send = @Sendable (URLRequest) async throws -> (Data, Int)

    /// A person's okayed, `https://<host>/api/u/<user>`, or the trial site's address.
    let base: URL
    let send: Send

    public init(base: URL, send: @escaping Send = TapClient.overTheNetwork) {
        self.base = base
        self.send = send
    }

    /// Asks okayed about a tapped card. With `card`, the chip has to answer something new as well, which a link that
    /// was read earlier can't do. A card that then doesn't answer throws: it never falls back to the link alone.
    public func check(_ link: TapLink, with card: (any Card)?, challenge: TapChallenge? = nil) async throws -> TapProof {
        struct Asked: Encodable {
            let tap: String
            let live: Bool
            let challenge: TapChallenge?
        }
        let step = try await finish(try await post("tap", Asked(tap: link.tap, live: card != nil, challenge: challenge)), at: "tap", with: card)
        guard let proof = step.proof, let bytes = [UInt8](base64url: proof), !bytes.isEmpty else { throw TapError.noAnswer }
        let live = step.live ?? false
        guard live || card == nil else { throw TapError.refused("The card didn't answer for itself") }
        return TapProof(bytes: bytes, live: live)
    }

    /// Makes a blank card stand for a permission. `path` is `grants/<id>/tags` with the owner's token, and `page` is
    /// what the card opens on a phone with no app.
    public func setUp(_ card: any Card, uid: [UInt8], at path: String, page: URL, name: String? = nil, token: String? = nil) async throws {
        struct Asked: Encodable {
            let uid: String
            let page: String
            let name: String?
        }
        let step = try await finish(try await post(path, Asked(uid: uid.hex, page: page.absoluteString, name: name), token: token), at: "tags", with: card, token: token)
        guard step.tag != nil else { throw TapError.noAnswer }
    }

    // MARK: -

    private struct Step: Decodable {
        struct Tag: Decodable { let uid: String }
        let talk: String?
        let send: String?
        let proof: String?
        let live: Bool?
        let tag: Tag?
        let error: String?
    }

    /// More than any talk needs, so a server can't keep a card talking.
    private static let most = 24

    private func finish(_ first: Step, at path: String, with card: (any Card)?, token: String? = nil) async throws -> Step {
        struct Heard: Encodable { let heard: String }
        var step = first
        for _ in 0..<Self.most {
            guard let next = step.send else { return step }
            guard let card, let talk = step.talk, talk.utf8.count == 32, [UInt8](hex: talk) != nil, let command = [UInt8](hex: next) else { throw TapError.noAnswer }
            step = try await post("\(path)/\(talk)", Heard(heard: try await card.send(command).hex), token: token)
        }
        throw TapError.noAnswer
    }

    private func post(_ path: String, _ body: some Encodable, token: String? = nil) async throws -> Step {
        var request = URLRequest(url: base.appending(path: path))
        request.httpMethod = "POST"
        // A card is held for a few seconds. An answer that takes longer is no use.
        request.timeoutInterval = 10
        request.setValue("application/json", forHTTPHeaderField: "content-type")
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "authorization") }
        request.httpBody = try JSONEncoder().encode(body)
        let (data, status) = try await send(request)
        guard data.count < 200_000, let step = try? JSONDecoder().decode(Step.self, from: data) else { throw TapError.noAnswer }
        guard (200..<300).contains(status) else { throw step.error.map(TapError.refused) ?? TapError.noAnswer }
        return step
    }

    /// No cookies, nothing kept, and no following a server that sends the phone somewhere nobody allowed.
    public static let overTheNetwork: Send = { request in
        let (data, response) = try await session.data(for: request)
        return (data, (response as? HTTPURLResponse)?.statusCode ?? 0)
    }

    private static let session = URLSession(configuration: .ephemeral, delegate: StayPut(), delegateQueue: nil)

    private final class StayPut: NSObject, URLSessionTaskDelegate {
        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
            completionHandler(nil)
        }
    }
}
