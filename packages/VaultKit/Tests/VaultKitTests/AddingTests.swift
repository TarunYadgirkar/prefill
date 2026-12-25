import Testing
@testable import VaultKit

@Suite("Adding to the vault")
struct AddingTests {
    @Test("Approving something already saved does not add it twice")
    func approveKnown() {
        var vault = VaultDocument.empty()
        vault.addEmail("alex@example.com", role: .work)
        vault.identity.phones = [PhoneEntry(value: "+1 (555) 010-0199", role: .mobile)]
        vault.links = [LinkEntry(kind: .portfolio, url: "https://alex.example")]
        let items = [("email", "Alex@Example.com"), ("phone", "+15550100199"), ("link", "https://Alex.example")]
            .map { InboxEntry(kind: $0.0, label: $0.0, value: $0.1, sourceHost: "example.com") }
        vault.inbox = items
        for item in items { vault.approve(item) }
        #expect(vault.inbox.isEmpty)
        #expect(vault.identity.emails.map(\.role) == [.work])
        #expect(vault.identity.phones.count == 1)
        #expect(vault.links.count == 1)
    }

    @Test("Approving something new adds it")
    func approveNew() {
        var vault = VaultDocument.empty()
        for kind in ["email", "phone", "link", "fact"] { vault.approve(InboxEntry(kind: kind, label: "New", value: "5550100", sourceHost: "example.com")) }
        #expect(vault.identity.emails.count == 1 && vault.identity.phones.count == 1)
        #expect(vault.links.count == 1 && vault.facts.count == 1)
    }
}
