// These rules predate linting this path; split the file or function when next touched.
// swiftlint:disable cyclomatic_complexity function_body_length
import Contacts
import Foundation

// Read-only Contacts importer: never calls CNSaveRequest. Reads the person's Me card
// and any legacy "Prefill · <Name>" organization card into VaultDocument cleanly.
public enum ContactsImporter {
    public struct ImportedSummary: Sendable, Equatable {
        public let emails: Int
        public let phones: Int
        public let addresses: Int
        public let links: Int
        public let facts: Int
    }

    private static let monthMap: [String: Int] = [
        "january": 1, "jan": 1, "february": 2, "feb": 2, "march": 3, "mar": 3,
        "april": 4, "apr": 4, "may": 5, "june": 6, "jun": 6,
        "july": 7, "jul": 7, "august": 8, "aug": 8, "september": 9, "sep": 9, "sept": 9,
        "october": 10, "oct": 10, "november": 11, "nov": 11, "december": 12, "dec": 12
    ]

    public static func parseYearMonth(_ raw: String) -> YearMonth? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        let parts = trimmed.split { $0 == "-" || $0 == "/" || $0 == " " || $0 == "," }.map(String.init)
        if parts.count == 1, let y = Int(parts[0]), y >= 1950 && y <= 2100 {
            return YearMonth(year: y)
        }
        if parts.count >= 2 {
            if let y = Int(parts[0]), y >= 1950, let m = Int(parts[1]), (1...12).contains(m) {
                return YearMonth(year: y, month: m)
            }
            if let m = Int(parts[0]), (1...12).contains(m), let y = Int(parts[1]), y >= 1950 {
                return YearMonth(year: y, month: m)
            }
            let firstWord = parts[0].lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "."))
            if let m = monthMap[firstWord], let y = parts.compactMap({ Int($0) }).first(where: { $0 >= 1950 && $0 <= 2100 }) {
                return YearMonth(year: y, month: m)
            }
        }
        return nil
    }

    public static func inferDegreeLevel(_ raw: String) -> DegreeLevel {
        let lower = raw.lowercased()
        if lower.contains("ph.d") || lower.contains("phd") || lower.contains("doctor") { return .phd }
        if lower.contains("mba") || lower.contains("m.b.a") { return .mba }
        if lower.contains("master") || lower.contains("m.s") || lower.contains("m.eng") { return .masters }
        if lower.contains("bachelor") || lower.contains("b.s") || lower.contains("b.a") || lower.contains("undergrad") { return .bachelors }
        if lower.contains("associate") { return .associate }
        if lower.contains("high school") || lower.contains("ged") { return .high_school }
        return .other
    }

    public static func merge(contacts: [CNContact], into existing: VaultDocument) -> (VaultDocument, ImportedSummary) {
        var vault = existing
        var addedEmails = 0
        var addedPhones = 0
        var addedAddresses = 0
        var addedLinks = 0
        var addedFacts = 0

        for contact in contacts {
            let isLegacyPrefill = contact.organizationName.hasPrefix("Prefill · ")
                || contact.departmentName.contains("for Prefill")

            if !isLegacyPrefill {
                if vault.identity.givenName.isEmpty { vault.identity.givenName = contact.givenName }
                if vault.identity.familyName.isEmpty { vault.identity.familyName = contact.familyName }
                if (vault.identity.middleName ?? "").isEmpty, !contact.middleName.isEmpty {
                    vault.identity.middleName = contact.middleName
                }
            }

            for labeled in contact.emailAddresses {
                let val = String(labeled.value).trimmingCharacters(in: .whitespacesAndNewlines)
                guard !val.isEmpty, !vault.identity.emails.contains(where: { $0.value.caseInsensitiveCompare(val) == .orderedSame }) else { continue }
                let role: EmailRole = val.lowercased().hasSuffix(".edu") ? .school : (labeled.label == CNLabelWork ? .work : .personal)
                vault.identity.emails.append(EmailEntry(value: val, role: role))
                addedEmails += 1
            }

            for labeled in contact.phoneNumbers {
                let val = labeled.value.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
                let digits = val.filter(\.isNumber)
                guard !digits.isEmpty, !vault.identity.phones.contains(where: { PhoneEntry.sameNumber($0.value, digits) }) else { continue }
                let role: PhoneRole = labeled.label == CNLabelWork ? .work : .mobile
                vault.identity.phones.append(PhoneEntry(value: val, role: role))
                addedPhones += 1
            }

            for labeled in contact.postalAddresses {
                let addr = labeled.value
                guard !addr.street.isEmpty || !addr.city.isEmpty else { continue }
                if !vault.identity.addresses.contains(where: { $0.street == addr.street && $0.city == addr.city }) {
                    vault.identity.addresses.append(AddressEntry(
                        role: vault.identity.addresses.isEmpty ? .current : .other,
                        street: addr.street,
                        city: addr.city,
                        state: addr.state,
                        postalCode: addr.postalCode,
                        country: addr.country.isEmpty ? "United States" : addr.country
                    ))
                    addedAddresses += 1
                }
            }

            for labeled in contact.urlAddresses {
                let raw = String(labeled.value).trimmingCharacters(in: .whitespacesAndNewlines)
                guard !raw.isEmpty, !vault.links.contains(where: { $0.url.caseInsensitiveCompare(raw) == .orderedSame }) else { continue }
                vault.links.append(LinkEntry(kind: inferLinkKind(raw, label: labeled.label), url: raw))
                addedLinks += 1
            }

            for rel in contact.contactRelations {
                let rawLabel = rel.label ?? ""
                guard rawLabel.contains("Prefill") else { continue }
                let parts = rawLabel.components(separatedBy: " · ")
                let fieldLabel = parts.first?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                let value = rel.value.name.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !fieldLabel.isEmpty, !value.isEmpty, !SecretGuard.isSensitiveLabel(fieldLabel), !SecretGuard.isSensitiveValue(value) else { continue }
                if applyCanonicalField(label: fieldLabel, value: value, into: &vault) {
                    addedFacts += 1
                } else if !vault.facts.contains(where: { $0.label.caseInsensitiveCompare(fieldLabel) == .orderedSame && $0.value == value }) {
                    let matchWords = parts.count >= 3 ? parts[2].split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) } : []
                    vault.facts.append(FactEntry(label: fieldLabel, value: value, matchWords: matchWords, source: "imported"))
                    addedFacts += 1
                }
            }
        }

        return (vault, ImportedSummary(emails: addedEmails, phones: addedPhones, addresses: addedAddresses, links: addedLinks, facts: addedFacts))
    }

    public static func fetchAndImport(pickedContact: CNContact? = nil, into existing: VaultDocument) async throws -> (VaultDocument, ImportedSummary) {
        let store = CNContactStore()
        let granted = try await store.requestAccess(for: .contacts)

        var collected: [CNContact] = []
        if let pickedContact {
            collected.append(pickedContact)
        }

        guard granted else {
            return merge(contacts: collected, into: existing)
        }

        let keys: [CNKeyDescriptor] = [
            CNContactGivenNameKey as CNKeyDescriptor,
            CNContactMiddleNameKey as CNKeyDescriptor,
            CNContactFamilyNameKey as CNKeyDescriptor,
            CNContactOrganizationNameKey as CNKeyDescriptor,
            CNContactDepartmentNameKey as CNKeyDescriptor,
            CNContactEmailAddressesKey as CNKeyDescriptor,
            CNContactPhoneNumbersKey as CNKeyDescriptor,
            CNContactPostalAddressesKey as CNKeyDescriptor,
            CNContactUrlAddressesKey as CNKeyDescriptor,
            CNContactRelationsKey as CNKeyDescriptor
        ]

        #if os(macOS)
        if collected.isEmpty, let me = try? store.unifiedMeContactWithKeys(toFetch: keys) {
            collected.append(me)
        }
        #endif

        let request = CNContactFetchRequest(keysToFetch: keys)
        try store.enumerateContacts(with: request) { contact, _ in
            if contact.organizationName.hasPrefix("Prefill · ") || contact.departmentName.contains("for Prefill") {
                collected.append(contact)
            }
        }
        return merge(contacts: collected, into: existing)
    }

    static func inferLinkKind(_ url: String, label: String?) -> LinkKind {
        let lower = (url + " " + (label ?? "")).lowercased()
        if lower.contains("linkedin.com") || lower.contains("linkedin") { return .linkedin }
        if lower.contains("github.com") || lower.contains("github") { return .github }
        if lower.contains("x.com") || lower.contains("twitter.com") { return .x }
        if lower.contains("scholar.google") { return .scholar }
        return .portfolio
    }

    private static func parseJurisdiction(_ label: String) -> String {
        guard let open = label.firstIndex(of: "("), let close = label.firstIndex(of: ")"), open < close else { return "US" }
        let raw = label[label.index(after: open)..<close].trimmingCharacters(in: .whitespaces).uppercased()
        if raw == "CANADA" || raw == "CA" { return "CA" }
        if raw == "UNITED KINGDOM" || raw == "UK" { return "UK" }
        if raw == "EU" || raw == "EEA" { return "EU" }
        return raw.isEmpty ? "US" : raw
    }

    static func applyCanonicalField(label: String, value: String, into vault: inout VaultDocument) -> Bool {
        let key = label.lowercased()
        if key == "school" {
            if vault.education.isEmpty { vault.education.append(EducationEntry(school: value)) } else { vault.education[0].school = value }
            return true
        }
        if key == "degree" {
            let level = inferDegreeLevel(value)
            if vault.education.isEmpty { vault.education.append(EducationEntry(school: "", degreeLevel: level, degreeName: value)) } else {
                vault.education[0].degreeName = value
                vault.education[0].degreeLevel = level
            }
            return true
        }
        if key == "major" {
            if vault.education.isEmpty { vault.education.append(EducationEntry(school: "", major: value)) } else { vault.education[0].major = value }
            return true
        }
        if key == "graduation date" || key == "graduation" {
            if let ym = parseYearMonth(value) {
                if vault.education.isEmpty { vault.education.append(EducationEntry(school: "", endDate: ym)) } else { vault.education[0].endDate = ym }
                return true
            }
            return false
        }
        if key == "current company" || key == "company" {
            if vault.experience.isEmpty { vault.experience.append(ExperienceEntry(company: value)) } else { vault.experience[0].company = value }
            return true
        }
        if key == "current title" || key == "title" {
            if vault.experience.isEmpty { vault.experience.append(ExperienceEntry(company: "", title: value)) } else { vault.experience[0].title = value }
            return true
        }
        if key == "preferred name" {
            vault.identity.preferredName = value
            return true
        }
        if key == "pronouns" {
            vault.identity.pronouns = value
            return true
        }
        if key.hasPrefix("work authorization") {
            let jur = parseJurisdiction(label)
            let auth = value.lowercased().hasPrefix("y")
            var wa = vault.workAuth[jur] ?? WorkAuthEntry()
            wa.authorized = auth
            vault.workAuth[jur] = wa
            return true
        }
        if key.hasPrefix("sponsorship") {
            let jur = parseJurisdiction(label)
            let needs = value.lowercased().hasPrefix("y")
            var wa = vault.workAuth[jur] ?? WorkAuthEntry()
            wa.requiresSponsorshipNow = needs
            wa.requiresSponsorshipFuture = needs
            wa.visaStatus = needs ? wa.visaStatus : "None"
            vault.workAuth[jur] = wa
            return true
        }
        return false
    }
}
