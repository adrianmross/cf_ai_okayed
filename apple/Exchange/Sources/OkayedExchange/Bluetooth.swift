#if canImport(CoreBluetooth)
    import CoreBluetooth
    import Foundation

    /// The two characteristics of the service a seal names. The service's own id is new for every seal, so these say
    /// nothing to anyone who didn't read it.
    private enum Way {
        /// Reader to holder, written.
        static var toHolder: CBUUID { CBUUID(string: "D2F8D7F4-7B00-4B1D-8953-CA6D795E7D42") }
        /// Holder to reader, notified.
        static var toReader: CBUUID { CBUUID(string: "AA234C44-27C8-4BF5-9487-11B4FCE55919") }
    }

    private func trouble(_ state: CBManagerState) -> RadioTrouble? {
        switch state {
        case .poweredOff: .off
        case .unauthorized: .notAllowed
        case .unsupported: RadioTrouble.none
        default: nil
        }
    }

    /// The phone that shows the seal: it advertises the seal's service and waits for the one that read it.
    @MainActor public final class ShowingRadio: NSObject, Radio {
        public var onEvent: ((RadioEvent) -> Void)?
        private let service: CBUUID
        private var manager: CBPeripheralManager?
        private var down: CBMutableCharacteristic?
        private var reader: CBCentral?
        /// Whoever connected and turned out not to have read the seal.
        private var strangers: Set<UUID> = []
        private var outbox = Outbox()
        private var inbox = Inbox()
        private var length = 0

        public init(seal: Handoff) {
            service = CBUUID(nsuuid: seal.service)
        }

        public func start() {
            manager = CBPeripheralManager(delegate: self, queue: .main)
        }

        public func trust() { inbox.most = mostInAMessage }

        public func send(_ message: Data) {
            outbox.add(message)
            pump()
        }

        private func pump() {
            guard let manager, let down, let reader else { return }
            while let packet = outbox.next(reader.maximumUpdateValueLength) {
                // Full: `peripheralManagerIsReady` says when to go on.
                guard manager.updateValue(packet, for: down, onSubscribedCentrals: [reader]) else { return }
                let share = outbox.sent(packet)
                onEvent?(.gone(length: outbox.length, share: share))
            }
        }

        public func again() {
            if let reader { strangers.insert(reader.identifier) }
            reader = nil
            outbox = Outbox()
            inbox = Inbox()
            advertise()
        }

        public func stop() {
            manager?.stopAdvertising()
            manager?.removeAllServices()
            manager?.delegate = nil
            manager = nil
            reader = nil
        }

        private func advertise() {
            guard let manager, manager.state == .poweredOn, !manager.isAdvertising else { return }
            manager.startAdvertising([CBAdvertisementDataServiceUUIDsKey: [service]])
        }
    }

    extension ShowingRadio: @preconcurrency CBPeripheralManagerDelegate {
        public func peripheralManagerDidUpdateState(_ manager: CBPeripheralManager) {
            if let why = trouble(manager.state) { onEvent?(.closed(why)); return }
            guard manager.state == .poweredOn, down == nil else { return }
            let up = CBMutableCharacteristic(type: Way.toHolder, properties: .writeWithoutResponse, value: nil, permissions: .writeable)
            let down = CBMutableCharacteristic(type: Way.toReader, properties: .notify, value: nil, permissions: .readable)
            self.down = down
            let s = CBMutableService(type: service, primary: true)
            s.characteristics = [up, down]
            manager.add(s)
        }

        public func peripheralManager(_: CBPeripheralManager, didAdd _: CBService, error: (any Error)?) {
            if error == nil { advertise() } else { onEvent?(.closed(.none)) }
        }

        public func peripheralManager(_ manager: CBPeripheralManager, central: CBCentral, didSubscribeTo _: CBCharacteristic) {
            guard reader == nil, !strangers.contains(central.identifier) else { return }
            reader = central
            manager.stopAdvertising()
            manager.setDesiredConnectionLatency(.low, for: central)
            onEvent?(.open)
        }

        public func peripheralManager(_: CBPeripheralManager, central: CBCentral, didUnsubscribeFrom _: CBCharacteristic) {
            guard central.identifier == reader?.identifier else { return }
            reader = nil
            onEvent?(.closed(.lost))
        }

        public func peripheralManager(_: CBPeripheralManager, didReceiveWrite requests: [CBATTRequest]) {
            for r in requests where r.central.identifier == reader?.identifier {
                guard let packet = r.value else { continue }
                guard let events = inbox.events(packet) else { return again() }
                events.forEach { onEvent?($0) }
            }
        }

        public func peripheralManagerIsReady(toUpdateSubscribers _: CBPeripheralManager) { pump() }
    }

    /// The phone that read the seal: it looks for the one phone that answers to it.
    @MainActor public final class ReadingRadio: NSObject, Radio {
        public var onEvent: ((RadioEvent) -> Void)?
        private let service: CBUUID
        private var manager: CBCentralManager?
        private var holder: CBPeripheral?
        private var up: CBCharacteristic?
        private var isOpen = false
        private var outbox = Outbox()
        private var inbox = Inbox()

        public init(seal: Handoff) {
            service = CBUUID(nsuuid: seal.service)
        }

        public func start() {
            manager = CBCentralManager(delegate: self, queue: .main)
        }

        public func trust() { inbox.most = mostInAMessage }

        public func send(_ message: Data) {
            outbox.add(message)
            pump()
        }

        private func pump() {
            guard let holder, let up, isOpen else { return }
            while holder.canSendWriteWithoutResponse, let packet = outbox.next(holder.maximumWriteValueLength(for: .withoutResponse)) {
                holder.writeValue(packet, for: up, type: .withoutResponse)
                let share = outbox.sent(packet)
                onEvent?(.gone(length: outbox.length, share: share))
            }
        }

        public func again() {
            if let holder { manager?.cancelPeripheralConnection(holder) }
            holder = nil
            up = nil
            isOpen = false
            outbox = Outbox()
            inbox = Inbox()
            look()
        }

        public func stop() {
            manager?.stopScan()
            if let holder { manager?.cancelPeripheralConnection(holder) }
            holder?.delegate = nil
            manager?.delegate = nil
            holder = nil
            manager = nil
        }

        private func look() {
            guard let manager, manager.state == .poweredOn, holder == nil else { return }
            manager.scanForPeripherals(withServices: [service])
        }
    }

    extension ReadingRadio: @preconcurrency CBCentralManagerDelegate, @preconcurrency CBPeripheralDelegate {
        public func centralManagerDidUpdateState(_ manager: CBCentralManager) {
            if let why = trouble(manager.state) { onEvent?(.closed(why)) } else { look() }
        }

        public func centralManager(_ manager: CBCentralManager, didDiscover found: CBPeripheral, advertisementData _: [String: Any], rssi _: NSNumber) {
            guard holder == nil else { return }
            holder = found
            found.delegate = self
            manager.stopScan()
            manager.connect(found)
        }

        public func centralManager(_: CBCentralManager, didConnect found: CBPeripheral) {
            found.discoverServices([service])
        }

        public func centralManager(_: CBCentralManager, didFailToConnect _: CBPeripheral, error _: (any Error)?) { again() }

        public func centralManager(_: CBCentralManager, didDisconnectPeripheral gone: CBPeripheral, error _: (any Error)?) {
            guard gone.identifier == holder?.identifier else { return }
            // Before anything was said it's worth another try, for as long as the person waits.
            if isOpen { holder = nil; onEvent?(.closed(.lost)) } else { again() }
        }

        public func peripheral(_ found: CBPeripheral, didDiscoverServices _: (any Error)?) {
            guard let s = found.services?.first(where: { $0.uuid == service }) else { return again() }
            found.discoverCharacteristics([Way.toHolder, Way.toReader], for: s)
        }

        public func peripheral(_ found: CBPeripheral, didDiscoverCharacteristicsFor s: CBService, error _: (any Error)?) {
            guard let up = s.characteristics?.first(where: { $0.uuid == Way.toHolder }), let down = s.characteristics?.first(where: { $0.uuid == Way.toReader }) else { return again() }
            self.up = up
            found.setNotifyValue(true, for: down)
        }

        public func peripheral(_: CBPeripheral, didUpdateNotificationStateFor c: CBCharacteristic, error _: (any Error)?) {
            guard c.isNotifying, !isOpen else { return }
            isOpen = true
            onEvent?(.open)
        }

        public func peripheral(_: CBPeripheral, didUpdateValueFor c: CBCharacteristic, error _: (any Error)?) {
            guard let packet = c.value else { return }
            guard let events = inbox.events(packet) else {
                stop()
                onEvent?(.closed(.lost))
                return
            }
            events.forEach { onEvent?($0) }
        }

        public func peripheralIsReady(toSendWriteWithoutResponse _: CBPeripheral) { pump() }

        public func peripheral(_: CBPeripheral, didModifyServices gone: [CBService]) {
            // The holder took its service away: it left.
            guard isOpen, gone.contains(where: { $0.uuid == service }) else { return }
            stop()
            onEvent?(.closed(.lost))
        }
    }

    public extension Exchange {
        /// An exchange over this device's own Bluetooth. The app's Info.plist needs `NSBluetoothAlwaysUsageDescription`.
        convenience init(bluetooth start: Start, name: String, hasMore: Bool = false, check: @escaping @MainActor (Arrived) async -> Verdict) {
            let radio: any Radio = switch start {
            case let .show(give): ShowingRadio(seal: Handoff(rest: give.rest))
            case let .read(seal): ReadingRadio(seal: seal)
            }
            self.init(start, name: name, hasMore: hasMore, radio: radio, check: check)
        }
    }
#endif
