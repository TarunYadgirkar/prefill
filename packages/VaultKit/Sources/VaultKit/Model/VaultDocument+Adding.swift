import Foundation

extension InboxEntry {
    // Forms label and format the same email, phone or link differently. Any other answer belongs to its question.
    func isSame(as other: InboxEntry) -> Bool {
        guard kind == other.kind else { return false }
        return switch kind {
        case "phone": PhoneEntry.sameNumber(value, other.value)
        case "email", "link": value.caseInsensitiveCompare(other.value) == .orderedSame
        default: label == other.label && value == other.value
        }
    }
}

extension VaultDocument {
    public mutating func addEmail(_ value: String, role: EmailRole) {
        guard !identity.emails.contains(where: { $0.value.caseInsensitiveCompare(value) == .orderedSame }) else { return }
        identity.emails.append(EmailEntry(value: value, role: role))
    }

    // Moves an inbox item into the vault, once: the same value may have been added since it was captured.
    public mutating func approve(_ item: InboxEntry) {
        inbox.removeAll { $0.id == item.id }
        switch item.kind {
        case "email":
            addEmail(item.value, role: .personal)
        case "phone":
            let digits = item.value.filter(\.isNumber)
            guard !identity.phones.contains(where: { $0.value.filter(\.isNumber) == digits }) else { return }
            identity.phones.append(PhoneEntry(value: item.value, role: .mobile))
        case "link":
            guard !links.contains(where: { $0.url.caseInsensitiveCompare(item.value) == .orderedSame }) else { return }
            links.append(LinkEntry(kind: ContactsImporter.inferLinkKind(item.value, label: nil), url: item.value))
        default:
            guard !facts.contains(where: { $0.label == item.label && $0.value == item.value }) else { return }
            facts.append(FactEntry(label: item.label, value: item.value, source: "application"))
        }
    }
}
