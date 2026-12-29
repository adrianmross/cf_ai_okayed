import Foundation

/// The most either side takes in one message. The rest is at most 64 KB, and it's sent as text.
let mostInAMessage = 128_000

/// Messages cut into packets: four bytes of length, then the message, in as many packets as the radio needs.
struct Outbox {
    private var waiting: [Data] = []
    private var at = 0
    /// How long the message is that a packet was last sent of.
    private(set) var length = 0

    mutating func add(_ message: Data) {
        precondition(message.count <= mostInAMessage)
        let n = UInt32(message.count)
        waiting.append(Data([UInt8(n >> 24), UInt8(n >> 16 & 255), UInt8(n >> 8 & 255), UInt8(n & 255)]) + message)
    }

    /// The next packet, which stays the next until it's `sent`: a radio that's busy hands it back.
    func next(_ most: Int) -> Data? {
        guard let first = waiting.first else { return nil }
        return Data(first.dropFirst(at).prefix(max(1, most)))
    }

    /// How much of the message under way has now gone, from 0 to 1.
    mutating func sent(_ packet: Data) -> Double {
        at += packet.count
        length = waiting[0].count - 4
        let whole = waiting[0].count
        if at < whole { return Double(at) / Double(whole) }
        waiting.removeFirst()
        at = 0
        return 1
    }
}

/// Packets put back together. A length past `most` is refused before anything is kept.
struct Inbox {
    /// Small until the two have keys: anyone near can connect.
    var most = 256
    private var held = Data()

    struct TooLong: Error {}

    /// Whole messages, and how much of the one under way is here: its length and the share of it that came.
    mutating func take(_ packet: Data) throws -> (messages: [Data], partway: (length: Int, share: Double)?) {
        held.append(packet)
        var messages: [Data] = []
        while let n = length {
            guard n <= most else { throw TooLong() }
            guard held.count >= 4 + n else { return (messages, (n, Double(held.count) / Double(4 + n))) }
            messages.append(Data(held.dropFirst(4).prefix(n)))
            held = Data(held.dropFirst(4 + n))
        }
        return (messages, nil)
    }

    /// The same as events, to hand on once this is done with the packet. Nothing when it's too long to be welcome.
    mutating func events(_ packet: Data) -> [RadioEvent]? {
        guard let got = try? take(packet) else { return nil }
        return got.messages.map(RadioEvent.message) + (got.partway.map { [.partway(length: $0.length, share: $0.share)] } ?? [])
    }

    private var length: Int? {
        guard held.count >= 4 else { return nil }
        return held.prefix(4).reduce(0) { $0 << 8 | Int($1) }
    }
}
