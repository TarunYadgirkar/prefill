import Foundation

extension VaultDocument {
    // `self` is what the user made of `base`, the copy on their screen; `disk` is what is stored now. What they
    // changed wins, even when it is now empty, and everything else keeps the stored value.
    func applyingEdit(since base: VaultDocument, onto disk: VaultDocument) -> VaultDocument {
        var edited = recordingDeletes(since: base, onDisk: disk)
        edited.education = Self.keepingStored(edited.education, base.education, disk.education)
        edited.experience = Self.keepingStored(experience, base.experience, disk.experience)
        edited.resumes = Self.keepingStored(edited.resumes, base.resumes, disk.resumes)
        for (jurisdiction, entry) in disk.workAuth where workAuth[jurisdiction] == base.workAuth[jurisdiction] {
            edited.workAuth[jurisdiction] = entry
        }

        var stored = disk
        // Facts can share a label, and so a delete key, so the merge can't tell that one of them was removed.
        let removed = Set(base.facts.map(\.id)).subtracting(facts.map(\.id))
        if removed.count <= Self.maxTombstonesPerSave { stored.facts.removeAll { removed.contains($0.id) } }

        var out = edited.merged(with: stored)
        out.identity.setNames(from: identity, base: base.identity, stored: disk.identity)
        // An older screen still shows a name that was cleared on another device since.
        return out.applyingTombstones(out.tombstones ?? [:])
    }

    private static func keepingStored<T: Identifiable & Equatable>(_ mine: [T], _ base: [T], _ disk: [T]) -> [T] {
        mine.map { item in base.contains(item) ? disk.first { $0.id == item.id } ?? item : item }
    }

    // Adds what an import found to `self`, except items the user has deleted here.
    func addingImported(_ imported: VaultDocument) -> (vault: VaultDocument, dropped: Int) {
        let events = tombstones ?? [:]
        let dead = imported.itemKeys().filter { events[$0]?.hasPrefix("d:") == true }
        var out = imported
        // The import may have renamed an entry back to its deleted name; that must not remove the entry.
        for (index, entry) in out.education.enumerated() where dead.contains(Self.key(entry)) {
            if let mine = education.first(where: { $0.id == entry.id }) { out.education[index] = mine }
        }
        for (index, entry) in out.experience.enumerated() where dead.contains(Self.key(entry)) {
            if let mine = experience.first(where: { $0.id == entry.id }) { out.experience[index] = mine }
        }
        return (out.applyingTombstones(events), dead.count)
    }

    // PDFs to remove here and in iCloud. Only an explicit delete counts: a vault that merely lists no resumes
    // may be a lost one.
    public var deletedResumeHashes: Set<String> {
        let hashes = (tombstones ?? [:]).filter { $0.key.hasPrefix("resume:") && $0.value.hasPrefix("d:") }
            .map { String($0.key.dropFirst("resume:".count)) }
        return Set(hashes).subtracting(resumes.map(\.sha256))
    }
}

extension IdentitySection {
    fileprivate mutating func setNames(from mine: IdentitySection, base: IdentitySection, stored: IdentitySection) {
        func pick(_ field: KeyPath<IdentitySection, String?>) -> String? {
            let changed = mine[keyPath: field] != base[keyPath: field]
            return changed || (stored[keyPath: field] ?? "").isEmpty ? mine[keyPath: field] : stored[keyPath: field]
        }
        givenName = mine.givenName != base.givenName || stored.givenName.isEmpty ? mine.givenName : stored.givenName
        familyName = mine.familyName != base.familyName || stored.familyName.isEmpty ? mine.familyName : stored.familyName
        middleName = pick(\.middleName)
        preferredName = pick(\.preferredName)
        pronouns = pick(\.pronouns)
        dateOfBirth = pick(\.dateOfBirth)
    }
}
