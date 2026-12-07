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
    }

    public static var defaultLegacyDirectory: URL {
        URL.applicationSupportDirectory.appending(path: "Prefill", directoryHint: .isDirectory)
    }

    public static func migrate(
        from legacyDirectory: URL = defaultLegacyDirectory,
        into existingVault: VaultDocument = .empty()
    ) -> MigrationResult {
        var vault = existingVault
        var importedVaultItems = 0

        let appsURL = legacyDirectory.appending(path: "applications.json")
        let applications = migrateApplications(from: appsURL)

        let cardCopyURL = legacyDirectory.appending(path: "card-copy.json")
        importedVaultItems += migrateCardCopy(from: cardCopyURL, into: &vault)

        let sheetURL = legacyDirectory.appending(path: "google-sheet.json")
        let sheet = migrateSheetSettings(from: sheetURL)

        return MigrationResult(
            vault: vault,
            applications: applications,
            sheetSettings: sheet,
            importedApplications: applications.count,
            importedVaultItems: importedVaultItems,
            importedSheet: sheet != nil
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

    private static func migrateApplications(from url: URL) -> [SubmittedApplication] {
        guard let data = try? Data(contentsOf: url),
              let legacy = try? JSONDecoder().decode([LegacyApplication].self, from: data) else {
            return []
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

    private static func migrateCardCopy(from url: URL, into vault: inout VaultDocument) -> Int {
        guard let data = try? Data(contentsOf: url),
              let copy = try? JSONDecoder().decode(LegacyCardCopy.self, from: data),
              copy.isStopped != true else {
            return 0
        }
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
            case .link(let e):
                if case .link(let raw) = e.payload {
                    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
                    guard !trimmed.isEmpty,
                          !vault.links.contains(where: { $0.url.caseInsensitiveCompare(trimmed) == .orderedSame }) else { continue }
                    vault.links.append(LinkEntry(kind: ContactsImporter.inferLinkKind(trimmed, label: e.label), url: trimmed))
                    added += 1
                }
            case .email(let e):
                if case .email(let raw) = e.payload {
                    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
                    guard !trimmed.isEmpty,
                          !vault.identity.emails.contains(where: { $0.value.caseInsensitiveCompare(trimmed) == .orderedSame }) else { continue }
                    let role: EmailRole = trimmed.lowercased().hasSuffix(".edu") ? .school : .personal
                    vault.identity.emails.append(EmailEntry(value: trimmed, role: role))
                    added += 1
                }
            case .phone(let e):
                if case .phone(let raw) = e.payload {
                    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
                    let digits = trimmed.filter(\.isNumber)
                    guard !digits.isEmpty,
                          !vault.identity.phones.contains(where: { $0.value.filter(\.isNumber) == digits }) else { continue }
                    vault.identity.phones.append(PhoneEntry(value: trimmed, role: .mobile))
                    added += 1
                }
            case .address(let e):
                if case .address(let a) = e.payload {
                    guard !a.street.isEmpty || !a.city.isEmpty else { continue }
                    if !vault.identity.addresses.contains(where: { $0.street == a.street && $0.city == a.city }) {
                        vault.identity.addresses.append(AddressEntry(
                            role: vault.identity.addresses.isEmpty ? .current : .other,
                            street: a.street,
                            city: a.city,
                            state: a.state,
                            postalCode: a.postalCode,
                            country: a.country.isEmpty ? "United States" : a.country
                        ))
                        added += 1
                    }
                }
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

    private struct LegacySheetSettings: Decodable {
        let address: URL?
        let spreadsheet: GoogleSheetsOAuth.Spreadsheet?
        let isOn: Bool?
        let listed: Set<UUID>?
        let lastSent: Date?
    }

    private static func migrateSheetSettings(from url: URL) -> SheetSettings? {
        guard let data = try? Data(contentsOf: url),
              let legacy = try? JSONDecoder().decode(LegacySheetSettings.self, from: data) else {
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
