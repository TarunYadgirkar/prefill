import Foundation

// A single value the user can change, and when they last did. The time lives in the tombstone map as
// "a:<time>#<fingerprint of the value>", because builds from before this keep and pass on keys they don't know.
// Those builds also pass the key on with their own old value beside it; the fingerprint then doesn't match,
// so the time isn't taken for the old value's.
struct EditSlot {
    static let profilePrefix = "edit:profile:"
    static let entryPrefix = "edit:entry:"

    let key: String
    // nil when there is nothing set.
    let value: (VaultDocument) -> String?
    let copy: (VaultDocument, inout VaultDocument) -> Void

    var isProfile: Bool { key.hasPrefix(Self.profilePrefix) }

    func fingerprint(in vault: VaultDocument) -> String { Self.fingerprint(value(vault) ?? "") }

    static func fingerprint(_ value: String) -> String { "#" + VaultStore.sha256(Data(value.utf8)).prefix(8) }

    func stamp(_ time: String, for vault: VaultDocument) -> String { "a:" + time + fingerprint(in: vault) }
}

struct EditTime {
    var time: String
    var isRecorded: Bool
    var fingerprint: String

    func isNewer(than mine: EditTime) -> Bool {
        if time != mine.time { return time > mine.time }
        return isRecorded && mine.isRecorded && fingerprint > mine.fingerprint
    }
}

extension VaultDocument {
    private static let nameFields: [(String, WritableKeyPath<IdentitySection, String?> & Sendable)] = [
        ("middleName", \.middleName), ("preferredName", \.preferredName), ("pronouns", \.pronouns), ("dateOfBirth", \.dateOfBirth)
    ]
    private static let requiredNameFields: [(String, WritableKeyPath<IdentitySection, String> & Sendable)] = [
        ("givenName", \.givenName), ("familyName", \.familyName)
    ]

    private static let defaultResumeKey = "edit:defaultResume"

    // Entries get a slot only when every one of `vaults` has them: one that is new or gone is not an edit.
    static func editSlots(_ vaults: [VaultDocument]) -> [EditSlot] {
        var out = nameFields.map { name, field in
            EditSlot(key: EditSlot.profilePrefix + name) { $0.identity[keyPath: field]?.nilIfEmpty } copy: {
                $1.identity[keyPath: field] = $0.identity[keyPath: field]
            }
        }
        out += requiredNameFields.map { name, field in
            EditSlot(key: EditSlot.profilePrefix + name) { $0.identity[keyPath: field].nilIfEmpty } copy: {
                $1.identity[keyPath: field] = $0.identity[keyPath: field]
            }
        }
        out += Set(vaults.flatMap(\.workAuth.keys)).sorted().map { place in
            EditSlot(key: EditSlot.profilePrefix + "workAuth:" + place) { $0.workAuth[place].map(json) } copy: {
                $1.workAuth[place] = $0.workAuth[place]
            }
        }
        out.append(EditSlot(key: "edit:selfIdentification") {
            let (policy, saved) = ($0.policies.demographics, $0.policies.savedDemographics)
            let isUnset = saved == nil && policy == PoliciesSection().demographics
            return isUnset ? nil : policy + "|" + (saved.map(json) ?? "")
        } copy: {
            $1.policies.demographics = $0.policies.demographics
            $1.policies.savedDemographics = $0.policies.savedDemographics
        })
        return out + entrySlots(vaults) + resumeSlots(vaults)
    }

    static func entrySlots(_ vaults: [VaultDocument]) -> [EditSlot] {
        entrySlots(vaults, \.education) + entrySlots(vaults, \.experience) + entrySlots(vaults, \.identity.addresses)
    }

    private static func entrySlots<T: NamedEntry>(_ vaults: [VaultDocument], _ list: WritableKeyPath<VaultDocument, [T]>) -> [EditSlot] {
        shared(vaults.map { $0[keyPath: list].map(\.id) }).map { id in
            EditSlot(key: EditSlot.entryPrefix + id) {
                $0[keyPath: list].first { $0.id == id }.map { content($0) }
            } copy: {
                guard let entry = $0[keyPath: list].first(where: { $0.id == id }),
                      let index = $1[keyPath: list].firstIndex(where: { $0.id == id }) else { return }
                $1[keyPath: list][index] = entry
            }
        }
    }

    private static func resumeSlots(_ vaults: [VaultDocument]) -> [EditSlot] {
        let details = shared(vaults.map { $0.resumes.map(\.sha256) }).map { sha in
            EditSlot(key: "edit:resume:" + sha) {
                guard let resume = $0.resumes.first(where: { $0.sha256 == sha }) else { return nil }
                return resume.label + "|" + (resume.graduation.map(json) ?? "")
            } copy: {
                guard let resume = $0.resumes.first(where: { $0.sha256 == sha }),
                      let index = $1.resumes.firstIndex(where: { $0.sha256 == sha }) else { return }
                $1.resumes[index].label = resume.label
                $1.resumes[index].graduation = resume.graduation
            }
        }
        let isDefault = EditSlot(key: defaultResumeKey) { $0.resumes.first(where: \.isDefault)?.sha256 } copy: {
            guard let sha = $0.resumes.first(where: \.isDefault)?.sha256, $1.resumes.contains(where: { $0.sha256 == sha }) else { return }
            for index in $1.resumes.indices { $1.resumes[index].isDefault = $1.resumes[index].sha256 == sha }
        }
        return details + [isDefault]
    }

    private static func shared(_ lists: [[String]]) -> [String] {
        (lists.first ?? []).filter { id in lists.allSatisfy { $0.contains(id) } }
    }

    private static func json(_ value: some Encodable) -> String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        return (try? encoder.encode(value)).map { String(bytes: $0, encoding: .utf8) ?? "" } ?? ""
    }

    private var profileStamps: [String] {
        (tombstones ?? [:]).filter { $0.key.hasPrefix(EditSlot.profilePrefix) }.values.map(Self.time)
    }

    static func time(_ event: String) -> String { String(event.dropFirst(2).prefix { $0 != "#" }) }

    func editTime(_ slot: EditSlot) -> EditTime {
        let fingerprint = slot.fingerprint(in: self)
        if let event = tombstones?[slot.key], event.hasSuffix(fingerprint) {
            return EditTime(time: Self.time(event), isRecorded: true, fingerprint: fingerprint)
        }
        // Older builds have one time for all names and work authorization, and can't tell a cleared name from one
        // never entered. This build moves that time too, so it says something only when it is past every slot's own.
        let shared = profileEditedAt ?? ""
        let isKnown = slot.isProfile && slot.value(self) != nil && shared > (profileStamps.max() ?? "")
        return EditTime(time: isKnown ? shared : "", isRecorded: false, fingerprint: fingerprint)
    }

    func hasNewerEdits(than other: VaultDocument) -> Bool {
        let (mine, theirs) = Self.matchingEntries(other, self)
        return Self.editSlots([mine, theirs]).contains { slot in
            let edit = theirs.editTime(slot)
            return edit.isRecorded && edit.isNewer(than: mine.editTime(slot))
        }
    }

    // `self` already holds the entries of both `mine` and `theirs`; this settles the values they disagree on.
    mutating func takeNewerEdits(of mine: VaultDocument, and theirs: VaultDocument) {
        let isStamping = !(mine.profileStamps + theirs.profileStamps).isEmpty
        var stamps: [String: String] = [:]
        for slot in Self.editSlots([mine, theirs]) {
            let (ours, other) = (mine.editTime(slot), theirs.editTime(slot))
            let isBlank = slot.isProfile && slot.value(mine) == nil && !ours.isRecorded
            let isTaken = other.isNewer(than: ours) || (isBlank && slot.value(theirs) != nil)
            if isTaken { slot.copy(theirs, &self) }
            let (winner, vault) = isTaken ? (other, theirs) : (ours, mine)
            if winner.isRecorded || (isStamping && !winner.time.isEmpty) { stamps[slot.key] = slot.stamp(winner.time, for: vault) }
        }
        // Never lowers a time, even one whose value was lost on an older build, or that build would send it back forever.
        tombstones = Self.latestEvents(tombstones, stamps).nilIfEmpty
        settleDefaultResume(of: [mine, theirs])
    }

    // The resume last picked as the default may have been deleted elsewhere. Devices would each fall back to their own.
    private mutating func settleDefaultResume(of vaults: [VaultDocument]) {
        guard let slot = Self.resumeSlots([self]).last, slot.value(self) != nil, let event = tombstones?[slot.key],
              !event.hasSuffix(slot.fingerprint(in: self)), vaults.contains(where: { $0.lostDefaultResume == event }) else { return }
        let settled = slot.stamp(Self.moment(after: Self.time(event)), for: self)
        tombstones?[slot.key] = settled
    }

    private var lostDefaultResume: String? {
        guard let event = tombstones?[Self.defaultResumeKey] else { return nil }
        let isLost = deletedResumeHashes.contains { event.hasSuffix(EditSlot.fingerprint($0)) }
        return isLost ? event : nil
    }

    // The same school, job or address entered on two devices has two ids. Gives both copies one id, and fills what one
    // left blank from the other, so that an entry just started here doesn't blank out a full one.
    static func matchingEntries(_ mine: VaultDocument, _ theirs: VaultDocument) -> (VaultDocument, VaultDocument) {
        var (mine, theirs) = (mine, theirs)
        match(\.education, &mine, &theirs)
        match(\.experience, &mine, &theirs)
        match(\.identity.addresses, &mine, &theirs)
        return (mine, theirs)
    }

    private static func match<T: NamedEntry>(
        _ list: WritableKeyPath<VaultDocument, [T]>, _ mine: inout VaultDocument, _ theirs: inout VaultDocument
    ) {
        // Two entries with one name are separate, so only a lone one on each side is the same entry. One the user
        // added as an extra is marked, and is never another's copy.
        let events = latestEvents(mine.tombstones, theirs.tombstones)
        func lone(_ entries: [T], notIn others: [T]) -> [T] {
            let named = entries.filter { $0.name != nil && events["id:" + $0.id]?.hasPrefix("a:") != true }
            return named.filter { entry in
                named.filter { $0.name == entry.name }.count == 1 && !others.contains { $0.id == entry.id }
            }
        }
        let (ours, other) = (mine[keyPath: list], theirs[keyPath: list])
        for entry in lone(ours, notIn: other) {
            guard let copy = lone(other, notIn: ours).first(where: { $0.name == entry.name }) else { continue }
            let id = min(entry.id, copy.id)
            mine.replace(entry, in: list, with: entry.filled(from: copy), id: id)
            theirs.replace(copy, in: list, with: copy.filled(from: entry), id: id)
        }
    }

    private mutating func replace<T: NamedEntry>(_ entry: T, in list: WritableKeyPath<VaultDocument, [T]>, with filled: T, id: String) {
        guard let index = self[keyPath: list].firstIndex(where: { $0.id == entry.id }) else { return }
        self[keyPath: list][index] = filled
        self[keyPath: list][index].id = id
        guard var event = tombstones?[EditSlot.entryPrefix + entry.id] else { return }
        if filled != entry, event.hasSuffix(EditSlot.fingerprint(Self.content(entry))) {
            event = "a:" + Self.moment(after: Self.time(event)) + EditSlot.fingerprint(Self.content(filled))
        }
        tombstones = Self.latestEvents(tombstones, [EditSlot.entryPrefix + id: event])
    }

    private static func content(_ entry: some NamedEntry) -> String {
        var copy = entry
        copy.id = ""
        return json(copy)
    }

    // For changes the user didn't make, such as an import filling in an entry: the entry's edit time still counts.
    func keepingEditTimes(of previous: VaultDocument) -> VaultDocument {
        var out = self
        for slot in Self.editSlots([self, previous]) where slot.value(previous) != nil && slot.value(self) != slot.value(previous) {
            let edit = previous.editTime(slot)
            if edit.isRecorded { out.tombstones?[slot.key] = slot.stamp(Self.moment(after: edit.time), for: self) }
        }
        return out
    }

    // Stamps what the user changed since `previous`, and takes everything else from `stored`, which may be newer.
    func recordingEdits(since previous: VaultDocument, stored: VaultDocument, isMassRemoval: Bool) -> VaultDocument {
        var out = self
        let changed = changedSlots(since: previous, isMassRemoval: isMassRemoval)
        let isProfileChanged = changed.contains(where: \.isProfile)
        let changedKeys = Set(changed.map(\.key))
        var stamps: [String: String] = [:]
        for slot in Self.editSlots([self, previous]) where !changedKeys.contains(slot.key) {
            let edit = stored.editTime(slot)
            guard slot.value(stored) != nil || edit.isRecorded else { continue }
            slot.copy(stored, &out)
            // The shared time is about to move past this one.
            if isProfileChanged, slot.isProfile, !edit.time.isEmpty { stamps[slot.key] = slot.stamp(edit.time, for: stored) }
        }
        let shared = [profileEditedAt, previous.profileEditedAt, stored.profileEditedAt].compactMap { $0 }
        let profileTime = Self.clock(after: (shared + profileStamps + stored.profileStamps).max())
        if isProfileChanged { out.profileEditedAt = profileTime }
        // New entries too, so that a school, job or address added on two devices ends up as the later one on both.
        let added = Self.entrySlots([self]).filter { $0.value(previous) == nil }
        let known = Self.latestEvents(tombstones, stored.tombstones)
        for slot in changed + added {
            let last = known[slot.key].map(Self.time)
            // With the default deleted another resume takes over by itself, so one picked on another device wins over it.
            let isByItself = slot.key == Self.defaultResumeKey && !resumes.contains { $0.sha256 == slot.value(previous) }
            let time = isByItself ? Self.moment(after: last ?? "") : Self.clock(after: last)
            stamps[slot.key] = slot.stamp(slot.isProfile ? profileTime : time, for: self)
        }
        out.tombstones = Self.latestEvents(tombstones, stamps).nilIfEmpty
        return out
    }

    private func changedSlots(since previous: VaultDocument, isMassRemoval: Bool) -> [EditSlot] {
        var changed = Self.editSlots([self, previous]).filter { $0.value(self) != $0.value(previous) }
        // Only a switch from one default to another is a choice: the first resume becomes the default by itself, and
        // the last one's delete mark says enough.
        changed.removeAll { $0.key == Self.defaultResumeKey && ($0.value(self) == nil || $0.value(previous) == nil) }
        let emptied = changed.filter { $0.value(self) == nil }
        let isWiped = isBlank && emptied.count > 1
        if isMassRemoval || isWiped || emptied.count > Self.maxTombstonesPerSave { changed.removeAll { $0.value(self) == nil } }
        return changed
    }
}

extension Dictionary {
    var nilIfEmpty: Self? { isEmpty ? nil : self }
}
