import CryptoKit
import Foundation

// A copy of the links and custom fields on Prefill's contact, kept beside the app's archive and
// synced through the person's private iCloud (AppCloud/), so they can move off Contacts later
// (docs/PAID-ACCOUNT.md). The apps read the card merged with it (CloudMergedGateway): what the
// other device keeps and this contact doesn't hold yet is added, never anything taken away.
// Each entry is one CloudKit record. An entry that left this device's contact becomes a
// tombstone; one that arrived from the other device stays until this contact changes it.
public struct CloudCardCopy: Codable, Sendable, Hashable {
    public enum Body: Codable, Sendable, Hashable {
        case field(CustomField)
        case link(CardEntry)
        case email(CardEntry)
        case phone(CardEntry)
        case address(CardEntry)
        case pin(SitePin)
        case mute(String)
        case usage(UsageEvent)
    }

    public struct Entry: Codable, Sendable, Hashable {
        // Nil once deleted, so the deletion syncs too.
        public let body: Body?
        public let modifiedAt: Date
    }

    public private(set) var entries: [String: Entry] = [:]
    // What this device's contact held at the last mirror. Only a change against it is a change
    // made here, so an edit or deletion that arrived from the other device isn't undone while
    // iCloud Contacts catches up.
    private var lastSeen: [String: Body] = [:]
    // Set when the other device deleted Prefill's iCloud data: this device stops copying
    // until its own data is deleted too, so the deletion isn't undone.
    public private(set) var isStopped = false
    // Set once Prefill's contact has been copied in (CloudMergedGateway's Me-card-only read).
    // Optional, so files written before it still decode.
    private var adoptedPrefillContact: Bool?

    public var hasAdoptedPrefillContact: Bool { adoptedPrefillContact == true }

    public mutating func adoptPrefillContact(_ full: CardRecord, meCard: CardRecord, now: Date) -> [String] {
        guard !isStopped, !hasAdoptedPrefillContact else { return [] }
        adoptedPrefillContact = true
        return savePrefillValues(target: full, meCard: meCard, allowDelete: false, now: now)
    }

    public init() {}

    public static func recordName(_ body: Body) -> String {
        switch body {
        case .field(let field): "f-" + hash(field.id)
        case .link(let link): "l-" + hash(link.key)
        case .email(let entry): "e-" + hash(entry.key)
        case .phone(let entry): "p-" + hash(entry.key)
        case .address(let entry): "a-" + hash(entry.key)
        case .pin(let pin): "pin-" + hash("\(pin.host)|\(pin.kind.rawValue)")
        case .mute(let host): "m-" + hash(host)
        case .usage(let event): "u-" + hash("\(event.valueID.uuidString)|\(event.host)")
        }
    }

    // Takes in what the contact holds now and returns the record names that changed.
    public mutating func mirror(_ card: CardRecord, now: Date) -> [String] {
        guard !isStopped else { return [] }
        let bodies = card.customFields.map(Body.field) + card.links.map(Body.link)
        let current = Dictionary(bodies.map { (Self.recordName($0), $0) }) { first, _ in first }
        // A card read without any links or fields is more likely a failed read of Prefill's
        // contact than the person deleting every one, so it deletes nothing.
        guard !current.isEmpty || lastSeen.isEmpty else { return [] }
        var changed: [String] = []
        for (name, body) in current where lastSeen[name] != body && entries[name]?.body != body {
            entries[name] = Entry(body: body, modifiedAt: now)
            changed.append(name)
        }
        for name in Set(lastSeen.keys).subtracting(current.keys) where entries[name]?.body != nil {
            entries[name] = Entry(body: nil, modifiedAt: now)
            changed.append(name)
        }
        lastSeen = current
        return changed.sorted()
    }

    // What the other device sent: the later change to each record wins.
    public mutating func merge(_ incoming: [String: Entry]) {
        for (name, entry) in incoming where entry.modifiedAt > entries[name]?.modifiedAt ?? .distantPast {
            entries[name] = entry
        }
    }

    // The card with every entry kept here that it doesn't hold yet added after its own, in a
    // fixed order so two reads of the same files give the same record.
    public func merged(into card: CardRecord) -> CardRecord {
        guard !isStopped else { return card }
        let extras = Extras(entries: entries, beyond: card)
        guard !extras.isEmpty else { return card }
        return card
            .replacingCustomFields(with: card.customFields + extras.fields)
            .replacing(.link, with: card.links + extras.links)
            .replacing(.email, with: card.emails + extras.emails)
            .replacing(.phone, with: card.phones + extras.phones)
            .replacing(.address, with: card.addresses + extras.addresses)
    }

    // What the copy holds that the card doesn't, in record name order.
    private struct Extras {
        var fields: [CustomField] = []
        var links: [CardEntry] = []
        var emails: [CardEntry] = []
        var phones: [CardEntry] = []
        var addresses: [CardEntry] = []

        init(entries: [String: Entry], beyond card: CardRecord) {
            let fieldIDs = Set(card.customFields.map(\.id))
            let keys = Set(card.links.map(\.key)), emailKeys = Set(card.emails.map(\.key))
            let phoneKeys = Set(card.phones.map(\.key)), addressKeys = Set(card.addresses.map(\.key))
            for (_, entry) in entries.sorted(by: { $0.key < $1.key }) {
                switch entry.body {
                case .field(let field) where !fieldIDs.contains(field.id): fields.append(field)
                case .link(let link) where !keys.contains(link.key): links.append(link)
                case .email(let entry) where !emailKeys.contains(entry.key): emails.append(entry)
                case .phone(let entry) where !phoneKeys.contains(entry.key): phones.append(entry)
                case .address(let entry) where !addressKeys.contains(entry.key): addresses.append(entry)
                default: break
                }
            }
        }

        var isEmpty: Bool {
            fields.isEmpty && links.isEmpty && emails.isEmpty && phones.isEmpty && addresses.isEmpty
        }
    }

    public var pins: [SitePin] {
        guard !isStopped else { return [] }
        return entries.sorted(by: { $0.key < $1.key }).compactMap {
            if case .pin(let pin) = $0.value.body { return pin }
            return nil
        }
    }

    public var mutedSites: [String] {
        guard !isStopped else { return [] }
        return entries.sorted(by: { $0.key < $1.key }).compactMap {
            if case .mute(let host) = $0.value.body { return host }
            return nil
        }
    }

    public var usage: [UsageEvent] {
        guard !isStopped else { return [] }
        return entries.sorted(by: { $0.key < $1.key }).compactMap {
            if case .usage(let event) = $0.value.body { return event }
            return nil
        }
    }

    public mutating func setPin(_ valueID: UUID?, kind: ContactKind, host: String, now: Date) -> [String] {
        guard !isStopped else { return [] }
        let site = Normalizer.registrableDomain(host)
        let body = Body.pin(SitePin(host: site, kind: kind, valueID: valueID ?? UUID()))
        let name = Self.recordName(body)
        if let valueID {
            let pin = SitePin(host: site, kind: kind, valueID: valueID)
            guard entries[name]?.body != .pin(pin) else { return [] }
            entries[name] = Entry(body: .pin(pin), modifiedAt: now)
            return [name]
        } else {
            guard entries[name]?.body != nil else { return [] }
            entries[name] = Entry(body: nil, modifiedAt: now)
            return [name]
        }
    }

    public mutating func setMuted(_ host: String, isMuted: Bool, now: Date) -> [String] {
        guard !isStopped else { return [] }
        let site = Normalizer.registrableDomain(host)
        let name = Self.recordName(.mute(site))
        if isMuted {
            guard entries[name]?.body != .mute(site) else { return [] }
            entries[name] = Entry(body: .mute(site), modifiedAt: now)
            return [name]
        } else {
            guard entries[name]?.body != nil else { return [] }
            entries[name] = Entry(body: nil, modifiedAt: now)
            return [name]
        }
    }

    public mutating func recordUsage(_ events: [UsageEvent], now: Date) -> [String] {
        guard !isStopped else { return [] }
        var changed: [String] = []
        for event in events {
            let name = Self.recordName(.usage(event))
            if case .usage(let existing) = entries[name]?.body, existing.date >= event.date { continue }
            entries[name] = Entry(body: .usage(event), modifiedAt: max(now, event.date))
            changed.append(name)
        }
        return changed
    }

    public mutating func syncLocalState(
        pins: [SitePin], mutedSites: [String], usage: [UsageEvent], now: Date
    ) -> [String] {
        guard !isStopped else { return [] }
        var changed: [String] = []
        let desiredPins = Dictionary(pins.map { (Self.recordName(.pin($0)), $0) }) { _, new in new }
        for (name, pin) in desiredPins where entries[name]?.body != .pin(pin) {
            entries[name] = Entry(body: .pin(pin), modifiedAt: now)
            changed.append(name)
        }
        for (name, entry) in entries where name.hasPrefix("pin-") && entry.body != nil && desiredPins[name] == nil {
            entries[name] = Entry(body: nil, modifiedAt: now)
            changed.append(name)
        }
        let desiredMutes = Set(mutedSites.map { Normalizer.registrableDomain($0) })
        for site in desiredMutes {
            changed.append(contentsOf: setMuted(site, isMuted: true, now: now))
        }
        for (name, entry) in entries where name.hasPrefix("m-") {
            if case .mute(let host) = entry.body, !desiredMutes.contains(host) {
                entries[name] = Entry(body: nil, modifiedAt: now)
                changed.append(name)
            }
        }
        changed.append(contentsOf: recordUsage(usage, now: now))
        return Array(Set(changed)).sorted()
    }

    public mutating func savePrefillValues(
        target: CardRecord, meCard: CardRecord, allowDelete: Bool, now: Date
    ) -> [String] {
        guard !isStopped else { return [] }
        let meFieldIDs = Set(meCard.customFields.map(\.id))
        let meLinkKeys = Set(meCard.links.map(\.key))
        let meEmailKeys = Set(meCard.emails.map(\.key))
        let mePhoneKeys = Set(meCard.phones.map(\.key))
        let meAddressKeys = Set(meCard.addresses.map(\.key))

        let desired: [Body] =
            target.customFields.filter { !meFieldIDs.contains($0.id) }.map(Body.field)
            + target.links.filter { !meLinkKeys.contains($0.key) }.map(Body.link)
            + target.emails.filter { !meEmailKeys.contains($0.key) }.map(Body.email)
            + target.phones.filter { !mePhoneKeys.contains($0.key) }.map(Body.phone)
            + target.addresses.filter { !meAddressKeys.contains($0.key) }.map(Body.address)

        let desiredByName = Dictionary(desired.map { (Self.recordName($0), $0) }) { first, _ in first }
        var changed: [String] = []
        for (name, body) in desiredByName where entries[name]?.body != body {
            entries[name] = Entry(body: body, modifiedAt: now)
            changed.append(name)
        }
        if allowDelete {
            for (name, entry) in entries where entry.body != nil && desiredByName[name] == nil {
                switch entry.body {
                case .field, .link, .email, .phone, .address:
                    entries[name] = Entry(body: nil, modifiedAt: now)
                    changed.append(name)
                case .pin, .mute, .usage, .none:
                    break
                }
            }
        }
        return changed.sorted()
    }

    public func placement(onCard meCard: CardRecord) -> CardPlacement {
        let onCard: [CardExtra] =
            meCard.emails.map { .entry($0) }
            + meCard.phones.map { .entry($0) }
            + meCard.addresses.map { .entry($0) }
            + meCard.links.map { .entry($0) }
            + meCard.customFields.map { .customField($0) }
        var onPrefill: [CardExtra] = []
        if !isStopped {
            for (_, entry) in entries.sorted(by: { $0.key < $1.key }) {
                switch entry.body {
                case .field(let field): onPrefill.append(.customField(field))
                case .link(let link), .email(let link), .phone(let link), .address(let link):
                    onPrefill.append(.entry(link))
                case .pin, .mute, .usage, .none: break
                }
            }
        }
        return CardPlacement(onCard: onCard, onPrefill: onPrefill, isMinimal: true)
    }

    // The person deleted these in the app while only this copy held them.
    public mutating func forget(_ bodies: [Body], now: Date) -> [String] {
        let names = bodies.map(Self.recordName).filter { entries[$0]?.body != nil }
        for name in names { entries[name] = Entry(body: nil, modifiedAt: now) }
        return names
    }

    public mutating func stop() {
        self = CloudCardCopy()
        isStopped = true
    }

    private static func hash(_ text: String) -> String {
        SHA256.hash(data: Data(text.utf8)).prefix(16).map { String(format: "%02x", $0) }.joined()
    }
}

// The file the iPhone app and the Mac app keep it in. Only the apps write it; "Delete Prefill
// data" removes it.
public struct CloudCardCopyFile: Sendable {
    public static let fileName = "card-copy.json"
    public static let maxPayloadBytes = 16_000

    public let url: URL

    public init(directory: URL) {
        url = directory.appending(path: Self.fileName)
    }

    // A file that doesn't decode throws, so it is never overwritten.
    public func read() throws -> CloudCardCopy {
        guard FileManager.default.fileExists(atPath: url.path(percentEncoded: false)) else { return CloudCardCopy() }
        return try DocumentCoder.decode(CloudCardCopy.self, from: Data(contentsOf: url))
    }

    // Every change to the file goes through here, so the gateway, the iCloud sync and the
    // mirror never write over each other's change. Nil when the file can't be read or written.
    public func update<T>(_ change: (inout CloudCardCopy) -> T) -> T? {
        Self.lock.lock()
        defer { Self.lock.unlock() }
        guard var copy = try? read() else { return nil }
        let result = change(&copy)
        guard (try? write(copy)) != nil else { return nil }
        return result
    }

    private static let lock = NSLock()

    public func write(_ extras: CloudCardCopy) throws {
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try DocumentCoder.encode(extras).write(to: url, options: .atomic)
    }

    public func removeAll() throws {
        do {
            try FileManager.default.removeItem(at: url)
        } catch CocoaError.fileNoSuchFile {
            return
        }
    }

    public static func payload(_ entry: CloudCardCopy.Entry) -> Data? {
        guard let data = try? DocumentCoder.encode(entry), data.count <= maxPayloadBytes else { return nil }
        return data
    }

    // A record from another device must be named for what it holds.
    public static func entry(recordName: String, payload: Data) -> CloudCardCopy.Entry? {
        guard payload.count <= maxPayloadBytes,
              let entry = try? DocumentCoder.decode(CloudCardCopy.Entry.self, from: payload)
        else { return nil }
        if let body = entry.body, CloudCardCopy.recordName(body) != recordName { return nil }
        let prefixes = ["f-", "l-", "e-", "p-", "a-", "pin-", "m-", "u-"]
        guard prefixes.contains(where: { recordName.hasPrefix($0) }) else { return nil }
        return entry
    }
}
