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
        let patterns: [(String, DegreeLevel)] = [
            (#"\bph\.?d\b|doctor"#, .phd),
            (#"mba\b|\bm\.?b\.?a\b"#, .mba),
            // With a dot any longer form counts ("B.Sci", "M.Stat"); without one only a whole word does.
            (#"\bmaster|\bm\.s|\bm\.?(s|sc|a|eng|arch|f\.?a)\b"#, .masters),
            (#"\bbachelor|\bb\.[sa]|\bb\.?(s|sc|a|eng|arch|tech|com|s\.?e|f\.?a|b\.?a)\b|undergrad"#, .bachelors),
            (#"\bassociate"#, .associate),
            (#"\bhigh\s*school|\bged\b"#, .high_school)
        ]
        for (pattern, level) in patterns where lower.range(of: pattern, options: .regularExpression) != nil {
            return level
        }
        return .other
    }

    static func isPrefillCard(_ contact: CNContact) -> Bool {
        ["Links and custom fields for Prefill", "Contact details for Prefill"].contains(contact.departmentName)
    }

    // Someone else's Prefill card can sit in a shared address book. v1 named the card after its owner
    // ("Prefill · Alex Fox", or just "Prefill" without a name); with no name to compare, only a sole card is trusted.
    private static func withoutOthersCards(_ contacts: [CNContact], for vault: VaultDocument) -> [CNContact] {
        func owner(_ card: CNContact) -> String { card.organizationName.replacingOccurrences(of: "Prefill · ", with: "").lowercased() }
        let cards = contacts.filter(isPrefillCard)
        let people = contacts.filter { !isPrefillCard($0) }.map { IdentitySection(givenName: $0.givenName, familyName: $0.familyName) }
        var names = Set((people + [vault.identity]).map { $0.fullName.lowercased() }).subtracting([""])
        if names.isEmpty, Set(cards.map(owner)).count == 1 { names = Set(cards.map(owner)) }
        return contacts.filter { !isPrefillCard($0) || $0.organizationName == "Prefill" || names.contains(owner($0)) }
    }

    public static func merge(contacts: [CNContact], into existing: VaultDocument) -> (VaultDocument, ImportedSummary) {
        var vault = existing
        var addedEmails = 0
        var addedPhones = 0
        var addedAddresses = 0
        var addedLinks = 0
        var addedFacts = 0

        for contact in withoutOthersCards(contacts, for: existing) {
            if !isPrefillCard(contact) {
                if vault.identity.givenName.isEmpty { vault.identity.givenName = contact.givenName }
                if vault.identity.familyName.isEmpty { vault.identity.familyName = contact.familyName }
                if (vault.identity.middleName ?? "").isEmpty, !contact.middleName.isEmpty {
                    vault.identity.middleName = contact.middleName
                }
            }

            for labeled in contact.emailAddresses {
                let val = String(labeled.value).trimmingCharacters(in: .whitespacesAndNewlines)
                guard !val.isEmpty, !vault.identity.emails.contains(where: { $0.value.caseInsensitiveCompare(val) == .orderedSame }) else { continue }
                vault.identity.emails.append(EmailEntry(value: val, role: emailRole(val, label: labeled.label)))
                addedEmails += 1
            }

            for labeled in contact.phoneNumbers {
                let val = labeled.value.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
                let digits = val.filter(\.isNumber)
                guard !digits.isEmpty, !vault.identity.phones.contains(where: { PhoneEntry.sameNumber($0.value, digits) }),
                      let role = phoneRole(label: labeled.label) else { continue }
                vault.identity.phones.append(PhoneEntry(value: val, role: role))
                addedPhones += 1
            }

            for labeled in contact.postalAddresses.sorted(by: { addressRank(label: $0.label) < addressRank(label: $1.label) }) {
                let addr = labeled.value
                let coded = Locale(identifier: "en_US").localizedString(forRegionCode: addr.isoCountryCode) ?? ""
                let entry = AddressEntry(
                    street: addr.street, city: addr.city, state: addr.state, postalCode: addr.postalCode,
                    country: addr.country.isEmpty ? coded : addr.country
                )
                if addAddress(entry, label: labeled.label, into: &vault) { addedAddresses += 1 }
            }

            for labeled in contact.urlAddresses {
                let raw = String(labeled.value).trimmingCharacters(in: .whitespacesAndNewlines)
                guard !raw.isEmpty, !vault.links.contains(where: { $0.url.caseInsensitiveCompare(raw) == .orderedSame }) else { continue }
                vault.links.append(LinkEntry(kind: inferLinkKind(raw, label: labeled.label), url: raw))
                addedLinks += 1
            }

            for rel in contact.contactRelations {
                // v1's label: the field, "Prefill" or "Prefill draft", then any match words.
                let parts = (rel.label ?? "").components(separatedBy: " · ")
                guard (2...3).contains(parts.count), ["Prefill", "Prefill draft"].contains(parts[1]) else { continue }
                let isDraft = parts[1] == "Prefill draft"
                let fieldLabel = parts[0].trimmingCharacters(in: .whitespacesAndNewlines)
                let value = rel.value.name.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !fieldLabel.isEmpty, !value.isEmpty, !SecretGuard.isSensitiveLabel(fieldLabel), !SecretGuard.isSensitiveValue(value) else { continue }
                let before = vault
                if isDraft || !applyCanonicalField(label: fieldLabel, value: value, into: &vault) {
                    let matchWords = parts.count == 3 ? parts[2].split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) } : []
                    _ = addFact(FactEntry(
                        label: fieldLabel, value: value, matchWords: matchWords, source: isDraft ? "draft" : "imported", updatedAt: undatedFact
                    ), into: &vault)
                }
                if vault != before { addedFacts += 1 }
            }
        }
        combineWorkAnswers(in: &vault, since: existing)

        return (vault, ImportedSummary(emails: addedEmails, phones: addedPhones, addresses: addedAddresses, links: addedLinks, facts: addedFacts))
    }

    public static func fetchAndImport(pickedContact: CNContact? = nil, into existing: VaultDocument) async throws -> (VaultDocument, ImportedSummary) {
        let store = CNContactStore()
        #if os(iOS)
        // A denial throws. The picked card needs no access, so keep it.
        let granted = (try? await store.requestAccess(for: .contacts)) ?? false
        #else
        let granted = try await store.requestAccess(for: .contacts)
        #endif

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
            if isPrefillCard(contact) { collected.append(contact) }
        }
        return merge(contacts: collected, into: existing)
    }

    static func inferLinkKind(_ url: String, label: String?) -> LinkKind {
        let address = url.components(separatedBy: "://").last ?? url
        let host = address.prefix { !"/?#:".contains($0) }.lowercased()
        let label = (label ?? "").lowercased()
        func isOn(_ domain: String) -> Bool { host == domain || host.hasSuffix("." + domain) }
        if isOn("linkedin.com") || label.contains("linkedin") { return .linkedin }
        if isOn("github.com") || label.contains("github") { return .github }
        if isOn("x.com") || isOn("twitter.com") { return .x }
        if host.hasPrefix("scholar.google.") { return .scholar }
        return .portfolio
    }

    // True when the vault now has an answer for the field. Only empty ones are filled: what the user has is newer.
    static func applyCanonicalField(label: String, value: String, into vault: inout VaultDocument) -> Bool {
        let key = label.lowercased()
        let date = parseYearMonth(value)
        switch key {
        case "school", "degree", "major", "graduation date", "graduation":
            if key.hasPrefix("graduation"), date == nil { return false }
            var edu = vault.education.first ?? EducationEntry(school: "")
            switch key {
            case "school": if edu.school.isEmpty { edu.school = value }
            case "major": if edu.major.isEmpty { edu.major = value }
            case "degree":
                if edu.degreeName.isEmpty {
                    edu.degreeName = value
                    edu.degreeLevel = inferDegreeLevel(value)
                }
            default: edu.endDate = edu.endDate ?? date
            }
            vault.education.replaceSubrange(..<min(1, vault.education.count), with: [edu])
        case "current company", "company", "current title", "title":
            var job = vault.experience.first ?? ExperienceEntry(company: "")
            if key.hasSuffix("company") {
                if job.company.isEmpty { job.company = value }
            } else if job.title.isEmpty {
                job.title = value
            }
            vault.experience.replaceSubrange(..<min(1, vault.experience.count), with: [job])
        case "preferred name":
            if (vault.identity.preferredName ?? "").isEmpty { vault.identity.preferredName = value }
        case "pronouns":
            if (vault.identity.pronouns ?? "").isEmpty { vault.identity.pronouns = value }
        default:
            return hasWorkAnswer(label: label, value: value, in: vault)
        }
        return true
    }
}
