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
            out.append(KeyboardItem(id: l.id, label: l.kind.rawValue.capitalized, value: l.url, category: "Link"))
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
    private let encoder: JSONEncoder
    private let decoder: JSONDecoder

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
        var out = LegacyImport()
        let files = FileManager.default
        if !hasLegacyMigrationRun() {
            out.ranFullMigration = true
            let current = loadVault()
            let res = LegacyPrefillMigrator.migrate(
                from: directories, into: current, alreadyRead: loadLegacyFilesRead()
            )
            out.failedReads = res.failedReads
            out.vaultItems = res.importedVaultItems
            if res.vault != current { try saveVault(res.vault) }
            let existing = Set(loadApplications().map(\.id))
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
                try Data("ok\n".utf8).write(to: learnedAnswersMarkerURL, options: .atomic)
            } else {
                try saveLegacyFilesRead(res.filesRead)
            }
        } else if !files.fileExists(atPath: learnedAnswersMarkerURL.path(percentEncoded: false)) {
            let current = loadVault()
            let res = LegacyPrefillMigrator.migrateLearnedAnswers(from: directories, into: current)
            out.failedReads = res.failedReads
            out.vaultItems = res.added
            if res.vault != current { try saveVault(res.vault) }
            if res.failedReads.isEmpty {
                try Data("ok\n".utf8).write(to: learnedAnswersMarkerURL, options: .atomic)
            }
        }
        return out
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
        try FileManager.default.createDirectory(at: resumesDirectory, withIntermediateDirectories: true)
        let dst = resumeFileURL(sha256: sha256)
        let data = try Data(contentsOf: sourceURL)
        try data.write(to: dst, options: .atomic)
    }

    public func deleteResume(id: String) throws {
        let previous = loadVault()
        var vault = previous
        if let removed = vault.resumes.first(where: { $0.id == id }) {
            vault.resumes.removeAll { $0.id == id }
            if !vault.resumes.contains(where: { $0.sha256 == removed.sha256 }) {
                try? FileManager.default.removeItem(at: resumeFileURL(sha256: removed.sha256))
            }
            if removed.isDefault, !vault.resumes.isEmpty {
                vault.resumes[0].isDefault = true
            }
            try saveUserEdit(vault, previous: previous)
        }
    }

    public func loadVault() -> VaultDocument {
        guard let data = try? Data(contentsOf: vaultURL) else { return .empty() }
        guard let doc = try? decoder.decode(VaultDocument.self, from: data) else {
            keepUnreadable(vaultURL)
            return .empty()
        }
        return doc.normalizingPhones()
    }

    // Rewrites the stored vault when phone normalization changes it; true means it should be pushed to iCloud.
    public func normalizeStoredVault() throws -> Bool {
        guard let data = try? Data(contentsOf: vaultURL),
              let raw = try? decoder.decode(VaultDocument.self, from: data) else { return false }
        let normalized = raw.normalizingPhones()
        guard normalized != raw else { return false }
        try saveVault(normalized)
        return true
    }

    // For edits the user makes to `previous`, the copy they were looking at. What they removed is recorded so
    // another device's copy can't bring it back, and anything saved since (Safari, the extension, iCloud) is kept.
    public func saveUserEdit(_ vault: VaultDocument, previous: VaultDocument) throws {
        var edited = vault.recordingDeletes(since: previous)
        edited.updatedAt = ISO8601DateFormatter().string(from: Date())
        let onDisk = (try? Data(contentsOf: vaultURL)).flatMap { try? decoder.decode(VaultDocument.self, from: $0) }
        try saveVault(onDisk.map { edited.merged(with: $0) } ?? edited)
    }

    public func saveVault(_ vault: VaultDocument) throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        var copy = vault.normalizingPhones()
        copy.updatedAt = ISO8601DateFormatter().string(from: Date())
        let data = try encoder.encode(copy)
        try data.write(to: vaultURL, options: .atomic)
        writeKeyboardSnapshot(copy)
    }

    public func loadApplications() -> [SubmittedApplication] {
        guard let data = try? Data(contentsOf: applicationsURL) else { return [] }
        guard let list = try? decoder.decode([SubmittedApplication].self, from: data) else {
            keepUnreadable(applicationsURL)
            return []
        }
        return list.map(SecretGuard.sanitize)
    }

    // The next save replaces a file that didn't decode, so set a copy aside first. Delete removes it too.
    private func unreadableCopy(of url: URL) -> URL {
        url.deletingPathExtension().appendingPathExtension("unreadable.json")
    }

    private func keepUnreadable(_ url: URL) {
        let copy = unreadableCopy(of: url)
        guard !FileManager.default.fileExists(atPath: copy.path(percentEncoded: false)) else { return }
        try? FileManager.default.copyItem(at: url, to: copy)
    }

    public func saveApplications(_ list: [SubmittedApplication]) throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let clean = list.map(SecretGuard.sanitize)
        let data = try encoder.encode(clean)
        try data.write(to: applicationsURL, options: .atomic)
    }

    public func appendApplication(_ app: SubmittedApplication) throws -> [SubmittedApplication] {
        var list = loadApplications()
        var clean = SecretGuard.sanitize(app)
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
        try saveApplications(list)
        return list
    }

    public func addResume(fileName: String, label: String, data: Data, makeDefault: Bool = false) throws -> ResumeMeta {
        try FileManager.default.createDirectory(at: resumesDirectory, withIntermediateDirectories: true)
        let hash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        let fileURL = resumesDirectory.appending(path: "\(hash).pdf")
        try data.write(to: fileURL, options: .atomic)

        let previous = loadVault()
        var vault = previous
        let shouldDefault = makeDefault || vault.resumes.isEmpty
        if shouldDefault {
            for i in vault.resumes.indices { vault.resumes[i].isDefault = false }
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
        var urls = [vaultURL, applicationsURL, sheetSettingsURL, resumesDirectory, legacyFilesReadURL,
                    unreadableCopy(of: vaultURL), unreadableCopy(of: applicationsURL)]
        if let kb = keyboardDirectory {
            urls.append(kb.appending(path: "keyboard-v2.json"))
        }
        for dir in legacyDirectories {
            urls += LegacyPrefillMigrator.legacyItemNames.map { dir.appending(path: $0) }
        }
        let files = FileManager.default
        for url in urls where files.fileExists(atPath: url.path(percentEncoded: false)) {
            try files.removeItem(at: url)
        }
    }

    public func loadKeyboardSnapshot() -> KeyboardSnapshot {
        let dir = keyboardDirectory ?? directory
        guard let data = try? Data(contentsOf: dir.appending(path: "keyboard-v2.json")),
              let snap = try? decoder.decode(KeyboardSnapshot.self, from: data) else {
            return KeyboardSnapshot()
        }
        return snap
    }

    private func writeKeyboardSnapshot(_ vault: VaultDocument) {
        guard let kb = keyboardDirectory else { return }
        try? FileManager.default.createDirectory(at: kb, withIntermediateDirectories: true)
        if let data = try? encoder.encode(KeyboardSnapshot.from(vault)) {
            try? data.write(to: kb.appending(path: "keyboard-v2.json"), options: .atomic)
        }
    }
}
