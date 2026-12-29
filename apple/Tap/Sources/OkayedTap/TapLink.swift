import Foundation

/// The link a phone reads off a card. The chip writes the end of it anew at every tap.
public struct TapLink: Sendable, Equatable {
    /// The page the card opens in a browser, without what the chip wrote.
    public let page: URL
    /// The 48 characters the chip wrote: which card, how often it's been read, and a MAC over both.
    public let tap: String

    /// Nil for a link that isn't a signing card's. A plain sticker's link is one of those, and anyone can copy it.
    public init?(_ url: URL) {
        guard url.scheme == "https", var parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              let end = parts.percentEncodedFragment, end.hasPrefix("tap=") else { return nil }
        let tap = String(end.dropFirst(4))
        guard tap.utf8.count == 48, [UInt8](hex: tap) != nil, tap.contains(where: { $0 != "0" }) else { return nil }
        parts.percentEncodedFragment = nil
        guard let page = parts.url else { return nil }
        self.page = page
        self.tap = tap
    }
}

extension [UInt8] {
    init?(hex: String) {
        let digits = Array(hex.utf8)
        guard digits.count.isMultiple(of: 2) else { return nil }
        var out: [UInt8] = []
        out.reserveCapacity(digits.count / 2)
        func value(_ c: UInt8) -> UInt8? {
            switch c {
            case 48...57: c - 48
            case 65...70: c - 55
            case 97...102: c - 87
            default: nil
            }
        }
        for i in stride(from: 0, to: digits.count, by: 2) {
            guard let high = value(digits[i]), let low = value(digits[i + 1]) else { return nil }
            out.append(high << 4 | low)
        }
        self = out
    }

    var hex: String { map { ($0 < 16 ? "0" : "") + String($0, radix: 16) }.joined() }

    init?(base64url: String) {
        var text = base64url.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        text += String(repeating: "=", count: (4 - text.count % 4) % 4)
        guard let data = Data(base64Encoded: text) else { return nil }
        self = Array(data)
    }
}
