import Foundation
import Testing
@testable import VaultKit

private func tempDir(_ name: String) throws -> URL {
    let dir = FileManager.default.temporaryDirectory.appending(path: "\(name)-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    return dir
}

@Suite("Edits and merges")
struct EditMergeTests {
    private func edit(_ store: VaultStore, _ change: (inout VaultDocument) -> Void) async throws {
        let before = await store.loadVault()
        var after = before
        change(&after)
        try await store.saveUserEdit(after, previous: before)
    }

    @Test("A renamed school or company replaces the old one on the other device")
    func renameSurvivesMerge() async throws {
        let mac = VaultStore(directory: try tempDir("rename"))
        var both = VaultDocument.empty()
        both.education = [EducationEntry(id: "edu1", school: "Old U", major: "CS")]
        both.experience = [ExperienceEntry(id: "exp1", company: "Acme")]
        try await mac.saveVault(both)
        try await edit(mac) {
            $0.education[0].school = "New U"
            $0.experience[0].company = "Acme Inc"
        }
        let merged = both.merged(with: await mac.loadVault())
        #expect(merged.education.map(\.school) == ["New U"])
        #expect(merged.education.map(\.major) == ["CS"])
        #expect(merged.experience.map(\.company) == ["Acme Inc"])
        #expect(await mac.loadVault().merged(with: both).education.map(\.school) == ["New U"])
    }

    @Test("Facts sharing a label survive other edits, and removing one keeps the other")
    func sameLabelFacts() async throws {
        let store = VaultStore(directory: try tempDir("facts"))
        var both = VaultDocument.empty()
        both.facts = [
            FactEntry(id: "E", label: "Languages", value: "English", updatedAt: "2026-12-01T00:00:00Z"),
            FactEntry(id: "S", label: "Languages", value: "Spanish", updatedAt: "2026-12-02T00:00:00Z")
        ]
        try await store.saveVault(both)
        try await edit(store) { $0.identity.pronouns = "they/them" }
        #expect(await store.loadVault().facts.map(\.value) == ["English", "Spanish"])

        var one = both
        one.facts.removeLast()
        #expect(one.merged(with: both).facts.map(\.id) == ["E", "S"])
        #expect(both.merged(with: one).facts.map(\.id) == ["E", "S"])

        try await edit(store) { $0.facts.removeAll { $0.id == "S" } }
        #expect(await store.loadVault().facts.map(\.value) == ["English"])
    }

    @Test("One fact saved on two devices under different ids still becomes the newer one")
    func oneLabelTwoIDs() {
        var mac = VaultDocument.empty()
        mac.facts = [FactEntry(id: "1", label: "Notice", value: "2 weeks", updatedAt: "2026-12-01T00:00:00Z")]
        var phone = VaultDocument.empty()
        phone.facts = [FactEntry(id: "2", label: "notice", value: "4 weeks", updatedAt: "2026-12-02T00:00:00Z")]
        #expect(mac.merged(with: phone).facts.map(\.value) == ["4 weeks"])
        #expect(phone.merged(with: mac).facts.map(\.value) == ["4 weeks"])
    }

    @Test("An import that finishes after other saves keeps them")
    func slowImportKeepsLaterSaves() async throws {
        let store = VaultStore(directory: try tempDir("slow-import"))
        let base = await store.loadVault()
        try await edit(store) {
            $0.identity.givenName = "Alex"
            $0.identity.emails = [EmailEntry(value: "new@x.com")]
            $0.facts = [FactEntry(label: "Team", value: "Infra")]
        }
        var imported = base
        imported.links = [LinkEntry(kind: .github, url: "https://github.com/a")]
        let saved = try await store.saveUserEdit(imported, previous: base)
        #expect(saved == (await store.loadVault()))
        #expect(saved.identity.givenName == "Alex")
        #expect(saved.totalItemCount == 3)
        #expect(saved.tombstones?.values.contains { $0.hasPrefix("d:") } != true)
    }

    @Test("Deleting the default resume elsewhere leaves a default here")
    func defaultResumeRestored() async throws {
        let mac = VaultStore(directory: try tempDir("default"))
        var phone = VaultDocument.empty()
        phone.resumes = ["a", "b", "c"].map {
            ResumeMeta(id: $0, label: $0, fileName: "\($0).pdf", sizeBytes: 1, sha256: $0, isDefault: $0 == "a")
        }
        try await mac.saveVault(phone)
        try await edit(mac) {
            for index in $0.resumes.indices { $0.resumes[index].isDefault = $0.resumes[index].id == "c" }
        }
        try await mac.deleteResume(id: "a")
        let merged = phone.merged(with: await mac.loadVault())
        #expect(merged.resumes.filter(\.isDefault).map(\.id) == ["c"])
    }

    @Test("An edit made after a save with the clock set ahead still wins")
    func stampsNeverGoBack() async throws {
        let store = VaultStore(directory: try tempDir("clock"))
        var ahead = VaultDocument.empty()
        ahead.identity.givenName = "Wrong"
        ahead.tombstones = ["email:b@x.com": "d:2099-01-01T00:00:00.000Z"]
        ahead.profileEditedAt = "2099-01-01T00:00:00.000Z"
        ahead.facts = [FactEntry(label: "Team", value: "Old", updatedAt: "2099-01-01T00:00:00Z")]
        try await store.saveVault(ahead)
        // The screen loaded before iCloud wrote those stamps.
        var before = ahead
        before.tombstones = nil
        before.profileEditedAt = nil
        var after = before
        after.identity.givenName = "Right"
        after.identity.emails = [EmailEntry(value: "b@x.com")]
        try await store.saveUserEdit(after, previous: before)
        let saved = await store.loadVault()
        #expect(saved.identity.givenName == "Right")
        #expect(saved.identity.emails.count == 1)
        #expect(ahead.merged(with: saved).identity.givenName == "Right")
        #expect(ahead.merged(with: saved).identity.emails.count == 1)

        var fact = VaultMutation(kind: "upsertFact")
        fact.label = "Team"
        fact.value = "New"
        _ = await BridgeDispatcher(store: store).handle(BridgeRequest(type: "recordMutation", mutation: fact))
        #expect(ahead.merged(with: await store.loadVault()).facts.map(\.value) == ["New"])
    }

    @Test("A name can be cleared, and an edit from an older screen keeps newer values")
    func clearedNamesAndOlderScreens() async throws {
        let store = VaultStore(directory: try tempDir("clear"))
        try await edit(store) {
            $0.identity.givenName = "Zed"
            $0.identity.preferredName = "Zeddy"
            $0.education = [EducationEntry(id: "edu", school: "U", major: "Math")]
            $0.workAuth["US"] = WorkAuthEntry()
        }
        let screen = await store.loadVault()
        try await edit(store) {
            $0.identity.familyName = "Stone"
            $0.education[0].major = "CS"
            $0.workAuth["US"]?.requiresSponsorshipNow = true
        }
        var older = screen
        older.identity.preferredName = nil
        try await store.saveUserEdit(older, previous: screen)
        let saved = await store.loadVault()
        #expect(saved.identity.preferredName == nil)
        #expect(saved.identity.fullName == "Zed Stone")
        #expect(saved.education.map(\.major) == ["CS"])
        #expect(saved.workAuth["US"]?.requiresSponsorshipNow == true)
    }

    @Test("A bare 11-digit number stays as typed; +1 and US punctuation still shorten")
    func elevenDigitPhones() {
        #expect(PhoneEntry.normalizedValue("13812345678") == "13812345678")
        #expect(PhoneEntry.normalizedValue("138 1234 5678") == "138 1234 5678")
        #expect(PhoneEntry.normalizedValue("1 (925) 786-5697") == "9257865697")
        #expect(PhoneEntry.normalizedValue("1-925-786-5697") == "9257865697")
        #expect(PhoneEntry.sameNumber("+1 925 786 5697", "19257865697"))
        #expect(VaultDocument.key(PhoneEntry(value: "19257865697")) == "phone:9257865697")
    }
}
