import Foundation
import Testing

@testable import OkayedExchange

#if canImport(CryptoKit)
    import CryptoKit
#else
    import Crypto
#endif

private func unhex(_ s: String) -> Data {
    var out = Data(), rest = Substring(s)
    while !rest.isEmpty { out.append(UInt8(rest.prefix(2), radix: 16)!); rest = rest.dropFirst(2) }
    return out
}

/// The same numbers as packages/grant/test/exchange-vectors.mjs, which works them out with other code.
@Suite struct VectorTests {
    let v: [String: String]
    init() throws {
        v = try JSONDecoder().decode([String: String].self, from: Data(contentsOf: Bundle.module.url(forResource: "vectors", withExtension: "json")!))
    }

    @Test func theSealAndItsService() {
        let h = Handoff(rest: unhex(v["rest"]!))
        #expect(hex(h.seal) == v["seal"])
        #expect(h.service.uuidString.lowercased().replacingOccurrences(of: "-", with: "") == v["service"])
    }

    @Test func theKeys() throws {
        let hash = Handoff(rest: unhex(v["rest"]!)).hash
        let r = try P256.KeyAgreement.PrivateKey(rawRepresentation: unhex(v["readerPrivate"]!))
        let h = try P256.KeyAgreement.PrivateKey(rawRepresentation: unhex(v["holderPrivate"]!))
        let rk = r.publicKey.x963Representation, hk = h.publicKey.x963Representation
        #expect(hex(rk) == v["readerKey"] && hex(hk) == v["holderKey"])
        #expect("01" + hex(Handshake.commit(rk)) == v["promise"])
        var reader = try Keys(mine: r, theirs: hk, reader: rk, holder: hk, hash: hash, isReader: true)
        var holder = try Keys(mine: h, theirs: rk, reader: rk, holder: hk, hash: hash, isReader: false)
        #expect(reader.link == v["link"] && reader.code == v["code"] && holder.code == v["code"])
        let hello = Data(v["message"]!.utf8)
        _ = try reader.lock(hello)
        _ = try holder.lock(hello)
        #expect(hex(try reader.lock(hello)) == v["fromReader"])
        #expect(hex(try holder.lock(hello)) == v["fromHolder"])
    }

    @Test func whatAnApproverSigns() {
        #expect(presenceText(link: v["link"]!, rest: unhex(v["rest"]!), who: v["who"]!) == v["presence"])
    }
}
