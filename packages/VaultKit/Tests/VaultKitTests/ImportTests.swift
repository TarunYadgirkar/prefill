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
        ("High School Diploma", .high_school), ("GED", .high_school), ("Managed Care Certificate", .other), ("", .other)
    ])
    func degreeLevels(name: String, level: DegreeLevel) {
        #expect(ContactsImporter.inferDegreeLevel(name) == level)
    }
}

@Suite("v1 import")
struct LegacyImportTests {
    private let appID = "6A99EEAB-D654-5CBD-A4BE-156FDE71FC40"

    // Each field is label, value, isDraft.
    private func writeCard(_ fields: [(String, String, Bool)], extra: [String] = [], to dir: URL) throws {
        let entries = fields.enumerated().map { index, field in
            """
            "f-\(index)":{"modifiedAt":700000000,"body":{"field":{"_0":{"label":"\(field.0)","value":"\(field.1)","matchWords":[],\
            "isDraft":\(field.2)}}}}
            """
        }
        let json = "{\"isStopped\":false,\"entries\":{\((entries + extra).joined(separator: ","))}}"
        try Data(json.utf8).write(to: dir.appending(path: "card-copy.json"))
    }

    private func entry(_ name: String, _ kind: String, label: String, _ value: String) -> String {
        #""\#(name)":{"modifiedAt":1,"body":{"\#(kind)":{"_0":{"label":"\#(label)","payload":{"\#(kind)":{"_0":\#(value)}}}}}}"#
    }

    private func application(id: String, date: Int = 788_000_000, answer: String = "A", files: String = "[]") -> String {
        """
        {"id":"\(id)","date":\(date),"host":"jobs.example.com","path":"/a","title":"Engineer",\
        "fields":[{"question":"\(answer)?","answer":"\(answer)"}],"files":\(files)}
        """
    }

    @Test("A migrated answer keeps v1's date, so a newer one on another device wins")
    func migratedFactDate() throws {
        let legacy = try tempDir()
        try writeCard([("Notice period", "2 weeks", false)], to: legacy)
        let mac = LegacyPrefillMigrator.migrate(from: [legacy]).vault
        #expect(mac.facts.first?.updatedAt == "2023-03-08T20:26:40Z")
        var phone = VaultDocument.empty()
        phone.facts = [FactEntry(label: "Notice period", value: "4 weeks", updatedAt: "2026-12-20T00:00:00Z")]
        #expect(mac.merged(with: phone).facts.map(\.value) == ["4 weeks"])
        #expect(phone.merged(with: mac).facts.map(\.value) == ["4 weeks"])
        #expect(LegacyPrefillMigrator.migrate(from: [legacy], into: phone).vault == phone)
    }

    @Test("A migration that runs again leaves deletes and edits alone")
    func rerunKeepsDeletes() async throws {
        let legacy = try tempDir()
        try writeCard([("School", "Old College", false), ("Current company", "Old Co", false), ("GPA", "3.1", false)], extra: [
            entry("e-1", "email", label: "", "\"old@acme.com\""), entry("e-2", "email", label: "", "\"keep@acme.com\"")
        ], to: legacy)
        try Data("[{\"id\":".utf8).write(to: legacy.appending(path: "applications.json"))
        let store = VaultStore(directory: try tempDir())
        #expect(try await store.importLegacy(from: [legacy]).vaultItems == 5)
        let first = await store.loadVault()
        var edited = first
        edited.identity.emails.removeAll { $0.value == "old@acme.com" }
        edited.experience = []
        edited.education[0].school = ""
        edited.education[0].gpa = "3.9"
        try await store.saveUserEdit(edited, previous: first)
        let before = await store.loadVault()
        let again = try await store.importLegacy(from: [legacy])
        #expect(again.failedReads.count == 1)
        #expect(again.vaultItems == 0)
        #expect(await store.loadVault() == before)
    }

    @Test("Learned answers the user deleted don't come back")
    func learnedAnswersKeepDeletes() throws {
        let legacy = try tempDir()
        let state = #"{"values":[{"payload":{"email":{"_0":"old@acme.com"}}},{"payload":{"email":{"_0":"new@acme.com"}}}]}"#
        try Data(state.utf8).write(to: legacy.appending(path: "app-state.json"))
        var vault = VaultDocument.empty()
        vault.tombstones = ["email:old@acme.com": "d:2026-12-20T00:00:00.000Z"]
        let res = LegacyPrefillMigrator.migrateLearnedAnswers(from: [legacy], into: vault)
        #expect(res.vault.identity.emails.map(\.value) == ["new@acme.com"])
        #expect(res.vault.tombstones == vault.tombstones)
        #expect(res.added == 1)
    }

    @Test("Applications still queued by the v1 extension are imported, except ones the user deleted")
    func queuedApplications() throws {
        let deleted = "6A99EEAB-D654-5CBD-A4BE-156FDE71FC41"
        let (app, group) = (try tempDir(), try tempDir())
        try Data("[\(application(id: appID, date: 787_000_000, answer: "First"))]".utf8).write(to: app.appending(path: "applications.json"))
        try Data("[\"\(deleted)\"]".utf8).write(to: app.appending(path: "applications-removed.json"))
        let queued = [application(id: appID, answer: "Second"), application(id: deleted), application(id: UUID().uuidString)]
        try Data("{\"usage\":[],\"captures\":[],\"applications\":[\(queued.joined(separator: ","))]}".utf8)
            .write(to: group.appending(path: "ext-events.json"))
        let res = LegacyPrefillMigrator.migrate(from: [app, group])
        #expect(res.failedReads.isEmpty)
        #expect(res.applications.count == 2)
        #expect(!res.applications.contains { $0.id == deleted })
        #expect(res.applications.first { $0.id == appID }?.answers.map(\.answer) == ["First", "Second"])
    }

    @Test("The Mac's queue in Store is read, and a queue isn't imported while the deleted list can't be")
    func queueInStore() throws {
        let legacy = try tempDir()
        try FileManager.default.createDirectory(at: legacy.appending(path: "Store"), withIntermediateDirectories: true)
        try Data("{\"applications\":[\(application(id: appID))]}".utf8).write(to: legacy.appending(path: "Store/ext-events.json"))
        #expect(LegacyPrefillMigrator.migrate(from: [legacy]).applications.map(\.id) == [appID])
        try Data("{".utf8).write(to: legacy.appending(path: "applications-removed.json"))
        let res = LegacyPrefillMigrator.migrate(from: [legacy])
        #expect(res.applications.isEmpty)
        #expect(res.failedReads.count == 1)
    }

    @Test("v1 labels set email, phone and address roles")
    func labels() throws {
        let legacy = try tempDir()
        func place(_ street: String) -> String {
            #"{"street":"\#(street)","city":"X","state":"CA","postalCode":"1","country":""}"#
        }
        try writeCard([], extra: [
            entry("a-1", "address", label: "_$!<Work>!$_", place("1 Office Way")),
            entry("a-2", "address", label: "_$!<Home>!$_", place("2 Home St")),
            entry("e-1", "email", label: "_$!<Work>!$_", "\"me@acme.com\""),
            entry("p-1", "phone", label: "_$!<HomeFAX>!$_", "\"5105550100\""),
            entry("p-2", "phone", label: "_$!<Work>!$_", "\"5105550101\"")
        ], to: legacy)
        let identity = LegacyPrefillMigrator.migrate(from: [legacy]).vault.identity
        #expect(identity.addresses.map(\.street) == ["2 Home St", "1 Office Way"])
        #expect(identity.addresses.map(\.role) == [.current, .work])
        #expect(identity.emails.map(\.role) == [.work])
        #expect(identity.phones.map(\.value) == ["5105550101"])
        #expect(identity.phones.map(\.role) == [.work])
    }

    @Test("When two v1 folders disagree, the App Group's copy wins")
    func newerFolderWins() throws {
        let (old, group) = (try tempDir(), try tempDir())
        try writeCard([("School", "Old College", false)], to: old)
        try writeCard([("School", "New University", false)], to: group)
        #expect(LegacyPrefillMigrator.migrate(from: [old, group]).vault.education.map(\.school) == ["New University"])
    }

    @Test("The resume is recorded as the resume, whatever was uploaded first", arguments: [
        (#"[{"question":"Cover letter","name":"cover.pdf"},{"question":"Resume/CV","name":"alex.pdf"}]"#, "alex.pdf"),
        (#"[{"question":"File","name":"notes.pdf"},{"question":"File","name":"Alex_CV.pdf"}]"#, "Alex_CV.pdf"),
        (#"[{"question":"File","name":"cover_letter.pdf"},{"question":"File","name":"alex.pdf"}]"#, "alex.pdf"),
        (#"[{"question":"Cover letter","name":"cover.pdf"}]"#, nil)
    ] as [(String, String?)])
    func resumeName(files: String, expected: String?) throws {
        let legacy = try tempDir()
        try Data("[\(application(id: appID, files: files))]".utf8).write(to: legacy.appending(path: "applications.json"))
        #expect(LegacyPrefillMigrator.migrate(from: [legacy]).applications.first?.resumeFileName == expected)
    }
}
