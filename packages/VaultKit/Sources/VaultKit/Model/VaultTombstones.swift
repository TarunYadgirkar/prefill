import Foundation

// Merging only adds entries, so an item deleted on one device came back from the other.
// A delete the user makes records the item's key; merges drop keyed items on both sides.
// Keys are by value, not id, because the same email added on two devices has two ids.
extension VaultDocument {
    // A user action removes one item at a time; more at once is a stale or empty copy being saved, not a delete.
    static let maxTombstonesPerSave = 3

    func itemKeys() -> Set<String> {
        let groups: [[String]] = [
            identity.emails.map(Self.key), identity.phones.map(Self.key), identity.addresses.map(Self.key),
            links.map(Self.key), education.map(Self.key), experience.map(Self.key), resumes.map(Self.key),
            facts.map(Self.key), inbox.map(Self.key), policies.mutedHosts.map { "muted:" + $0 }
        ]
        return Set(groups.joined())
    }

    static func key(_ item: EmailEntry) -> String { "email:" + item.value.lowercased() }
    static func key(_ item: PhoneEntry) -> String {
        "phone:" + String(PhoneEntry.normalizedValue(item.value).filter(\.isNumber).suffix(10))
    }
    static func key(_ item: AddressEntry) -> String { "address:" + (item.street + "|" + item.city).lowercased() }
    static func key(_ item: LinkEntry) -> String { "link:" + item.url.lowercased() }
    static func key(_ item: EducationEntry) -> String { "education:" + item.school.lowercased() }
    static func key(_ item: ExperienceEntry) -> String { "experience:" + item.company.lowercased() }
    static func key(_ item: ResumeMeta) -> String { "resume:" + item.sha256 }
    static func key(_ item: FactEntry) -> String { "fact:" + item.label.lowercased() + "|" + (item.scope ?? "") }
    static func key(_ item: InboxEntry) -> String { "inbox:" + item.id }

    // Records what the user removed since `previous`, and marks keys they added back so an older delete
    // from another device doesn't remove them again.
    public func recordingDeletes(since previous: VaultDocument) -> VaultDocument {
        let before = previous.itemKeys()
        let after = itemKeys()
        let removed = before.subtracting(after)
        let clock = ISO8601DateFormatter()
        clock.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let now = clock.string(from: Date())
        var events = tombstones ?? previous.tombstones ?? [:]
        for key in after where events[key]?.hasPrefix("d:") == true { events[key] = "a:" + now }
        if removed.count <= Self.maxTombstonesPerSave {
            for key in removed { events[key] = "d:" + now }
        }
        var out = self
        out.tombstones = events.isEmpty ? nil : events
        return out
    }

    // Per key, the later of the two events wins; on a tie the item is kept.
    static func latestEvents(_ lhs: [String: String]?, _ rhs: [String: String]?) -> [String: String] {
        (lhs ?? [:]).merging(rhs ?? [:]) { first, second in
            let (t1, t2) = (first.dropFirst(2), second.dropFirst(2))
            if t1 != t2 { return t1 > t2 ? first : second }
            return first.hasPrefix("a:") ? first : second
        }
    }

    func applyingTombstones(_ events: [String: String]) -> VaultDocument {
        var out = self
        out.tombstones = events.isEmpty ? nil : events
        let dead = Set(events.filter { $0.value.hasPrefix("d:") }.keys)
        guard !dead.isEmpty else { return out }
        out.identity.emails.removeAll { dead.contains(Self.key($0)) }
        out.identity.phones.removeAll { dead.contains(Self.key($0)) }
        out.identity.addresses.removeAll { dead.contains(Self.key($0)) }
        out.links.removeAll { dead.contains(Self.key($0)) }
        out.education.removeAll { dead.contains(Self.key($0)) }
        out.experience.removeAll { dead.contains(Self.key($0)) }
        out.resumes.removeAll { dead.contains(Self.key($0)) }
        out.facts.removeAll { dead.contains(Self.key($0)) }
        out.inbox.removeAll { dead.contains(Self.key($0)) }
        out.policies.mutedHosts.removeAll { dead.contains("muted:" + $0) }
        return out
    }
}

extension IdentitySection {
    mutating func takeNonEmptyNames(from newer: IdentitySection) {
        if !newer.givenName.isEmpty { givenName = newer.givenName }
        if !newer.familyName.isEmpty { familyName = newer.familyName }
        if let value = newer.middleName, !value.isEmpty { middleName = value }
        if let value = newer.preferredName, !value.isEmpty { preferredName = value }
        if let value = newer.pronouns, !value.isEmpty { pronouns = value }
        if let value = newer.dateOfBirth, !value.isEmpty { dateOfBirth = value }
    }
}
