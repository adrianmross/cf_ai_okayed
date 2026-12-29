import Foundation

public enum RadioTrouble: Equatable, Sendable {
    /// Bluetooth is off.
    case off
    /// The person hasn't let the app use Bluetooth.
    case notAllowed
    /// This device has none, as in the simulator.
    case none
    /// They were connected and aren't any more.
    case lost
}

public enum RadioEvent: Sendable {
    case open
    case message(Data)
    /// Part of a message is here: how long it will be, and how much of it came (0 to 1).
    case partway(length: Int, share: Double)
    /// Part of a message has gone.
    case gone(length: Int, share: Double)
    case closed(RadioTrouble)
}

/// One end of a connection between two phones. It carries messages and keeps nothing secret: `Exchange` does that.
@MainActor public protocol Radio: AnyObject {
    var onEvent: ((RadioEvent) -> Void)? { get set }
    func start()
    func send(_ message: Data)
    /// The two have keys, so longer messages are welcome.
    func trust()
    /// Whoever connected isn't who the seal was for: let go of them and wait for another.
    func again()
    func stop()
}

/// Two ends joined in memory, for tests and for showing both phones on one screen.
@MainActor public final class LoopbackRadio: Radio {
    public var onEvent: ((RadioEvent) -> Void)?
    private weak var other: LoopbackRadio?
    private var outbox = Outbox()
    private var inbox = Inbox()
    private var running = false
    private var pumping = false
    private let packet: Int
    private let delay: Duration

    init(packet: Int, delay: Duration) {
        self.packet = packet
        self.delay = delay
    }

    /// `delay` is how long each packet takes, whatever its size.
    public static func pair(packet: Int = 180, delay: Duration = .milliseconds(15)) -> (LoopbackRadio, LoopbackRadio) {
        let a = LoopbackRadio(packet: packet, delay: delay), b = LoopbackRadio(packet: packet, delay: delay)
        a.other = b
        b.other = a
        return (a, b)
    }

    public func start() {
        running = true
        guard let other, other.running else { return }
        Task { @MainActor in
            other.onEvent?(.open)
            self.onEvent?(.open)
        }
    }

    public func trust() { inbox.most = mostInAMessage }
    public func again() { stop() }

    public func send(_ message: Data) {
        guard running else { return }
        outbox.add(message)
        guard !pumping else { return }
        pumping = true
        Task { @MainActor in
            while running, let next = outbox.next(packet) {
                try? await Task.sleep(for: delay)
                let share = outbox.sent(next)
                onEvent?(.gone(length: outbox.length, share: share))
                other?.receive(next)
            }
            pumping = false
        }
    }

    private func receive(_ packet: Data) {
        guard running else { return }
        guard let events = inbox.events(packet) else { return stop() }
        events.forEach { onEvent?($0) }
    }

    public func stop() {
        guard running else { return }
        running = false
        let other = other
        Task { @MainActor in
            guard let other, other.running else { return }
            other.running = false
            other.onEvent?(.closed(.lost))
        }
    }
}
