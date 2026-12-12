// These rules predate linting this path; split the file or function when next touched.
// swiftlint:disable cyclomatic_complexity function_body_length large_tuple nesting type_body_length
import Foundation

// Read-only one-time migrator from legacy ~/Library/Application Support/Prefill/ files.
// Never modifies or deletes anything in the legacy directory.
public enum LegacyPrefillMigrator {
    public struct MigrationResult: Sendable, Equatable {
        public let vault: VaultDocument
        public let applications: [SubmittedApplication]
        public let sheetSettings: SheetSettings?
        public let importedApplications: Int
        public let importedVaultItems: Int
        public let importedSheet: Bool
        // Legacy files that exist but could not be read; the migration should run again later.
        public let failedReads: [String]
    }

    public static var defaultLegacyDirectory: URL {
        URL.applicationSupportDirectory.appending(path: "Prefill", directoryHint: .isDirectory)
    }

    // v1 kept files in Application Support/Prefill and, on iPhone, in <group>/Prefill of each App Group.
    public static func legacyDirectories(appGroups: [String] = []) -> [URL] {
        [defaultLegacyDirectory] + appGroups.compactMap {
            FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: $0)?
                .appending(path: "Prefill", directoryHint: .isDirectory)
        }
    }

    // Everything v1 stored in a legacy directory, for "Delete Prefill data".
    public static let legacyItemNames = [
        "applications.json", "applications-removed.json", "card-copy.json", "google-sheet.json",
        "cloud-sync.json", "cloud-sync-production.json", "card-sync.json", "card-sync-production.json",
        "app-state.json", "ext-events.json", "keyboard-values.json", "keyboard-seen.json", "keyboard-picks.json",
        "Store", "Backups", "Imports"
    ]

    public static func migrate(
        from directories: [URL],
        into existingVault: VaultDocument = .empty()
    ) -> MigrationResult {
        var vault = existingVault
        var apps: [String: SubmittedApplication] = [:]
        var sheet: SheetSettings?
        var items = 0
        var failed: [String] = []
        for dir in directories {
            let res = migrate(from: dir, into: vault)
            vault = res.vault
            items += res.importedVaultItems
            failed += res.failedReads
            sheet = sheet ?? res.sheetSettings
            for app in res.applications where apps[app.id].map({ app.submittedAt > $0.submittedAt }) ?? true {
                apps[app.id] = app
            }
        }
        let applications = apps.values.sorted { $0.submittedAt > $1.submittedAt }
        return MigrationResult(
            vault: vault,
            applications: applications,
            sheetSettings: sheet,
            importedApplications: applications.count,
            importedVaultItems: items,
            importedSheet: sheet != nil,
            failedReads: failed
        )
    }

    // Only the learned answers in app-state.json, for installs that migrated before those were read.
    public static func migrateLearnedAnswers(
        from directories: [URL],
        into existingVault: VaultDocument
    ) -> (vault: VaultDocument, added: Int, failedReads: [String]) {
        var vault = existingVault
        var added = 0
        var failed: [String] = []
        for dir in directories {
            for name in ["Store/app-state.json", "app-state.json"] {
                let url = dir.appending(path: name)
                guard FileManager.default.fileExists(atPath: url.path(percentEncoded: false)) else { continue }
                if let data = try? Data(contentsOf: url), let count = migrateAppState(from: data, into: &vault) {
                    added += count
                } else {
                    failed.append(url.path(percentEncoded: false))
                }
            }
        }
        return (vault, added, failed)
    }

    public static func migrate(
        from legacyDirectory: URL = defaultLegacyDirectory,
        into existingVault: VaultDocument = .empty()
    ) -> MigrationResult {
        var vault = existingVault
        var importedVaultItems = 0
        var failed: [String] = []
        func read(_ name: String) -> Data? {
            let url = legacyDirectory.appending(path: name)
            guard FileManager.default.fileExists(atPath: url.path(percentEncoded: false)) else { return nil }
            guard let data = try? Data(contentsOf: url) else {
                failed.append(url.path(percentEncoded: false))
                return nil
            }
            return data
        }
        func note(_ ok: Bool, _ name: String) {
            if !ok { failed.append(legacyDirectory.appending(path: name).path(percentEncoded: false)) }
        }

        var applications: [SubmittedApplication] = []
        if let data = read("applications.json") {
            let decoded = migrateApplications(from: data)
            note(decoded != nil, "applications.json")
            applications = decoded ?? []
        }

        if let data = read("card-copy.json") {
            let added = migrateCardCopy(from: data, into: &vault)
            note(added != nil, "card-copy.json")
            importedVaultItems += added ?? 0
        }

        // The Mac kept learned answers in Store/; the iPhone's App Group store kept them at the top.
        for name in ["Store/app-state.json", "app-state.json"] {
            guard let data = read(name) else { continue }
            let added = migrateAppState(from: data, into: &vault)
            note(added != nil, name)
            importedVaultItems += added ?? 0
        }

        var sheet: SheetSettings?
        if let data = read("google-sheet.json") {
            sheet = migrateSheetSettings(from: data)
            note(sheet != nil, "google-sheet.json")
        }

        return MigrationResult(
            vault: vault,
            applications: applications,
            sheetSettings: sheet,
            importedApplications: applications.count,
            importedVaultItems: importedVaultItems,
            importedSheet: sheet != nil,
            failedReads: failed
        )
    }

    private struct LegacyApplication: Decodable {
        struct Field: Decodable {
            let question: String
            let answer: String
        }
        struct File: Decodable {
            let question: String
            let name: String
        }
        let id: UUID
        let date: Date
        let host: String
        let path: String
        let title: String
        let fields: [Field]
        let files: [File]
    }

    private static func migrateApplications(from data: Data) -> [SubmittedApplication]? {
        guard let legacy = try? JSONDecoder().decode([LegacyApplication].self, from: data) else {
            return nil
        }
        let iso = ISO8601DateFormatter()
        var byId: [String: SubmittedApplication] = [:]
        for item in legacy {
            let id = item.id.uuidString
            let answers = item.fields.map { SubmittedFieldAnswer(question: $0.question, answer: $0.answer) }
            let emailUsed = item.fields.first {
                $0.question.lowercased().contains("email") && $0.answer.contains("@")
            }?.answer
            let app = SecretGuard.sanitize(SubmittedApplication(
                id: id,
                submittedAt: iso.string(from: item.date),
                host: item.host,
                path: item.path,
                title: item.title,
                emailUsed: emailUsed,
                resumeFileName: item.files.first?.name,
                answers: answers
            ))
            if let existing = byId[id] {
                if app.submittedAt >= existing.submittedAt { byId[id] = app }
            } else {
                byId[id] = app
            }
        }
        return byId.values.sorted { $0.submittedAt > $1.submittedAt }
    }

    private struct LegacyCardCopy: Decodable {
        let entries: [String: Entry]
        let isStopped: Bool?

        struct Entry: Decodable {
            let body: Body?
        }

        struct CustomField: Decodable {
            let label: String
            let value: String
            let matchWords: [String]?
            let isDraft: Bool?
        }

        struct PostalAddress: Decodable {
            let street: String
            let city: String
            let state: String
            let postalCode: String
            let country: String
        }

        enum Payload: Decodable {
            case email(String)
            case phone(String)
            case address(PostalAddress)
            case link(String)
        }

        struct CardEntry: Decodable {
            let label: String?
            let payload: Payload
        }

        enum Body: Decodable {
            case field(CustomField)
            case link(CardEntry)
            case email(CardEntry)
            case phone(CardEntry)
            case address(CardEntry)
            case mute(String)
            case other

            private enum CodingKeys: String, CodingKey {
                case field, link, email, phone, address, mute
            }
            private enum AssocKeys: String, CodingKey { case _0 }

            init(from decoder: any Decoder) throws {
                let c = try decoder.container(keyedBy: CodingKeys.self)
                if let sub = try? c.nestedContainer(keyedBy: AssocKeys.self, forKey: .field),
                   let v = try? sub.decode(CustomField.self, forKey: ._0) { self = .field(v); return }
                if let sub = try? c.nestedContainer(keyedBy: AssocKeys.self, forKey: .link),
                   let v = try? sub.decode(CardEntry.self, forKey: ._0) { self = .link(v); return }
                if let sub = try? c.nestedContainer(keyedBy: AssocKeys.self, forKey: .email),
                   let v = try? sub.decode(CardEntry.self, forKey: ._0) { self = .email(v); return }
                if let sub = try? c.nestedContainer(keyedBy: AssocKeys.self, forKey: .phone),
                   let v = try? sub.decode(CardEntry.self, forKey: ._0) { self = .phone(v); return }
                if let sub = try? c.nestedContainer(keyedBy: AssocKeys.self, forKey: .address),
                   let v = try? sub.decode(CardEntry.self, forKey: ._0) { self = .address(v); return }
                if let sub = try? c.nestedContainer(keyedBy: AssocKeys.self, forKey: .mute),
                   let v = try? sub.decode(String.self, forKey: ._0) { self = .mute(v); return }
                self = .other
            }
        }
    }

    private static func migrateCardCopy(from data: Data, into vault: inout VaultDocument) -> Int? {
        guard let copy = try? JSONDecoder().decode(LegacyCardCopy.self, from: data) else { return nil }
        guard copy.isStopped != true else { return 0 }
        var added = 0
        for (_, entry) in copy.entries.sorted(by: { $0.key < $1.key }) {
            guard let body = entry.body else { continue }
            switch body {
            case .field(let f):
                let label = f.label.trimmingCharacters(in: .whitespacesAndNewlines)
                let value = f.value.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !label.isEmpty, !value.isEmpty,
                      !SecretGuard.isSensitiveLabel(label),
                      !SecretGuard.isSensitiveValue(value) else { continue }
                if f.isDraft == true {
                    if !vault.facts.contains(where: { $0.label.caseInsensitiveCompare(label) == .orderedSame && $0.value == value }) {
                        vault.facts.append(FactEntry(label: label, value: value, matchWords: [], source: "draft"))
                        added += 1
                    }
                } else if ContactsImporter.applyCanonicalField(label: label, value: value, into: &vault) {
                    added += 1
                } else if !vault.facts.contains(where: { $0.label.caseInsensitiveCompare(label) == .orderedSame && $0.value == value }) {
                    vault.facts.append(FactEntry(label: label, value: value, matchWords: f.matchWords ?? [], source: "imported"))
                    added += 1
                }
            case .link(let e), .email(let e), .phone(let e), .address(let e):
                if apply(e.payload, label: e.label, into: &vault) { added += 1 }
            case .mute(let host):
                let clean = host.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
                guard !clean.isEmpty, !vault.policies.mutedHosts.contains(clean) else { continue }
                vault.policies.mutedHosts.append(clean)
                added += 1
            case .other:
                break
            }
        }
        return added
    }

    private struct LegacyAppState: Decodable {
        struct Value: Decodable {
            let payload: LegacyCardCopy.Payload
            let label: String?
        }
        let values: [Value]
        let mutedSites: [String]?
    }

    private static func migrateAppState(from data: Data, into vault: inout VaultDocument) -> Int? {
        guard let state = try? JSONDecoder().decode(LegacyAppState.self, from: data) else { return nil }
        var added = 0
        for value in state.values where apply(value.payload, label: value.label, into: &vault) {
            added += 1
        }
        for site in state.mutedSites ?? [] {
            let clean = site.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            guard !clean.isEmpty, !vault.policies.mutedHosts.contains(clean) else { continue }
            vault.policies.mutedHosts.append(clean)
            added += 1
        }
        return added
    }

    private static func apply(_ payload: LegacyCardCopy.Payload, label: String?, into vault: inout VaultDocument) -> Bool {
        if let label, SecretGuard.isSensitiveLabel(label) { return false }
        let text = switch payload {
        case .link(let raw), .email(let raw), .phone(let raw): raw
        case .address(let a): [a.street, a.city, a.postalCode].joined(separator: " ")
        }
        guard !SecretGuard.isSensitiveValue(text) else { return false }
        switch payload {
        case .link(let raw):
            let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty,
                  !vault.links.contains(where: { $0.url.caseInsensitiveCompare(trimmed) == .orderedSame }) else { return false }
            vault.links.append(LinkEntry(kind: ContactsImporter.inferLinkKind(trimmed, label: label), url: trimmed))
        case .email(let raw):
            let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty,
                  !vault.identity.emails.contains(where: { $0.value.caseInsensitiveCompare(trimmed) == .orderedSame }) else { return false }
            let role: EmailRole = trimmed.lowercased().hasSuffix(".edu") ? .school : .personal
            vault.identity.emails.append(EmailEntry(value: trimmed, role: role))
        case .phone(let raw):
            let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            let digits = trimmed.filter(\.isNumber)
            guard !digits.isEmpty,
                  !vault.identity.phones.contains(where: { PhoneEntry.sameNumber($0.value, trimmed) }) else { return false }
            vault.identity.phones.append(PhoneEntry(value: trimmed, role: .mobile))
        case .address(let a):
            guard !a.street.isEmpty || !a.city.isEmpty,
                  !vault.identity.addresses.contains(where: { $0.street == a.street && $0.city == a.city }) else { return false }
            vault.identity.addresses.append(AddressEntry(
                role: vault.identity.addresses.isEmpty ? .current : .other,
                street: a.street,
                city: a.city,
                state: a.state,
                postalCode: a.postalCode,
                country: a.country.isEmpty ? "United States" : a.country
            ))
        }
        return true
    }

    private struct LegacySheetSettings: Decodable {
        let address: URL?
        let spreadsheet: GoogleSheetsOAuth.Spreadsheet?
        let isOn: Bool?
        let listed: Set<UUID>?
        let lastSent: Date?
    }

    private static func migrateSheetSettings(from data: Data) -> SheetSettings? {
        guard let legacy = try? JSONDecoder().decode(LegacySheetSettings.self, from: data) else {
            return nil
        }
        let iso = ISO8601DateFormatter()
        return SheetSettings(
            webhookURL: legacy.address,
            spreadsheet: legacy.spreadsheet,
            isEnabled: legacy.isOn ?? false,
            syncedIds: Set((legacy.listed ?? []).map(\.uuidString)),
            lastSyncedAt: legacy.lastSent.map { iso.string(from: $0) }
        )
    }
}
