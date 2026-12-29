import Foundation

#if canImport(CryptoKit)
    import CryptoKit
#else
    import Crypto
#endif

/// How the two phones agree on keys that only they have.
///
///     reader -> holder   1, then a hash of the reader's key
///     holder -> reader   the holder's key
///     reader -> holder   the reader's key
///
/// The keys come from both, and from the seal, so a photo of the seal and a recording of the radio don't open
/// anything. Someone standing between the phones who also saw the seal could still agree on keys with each. The code
/// both show is what gives that away: the reader's key is promised before the holder's is known, so nobody can go
/// through keys until the two codes match.
struct Handshake {
    static let version: UInt8 = 1

    enum Failure: Error { case notThis, changed }

    let hash: Data
    private let mine = P256.KeyAgreement.PrivateKey()
    private var promised: Data?

    init(hash: Data) { self.hash = hash }

    // MARK: the reader

    var promise: Data { Data([Self.version]) + Self.commit(mine.publicKey.x963Representation) }

    /// The holder's key came: the reader's own to send, and what it opens.
    func answer(to holders: Data) throws -> (key: Data, keys: Keys) {
        let key = mine.publicKey.x963Representation
        return (key, try Keys(mine: mine, theirs: holders, reader: key, holder: holders, hash: hash, isReader: true))
    }

    // MARK: the holder

    mutating func promised(_ message: Data) throws -> Data {
        guard message.count == 33, message.first == Self.version else { throw Failure.notThis }
        promised = Data(message.dropFirst())
        return mine.publicKey.x963Representation
    }

    func opened(by readers: Data) throws -> Keys {
        guard let promised, Self.commit(readers) == promised else { throw Failure.changed }
        return try Keys(mine: mine, theirs: readers, reader: readers, holder: mine.publicKey.x963Representation, hash: hash, isReader: false)
    }

    static func commit(_ key: Data) -> Data {
        Data(SHA256.hash(data: Data("okayed/v0/ble/commit\n".utf8) + key))
    }
}

/// What the two phones share once they've met.
struct Keys {
    /// The same on both phones, and different if anybody stands between them. An approver's key signs it.
    let link: String
    /// Six digits, for two people to compare.
    let code: String
    private let out: SymmetricKey
    private let come: SymmetricKey
    private var sent: UInt64 = 0
    private var got: UInt64 = 0

    init(mine: P256.KeyAgreement.PrivateKey, theirs: Data, reader: Data, holder: Data, hash: Data, isReader: Bool) throws {
        let shared = try mine.sharedSecretFromKeyAgreement(with: P256.KeyAgreement.PublicKey(x963Representation: theirs))
        let transcript = Data(SHA256.hash(data: Data("okayed/v0/ble\n".utf8) + hash + reader + holder))
        let secret = shared.withUnsafeBytes { Data($0) }
        func key(_ what: String, _ count: Int) -> [UInt8] {
            derive(from: secret, salt: hash, info: Data("okayed/v0/ble/\(what)\n".utf8) + transcript, count: count)
        }
        link = hex(transcript)
        let n = key("code", 4).reduce(UInt32(0)) { $0 << 8 | UInt32($1) } % 1_000_000
        let digits = String(n)
        code = String(repeating: "0", count: 6 - digits.count) + digits
        let fromReader = SymmetricKey(data: key("reader", 32)), fromHolder = SymmetricKey(data: key("holder", 32))
        out = isReader ? fromReader : fromHolder
        come = isReader ? fromHolder : fromReader
    }

    /// Messages are numbered, so one that's missing, repeated or out of turn doesn't open.
    private static func nonce(_ n: UInt64) throws -> AES.GCM.Nonce {
        try AES.GCM.Nonce(data: Data(count: 4) + withUnsafeBytes(of: n.bigEndian) { Data($0) })
    }

    mutating func lock(_ message: Data) throws -> Data {
        let box = try AES.GCM.seal(message, using: out, nonce: Self.nonce(sent))
        sent += 1
        return box.ciphertext + box.tag
    }

    mutating func unlock(_ message: Data) throws -> Data {
        guard message.count >= 16 else { throw Handshake.Failure.notThis }
        let box = try AES.GCM.SealedBox(nonce: Self.nonce(got), ciphertext: message.dropLast(16), tag: message.suffix(16))
        let plain = try AES.GCM.open(box, using: come)
        got += 1
        return plain
    }
}
