import Foundation

/// What a check of a proof came to: `SealCheck`'s four, as on the web.
public enum Verdict: String, Sendable, CaseIterable {
    /// Good now.
    case good
    /// It names a permission and says nothing of now.
    case named
    /// Too old to go by.
    case old
    /// Not to be believed, or no longer good.
    case bad
}

/// What one phone gives the other.
public struct Give: Sendable {
    /// The rest, as `packRest` in packages/grant writes it.
    public var rest: Data
    /// The issuer's newest status event, as JSON.
    public var status: Data?
    /// Signs the text with the key of the approver app that said yes, if it's on this phone: an event of kind 4847
    /// with the text as its content, as JSON. It shows that the device that approved is the one that's here.
    public var presence: (@Sendable (String) async -> Data?)?

    public init(rest: Data, status: Data? = nil, presence: (@Sendable (String) async -> Data?)? = nil) {
        self.rest = rest
        self.status = status
        self.presence = presence
    }
}

/// What arrived. It's what the seal meant, and nothing else about it has been checked.
public struct Arrived: Equatable, Sendable {
    public var rest: Data
    public var status: Data?
    /// An event that names this meeting and this proof. Before a screen says the approving device is here, `check` has
    /// to check its signature, and that its key is the approver named in the grant, as `presentIn` in packages/link does.
    public var present: Data?

    public init(rest: Data, status: Data? = nil, present: Data? = nil) {
        self.rest = rest
        self.status = status
        self.present = present
    }
}

/// One thing said between the two, as JSON. The names are those of a link's talk (packages/link), and three more.
enum Said {
    /// Who's asking to see a proof, and whether they have one to show in turn.
    case who(String, has: Bool)
    case no
    /// A proof is on its way: the hash of its rest, so that its seal can be drawn as it arrives.
    case coming(Data)
    case rest(Data, status: Data?, here: Data?)
    /// What the check came to, and in how long it shows.
    case verdict(Verdict, after: TimeInterval)

    static let mostRest = 65_536

    init(_ data: Data) throws {
        guard let o = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { throw Handshake.Failure.notThis }
        func event(_ key: String) throws -> Data? {
            guard let v = o[key] as? [String: Any] else { return nil }
            return try JSONSerialization.data(withJSONObject: v, options: [.sortedKeys, .withoutEscapingSlashes])
        }
        if let who = o["who"] as? String {
            self = .who(Self.name(who), has: o["has"] as? Bool ?? false)
        } else if o["no"] as? Bool == true {
            self = .no
        } else if let hash = (o["coming"] as? String).flatMap(Data.init(b64:)), hash.count == 32 {
            self = .coming(hash)
        } else if let rest = (o["rest"] as? String).flatMap(Data.init(b64:)), rest.count <= Self.mostRest {
            self = .rest(rest, status: try event("status"), here: try event("here"))
        } else if let v = (o["verdict"] as? String).flatMap(Verdict.init(rawValue:)), let ms = o["in"] as? Double, ms.isFinite {
            self = .verdict(v, after: min(3, max(0, ms / 1000)))
        } else {
            throw Handshake.Failure.notThis
        }
    }

    func data() throws -> Data {
        var o: [String: Any]
        switch self {
        case let .who(name, has): o = ["who": name, "has": has]
        case .no: o = ["no": true]
        case let .coming(hash): o = ["coming": hash.b64]
        case let .rest(rest, status, here):
            o = ["rest": rest.b64]
            if let status { o["status"] = try JSONSerialization.jsonObject(with: status) }
            if let here { o["here"] = try JSONSerialization.jsonObject(with: here) }
        case let .verdict(v, after): o = ["verdict": v.rawValue, "in": Int((after * 1000).rounded())]
        }
        return try JSONSerialization.data(withJSONObject: o, options: [.sortedKeys, .withoutEscapingSlashes])
    }

    /// A name from the other phone is only text it chose. One line, no hidden characters, not long.
    static func name(_ raw: String) -> String {
        let plain = String(String.UnicodeScalarView(raw.unicodeScalars.map {
            switch $0.properties.generalCategory {
            case .control, .format, .lineSeparator, .paragraphSeparator: " "
            default: $0
            }
        }))
        return String(String.UnicodeScalarView(plain.trimmingCharacters(in: .whitespaces).unicodeScalars.prefix(60)))
    }
}

/// What the approver's key signs, letter for letter as `JSON.stringify` writes it in packages/link.
func presenceText(link: String, rest: Data, who: String) -> String {
    #"{"v":0,"link":"\#(link)","rest":"\#(hex(Handoff(rest: rest).hash))","who":\#(quoted(who))}"#
}

private func quoted(_ s: String) -> String {
    var out = "\""
    for u in s.unicodeScalars {
        switch u {
        case "\"": out += "\\\""
        case "\\": out += "\\\\"
        default: out.unicodeScalars.append(u) // `Said.name` has already taken out what else would need it
        }
    }
    return out + "\""
}

extension Data {
    /// base64url, without the padding.
    var b64: String {
        base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }

    init?(b64: String) {
        let plain = b64.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        self.init(base64Encoded: plain + String(repeating: "=", count: (4 - plain.count % 4) % 4))
    }
}
