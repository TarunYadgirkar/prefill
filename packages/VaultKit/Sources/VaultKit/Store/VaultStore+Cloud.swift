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
        let incoming = try decoder.decode(SubmittedApplication.self, from: payload)
        return try withLock {
            var existing: SubmittedApplication?
            do {
                existing = try loadStoredApplications()?.first { $0.id == incoming.id }
            } catch VaultStoreError.undecodable {
                try moveAside(applicationsURL)
            }
            // Another site's application: the one here moves to a new id, because iCloud's keeps its own.
            if let mine = existing, mine.host != incoming.host {
                try saveApplications((loadStoredApplications() ?? []).map {
                    var out = $0
                    if out.id == mine.id { out.id = UUID().uuidString }
                    return out
                })
                existing = nil
            }
            if existing != incoming {
                _ = try appendApplication(incoming)
                // iCloud's copy can be an earlier step of the form than the one saved here.
                if let existing, existing.submittedAt > incoming.submittedAt { _ = try appendApplication(existing) }
            }
            let merged = try loadStoredApplications()?.first { $0.id == incoming.id }
            return merged == incoming ? Self.sha256(try encoder.encode(incoming)) : nil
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
        let missing = other.itemKeys().subtracting(itemKeys()).filter { events[$0]?.hasPrefix("d:") != true }
        let mine = editTimes
        return !missing.isEmpty || events != (tombstones ?? [:]) || (other.profileEditedAt ?? "") > (profileEditedAt ?? "")
            || other.applyingTombstones(events).editTimes.contains { $0.value > (mine[$0.key] ?? "") }
    }

    private var editTimes: [String: String] {
        var out = ["demographics": policies.demographicsEditedAt ?? "", "default": resumes.first(where: \.isDefault)?.defaultAt ?? ""]
        for edu in education { out[edu.id] = edu.updatedAt }
        for resume in resumes { out[resume.sha256] = resume.updatedAt }
        return out
    }

    // Single values that a merge otherwise leaves as they are here.
    mutating func fillSettings(from other: VaultDocument) {
        if (identity.suffix ?? "").isEmpty { identity.suffix = other.identity.suffix }
        if policies.demographics == PoliciesSection().demographics, policies.savedDemographics == nil,
           policies.demographicsEditedAt == nil {
            policies.demographics = other.policies.demographics
            policies.savedDemographics = other.policies.savedDemographics
        }
    }

    var isBlank: Bool {
        itemKeys().isEmpty && workAuth.isEmpty && identity.profileFields.allSatisfy { ($0 ?? "").isEmpty }
    }
}
