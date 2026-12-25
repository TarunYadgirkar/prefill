// swiftlint:disable large_tuple
import Foundation
import Testing
@testable import VaultKit

private func tempDir() throws -> URL {
    let dir = FileManager.default.temporaryDirectory.appending(path: "import-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    return dir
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

    @Test("The user's own address order is kept, with work addresses last")
    func addressOrder() throws {
        let legacy = try tempDir()
        func place(_ street: String) -> String { #"{"street":"\#(street)","city":"X","state":"CA","postalCode":"1","country":""}"# }
        let values = [("_$!<Work>!$_", "0 Office Way"), ("_$!<School>!$_", "1 Dorm"), ("_$!<Home>!$_", "2 Parents")]
            .map { #"{"label":"\#($0.0)","payload":{"address":{"_0":\#(place($0.1))}}}"# }
        try Data("{\"values\":[\(values.joined(separator: ","))]}".utf8).write(to: legacy.appending(path: "app-state.json"))
        // The card holds the same addresses, in no order.
        try writeCard([], extra: [entry("a-1", "address", label: "_$!<Home>!$_", place("2 Parents"))], to: legacy)
        let addresses = LegacyPrefillMigrator.migrate(from: [legacy]).vault.identity.addresses
        #expect(addresses.map(\.street) == ["1 Dorm", "2 Parents", "0 Office Way"])
        #expect(addresses.map(\.role) == [.current, .other, .work])
    }

    @Test("Two halves of a work answer in different folders become one entry", arguments: [true, false])
    func workAnswerAcrossFolders(isReversed: Bool) throws {
        let (one, two) = (try tempDir(), try tempDir())
        try writeCard([("Work authorization (US)", "Yes", false)], to: one)
        try writeCard([("Sponsorship (US)", "No", false)], to: two)
        let vault = LegacyPrefillMigrator.migrate(from: isReversed ? [two, one] : [one, two]).vault
        #expect(vault.workAuth["US"]?.authorized == true)
        #expect(vault.workAuth["US"]?.requiresSponsorshipNow == false)
        #expect(vault.facts.isEmpty)
    }

    @Test("While one v1 file can't be read, the others are imported only once")
    func retryReadsOnlyFailedFiles() async throws {
        let legacy = try tempDir()
        try writeCard([
            ("School", "Old College", false), ("Major", "CS", false), ("Graduation date", "May 2027", false), ("Title", "Intern", false)
        ], to: legacy)
        try Data(#"{"isOn":true,"spreadsheet":{"id":"s","url":"https://docs.google.com/spreadsheets/d/s/edit"}}"#.utf8)
            .write(to: legacy.appending(path: "google-sheet.json"))
        try Data("[{\"id\":".utf8).write(to: legacy.appending(path: "applications.json"))
        let dir = try tempDir()
        let store = VaultStore(directory: dir)
        #expect(try await store.importLegacy(from: [legacy]).importedSheet)
        let first = await store.loadVault()
        var edited = first
        edited.education[0].major = ""
        edited.education[0].endDate = nil
        edited.experience[0].title = ""
        // As the app saves it: the user's cleared fields replace the stored ones.
        try await store.saveVault(edited)
        try await store.saveSheetSettings(SheetSettings())
        let before = await store.loadVault()

        let relaunched = VaultStore(directory: dir)
        let again = try await relaunched.importLegacy(from: [legacy])
        #expect(again.failedReads.count == 1)
        #expect(again.vaultItems == 0)
        #expect(!again.importedSheet)
        #expect(await relaunched.loadVault() == before)
        #expect(await relaunched.loadSheetSettings().spreadsheet == nil)

        try FileManager.default.removeItem(at: dir.appending(path: "vault-v2.json"))
        #expect(try await relaunched.importLegacy(from: [legacy]).vaultItems == 4)
        #expect(await relaunched.loadVault().education.first?.major == "CS")
        try await relaunched.saveVault(before)

        try Data("[\(application(id: appID))]".utf8).write(to: legacy.appending(path: "applications.json"))
        let repaired = try await relaunched.importLegacy(from: [legacy])
        #expect(repaired.applicationIDs == [appID])
        #expect(repaired.failedReads.isEmpty)
        #expect(await relaunched.hasLegacyMigrationRun())
        #expect(await relaunched.loadVault().education.first?.major == "")
    }

    @Test("Delete All removes the list of v1 files already read")
    func deleteRemovesReadList() async throws {
        let (legacy, dir) = (try tempDir(), try tempDir())
        try writeCard([("Major", "CS", false)], to: legacy)
        try Data("{".utf8).write(to: legacy.appending(path: "applications.json"))
        let store = VaultStore(directory: dir)
        _ = try await store.importLegacy(from: [legacy])
        let list = await store.legacyFilesReadURL.path(percentEncoded: false)
        #expect(FileManager.default.fileExists(atPath: list))
        try await store.deleteAllLocalData(legacyDirectories: [legacy])
        #expect(!FileManager.default.fileExists(atPath: list))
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
