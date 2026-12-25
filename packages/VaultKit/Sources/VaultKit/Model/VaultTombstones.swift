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
        "phone:" + String(PhoneEntry.comparableDigits(item.value).suffix(10))
    }
    static func key(_ item: AddressEntry) -> String { "address:" + (item.street + "|" + item.city).lowercased() }
    static func key(_ item: LinkEntry) -> String { "link:" + item.url.lowercased() }
    static func key(_ item: EducationEntry) -> String { "education:" + item.school.lowercased() }
    static func key(_ item: ExperienceEntry) -> String { "experience:" + item.company.lowercased() }
    static func key(_ item: ResumeMeta) -> String { "resume:" + item.sha256 }
    static func key(_ item: FactEntry) -> String { "fact:" + item.label.lowercased() + "|" + (item.scope ?? "") }
    static func key(_ item: InboxEntry) -> String { "inbox:" + item.id }

    // Answers can share a label, and schools or jobs a name, so removing one of two leaves its key above in place.
    private var namedEntries: [(id: String, key: String)] {
        facts.map { ($0.id, Self.key($0)) } + education.map { ($0.id, Self.key($0)) } + experience.map { ($0.id, Self.key($0)) }
            + identity.addresses.map { ($0.id, Self.key($0)) }
    }

    func entryIDs(named keys: Set<String>? = nil) -> Set<String> {
        Set(namedEntries.filter { keys?.contains($0.key) ?? true }.map { "id:" + $0.id })
    }

    // When the user last added or changed this entry, as far as `self` knows. "" when it doesn't.
    private func entryTime(_ id: String, edits: [String: EditTime]) -> String {
        let added = tombstones?["id:" + id].map { $0.hasPrefix("a:") ? Self.time($0) : "" } ?? ""
        return max(added, edits[EditSlot.entryPrefix + id].map { $0.isRecorded ? $0.time : "" } ?? "")
    }

    private func entryEdits() -> [String: EditTime] {
        Dictionary(Self.entrySlots([self]).map { ($0.key, editTime($0)) }) { first, _ in first }
    }

    // A merge can leave no entry with a name that had one, or keep an entry whose name was deleted elsewhere. Marks
    // the name to match, because builds from before this know no other mark and would undo the merge.
    mutating func settleNames(of vaults: [VaultDocument]) {
        let left = Set(namedEntries.map(\.key))
        for (id, key) in vaults.flatMap(\.namedEntries) where !left.contains(key) && tombstones?[key]?.hasPrefix("d:") != true {
            let (own, added) = (tombstones?["id:" + id], tombstones?[key].map(Self.time) ?? "")
            let removed = own?.hasPrefix("d:") == true ? Self.time(own ?? "") : ""
            tombstones = Self.latestEvents(tombstones, [key: "d:" + (removed > added ? removed : Self.moment(after: added))])
        }
        let edits = entryEdits()
        for (id, key) in namedEntries where tombstones?[key]?.hasPrefix("d:") == true {
            let kept = max(entryTime(id, edits: edits), Self.moment(after: tombstones?[key].map(Self.time) ?? ""))
            tombstones?[key] = "a:" + kept
        }
    }

    // Records what the user removed and added since `previous`. An add is stamped even with no delete known here,
    // so it beats an older delete made on a device this one hasn't synced with yet.
    // Stamps are always later than the ones already known, in case a clock was ahead when those were made.
    public func recordingDeletes(since previous: VaultDocument, onDisk: VaultDocument? = nil) -> VaultDocument {
        let before = previous.itemKeys()
        let after = itemKeys()
        let removed = before.subtracting(after)
        let removedIDs = previous.entryIDs().subtracting(entryIDs())
        let isMassRemoval = max(removed.count, removedIDs.count) > Self.maxTombstonesPerSave
        var events = tombstones ?? previous.tombstones ?? [:]
        let known = Self.latestEvents(events, onDisk?.tombstones)
        let edited = previous.lastEdits(of: removed.union(removedIDs), known: known)
        func stamp(_ key: String) -> String { Self.clock(after: max(known[key].map(Self.time) ?? "", edited[key] ?? "")) }
        for key in after where !before.contains(key) || events[key]?.hasPrefix("d:") == true {
            events[key] = "a:" + stamp(key)
        }
        // An entry added under a name already in use is a second one, not another device's copy of the first.
        let addedIDs = entryIDs().subtracting(previous.entryIDs())
        for key in entryIDs(named: before).intersection(addedIDs) { events[key] = "a:" + stamp(key) }
        // One that was on the screen all along was deleted elsewhere since, and stays deleted.
        for key in addedIDs where known[key]?.hasPrefix("d:") == true { events[key] = "a:" + stamp(key) }
        if removed.count <= Self.maxTombstonesPerSave {
            for key in removed { events[key] = "d:" + stamp(key) }
        }
        if removedIDs.count <= Self.maxTombstonesPerSave {
            for key in removedIDs { events[key] = "d:" + stamp(key) }
        }
        var out = self
        out.tombstones = events.nilIfEmpty
        return out.recordingEdits(since: previous, stored: onDisk ?? previous, isMassRemoval: isMassRemoval)
    }

    // When each removed entry was last changed, so its delete is stamped past that even if the change came from a
    // device whose clock is ahead.
    private func lastEdits(of removed: Set<String>, known: [String: String]) -> [String: String] {
        var out: [String: String] = [:]
        for (id, key) in namedEntries where removed.contains(key) || removed.contains("id:" + id) {
            let last = [EditSlot.entryPrefix + id, "id:" + id].compactMap { known[$0].map(Self.time) }.max() ?? ""
            for name in [key, "id:" + id] { out[name] = max(out[name] ?? "", last) }
        }
        return out
    }

    // Now, or just past `existing` when that isn't earlier. Facts and pins are stamped in whole seconds.
    static func clock(after existing: String?, wholeSeconds: Bool = false) -> String {
        let fine = ISO8601DateFormatter()
        fine.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let whole = ISO8601DateFormatter()
        let clock = wholeSeconds ? whole : fine
        let now = clock.string(from: Date())
        guard let existing, existing >= now, let date = fine.date(from: existing) ?? whole.date(from: existing) else {
            return now
        }
        // Half a millisecond extra, because formatting can round down.
        return clock.string(from: date.addingTimeInterval(wholeSeconds ? 1 : 0.0015))
    }

    // Just past `time`, whatever the time is now, so that every device settling the same thing writes the same.
    static func moment(after time: String) -> String {
        let fine = ISO8601DateFormatter()
        fine.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return fine.string(from: (fine.date(from: time) ?? .distantPast).addingTimeInterval(0.0015))
    }

    // Per key, the later of the two events wins; on a tie the item is kept.
    static func latestEvents(_ lhs: [String: String]?, _ rhs: [String: String]?) -> [String: String] {
        (lhs ?? [:]).merging(rhs ?? [:]) { first, second in
            let (t1, t2) = (first.dropFirst(2), second.dropFirst(2))
            if t1 != t2 { return t1 > t2 ? first : second }
            return first.hasPrefix("a:") ? first : second
        }
    }

    // Drops what `events` says was deleted. Edit times are read next to the values they came with, so a merge
    // keeps each copy's own events until those are compared.
    func applyingTombstones(_ events: [String: String], keepsOwnEvents: Bool = false) -> VaultDocument {
        var out = self
        if !keepsOwnEvents { out.tombstones = events.nilIfEmpty }
        let dead = Set(events.filter { $0.value.hasPrefix("d:") }.keys)
        guard !dead.isEmpty else { return out }
        let edits = entryEdits()
        // An entry changed after its name was deleted, or added as an extra one with that name, is not the one that
        // was deleted.
        func isDead(_ id: String, _ key: String) -> Bool {
            if let own = events["id:" + id] { return own.hasPrefix("d:") }
            return dead.contains(key) && Self.time(events[key] ?? "") >= entryTime(id, edits: edits)
        }
        out.identity.emails.removeAll { dead.contains(Self.key($0)) }
        out.identity.phones.removeAll { dead.contains(Self.key($0)) }
        out.identity.addresses.removeAll { isDead($0.id, Self.key($0)) }
        out.links.removeAll { dead.contains(Self.key($0)) }
        out.education.removeAll { isDead($0.id, Self.key($0)) }
        out.experience.removeAll { isDead($0.id, Self.key($0)) }
        out.resumes.removeAll { dead.contains(Self.key($0)) }
        out.facts.removeAll { isDead($0.id, Self.key($0)) }
        out.inbox.removeAll { dead.contains(Self.key($0)) }
        out.policies.mutedHosts.removeAll { dead.contains("muted:" + $0) }
        return out
    }
}

extension IdentitySection {
    var profileFields: [String?] { [givenName, familyName, middleName, preferredName, pronouns, dateOfBirth] }
}

extension String {
    var nilIfEmpty: String? { isEmpty ? nil : self }
}
