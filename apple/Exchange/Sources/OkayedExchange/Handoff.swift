import Foundation

#if canImport(CryptoKit)
    import CryptoKit
#else
    import Crypto
#endif

/// A kind 9 seal (docs/handoff.md): 32 bytes that say what the rest has to be, and here also where to listen for it.
public struct Handoff: Equatable, Sendable {
    public static let kind: UInt8 = 9

    /// SHA-256 of the rest, under its own label.
    public let hash: Data

    public init(hash: Data) {
        precondition(hash.count == 32, "a handoff is made from the rest's hash")
        self.hash = Data(hash)
    }

    /// The seal's own hash. A seal that also names a server is read too: the other phone is nearer.
    public init?(seal: [UInt8]) {
        guard seal.count >= 33, seal[0] == Self.kind else { return nil }
        hash = Data(seal[1 ..< 33])
    }

    public init(rest: Data) {
        var h = SHA256()
        h.update(data: Data("okayed/v0/handoff\n".utf8))
        h.update(data: rest)
        hash = Data(h.finalize())
    }

    /// The seal's bytes, with no server named.
    public var seal: [UInt8] { [Self.kind] + hash }

    /// The Bluetooth service the phone showing the seal answers to. Only someone who read the seal can work it out.
    public var service: UUID {
        let b = derive(from: hash, info: Data("okayed/v0/handoff/ble".utf8), count: 16)
        return UUID(uuid: (b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7], b[8], b[9], b[10], b[11], b[12], b[13], b[14], b[15]))
    }
}

/// HKDF-SHA256.
func derive(from secret: Data, salt: Data = Data(), info: Data, count: Int) -> [UInt8] {
    HKDF<SHA256>.deriveKey(inputKeyMaterial: SymmetricKey(data: secret), salt: salt, info: info, outputByteCount: count)
        .withUnsafeBytes { Array($0) }
}

func hex(_ bytes: some Sequence<UInt8>) -> String {
    bytes.map { ($0 < 16 ? "0" : "") + String($0, radix: 16) }.joined()
}
