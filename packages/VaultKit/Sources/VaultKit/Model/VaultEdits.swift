import Foundation

extension VaultDocument {
    // `self` is what the user made of `base`, the copy on their screen; `disk` is what is stored now. What they
    // changed wins, even when it is now empty, and everything else keeps the stored value.
    func applyingEdit(since base: VaultDocument, onto disk: VaultDocument) -> VaultDocument {
        recordingDeletes(since: base, onDisk: disk).merged(with: disk)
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
