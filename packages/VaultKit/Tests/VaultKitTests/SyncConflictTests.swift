import Foundation
import Testing
@testable import VaultKit

@Suite("Sync conflicts")
struct SyncConflictTests {
    private func tempStore(_ name: String) throws -> VaultStore {
        let dir = FileManager.default.temporaryDirectory.appending(path: "\(name)-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return VaultStore(directory: dir)
    }

    @Test("A resume deleted and added back survives a copy that still has the delete")
    func readdedResumeSurvives() async throws {
        let store = try tempStore("resume-readd")
        let pdf = Data("%PDF-1.7\nresume".utf8)
        let meta = try await store.addResume(fileName: "r.pdf", label: "R", data: pdf)
        try await store.deleteResume(id: meta.id)
        let deleted = await store.loadVault()
        #expect(deleted.tombstones?["resume:\(meta.sha256)"]?.hasPrefix("d:") == true)

        _ = try await store.addResume(fileName: "r.pdf", label: "R", data: pdf)
        let readded = await store.loadVault()
        #expect(readded.tombstones?["resume:\(meta.sha256)"]?.hasPrefix("a:") == true)
        #expect(readded.merged(with: deleted).resumes.count == 1)
        #expect(deleted.merged(with: readded).resumes.count == 1)
    }

    @Test("An add on a device that never saw an older delete wins the merge")
    func newerAddBeatsStaleDelete() async throws {
        let store = try tempStore("stale-delete")
        let mac = VaultDocument.empty()
        try await store.saveVault(mac)
        var added = mac
        added.identity.emails = [EmailEntry(value: "a@x.com")]
        try await store.saveUserEdit(added, previous: mac)
        let saved = await store.loadVault()

        var phone = VaultDocument.empty()
        phone.tombstones = ["email:a@x.com": "d:2026-01-01T00:00:00.000Z"]
        #expect(saved.merged(with: phone).identity.emails.count == 1)
        #expect(phone.merged(with: saved).identity.emails.count == 1)
    }

    @Test("A background save does not make a stale name or work authorization win")
    func backgroundSaveKeepsNewerProfile() async throws {
        let phoneStore = try tempStore("profile-phone")
        let macStore = try tempStore("profile-mac")
        var base = VaultDocument.empty()
        base.identity.givenName = "Alx"
        base.workAuth["US"] = WorkAuthEntry(requiresSponsorshipNow: false)
        try await phoneStore.saveVault(base)
        try await macStore.saveVault(base)

        var fixed = base
        fixed.identity.givenName = "Alex"
        fixed.workAuth["US"] = WorkAuthEntry(requiresSponsorshipNow: true)
        try await phoneStore.saveUserEdit(fixed, previous: base)
        let phone = await phoneStore.loadVault()
        #expect(phone.profileEditedAt != nil)

        try await Task.sleep(for: .milliseconds(1100))
        var background = await macStore.loadVault()
        background.memory.modelBindings["q"] = ModelBinding(verdict: "slot", slotKey: "School")
        try await macStore.saveVault(background)
        var facts = await macStore.loadVault()
        facts.facts.append(FactEntry(label: "Team", value: "Infra"))
        try await macStore.saveUserEdit(facts, previous: await macStore.loadVault())
        let mac = await macStore.loadVault()
        #expect(mac.updatedAt > phone.updatedAt)

        for merged in [mac.merged(with: phone), phone.merged(with: mac)] {
            #expect(merged.identity.givenName == "Alex")
            #expect(merged.workAuth["US"]?.requiresSponsorshipNow == true)
        }
    }
}
