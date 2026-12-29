#if os(iOS)
@preconcurrency import CoreNFC
import Foundation

/// Holds the phone's NFC reader open for one card. The app needs the NFC entitlement (`TAG`), a reason in
/// `NFCReaderUsageDescription`, and `D2760000850101` in `com.apple.developer.nfc.readersession.iso7816.select-identifiers`.
/// Turn the camera off first.
@MainActor
public final class CardReader: NSObject {
    /// False on an iPad, in the simulator, and in an app without the entitlement: hide the button then.
    public static var isAvailable: Bool { NFCTagReaderSession.readingAvailable }

    private var session: NFCTagReaderSession?
    private var waiting: CheckedContinuation<NFCTag, any Error>?

    /// Reads a card, has okayed ask its chip to answer, and gives back a seal's bytes. `place` says which okayed to ask
    /// for a page, and nil if this app doesn't know it: a card can name any page at all.
    public func read(challenge: TapChallenge? = nil, place: @escaping @Sendable (URL) -> URL?) async throws -> TapProof {
        try await hold(message: "Hold the card to the top of your iPhone.", working: "Checking") { card in
            guard let url = try await card.link(), let link = TapLink(url) else { throw TapError.notASigningCard }
            guard let base = place(link.page) else { throw TapError.unknownPlace(link.page.host() ?? "") }
            return try await TapClient(base: base).check(link, with: card, challenge: challenge)
        }
    }

    /// Sets a blank card up. See `TapClient.setUp`.
    public func setUp(client: TapClient, at path: String, page: URL, name: String? = nil, token: String? = nil) async throws {
        try await hold(message: "Hold a new card to the top of your iPhone, and keep it there.", working: "Setting it up. Keep it there") { card in
            try await client.setUp(card, uid: card.uid, at: path, page: page, name: name, token: token)
        }
    }

    private func hold<T: Sendable>(message: String, working: String, _ work: @Sendable (HeldCard) async throws -> T) async throws -> T {
        guard session == nil else { throw TapError.refused("A card is already being read") }
        guard let made = NFCTagReaderSession(pollingOption: .iso14443, delegate: self, queue: .main) else { throw TapError.refused("This iPhone can't read cards") }
        // Core NFC doesn't mark its session and tags as safe to send, and its async calls run off the main actor.
        nonisolated(unsafe) let opened = made
        session = opened
        defer { session = nil }
        do {
            nonisolated(unsafe) let tag = try await withTaskCancellationHandler {
                try await withCheckedThrowingContinuation { waiting in
                    self.waiting = waiting
                    opened.alertMessage = message
                    opened.begin()
                    if Task.isCancelled { opened.invalidate() }
                }
            } onCancel: {
                opened.invalidate()
            }
            try await opened.connect(to: tag)
            guard let card = HeldCard(tag) else { throw TapError.notASigningCard }
            opened.alertMessage = working
            let out = try await work(card)
            opened.alertMessage = "Done"
            opened.invalidate()
            return out
        } catch {
            opened.invalidate(errorMessage: Self.words(for: error))
            throw error
        }
    }

    private static func words(for error: any Error) -> String {
        switch error as? TapError {
        case .notASigningCard: "Anyone can copy this kind of card."
        case .unknownPlace: "This card belongs to somewhere this app doesn't know."
        case .refused(let why): why
        case .noAnswer, nil: "It couldn't be checked. Try again."
        }
    }

    private func arrived(_ result: Result<NFCTag, any Error>) {
        nonisolated(unsafe) let result = result
        waiting?.resume(with: result)
        waiting = nil
    }
}

// The session was given the main queue, so these all come on it.
extension CardReader: @preconcurrency NFCTagReaderSessionDelegate {
    public func tagReaderSessionDidBecomeActive(_ session: NFCTagReaderSession) {}

    public func tagReaderSession(_ session: NFCTagReaderSession, didInvalidateWithError error: any Error) {
        arrived(.failure(error))
    }

    public func tagReaderSession(_ session: NFCTagReaderSession, didDetect tags: [NFCTag]) {
        // Two at once: which one it was would be a guess.
        guard tags.count == 1, let tag = tags.first else {
            session.alertMessage = "More than one card is there. Hold up just one."
            session.restartPolling()
            return
        }
        arrived(.success(tag))
    }
}

/// The card, whichever of the two ways iOS presents this chip.
struct HeldCard: Card, @unchecked Sendable {
    private enum Kind {
        case iso7816(any NFCISO7816Tag)
        case miFare(any NFCMiFareTag)
    }

    private let kind: Kind
    let uid: [UInt8]

    init?(_ tag: NFCTag) {
        switch tag {
        case .iso7816(let it):
            kind = .iso7816(it)
            uid = Array(it.identifier)
        case .miFare(let it):
            kind = .miFare(it)
            uid = Array(it.identifier)
        default:
            return nil
        }
    }

    func send(_ command: [UInt8]) async throws -> [UInt8] {
        guard let apdu = NFCISO7816APDU(data: Data(command)) else { throw TapError.noAnswer }
        let (data, one, two) = switch kind {
        case .iso7816(let it): try await it.sendCommand(apdu: apdu)
        case .miFare(let it): try await it.sendMiFareISO7816Command(apdu)
        }
        return Array(data) + [one, two]
    }

    /// The link on the card. Reading it is what makes the chip count a tap and sign.
    func link() async throws -> URL? {
        let message = switch kind {
        case .iso7816(let it): try await it.readNDEF()
        case .miFare(let it): try await it.readNDEF()
        }
        return message.records.lazy.compactMap { $0.wellKnownTypeURIPayload() }.first
    }
}
#endif
