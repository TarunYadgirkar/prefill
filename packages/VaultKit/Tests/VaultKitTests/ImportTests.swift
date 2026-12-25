// swiftlint:disable large_tuple
import Contacts
import Foundation
import Testing
@testable import VaultKit

private func tempDir() throws -> URL {
    let dir = FileManager.default.temporaryDirectory.appending(path: "import-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    return dir
}

@Suite("Contacts import")
struct ContactsImportTests {
    private func card(_ relations: [(String, String)], org: String = "Prefill · Alex Fox") -> CNMutableContact {
        let contact = CNMutableContact()
        contact.organizationName = org
        contact.departmentName = "Links and custom fields for Prefill"
        contact.contactRelations = relations.map { CNLabeledValue(label: $0.0, value: CNContactRelation(name: $0.1)) }
        return contact
    }

    private func address(_ street: String, iso: String = "", country: String = "United States") -> CNPostalAddress {
        let address = CNMutablePostalAddress()
        address.street = street
        address.city = "X"
        address.isoCountryCode = iso
        address.country = country
        return address
    }

    @Test("Importing the same card again keeps what the user edited since")
    func reimportKeepsEdits() async throws {
        let store = VaultStore(directory: try tempDir())
        let old = card([
            ("School · Prefill · university", "Old College"), ("Degree · Prefill", "BS Computer Science"),
            ("Major · Prefill", "CS"), ("Graduation date · Prefill", "May 2027"), ("Pronouns · Prefill", "they/them"),
            ("Preferred name · Prefill", "Al"), ("Current company · Prefill", "Old Co"), ("Current title · Prefill", "Intern"),
            ("Work authorization (US) · Prefill", "No"), ("Sponsorship (US) · Prefill", "Yes")
        ])
        try await store.saveVault(ContactsImporter.merge(contacts: [old], into: .empty()).0)
        let first = await store.loadVault()
        #expect(first.workAuth["US"]?.authorized == false)
        #expect(first.workAuth["US"]?.requiresSponsorshipNow == true)
        #expect(first.facts.isEmpty)

        var edited = first
        edited.education[0].school = "New University"
        edited.education[0].degreeName = "Master of Arts"
        edited.education[0].degreeLevel = .masters
        edited.education[0].major = "Art"
        edited.education[0].endDate = YearMonth(year: 2028, month: 5)
        edited.identity.pronouns = "she/her"
        edited.identity.preferredName = "Lex"
        edited.experience[0].company = "New Co"
        edited.experience[0].title = "Engineer"
        edited.workAuth["US"]?.authorized = true
        try await store.saveUserEdit(edited, previous: first)
        let before = await store.loadVault()
        let (again, summary) = ContactsImporter.merge(contacts: [old], into: before)
        #expect(again == before)
        #expect(summary.facts == 0)
    }

    @Test("An old answer on the card never replaces a newer one, now or in a later merge")
    func oldFactLoses() async throws {
        let store = VaultStore(directory: try tempDir())
        var vault = VaultDocument.empty()
        vault.facts = [FactEntry(label: "Notice period", value: "4 weeks", updatedAt: "2026-12-20T00:00:00Z")]
        try await store.saveVault(vault)
        let now = await store.loadVault()
        let imported = ContactsImporter.merge(contacts: [card([("Notice Period · Prefill", "2 weeks")])], into: now).0
        #expect(imported.facts.map(\.value) == ["4 weeks"])
        let fresh = ContactsImporter.merge(contacts: [card([("Notice period · Prefill", "2 weeks")])], into: .empty()).0
        #expect(fresh.merged(with: now).facts.map(\.value) == ["4 weeks"])
        #expect(now.merged(with: fresh).facts.map(\.value) == ["4 weeks"])
    }

    @Test("Work answers that aren't a clear yes or no stay as the user wrote them")
    func workAnswerText() {
        for (label, value) in [
            ("Work authorization (US)", "US citizen"), ("Work authorization (US)", "Authorized to work in the US"),
            ("Sponsorship (US)", "Will need H-1B"), ("Sponsorship (US)", "Required")
        ] {
            let vault = ContactsImporter.merge(contacts: [card([("\(label) · Prefill", value)])], into: .empty()).0
            #expect(vault.workAuth.isEmpty)
            #expect(vault.facts.map(\.value) == [value])
        }
    }

    @Test("Neither half of a work answer is made up from the other")
    func workAnswerHalves() {
        let authorized = card([("Work authorization (US) · Prefill", "Yes")])
        let sponsorship = card([("Sponsorship (US) · Prefill · sponsor, visa", "true")])
        let half = ContactsImporter.merge(contacts: [authorized], into: .empty()).0
        #expect(half.workAuth.isEmpty)
        #expect(half.facts.map(\.label) == ["Work authorization (US)"])
        let other = ContactsImporter.merge(contacts: [sponsorship], into: .empty()).0
        #expect(other.workAuth.isEmpty)
        #expect(other.facts.first?.matchWords == [])
        let both = ContactsImporter.merge(contacts: [sponsorship, authorized], into: .empty()).0
        #expect(both.workAuth["US"]?.authorized == true)
        #expect(both.workAuth["US"]?.requiresSponsorshipNow == true)
        #expect(both.facts.isEmpty)
    }

    @Test("Countries are saved under the codes the engine looks up, and a term isn't a country")
    func jurisdictions() {
        for (name, code) in [("India", "IN"), ("Australia", "AU"), ("US", "US"), ("United States", "US"), ("Canada", "CA")] {
            let both = card([("Work authorization (\(name)) · Prefill", "Yes"), ("Sponsorship (\(name)) · Prefill", "No")])
            #expect(ContactsImporter.merge(contacts: [both], into: .empty()).0.workAuth.keys.sorted() == [code])
        }
        let term = card([("Work authorization (Summer 2027) · Prefill", "Yes"), ("Sponsorship (Summer 2027) · Prefill", "No")])
        let vault = ContactsImporter.merge(contacts: [term], into: .empty()).0
        #expect(vault.workAuth.isEmpty)
        #expect(vault.facts.count == 2)
    }

    @Test("Another person's Prefill card is ignored")
    func otherPersonsCard() {
        let sam = card([("School · Prefill", "Sam School"), ("Pronouns · Prefill", "he/him")], org: "Prefill · Sam Lee")
        var alex = VaultDocument.empty()
        alex.identity.givenName = "Alex"
        alex.identity.familyName = "Fox"
        #expect(ContactsImporter.merge(contacts: [sam], into: alex).0 == alex)

        let me = CNMutableContact()
        me.givenName = "Alex"
        me.familyName = "Fox"
        let mine = card([("School · Prefill", "Alex School")])
        let vault = ContactsImporter.merge(contacts: [me, sam, mine], into: .empty()).0
        #expect(vault.education.map(\.school) == ["Alex School"])
        #expect(ContactsImporter.merge(contacts: [sam, mine], into: .empty()).0.education.isEmpty)

        let bare = card([("School · Prefill", "Alex School")], org: "Prefill")
        #expect(ContactsImporter.merge(contacts: [bare], into: alex).0.education.count == 1)
        let lookalike = card([("School · Prefill", "Other")])
        lookalike.departmentName = "Notes for Prefill users"
        #expect(ContactsImporter.merge(contacts: [me, lookalike], into: .empty()).0.identity.givenName == "Alex")
    }

    @Test("The picked contact's own card is read when the vault has another form of the name")
    func pickedContactCard() {
        var vault = VaultDocument.empty()
        vault.identity.givenName = "Alex"
        vault.identity.familyName = "Fox"
        let me = CNMutableContact()
        me.givenName = "Alexander"
        me.familyName = "Fox"
        let mine = card([("School · Prefill", "State U")], org: "Prefill · Alexander Fox")
        let imported = ContactsImporter.merge(contacts: [me, mine], into: vault).0
        #expect(imported.education.map(\.school) == ["State U"])
        #expect(imported.identity == vault.identity)
    }

    @Test("v1 drafts are imported as drafts, and only labels v1 wrote are read")
    func drafts() {
        let vault = ContactsImporter.merge(contacts: [card([
            ("Why us · Prefill draft", "Dear Acme"), ("Notice period · Prefill · notice", "2 weeks"), ("Prefill buddy", "Sam")
        ])], into: .empty()).0
        #expect(vault.facts.map(\.source) == ["draft", "imported"])
        #expect(vault.facts.last?.matchWords == ["notice"])
    }

    @Test("Home address comes first, a fax is skipped, and a blank country uses its code")
    func labels() {
        let me = CNMutableContact()
        me.postalAddresses = [
            CNLabeledValue(label: CNLabelWork, value: address("1 Office Way")),
            CNLabeledValue(label: CNLabelOther, value: address("3 Maple", iso: "ca", country: "")),
            CNLabeledValue(label: CNLabelHome, value: address("2 Home St"))
        ]
        me.phoneNumbers = [
            CNLabeledValue(label: CNLabelPhoneNumberHomeFax, value: CNPhoneNumber(stringValue: "5105550100")),
            CNLabeledValue(label: CNLabelPhoneNumberPager, value: CNPhoneNumber(stringValue: "5105550102")),
            CNLabeledValue(label: CNLabelHome, value: CNPhoneNumber(stringValue: "5105550101"))
        ]
        let vault = ContactsImporter.merge(contacts: [me], into: .empty()).0
        #expect(vault.identity.addresses.map(\.street) == ["2 Home St", "3 Maple", "1 Office Way"])
        #expect(vault.identity.addresses.map(\.role) == [.current, .other, .work])
        #expect(vault.identity.addresses[1].country == "Canada")
        #expect(vault.identity.phones.map(\.value) == ["5105550101"])
        #expect(vault.identity.phones.map(\.role) == [.home])
    }

    @Test("A home address found after a work one still goes first; the user's own order is kept")
    func homeAfterWork() {
        func me(_ label: String, _ street: String) -> CNContact {
            let contact = CNMutableContact()
            contact.postalAddresses = [CNLabeledValue(label: label, value: address(street))]
            return contact
        }
        let vault = ContactsImporter.merge(contacts: [me(CNLabelWork, "1 Office Way"), me(CNLabelHome, "2 Home St")], into: .empty()).0
        #expect(vault.identity.addresses.map(\.street) == ["2 Home St", "1 Office Way"])
        let later = ContactsImporter.merge(contacts: [me(CNLabelHome, "9 New St")], into: vault).0
        #expect(later.identity.addresses.map(\.street) == ["2 Home St", "1 Office Way", "9 New St"])
        #expect(later.identity.addresses.last?.role == .other)
    }

    @Test("Link kinds come from the site, not from letters inside another name", arguments: [
        ("https://alexfox.com", nil, LinkKind.portfolio), ("https://www.dropbox.com/s/cv", nil, .portfolio),
        ("https://x.com/alex", nil, .x), ("twitter.com/alex", nil, .x), ("https://mobile.twitter.com/alex", nil, .x),
        ("https://www.linkedin.com/in/alex", nil, .linkedin), ("GitHub.com/alex", nil, .github),
        ("https://scholar.google.co.uk/citations?user=a", nil, .scholar), ("https://alex.dev", "GitHub", .github),
        ("https://notgithub.com/alex", nil, .portfolio), ("https://alex.dev/?from=x.com", nil, .portfolio)
    ] as [(String, String?, LinkKind)])
    func linkKinds(url: String, label: String?, kind: LinkKind) {
        #expect(ContactsImporter.inferLinkKind(url, label: label) == kind)
    }

    @Test("Short degree names get their level", arguments: [
        ("BS", DegreeLevel.bachelors), ("BA", .bachelors), ("BSc", .bachelors), ("B.S. Computer Science", .bachelors),
        ("BS Computer Science", .bachelors), ("BEng", .bachelors), ("BBA", .bachelors), ("MS", .masters), ("M.A.", .masters),
        ("MSc", .masters), ("MEng", .masters), ("MBA", .mba), ("Ph.D", .phd), ("Associate of Arts", .associate),
        ("B.Arch", .bachelors), ("B.Sci. Biology", .bachelors), ("B.Acc", .bachelors), ("BArch", .bachelors), ("M.Sci", .masters),
        ("M.Stat", .masters), ("M.Arch", .masters), ("EMBA", .mba), ("M.B.A.", .mba), ("Combat Medicine", .other),
        ("High School Diploma", .high_school), ("GED", .high_school), ("Managed Care Certificate", .other), ("", .other)
    ])
    func degreeLevels(name: String, level: DegreeLevel) {
        #expect(ContactsImporter.inferDegreeLevel(name) == level)
    }
}
