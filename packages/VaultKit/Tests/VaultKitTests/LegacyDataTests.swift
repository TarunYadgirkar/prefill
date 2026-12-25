import Foundation
import Testing
@testable import VaultKit

@Suite("Legacy data")
struct LegacyDataTests {
    private func tempDir(_ name: String) throws -> URL {
        let dir = FileManager.default.temporaryDirectory.appending(path: "\(name)-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    private let appState = """
    {"values": [
      {"id": "6A99EEAB-D654-5CBD-A4BE-156FDE71FC40", "key": "k1", "label": "_$!<School>!$_", "source": "card",
       "createdAt": 1, "payload": {"email": {"_0": "alex@berkeley.edu"}}},
      {"id": "6A99EEAB-D654-5CBD-A4BE-156FDE71FC41", "key": "k2", "label": "GitHub", "source": "captured",
       "createdAt": 1, "payload": {"link": {"_0": "https://github.com/alex"}}},
      {"id": "6A99EEAB-D654-5CBD-A4BE-156FDE71FC42", "key": "k3", "label": "_$!<Home>!$_", "source": "card",
       "createdAt": 1, "payload": {"address": {"_0": {"street": "1 Main St", "city": "Berkeley", "state": "CA",
       "postalCode": "94704", "country": ""}}}}
    ], "pins": [], "settings": {}, "rejectedValueIDs": [], "mutedSites": ["Spam.example.com"]}
    """

    @Test("Migrator reads learned answers from Store/app-state.json")
    func learnedAnswers() throws {
        let dir = try tempDir("legacy-state")
        try FileManager.default.createDirectory(at: dir.appending(path: "Store"), withIntermediateDirectories: true)
        try Data(appState.utf8).write(to: dir.appending(path: "Store/app-state.json"))
        let res = LegacyPrefillMigrator.migrate(from: [dir])
        #expect(res.failedReads.isEmpty)
        #expect(res.importedVaultItems == 4)
        #expect(res.vault.identity.emails.first?.role == .school)
        #expect(res.vault.links.first?.kind == .github)
        #expect(res.vault.identity.addresses.first?.country == "United States")
        #expect(res.vault.policies.mutedHosts == ["spam.example.com"])
    }

    @Test("A legacy file that can't be read is reported and leaves the marker unset")
    func failedReadKeepsMarkerUnset() async throws {
        let legacy = try tempDir("legacy-bad")
        try Data("not json".utf8).write(to: legacy.appending(path: "applications.json"))
        let store = VaultStore(directory: try tempDir("v2-bad"))
        let res = try await store.importLegacy(from: [legacy])
        #expect(res.failedReads.count == 1)
        #expect(await !store.hasLegacyMigrationRun())

        try FileManager.default.removeItem(at: legacy.appending(path: "applications.json"))
        _ = try await store.importLegacy(from: [legacy])
        #expect(await store.hasLegacyMigrationRun())
    }

    @Test("Import merges into existing v2 data and picks up learned answers after an older migration")
    func importMerges() async throws {
        let legacy = try tempDir("legacy-merge")
        let store = VaultStore(directory: try tempDir("v2-merge"))
        var vault = VaultDocument.empty()
        vault.identity.emails.append(EmailEntry(value: "alex@berkeley.edu", role: .school))
        try await store.saveVault(vault)
        try await store.saveApplications([SubmittedApplication(host: "a.example.com", path: "/", title: "Kept")])
        try await store.markLegacyMigrationDone()

        try Data(appState.utf8).write(to: legacy.appending(path: "app-state.json"))
        let res = try await store.importLegacy(from: [legacy])
        #expect(res.vaultItems == 3)
        let after = await store.loadVault()
        #expect(after.identity.emails.count == 1)
        #expect(after.links.count == 1)
        #expect(await store.loadApplications().map(\.title) == ["Kept"])

        let again = try await store.importLegacy(from: [legacy])
        #expect(again.vaultItems == 0)
    }

    @Test("deleteAllLocalData removes v2 files and v1 leftovers")
    func deleteRemovesLegacy() async throws {
        let v2 = try tempDir("v2-del")
        let kb = try tempDir("kb-del")
        let legacy = try tempDir("legacy-del")
        let store = VaultStore(directory: v2, keyboardDirectory: kb)
        try await store.saveVault(VaultDocument.empty())
        for name in ["applications.json", "card-copy.json", "card-sync.json", "Store/app-state.json", "Backups/x/a.json"] {
            let url = legacy.appending(path: name)
            try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try Data("{}".utf8).write(to: url)
        }
        try Data().write(to: legacy.appending(path: "relay.sock"))
        try await store.deleteAllLocalData(legacyDirectories: [legacy])
        let left = try FileManager.default.contentsOfDirectory(atPath: legacy.path(percentEncoded: false))
        #expect(left == ["relay.sock"])
        #expect(!FileManager.default.fileExists(atPath: v2.appending(path: "vault-v2.json").path(percentEncoded: false)))
        #expect(!FileManager.default.fileExists(atPath: kb.appending(path: "keyboard-v2.json").path(percentEncoded: false)))
    }

    @Test("A deleted email stays deleted when the other device's copy merges in")
    func deleteSurvivesMerge() async throws {
        let store = VaultStore(directory: try tempDir("tomb"))
        var both = VaultDocument.empty()
        both.identity.emails = [EmailEntry(value: "a@x.com"), EmailEntry(value: "b@x.com")]
        try await store.saveVault(both)
        var mine = both
        mine.identity.emails.removeAll { $0.value == "a@x.com" }
        try await store.saveUserEdit(mine, previous: both)
        let phone = both
        let merged = await store.loadVault().merged(with: phone)
        #expect(merged.identity.emails.map(\.value) == ["b@x.com"])
        #expect(phone.merged(with: merged).identity.emails.map(\.value) == ["b@x.com"])
    }

    @Test("A stale copy saving keeps what was added since, and a mass removal is not a delete")
    func staleSaveKeepsData() async throws {
        let store = VaultStore(directory: try tempDir("stale"))
        var stale = VaultDocument.empty()
        stale.identity.emails = [EmailEntry(value: "a@x.com")]
        var disk = stale
        disk.identity.emails.append(EmailEntry(value: "new@x.com"))
        disk.links = (1...5).map { LinkEntry(kind: .portfolio, url: "https://\($0).example") }
        try await store.saveVault(disk)
        var edited = stale
        edited.identity.givenName = "Alex"
        try await store.saveUserEdit(edited, previous: stale)
        let saved = await store.loadVault()
        #expect(saved.identity.givenName == "Alex")
        #expect(saved.identity.emails.count == 2)
        #expect(saved.links.count == 5)

        try await store.saveUserEdit(VaultDocument.empty(), previous: saved)
        #expect(await store.loadVault().links.count == 5)
    }

    @Test("A newer name edit wins the merge; re-adding a deleted email brings it back")
    func editsAndReadds() async throws {
        let store = VaultStore(directory: try tempDir("edits"))
        var old = VaultDocument.empty()
        old.updatedAt = "2026-01-01T00:00:00Z"
        old.identity.givenName = "Alx"
        old.identity.emails = [EmailEntry(value: "a@x.com")]
        try await store.saveVault(old)
        var fixed = old
        fixed.identity.givenName = "Alex"
        fixed.identity.emails = []
        try await store.saveUserEdit(fixed, previous: old)
        let mac = await store.loadVault()
        #expect(old.merged(with: mac).identity.givenName == "Alex")
        var readd = mac
        readd.identity.emails = [EmailEntry(value: "a@x.com")]
        try await store.saveUserEdit(readd, previous: mac)
        let after = await store.loadVault()
        #expect(after.identity.emails.count == 1)
        #expect(after.tombstones?["email:a@x.com"]?.hasPrefix("a:") == true)
        var phone = old
        phone.tombstones = ["email:a@x.com": "d:2026-06-01T00:00:00.000Z"]
        #expect(phone.merged(with: after).identity.emails.count == 1)
    }

    @Test("Later steps of one application keep earlier answers")
    func applicationStepsMerge() async throws {
        let store = VaultStore(directory: try tempDir("steps"))
        let first = SubmittedApplication(id: "a", host: "x.com", path: "/apply", title: "Job",
                                         emailUsed: "a@x.com", answers: [SubmittedFieldAnswer(question: "Name", answer: "A")])
        _ = try await store.appendApplication(first)
        var second = first
        second.emailUsed = nil
        second.answers = [SubmittedFieldAnswer(question: "Why us?", answer: "B")]
        let list = try await store.appendApplication(second)
        #expect(list.count == 1)
        #expect(list[0].answers.map(\.question) == ["Name", "Why us?"])
        #expect(list[0].emailUsed == "a@x.com")
    }

    @Test("Every undecodable vault set aside gets its own copy, and delete removes them all")
    func unreadableVaultIsKept() async throws {
        let dir = try tempDir("unreadable")
        let store = VaultStore(directory: dir)
        try Data("from an older build".utf8).write(to: dir.appending(path: "vault-v2.unreadable.json"))
        let garbage = [#"{"identity": 42}"#, #"{"identity": 43}"#]
        for text in garbage {
            try Data(text.utf8).write(to: dir.appending(path: "vault-v2.json"))
            #expect(await store.loadVault().totalItemCount == 0)
            try await store.setAsideUndecodableFiles()
            try await store.saveVault(VaultDocument.empty())
        }
        try await store.setAsideUndecodableFiles()
        func copies() throws -> [String] {
            try FileManager.default.contentsOfDirectory(atPath: dir.path(percentEncoded: false)).filter { $0.contains("unreadable") }
        }
        #expect(try copies().count == 3)
        #expect(Set(try copies().map { try String(contentsOf: dir.appending(path: $0), encoding: .utf8) }).isSuperset(of: garbage))
        try await store.deleteAllLocalData()
        #expect(try FileManager.default.contentsOfDirectory(atPath: dir.path(percentEncoded: false)).isEmpty)
    }
}

@Suite("Phone normalization")
struct PhoneNormalizationTests {
    @Test("US numbers become 10 bare digits; duplicates collapse; others stay")
    func normalizes() {
        #expect(PhoneEntry.normalizedValue("+19257865697") == "9257865697")
        #expect(PhoneEntry.normalizedValue("+1 (925) 786-5697") == "9257865697")
        #expect(PhoneEntry.normalizedValue("(925) 786-5697") == "9257865697")
        #expect(PhoneEntry.normalizedValue("+44 20 7946 0958") == "+44 20 7946 0958")
        var vault = VaultDocument.empty()
        vault.identity.phones = [PhoneEntry(value: "+19257865697"), PhoneEntry(value: "925-786-5697")]
        #expect(vault.normalizingPhones().identity.phones.map(\.value) == ["9257865697"])
        var other = VaultDocument.empty()
        other.identity.phones = [PhoneEntry(value: "+19257865697")]
        var mine = VaultDocument.empty()
        mine.identity.phones = [PhoneEntry(value: "9257865697")]
        #expect(mine.merged(with: other).identity.phones.count == 1)
    }
}
