// swiftlint:disable file_length type_body_length
import CryptoKit
import Foundation

public struct KeyboardItem: Codable, Sendable, Equatable, Identifiable {
    public var id: String
    public var label: String
    public var value: String
    public var category: String

    public init(id: String, label: String, value: String, category: String) {
        self.id = id
        self.label = label
        self.value = value
        self.category = category
    }
}

public struct KeyboardSnapshot: Codable, Sendable, Equatable {
    public var updatedAt: String
    public var items: [KeyboardItem]

    public init(updatedAt: String = ISO8601DateFormatter().string(from: Date()), items: [KeyboardItem] = []) {
        self.updatedAt = updatedAt
        self.items = items
    }

    public static func from(_ vault: VaultDocument) -> KeyboardSnapshot {
        var out: [KeyboardItem] = []
        if !vault.identity.fullName.isEmpty {
            out.append(KeyboardItem(id: "name", label: "Name", value: vault.identity.fullName, category: "Identity"))
        }
        for e in vault.identity.emails.prefix(4) {
            out.append(KeyboardItem(id: e.id, label: e.role.rawValue.capitalized, value: e.value, category: "Email"))
        }
        for p in vault.identity.phones.prefix(3) {
            out.append(KeyboardItem(id: p.id, label: p.role.rawValue.capitalized, value: p.value, category: "Phone"))
        }
        for l in vault.links.prefix(5) {
            out.append(KeyboardItem(id: l.id, label: l.kind.displayName, value: l.url, category: "Link"))
        }
        if let edu = vault.education.first, !edu.school.isEmpty {
            out.append(KeyboardItem(id: edu.id, label: "School", value: edu.school, category: "Education"))
        }
        for f in vault.facts.prefix(12) {
            out.append(KeyboardItem(id: f.id, label: f.label, value: f.value, category: "Fact"))
        }
        return KeyboardSnapshot(updatedAt: vault.updatedAt, items: out)
    }
}

public actor VaultStore {
    public nonisolated let directory: URL
    public nonisolated let keyboardDirectory: URL?
    let encoder: JSONEncoder
    let decoder: JSONDecoder
    private var holdsLock = false
    private var wasDeleted = false

    public init(directory: URL, keyboardDirectory: URL? = nil) {
        self.directory = directory
        self.keyboardDirectory = keyboardDirectory
        let enc = JSONEncoder()
        enc.outputFormatting = [.sortedKeys]
        self.encoder = enc
        self.decoder = JSONDecoder()
    }

    public static func shared(appGroup: String, keyboardGroup: String? = nil) -> VaultStore {
        let base = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup)
            ?? URL.applicationSupportDirectory.appending(path: "PrefillV2", directoryHint: .isDirectory)
        let kb = keyboardGroup.flatMap { FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: $0) }
        return VaultStore(directory: base, keyboardDirectory: kb)
    }

    public var vaultURL: URL { directory.appending(path: "vault-v2.json") }
    public var applicationsURL: URL { directory.appending(path: "applications-v2.json") }
    public var sheetSettingsURL: URL { directory.appending(path: "google-sheet-v2.json") }
    public var resumesDirectory: URL { directory.appending(path: "ResumesV2", directoryHint: .isDirectory) }
    // There while the vault file was made from nothing and hasn't been matched with iCloud: it may replace one that got lost.
    var newVaultURL: URL { directory.appending(path: "vault-v2.new") }
    var isVaultNew: Bool { FileManager.default.fileExists(atPath: newVaultURL.path(percentEncoded: false)) }
    private var lockURL: URL { directory.appending(path: "vault-v2.lock") }
    public var legacyMigrationMarkerURL: URL { directory.appending(path: "legacy-migrated-v2.marker") }

    public func hasLegacyMigrationRun() -> Bool {
        FileManager.default.fileExists(atPath: legacyMigrationMarkerURL.path(percentEncoded: false))
    }

    public func markLegacyMigrationDone() throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try Data("ok\n".utf8).write(to: legacyMigrationMarkerURL, options: .atomic)
    }

    public var learnedAnswersMarkerURL: URL { directory.appending(path: "legacy-answers-migrated-v2.marker") }

    // Hashes of the v1 files already imported, kept while another one still can't be read.
    public var legacyFilesReadURL: URL { directory.appending(path: "legacy-files-read-v2.json") }

    public struct LegacyImport: Sendable, Equatable {
        public var vaultItems = 0
        public var applicationIDs: [String] = []
        public var importedSheet = false
        public var failedReads: [String] = []
        public var ranFullMigration = false
    }

    // Merges v1 data into this store; never overwrites v2 data and never touches the legacy files.
    // Each marker is set only once every legacy file that exists was read, so a failed read retries next launch
    // without importing the others again.
    public func importLegacy(from directories: [URL]) throws -> LegacyImport {
        try withLock { try importLegacyLocked(from: directories) }
    }

    private func importLegacyLocked(from directories: [URL]) throws -> LegacyImport {
        var out = LegacyImport()
        let files = FileManager.default
        if !hasLegacyMigrationRun() {
            out.ranFullMigration = true
            let current = try loadStoredVault() ?? .empty()
            let res = LegacyPrefillMigrator.migrate(
                from: directories, into: current, alreadyRead: loadLegacyFilesRead()
            )
            out.failedReads = res.failedReads
            let imported = current.addingImported(res.vault)
            out.vaultItems = max(0, res.importedVaultItems - imported.dropped)
            if imported.vault != current { try saveVault(imported.vault.keepingEditTimes(of: current)) }
            let existing = Set(try (loadStoredApplications() ?? []).map(\.id))
            let new = res.applications.filter { !existing.contains($0.id) }
            if !new.isEmpty {
                try saveApplications((loadApplications() + new).sorted { $0.submittedAt > $1.submittedAt })
            }
            out.applicationIDs = new.map(\.id)
            let sheet = loadSheetSettings()
            if let legacy = res.sheetSettings, sheet.webhookURL == nil, sheet.spreadsheet == nil {
                try saveSheetSettings(legacy)
                out.importedSheet = true
            }
            if res.failedReads.isEmpty {
                try markLegacyMigrationDone()
                try markLearnedAnswersDone()
            } else {
                try saveLegacyFilesRead(res.filesRead)
            }
        } else if !files.fileExists(atPath: learnedAnswersMarkerURL.path(percentEncoded: false)) {
            let current = try loadStoredVault() ?? .empty()
            let res = LegacyPrefillMigrator.migrateLearnedAnswers(from: directories, into: current)
            out.failedReads = res.failedReads
            let imported = current.addingImported(res.vault)
            out.vaultItems = max(0, res.added - imported.dropped)
            if imported.vault != current { try saveVault(imported.vault.keepingEditTimes(of: current)) }
            if res.failedReads.isEmpty { try markLearnedAnswersDone() }
        }
        return out
    }

    private func markLearnedAnswersDone() throws {
        try Data("ok\n".utf8).write(to: learnedAnswersMarkerURL, options: .atomic)
    }

    private func saveLegacyFilesRead(_ hashes: Set<String>) throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try encoder.encode(hashes).write(to: legacyFilesReadURL, options: .atomic)
    }

    // Empty when the vault is gone, so what came from v1 is imported again.
    private func loadLegacyFilesRead() -> Set<String> {
        guard FileManager.default.fileExists(atPath: vaultURL.path(percentEncoded: false)) else { return [] }
        return (try? Data(contentsOf: legacyFilesReadURL)).flatMap { try? decoder.decode(Set<String>.self, from: $0) } ?? []
    }

    public func loadSheetSettings() -> SheetSettings {
        guard let data = try? Data(contentsOf: sheetSettingsURL),
              let settings = try? decoder.decode(SheetSettings.self, from: data) else {
            return SheetSettings()
        }
        return settings
    }

    public func saveSheetSettings(_ settings: SheetSettings) throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let data = try encoder.encode(settings)
        try data.write(to: sheetSettingsURL, options: .atomic)
    }

    public func resumeFileURL(sha256: String) -> URL {
        resumesDirectory.appending(path: "\(sha256).pdf")
    }

    public func importResumeBlob(sha256: String, from sourceURL: URL) throws {
        guard !loadVault().deletedResumeHashes.contains(sha256) else { return }
        try FileManager.default.createDirectory(at: resumesDirectory, withIntermediateDirectories: true)
        let dst = resumeFileURL(sha256: sha256)
        let data = try Data(contentsOf: sourceURL)
        try data.write(to: dst, options: .atomic)
    }

    public func deleteResume(id: String) throws {
        try withLock {
            // The PDF goes last, so a failed save can't leave a listed resume without its file.
            removeDeletedResumeFiles(try updateVault(recordingEdits: true) { vault in
                let wasDefault = vault.resumes.first { $0.id == id }?.isDefault == true
                vault.resumes.removeAll { $0.id == id }
                if wasDefault, !vault.resumes.isEmpty { vault.resumes[0].isDefault = true }
            })
        }
    }

    private func removeDeletedResumeFiles(_ vault: VaultDocument) {
        // The hash comes from a synced key and becomes a file name.
        for sha in vault.deletedResumeHashes where sha.allSatisfy(\.isHexDigit) {
            try? FileManager.default.removeItem(at: resumeFileURL(sha256: sha))
        }
    }

    // For showing the vault. An unreadable one looks empty here, so never save what this returns as a whole.
    public func loadVault() -> VaultDocument {
        (try? loadStoredVault()) ?? .empty()
    }

    // nil when nothing is stored; throws when something is but this build can't read it.
    public func loadStoredVault() throws -> VaultDocument? {
        try readStored(VaultDocument.self, at: vaultURL)?.normalizingPhones()
    }

    public func loadStoredApplications() throws -> [SubmittedApplication]? {
        try readStored([SubmittedApplication].self, at: applicationsURL)?.map(SecretGuard.sanitize)
    }

    private func readStored<T: Decodable>(_ type: T.Type, at url: URL) throws -> T? {
        let data: Data
        do {
            data = try Data(contentsOf: url)
        } catch CocoaError.fileReadNoSuchFile {
            return nil
        } catch {
            throw VaultStoreError.unreadable(url.lastPathComponent)
        }
        do {
            return try decoder.decode(type, from: data)
        } catch {
            throw VaultStoreError.undecodable(url.lastPathComponent)
        }
    }

    func withLock<T>(_ body: () throws -> T) throws -> T {
        if holdsLock { return try body() }
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let lock = try VaultFileLock(lockURL)
        holdsLock = true
        defer { holdsLock = false }
        return try withExtendedLifetime(lock, body)
    }

    // Loads, changes and saves the vault with no other save in between. Pass recordingEdits for something the
    // user did, so that what they removed stays removed on their other devices.
    @discardableResult
    public func updateVault(
        recordingEdits: Bool = false,
        _ change: @Sendable (inout VaultDocument) throws -> Void
    ) throws -> VaultDocument {
        try withLock {
            let current = try loadStoredVault() ?? .empty()
            var vault = current
            try change(&vault)
            guard vault != current else { return current }
            return try write(recordingEdits ? vault.recordingDeletes(since: current) : vault.keepingEditTimes(of: current))
        }
    }

    // Rewrites the stored vault when phone normalization changes it; true means it should be pushed to iCloud.
    public func normalizeStoredVault() throws -> Bool {
        try withLock {
            guard let raw = try readStored(VaultDocument.self, at: vaultURL) else { return false }
            let normalized = raw.normalizingPhones()
            guard normalized != raw else { return false }
            try write(normalized)
            return true
        }
    }

    // For edits the user makes to `previous`, the copy they were looking at. What they removed is recorded so
    // another device's copy can't bring it back, and anything saved since (Safari, the extension, iCloud) is kept.
    @discardableResult
    public func saveUserEdit(_ vault: VaultDocument, previous: VaultDocument) throws -> VaultDocument {
        try withLock {
            let stored = try loadStoredVault()
            // Made from what Delete All removed; saving it would bring all of that back.
            if stored == nil, wasDeleted, !previous.isBlank { return .empty() }
            return try write(stored.map { vault.applyingEdit(since: previous, onto: $0) } ?? vault.recordingDeletes(since: previous))
        }
    }

    // Replaces the whole stored vault. Use updateVault, saveUserEdit or mergeRemoteVault to change it.
    public func saveVault(_ vault: VaultDocument) throws {
        try withLock {
            _ = try loadStoredVault()
            try write(vault)
        }
    }

    public enum MergeOutcome: Sendable, Equatable {
        case changed, unchanged
        // The payload or the local file can't be read by this build: nothing was saved, and the local vault
        // must not be sent to iCloud.
        case unreadable
    }

    // Merges the vault JSON from iCloud into the stored one. Throws only when saving fails.
    public func mergeRemoteVault(_ payload: Data) throws -> MergeOutcome {
        guard let incoming = try? decoder.decode(VaultDocument.self, from: payload).normalizingPhones() else { return .unreadable }
        return try withLock {
            var current = VaultDocument.empty()
            do {
                current = try loadStoredVault() ?? current
            } catch VaultStoreError.undecodable where incoming.totalItemCount > 0 {
                try setAside(vaultURL)
            } catch {
                return .unreadable
            }
            // merged(with:) keeps this side's settings, so a blank vault must not be the side that is kept.
            let isBlank = current.totalItemCount == 0 && current.tombstones == nil
                && current.policies.demographics == PoliciesSection().demographics && current.policies.savedDemographics == nil
            var merged = isBlank ? incoming.merged(with: current) : current.merged(with: incoming)
            if isVaultNew { merged.fillSettings(from: incoming) }
            merged.updatedAt = current.updatedAt
            let isChanged = merged != current
            if isChanged { try write(merged) }
            vaultMatchedCloud()
            removeDeletedResumeFiles(merged)
            return isChanged ? .changed : .unchanged
        }
    }

    @discardableResult
    private func write(_ vault: VaultDocument) throws -> VaultDocument {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        var copy = vault.normalizingPhones()
        copy.updatedAt = ISO8601DateFormatter().string(from: Date())
        let data = try encoder.encode(copy)
        if !FileManager.default.fileExists(atPath: vaultURL.path(percentEncoded: false)) { try Data().write(to: newVaultURL) }
        try data.write(to: vaultURL, options: .atomic)
        wasDeleted = false
        writeKeyboardSnapshot(copy)
        return copy
    }

    public func loadApplications() -> [SubmittedApplication] {
        (try? loadStoredApplications()) ?? []
    }

    // Copies a file that didn't decode, before it is replaced. Named by content, so one copy never hides another.
    private func setAside(_ url: URL) throws {
        let data = try Data(contentsOf: url)
        let name = url.deletingPathExtension().lastPathComponent + ".unreadable-\(Self.sha256(data).prefix(16)).json"
        try data.write(to: directory.appending(path: name), options: .atomic)
    }

    // Lets the user carry on when a stored file doesn't decode: keeps a copy and clears the way for new data.
    // Throws if a file can't be read at all, because then there is nothing to copy.
    public func setAsideUndecodableFiles() throws {
        try withLock {
            do { _ = try loadStoredVault() } catch VaultStoreError.undecodable { try moveAside(vaultURL) }
            do { _ = try loadStoredApplications() } catch VaultStoreError.undecodable { try moveAside(applicationsURL) }
        }
    }

    func moveAside(_ url: URL) throws {
        try setAside(url)
        try FileManager.default.removeItem(at: url)
    }

    public static func sha256(_ data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }

    public func saveApplications(_ list: [SubmittedApplication]) throws {
        try withLock {
            _ = try loadStoredApplications()
            let data = try encoder.encode(list.map(SecretGuard.sanitize))
            try data.write(to: applicationsURL, options: .atomic)
        }
    }

    public func appendApplication(_ app: SubmittedApplication) throws -> [SubmittedApplication] {
        try withLock { try appendApplicationLocked(app) }
    }

    private func appendApplicationLocked(_ app: SubmittedApplication) throws -> [SubmittedApplication] {
        let list = Self.appending(app, to: try loadStoredApplications() ?? [])
        try saveApplications(list)
        return list
    }

    static func appending(_ app: SubmittedApplication, to stored: [SubmittedApplication]) -> [SubmittedApplication] {
        var list = stored
        var clean = SecretGuard.sanitize(app)
        // The id came with a web page's data, so it says nothing about another site's application.
        if list.contains(where: { $0.id == clean.id && $0.host != clean.host }) { clean.id = UUID().uuidString }
        if let idx = list.firstIndex(where: { $0.id == clean.id }) {
            // A later step of the same form: keep earlier steps' answers.
            let old = list[idx]
            let asked = Set(clean.answers.map(\.question))
            clean.answers = old.answers.filter { !asked.contains($0.question) } + clean.answers
            clean.emailUsed = clean.emailUsed ?? old.emailUsed
            clean.resumeFileName = clean.resumeFileName ?? old.resumeFileName
            list[idx] = clean
        } else {
            list.insert(clean, at: 0)
        }
        list.sort { $0.submittedAt > $1.submittedAt }
        return list
    }

    public func addResume(fileName: String, label: String, data: Data, makeDefault: Bool = false) throws -> ResumeMeta {
        try withLock { try addResumeLocked(fileName: fileName, label: label, data: data, makeDefault: makeDefault) }
    }

    private func addResumeLocked(fileName: String, label: String, data: Data, makeDefault: Bool) throws -> ResumeMeta {
        // Readers accept the header anywhere in the first 1024 bytes.
        guard data.prefix(1024).range(of: Data("%PDF-".utf8)) != nil else { throw VaultStoreError.notPDF }
        let previous = try loadStoredVault() ?? .empty()
        var vault = previous
        try FileManager.default.createDirectory(at: resumesDirectory, withIntermediateDirectories: true)
        let hash = Self.sha256(data)
        let fileURL = resumesDirectory.appending(path: "\(hash).pdf")
        try data.write(to: fileURL, options: .atomic)

        let known = vault.resumes.firstIndex { $0.sha256 == hash }
        if let known, !makeDefault || vault.resumes[known].isDefault { return vault.resumes[known] }
        let shouldDefault = makeDefault || vault.resumes.isEmpty
        if shouldDefault {
            for i in vault.resumes.indices { vault.resumes[i].isDefault = i == known }
        }
        if let known {
            try saveUserEdit(vault, previous: previous)
            return vault.resumes[known]
        }
        let meta = ResumeMeta(
            label: label.isEmpty ? "Resume" : label,
            fileName: fileName,
            mimeType: "application/pdf",
            sizeBytes: data.count,
            sha256: hash,
            isDefault: shouldDefault
        )
        vault.resumes.append(meta)
        try saveUserEdit(vault, previous: previous)
        return meta
    }

    public func loadResumeData(resumeId: String) -> (meta: ResumeMeta, data: Data)? {
        let vault = loadVault()
        guard let meta = vault.resumes.first(where: { $0.id == resumeId }) else { return nil }
        let fileURL = resumesDirectory.appending(path: "\(meta.sha256).pdf")
        guard let data = try? Data(contentsOf: fileURL) else { return nil }
        return (meta, data)
    }

    // Throws if anything that exists could not be removed. Also removes what v1 left in legacyDirectories.
    public func deleteAllLocalData(legacyDirectories: [URL] = []) throws {
        try withLock { try deleteAllLocked(legacyDirectories: legacyDirectories) }
    }

    private func deleteAllLocked(legacyDirectories: [URL]) throws {
        let copies = try FileManager.default.contentsOfDirectory(atPath: directory.path(percentEncoded: false))
            .filter { $0.hasPrefix("vault-v2.unreadable") || $0.hasPrefix("applications-v2.unreadable") }
        var urls = [vaultURL, newVaultURL, applicationsURL, sheetSettingsURL, resumesDirectory, legacyFilesReadURL]
        urls += copies.map { directory.appending(path: $0) }
        if let kb = keyboardDirectory {
            urls.append(kb.appending(path: "keyboard-v2.json"))
        }
        for dir in legacyDirectories {
            urls += LegacyPrefillMigrator.legacyItemNames.map { dir.appending(path: $0) }
        }
        // Last, so that syncing stays paused if removing something else fails.
        urls += [cloudStateURL, cloudLedgerURL, lockURL]
        let files = FileManager.default
        for url in urls where files.fileExists(atPath: url.path(percentEncoded: false)) {
            try files.removeItem(at: url)
        }
        wasDeleted = true
    }

    public func loadKeyboardSnapshot() -> KeyboardSnapshot {
        let dir = keyboardDirectory ?? directory
        guard let data = try? Data(contentsOf: dir.appending(path: "keyboard-v2.json")),
              let snap = try? decoder.decode(KeyboardSnapshot.self, from: data) else {
            return KeyboardSnapshot()
        }
        return snap
    }

    // Safari can't write the keyboard's copy, so the app calls this after picking up what Safari saved.
    public func refreshKeyboardSnapshot() {
        if let vault = try? loadStoredVault() { writeKeyboardSnapshot(vault) }
    }

    private func writeKeyboardSnapshot(_ vault: VaultDocument) {
        guard let kb = keyboardDirectory else { return }
        try? FileManager.default.createDirectory(at: kb, withIntermediateDirectories: true)
        if let data = try? encoder.encode(KeyboardSnapshot.from(vault)) {
            try? data.write(to: kb.appending(path: "keyboard-v2.json"), options: .atomic)
        }
    }
}
