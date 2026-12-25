import Foundation
import Testing
@testable import VaultKit

@Suite("Edits on two devices, less usual cases")
struct EditTimeEdgeTests {
    private func device(_ vault: VaultDocument) async throws -> VaultStore {
        let dir = FileManager.default.temporaryDirectory.appending(path: "edit-time-\(UUID().uuidString)")
        let store = VaultStore(directory: dir)
        try await store.saveVault(vault)
        return store
    }

    private func edit(_ store: VaultStore, _ change: (inout VaultDocument) -> Void) async throws {
        let before = await store.loadVault()
        var after = before
        change(&after)
        try await store.saveUserEdit(after, previous: before)
    }

    // Both directions, because each device merges the other's copy into its own.
    private func merges(_ one: VaultStore, _ two: VaultStore) async -> [VaultDocument] {
        let (a, b) = (await one.loadVault(), await two.loadVault())
        return [a.merged(with: b), b.merged(with: a)]
    }

    private var person: VaultDocument {
        var out = VaultDocument.empty()
        out.identity.givenName = "Alex"
        out.identity.familyName = "Rivera"
        out.identity.preferredName = "Lex"
        out.workAuth["US"] = WorkAuthEntry()
        out.education = [EducationEntry(id: "edu", school: "State U", major: "Math")]
        out.identity.addresses = [AddressEntry(id: "home", street: "1 Main St", city: "Springfield", state: "IL")]
        out.resumes = ["a", "b"].map {
            ResumeMeta(id: $0, label: $0, fileName: "\($0).pdf", sizeBytes: 1, sha256: $0, isDefault: $0 == "a")
        }
        out.facts = [
            FactEntry(id: "E", label: "Languages", value: "English", updatedAt: "2026-12-01T00:00:00Z"),
            FactEntry(id: "S", label: "Languages", value: "Spanish", updatedAt: "2026-12-02T00:00:00Z")
        ]
        return out
    }

    @Test("An edit from a screen that still shows what another device deleted does not bring it back")
    func staleScreenKeepsDeletes() async throws {
        let (mac, phone) = (try await device(person), try await device(person))
        let screen = await phone.loadVault()
        try await edit(mac) {
            $0.education = []
            $0.identity.addresses = []
            $0.facts.removeAll { $0.id == "S" }
        }
        try await phone.saveVault(await merges(mac, phone)[1])
        var edited = screen
        edited.identity.preferredName = "Al"
        try await phone.saveUserEdit(edited, previous: screen)
        for merged in await merges(mac, phone) + [await phone.loadVault()] {
            #expect(merged.education.isEmpty)
            #expect(merged.identity.addresses.isEmpty)
            #expect(merged.facts.map(\.id) == ["E"])
            #expect(merged.identity.preferredName == "Al")
        }
    }

    @Test("A school just started on a new device keeps the details the other device has")
    func startedEntry() async throws {
        var full = person
        full.education[0].gpa = "3.9"
        full.education[0].endDate = YearMonth(year: 2027)
        let (mac, phone) = (try await device(full), try await device(.empty()))
        try await edit(mac) { $0.education[0].degreeLevel = .masters }
        try await edit(phone) { $0.education = [EducationEntry(school: "State U", major: "CS")] }
        let both = await merges(mac, phone)
        for merged in both {
            #expect(merged.education.count == 1)
            #expect(merged.education[0].major == "CS")
            #expect(merged.education[0].gpa == "3.9")
            #expect(merged.education[0].degreeLevel == .masters)
        }
        #expect(both[0].education == both[1].education)
        try await phone.saveVault(both[1])
        try await edit(phone) { $0.education[0].gpa = nil }
        for merged in [both[0].merged(with: await phone.loadVault()), await phone.loadVault().merged(with: both[0])] {
            #expect(merged.education[0].gpa == nil)
        }
    }

    @Test("Deleting a school holds against an edit from a device whose clock is ahead")
    func deleteBeatsFastClock() async throws {
        var ahead = person
        ahead.education[0].id = "other"
        ahead.education[0].major = "CS"
        let slot = VaultDocument.entrySlots([ahead]).first { $0.key == "edit:entry:other" }
        ahead.tombstones = ["edit:entry:other": try #require(slot).stamp("2099-01-01T00:00:00.000Z", for: ahead)]
        let mac = try await device(person.merged(with: ahead))
        try await edit(mac) { $0.education = [] }
        #expect(await mac.loadVault().merged(with: ahead).education.isEmpty)
        #expect(ahead.merged(with: await mac.loadVault()).education.isEmpty)
    }

    @Test("Declining self-identification is not replaced by an older setting, nor a chosen resume by a first one")
    func untimedSettings() async throws {
        var other = VaultDocument.empty()
        other.policies.demographics = "leave"
        #expect(person.merged(with: other).policies.demographics == "decline")
        let (mac, phone) = (try await device(person), try await device(.empty()))
        _ = try await phone.addResume(fileName: "n.pdf", label: "N", data: Data("%PDF-1.7\nn".utf8))
        #expect(await mac.loadVault().merged(with: await phone.loadVault()).resumes.filter(\.isDefault).map(\.id) == ["a"])
    }

    @Test("Deleting the default resume on one device doesn't replace the one just picked on the other")
    func deletedDefault() async throws {
        var both = person
        both.resumes.append(ResumeMeta(id: "c", label: "c", fileName: "c.pdf", sizeBytes: 1, sha256: "c"))
        let (mac, phone) = (try await device(both), try await device(both))
        try await edit(phone) { vault in
            for index in vault.resumes.indices { vault.resumes[index].isDefault = vault.resumes[index].id == "c" }
        }
        try await mac.deleteResume(id: "a")
        for merged in await merges(mac, phone) { #expect(merged.resumes.filter(\.isDefault).map(\.id) == ["c"]) }

        // Deleted on both while apart, another one takes over on each, and they still end up with the same.
        both.resumes.swapAt(1, 2)
        let other = try await device(both)
        try await other.deleteResume(id: "a")
        let ends = await merges(mac, other).map { $0.resumes.filter(\.isDefault).map(\.id) }
        #expect(ends[0] == ends[1] && ends[0].count == 1)
    }

    @Test("Details an import fills in keep the entry's edit time")
    func importKeepsTime() async throws {
        let mac = try await device(person)
        try await edit(mac) { $0.education[0].major = "CS" }
        let before = await mac.loadVault()
        try await mac.updateVault { $0.education[0].gpa = "3.9" }
        for merged in [before.merged(with: await mac.loadVault()), await mac.loadVault().merged(with: before)] {
            #expect(merged.education[0].gpa == "3.9")
        }
    }
}
