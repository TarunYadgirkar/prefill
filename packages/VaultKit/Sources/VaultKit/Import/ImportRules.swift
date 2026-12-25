import Foundation

// How v1 labels and values map to vault entries, for both the Contacts import and the v1 file migration.
extension ContactsImporter {
    // Contacts answers carry no date; anything the user saved in Prefill is newer.
    static let undatedFact = "2001-01-01T00:00:00Z"

    // "_$!<HomeFAX>!$_" is how Contacts, and so v1, stores a built-in label.
    private static func plainLabel(_ label: String?) -> String {
        (label ?? "").replacingOccurrences(of: "_$!<", with: "").replacingOccurrences(of: ">!$_", with: "").lowercased()
    }

    static func emailRole(_ email: String, label: String?) -> EmailRole {
        if email.lowercased().hasSuffix(".edu") { return .school }
        switch plainLabel(label) {
        case "work": return .work
        case "school": return .school
        default: return .personal
        }
    }

    // Nil for a fax or pager, which no form asks for as a phone number.
    static func phoneRole(label: String?) -> PhoneRole? {
        let label = plainLabel(label)
        if label.contains("fax") || label == "pager" { return nil }
        switch label {
        case "work": return .work
        case "home": return .home
        default: return .mobile
        }
    }

    // Addresses are added in this order: forms get the first one.
    static func addressRank(label: String?) -> Int {
        switch plainLabel(label) {
        case "home": 0
        case "work": 2
        default: 1
        }
    }

    static func addAddress(_ address: AddressEntry, label: String?, into vault: inout VaultDocument) -> Bool {
        guard !address.street.isEmpty || !address.city.isEmpty,
              !vault.identity.addresses.contains(where: { $0.street == address.street && $0.city == address.city })
        else { return false }
        var entry = address
        if entry.country.isEmpty { entry.country = "United States" }
        if plainLabel(label) == "work" {
            entry.role = .work
        } else if vault.identity.addresses.allSatisfy({ $0.role == .work }) {
            entry.role = .current
            vault.identity.addresses.insert(entry, at: 0)
            return true
        } else {
            entry.role = .other
        }
        vault.identity.addresses.append(entry)
        return true
    }

    // Merges keep one fact per label, so a second value would replace the user's own.
    static func addFact(_ fact: FactEntry, into vault: inout VaultDocument) -> Bool {
        guard !vault.facts.contains(where: {
            $0.label.caseInsensitiveCompare(fact.label) == .orderedSame && $0.scope == fact.scope
        }) else { return false }
        var fact = fact
        // v1's extra words here are "sponsor, visa", which would also match "Do you hold a visa?".
        if workQuestion(fact.label) != nil { fact.matchWords = [] }
        vault.facts.append(fact)
        return true
    }

    private enum WorkQuestion { case authorization, sponsorship }

    private static func workQuestion(_ label: String) -> WorkQuestion? {
        let key = label.lowercased()
        if key.hasPrefix("work authorization") { return .authorization }
        return key.hasPrefix("sponsorship") ? .sponsorship : nil
    }

    private static func yesNo(_ value: String) -> Bool? {
        switch value.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
        case "yes", "y", "true": true
        case "no", "n", "false", "none": false
        default: nil
        }
    }

    // Nil when the brackets hold a term ("Summer 2027") and not a country.
    private static func jurisdiction(_ label: String) -> String? {
        guard let open = label.firstIndex(of: "("), let close = label.firstIndex(of: ")"), open < close else { return "US" }
        let raw = label[label.index(after: open)..<close].trimmingCharacters(in: .whitespaces).uppercased()
        let codes = [
            "": "US", "USA": "US", "UNITED STATES": "US", "CANADA": "CA", "UNITED KINGDOM": "UK", "EEA": "EU",
            "INDIA": "IN", "AUSTRALIA": "AU"
        ]
        return raw.contains(where: \.isNumber) ? nil : codes[raw] ?? raw
    }

    static func hasWorkAnswer(label: String, value: String, in vault: VaultDocument) -> Bool {
        guard workQuestion(label) != nil, yesNo(value) != nil, let place = jurisdiction(label) else { return false }
        return vault.workAuth[place] != nil
    }

    // An entry holds both answers, so it is made only once both are known; one alone stays a fact.
    static func combineWorkAnswers(in vault: inout VaultDocument, since existing: VaultDocument) {
        let old = Set(existing.facts.map(\.id))
        func answer(_ question: WorkQuestion, _ place: String) -> (fact: FactEntry, value: Bool)? {
            vault.facts.lazy.compactMap { fact in
                guard workQuestion(fact.label) == question, jurisdiction(fact.label) == place else { return nil }
                return yesNo(fact.value).map { (fact, $0) }
            }.first
        }
        for place in Set(vault.facts.filter { !old.contains($0.id) }.compactMap { jurisdiction($0.label) })
        where vault.workAuth[place] == nil {
            guard let authorized = answer(.authorization, place), let needs = answer(.sponsorship, place) else { continue }
            vault.workAuth[place] = WorkAuthEntry(
                authorized: authorized.value, requiresSponsorshipNow: needs.value, requiresSponsorshipFuture: needs.value
            )
            vault.facts.removeAll { !old.contains($0.id) && ($0.id == authorized.fact.id || $0.id == needs.fact.id) }
        }
    }
}
