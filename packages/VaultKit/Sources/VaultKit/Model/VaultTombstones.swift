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
            facts.map(Self.key), inbox.map(Self.key), policies.mutedHosts.map { "muted:" + $0 }, Array(identity.filledNames.keys)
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

    // Records what the user removed and added since `previous`. An add is stamped even with no delete known here,
    // so it beats an older delete made on a device this one hasn't synced with yet.
    // Stamps are always later than the ones already known, in case a clock was ahead when those were made.
    public func recordingDeletes(since previous: VaultDocument, onDisk: VaultDocument? = nil) -> VaultDocument {
        let before = previous.itemKeys()
        let after = itemKeys()
        let removed = before.subtracting(after)
        var events = tombstones ?? previous.tombstones ?? [:]
        let known = Self.latestEvents(events, onDisk?.tombstones)
        func stamp(_ key: String) -> String { Self.clock(after: known[key].map { String($0.dropFirst(2)) }) }
        for key in after where !before.contains(key) || events[key]?.hasPrefix("d:") == true {
            events[key] = "a:" + stamp(key)
        }
        if removed.count <= Self.maxTombstonesPerSave {
            for key in removed { events[key] = "d:" + stamp(key) }
        }
        var out = self
        func edited(_ known: String?...) -> String { Self.clock(after: known.compactMap { $0 }.max()) }
        for (index, edu) in education.enumerated() where !previous.education.contains(edu) {
            out.education[index].updatedAt = edited(edu.updatedAt, onDisk?.education.first { $0.id == edu.id }?.updatedAt)
            // Beats an earlier rename on another device, which deletes the old name there.
            events[Self.key(edu)] = "a:" + stamp(Self.key(edu))
        }
        for (key, value) in identity.filledNames where previous.identity.filledNames[key] != value { events[key] = "a:" + stamp(key) }
        for (place, answers) in workAuth where previous.workAuth[place] != answers { events["work:" + place] = "a:" + stamp("work:" + place) }
        out.resumes = stampedResumes(since: previous.resumes, onDisk: onDisk?.resumes ?? [])
        if policies.demographics != previous.policies.demographics || policies.savedDemographics != previous.policies.savedDemographics {
            out.policies.demographicsEditedAt = edited(policies.demographicsEditedAt, onDisk?.policies.demographicsEditedAt)
        }
        out.tombstones = events.isEmpty ? nil : events
        if identity.profileFields != previous.identity.profileFields || workAuth != previous.workAuth {
            out.profileEditedAt = Self.clock(
                after: [profileEditedAt, previous.profileEditedAt, onDisk?.profileEditedAt].compactMap { $0 }.max()
            )
        }
        return out
    }

    private func stampedResumes(since previous: [ResumeMeta], onDisk: [ResumeMeta]) -> [ResumeMeta] {
        var out = resumes
        for (index, resume) in resumes.enumerated() where previous.contains(where: { $0.id == resume.id && !$0.hasSameDetails(as: resume) }) {
            let stored = onDisk.first { $0.id == resume.id }
            out[index].updatedAt = Self.clock(after: [resume, stored].compactMap { $0?.updatedAt }.max())
        }
        // Only a pick counts, not the resume that takes over when the default is deleted.
        if let old = previous.first(where: \.isDefault), resumes.contains(where: { $0.id == old.id }),
           let picked = resumes.firstIndex(where: \.isDefault), resumes[picked].id != old.id {
            let time = Self.clock(after: (resumes + onDisk).compactMap(\.defaultAt).max())
            for index in resumes.indices { out[index].defaultAt = index == picked ? time : nil }
        }
        return out
    }

    // Now, or just past `existing` when that isn't earlier. Facts and pins are stamped in whole seconds.
    static func clock(after existing: String?, wholeSeconds: Bool = false, now date: Date = Date()) -> String {
        let fine = ISO8601DateFormatter()
        fine.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let whole = ISO8601DateFormatter()
        let clock = wholeSeconds ? whole : fine
        let now = clock.string(from: date)
        guard let existing, existing >= now, let date = fine.date(from: existing) ?? whole.date(from: existing) else {
            return now
        }
        // Half a millisecond extra, because formatting can round down.
        return clock.string(from: date.addingTimeInterval(wholeSeconds ? 1 : 0.0015))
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
        out.identity.clearNames(dead)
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

extension ResumeMeta {
    fileprivate func hasSameDetails(as other: ResumeMeta) -> Bool {
        var copy = other
        (copy.isDefault, copy.defaultAt) = (isDefault, defaultAt)
        return copy == self
    }
}

extension IdentitySection {
    var profileFields: [String?] { [givenName, familyName, middleName, preferredName, pronouns, dateOfBirth] }

    // Merging fills an empty name from the other copy, so clearing one is recorded like deleting an item.
    var filledNames: [String: String] {
        let keys = ["name:given", "name:family", "name:middle", "name:preferred", "name:pronouns", "name:birth"]
        return Dictionary(uniqueKeysWithValues: zip(keys, profileFields.map { $0 ?? "" }).filter { !$0.1.isEmpty })
    }

    mutating func clearNames(_ dead: Set<String>) {
        if dead.contains("name:given") { givenName = "" }
        if dead.contains("name:family") { familyName = "" }
        if dead.contains("name:middle") { middleName = nil }
        if dead.contains("name:preferred") { preferredName = nil }
        if dead.contains("name:pronouns") { pronouns = nil }
        if dead.contains("name:birth") { dateOfBirth = nil }
    }

    mutating func takeNonEmptyNames(from newer: IdentitySection, where isNewer: (String) -> Bool) {
        if !newer.givenName.isEmpty, isNewer("name:given") { givenName = newer.givenName }
        if !newer.familyName.isEmpty, isNewer("name:family") { familyName = newer.familyName }
        if let value = newer.middleName, !value.isEmpty, isNewer("name:middle") { middleName = value }
        if let value = newer.preferredName, !value.isEmpty, isNewer("name:preferred") { preferredName = value }
        if let value = newer.pronouns, !value.isEmpty, isNewer("name:pronouns") { pronouns = value }
        if let value = newer.dateOfBirth, !value.isEmpty, isNewer("name:birth") { dateOfBirth = value }
    }
}

extension String {
    var nilIfEmpty: String? { isEmpty ? nil : self }
}
