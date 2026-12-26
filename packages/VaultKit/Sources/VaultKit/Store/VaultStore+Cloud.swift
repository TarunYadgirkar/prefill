import Foundation

extension VaultStore {
    public nonisolated var cloudLedgerURL: URL { directory.appending(path: "cloud-uploads-v2.json") }
    public nonisolated var cloudStateURL: URL { directory.appending(path: "cloud-sync-v2.bin") }

    // False when there is one that is locked, as before the first unlock: it may say that syncing is paused.
    public func canReadCloudLedger() -> Bool {
        !FileManager.default.fileExists(atPath: cloudLedgerURL.path(percentEncoded: false)) || (try? Data(contentsOf: cloudLedgerURL)) != nil
    }

    public func loadCloudLedger() -> CloudSyncLedger? {
        (try? Data(contentsOf: cloudLedgerURL)).flatMap { try? decoder.decode(CloudSyncLedger.self, from: $0) }
    }

    public func saveCloudLedger(_ ledger: CloudSyncLedger) throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try encoder.encode(ledger).write(to: cloudLedgerURL, options: .atomic)
    }

    public func cloudItems() -> CloudItems {
        var out = CloudItems()
        do {
            if let vault = try loadStoredVault() {
                out.present[CloudSyncLedger.vaultName] = Self.sha256(try encoder.encode(vault))
                for sha in vault.resumes.map(\.sha256) {
                    let name = CloudSyncLedger.resumeName(sha)
                    let isHere = FileManager.default.fileExists(atPath: resumeFileURL(sha256: sha).path(percentEncoded: false))
                    if isHere { out.present[name] = sha } else { out.missingResumes.insert(name) }
                }
                out.deleted = Set(vault.deletedResumeHashes.map(CloudSyncLedger.resumeName))
            } else {
                out.isVaultLost = true
            }
        } catch VaultStoreError.undecodable {
            out.isVaultLost = true
        } catch {}
        do {
            for (name, payload) in try applicationPayloads() { out.present[name] = Self.sha256(payload) }
        } catch VaultStoreError.undecodable {
            out.areApplicationsLost = true
        } catch {
            out.canReadApplications = false
        }
        return out
    }

    // Record name -> JSON to upload.
    public func applicationPayloads() throws -> [String: Data] {
        try (loadStoredApplications() ?? []).reduce(into: [:]) {
            $0[CloudSyncLedger.applicationName($1.id)] = try encoder.encode($1)
        }
    }

    public struct VaultUpload: Sendable, Equatable {
        public var payload: Data
        public var hash: String
        public var restoredItems = false
    }

    // What to send in place of `server`, the copy iCloud is known to hold. nil when sending could lose data.
    public func vaultUpload(replacing server: Data?) throws -> VaultUpload? {
        try withLock {
            guard var vault = try loadStoredVault() else { return nil }
            var restored = false
            if let server {
                guard let theirs = try? decoder.decode(VaultDocument.self, from: server) else { return nil }
                // Merging every time would undo edits that merges can't express, such as a cleared name.
                if isVaultNew || vault.isMissingItems(of: theirs) {
                    guard try mergeRemoteVault(server) != .unreadable, let merged = try loadStoredVault() else { return nil }
                    restored = merged != vault
                    vault = merged
                }
            }
            let payload = try encoder.encode(vault)
            return VaultUpload(payload: payload, hash: Self.sha256(payload), restoredItems: restored)
        }
    }

    public func vaultMatchedCloud() { try? FileManager.default.removeItem(at: newVaultURL) }

    public struct CloudVaultMerge: Sendable, Equatable {
        public var outcome: MergeOutcome
        // The hash of the vault here before the merge.
        public var hashBefore: String?
        // The hash of the vault here now, when iCloud's copy already has everything in it.
        public var coveredHash: String?
    }

    // isTakenIn: an earlier merge or upload already covered this payload, so it is merged only to restore what got lost here.
    public func mergeVaultFromCloud(_ payload: Data, isTakenIn: Bool = false) throws -> CloudVaultMerge {
        try withLock {
            let current = try? loadStoredVault()
            let theirs = try? decoder.decode(VaultDocument.self, from: payload)
            var out = CloudVaultMerge(outcome: .unchanged, hashBefore: current.flatMap { try? encoder.encode($0) }.map(Self.sha256))
            let isCovered = if isTakenIn, !isVaultNew, let current, let theirs { !current.isMissingItems(of: theirs) } else { false }
            if !isCovered { out.outcome = try mergeRemoteVault(payload) }
            if out.outcome != .unreadable, let theirs, let vault = try loadStoredVault(), !theirs.isMissingItems(of: vault) {
                out.coveredHash = Self.sha256(try encoder.encode(vault))
            }
            return out
        }
    }

    // Returns the stored application's hash when iCloud's copy already matches it.
    public func mergeRemoteApplication(_ payload: Data) throws -> String? {
        try mergeRemoteApplications([payload])[0].get()
    }

    // Takes in many of iCloud's copies, loading and saving the list once: loading it checks every saved answer, which
    // takes long enough that doing it per record kept a batch of 50 busy for most of a minute.
    // For each payload, in order: the stored application's hash when iCloud's copy already matches it.
    public func mergeRemoteApplications(_ payloads: [Data]) throws -> [Result<String?, any Error>] {
        let incoming = payloads.map { payload in Result { try decoder.decode(SubmittedApplication.self, from: payload) } }
        // A file here that doesn't decode is set aside only for something to take its place.
        guard incoming.contains(where: { (try? $0.get()) != nil }) else { return incoming.map { $0.map { _ in nil } } }
        return try withLock {
            var stored: [SubmittedApplication]
            do {
                stored = try loadStoredApplications() ?? []
            } catch VaultStoreError.undecodable {
                try moveAside(applicationsURL)
                stored = []
            }
            var list = stored
            var out: [Result<String?, any Error>] = []
            for result in incoming {
                guard case .success(let app) = result else {
                    out.append(result.map { _ in nil })
                    continue
                }
                // Another site's application: the one here moves to a new id, because iCloud's keeps its own.
                if let index = list.firstIndex(where: { $0.id == app.id && $0.host != app.host }) { list[index].id = UUID().uuidString }
                let existing = list.first { $0.id == app.id }
                if existing != app {
                    list = Self.appending(app, to: list)
                    // iCloud's copy can be an earlier step of the form than the one saved here.
                    if let existing, existing.submittedAt > app.submittedAt { list = Self.appending(existing, to: list) }
                }
                let merged = list.first { $0.id == app.id }
                out.append(Result { merged == app ? Self.sha256(try encoder.encode(app)) : nil })
            }
            if list != stored { try saveApplications(list) }
            return out
        }
    }

    // Something here doesn't decode, so nothing can be saved until it is set aside or restored from iCloud.
    public func hasUndecodableFiles() -> Bool {
        do {
            _ = try loadStoredVault()
            _ = try loadStoredApplications()
        } catch VaultStoreError.undecodable {
            return true
        } catch {}
        return false
    }
}

extension VaultDocument {
    // True when `other` has entries or newer edits this one lacks and no delete explains it.
    func isMissingItems(of other: VaultDocument) -> Bool {
        let events = Self.latestEvents(tombstones, other.tombstones)
        let both = merged(with: other)
        let missing = both.itemKeys().subtracting(itemKeys())
        return !missing.isEmpty || events != (tombstones ?? [:]) || (other.profileEditedAt ?? "") > (profileEditedAt ?? "")
            || other.hasNewerEdits(than: self) || !hasSameEntries(as: both)
    }

    // What merging may change with no new key to show for it.
    private func hasSameEntries(as other: VaultDocument) -> Bool {
        facts == other.facts && education == other.education && experience == other.experience
            && identity.addresses == other.identity.addresses && resumes == other.resumes
    }

    // Single values that a merge otherwise leaves as they are here.
    mutating func fillSettings(from other: VaultDocument) {
        if (identity.suffix ?? "").isEmpty { identity.suffix = other.identity.suffix }
        let isUnset = policies.demographics == PoliciesSection().demographics && policies.savedDemographics == nil
        if isUnset, tombstones?["edit:selfIdentification"] == nil {
            policies.demographics = other.policies.demographics
            policies.savedDemographics = other.policies.savedDemographics
        }
    }

    var isBlank: Bool {
        itemKeys().isEmpty && workAuth.isEmpty && identity.profileFields.allSatisfy { ($0 ?? "").isEmpty }
    }
}
