import Foundation
import Testing
@testable import VaultKit

@Suite("Edits on two devices")
struct EditTimeTests {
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

    @Test("A name cleared on one device is cleared on the other, and can be entered again")
    func clearedName() async throws {
        let (mac, phone) = (try await device(person), try await device(person))
        try await edit(mac) { $0.identity.preferredName = nil }
        for merged in await merges(mac, phone) { #expect(merged.identity.preferredName == nil) }
        try await phone.saveVault(await merges(mac, phone)[1])
        try await edit(phone) { $0.identity.preferredName = "Al" }
        for merged in await merges(mac, phone) { #expect(merged.identity.preferredName == "Al") }
    }

    @Test("Names and work authorization changed on different devices are all kept, whichever was last")
    func separateTimes() async throws {
        let (mac, phone) = (try await device(person), try await device(person))
        try await edit(mac) { $0.workAuth["US"]?.requiresSponsorshipNow = true }
        try await edit(phone) { $0.identity.givenName = "Alexis" }
        try await edit(mac) { $0.identity.familyName = "Rivers" }
        for merged in await merges(mac, phone) {
            #expect(merged.workAuth["US"]?.requiresSponsorshipNow == true)
            #expect(merged.identity.fullName == "Alexis Rivers")
        }
    }

    @Test("Edits to a saved school, address, resume and self-identification reach the other device")
    func entryEdits() async throws {
        let (mac, phone) = (try await device(person), try await device(person))
        try await edit(mac) {
            $0.education[0].major = "CS"
            $0.identity.addresses[0].postalCode = "62701"
        }
        try await edit(phone) {
            for index in $0.resumes.indices { $0.resumes[index].isDefault = $0.resumes[index].id == "b" }
            $0.resumes[0].graduation = YearMonth(year: 2027)
            $0.policies.demographics = "saved"
            $0.policies.savedDemographics = SavedDemographics(gender: "Woman")
        }
        for merged in await merges(mac, phone) {
            #expect(merged.education.map(\.major) == ["CS"])
            #expect(merged.identity.addresses.map(\.postalCode) == ["62701"])
            #expect(merged.resumes.filter(\.isDefault).map(\.id) == ["b"])
            #expect(merged.resumes.first { $0.id == "a" }?.graduation?.year == 2027)
            #expect(merged.policies.savedDemographics?.gender == "Woman")
        }
        try await mac.saveVault(await merges(mac, phone)[0])
        try await edit(mac) { $0.policies = PoliciesSection() }
        for merged in await merges(mac, phone) {
            #expect(merged.policies.demographics == "decline")
            #expect(merged.policies.savedDemographics == nil)
        }
    }

    @Test("One school entered on two devices takes the later edit without doubling")
    func sameSchoolTwoIDs() async throws {
        var other = person
        other.education[0].id = "edu2"
        let (mac, phone) = (try await device(person), try await device(other))
        try await edit(mac) { $0.education[0].major = "CS" }
        for merged in await merges(mac, phone) { #expect(merged.education.map(\.major) == ["CS"]) }
        try await phone.saveVault(await merges(mac, phone)[1])
        try await edit(phone) { $0.education[0].major = "Physics" }
        for merged in await merges(mac, phone) { #expect(merged.education.map(\.major) == ["Physics"]) }
    }

    @Test("Deleting one of two entries that share a name deletes it on the other device only once")
    func sharedNames() async throws {
        var both = person
        both.education.append(EducationEntry(id: "ms", school: "State U", degreeLevel: .masters))
        let (mac, phone) = (try await device(both), try await device(both))
        try await edit(mac) {
            $0.facts.removeAll { $0.id == "S" }
            $0.education.removeAll { $0.id == "edu" }
        }
        for merged in await merges(mac, phone) {
            #expect(merged.facts.map(\.id) == ["E"])
            #expect(merged.education.map(\.id) == ["ms"])
        }
        let restored = both
        try await mac.saveUserEdit(restored, previous: await mac.loadVault())
        for merged in await merges(mac, phone) { #expect(Set(merged.facts.map(\.id)) == ["E", "S"]) }
    }

    @Test("A time passed on by an older build beside its own old value does not count for that value")
    func olderBuildCarriesStamp() async throws {
        let (mac, phone) = (try await device(person), try await device(person))
        try await edit(mac) {
            $0.identity.preferredName = nil
            $0.education[0].major = "CS"
        }
        var older = await phone.loadVault()
        let newer = await mac.loadVault()
        older.tombstones = newer.tombstones
        older.profileEditedAt = newer.profileEditedAt
        #expect(older.isMissingItems(of: newer))
        #expect(!newer.isMissingItems(of: older))
        for merged in [older.merged(with: newer), newer.merged(with: older)] {
            #expect(merged.identity.preferredName == nil)
            #expect(merged.education.map(\.major) == ["CS"])
        }
    }

    @Test("A later name change on an older build wins, and an earlier one does not")
    func olderBuildEdits() async throws {
        let mac = try await device(person)
        try await edit(mac) { $0.identity.givenName = "Alexis" }
        let newer = await mac.loadVault()
        var older = person
        older.identity.givenName = "Al"
        older.profileEditedAt = "2026-01-01T00:00:00.000Z"
        #expect(newer.merged(with: older).identity.givenName == "Alexis")
        #expect(older.merged(with: newer).identity.givenName == "Alexis")
        older.profileEditedAt = "2099-01-01T00:00:00.000Z"
        #expect(newer.merged(with: older).identity.givenName == "Al")
        #expect(older.merged(with: newer).identity.givenName == "Al")
    }

    @Test("Saving an empty copy over a full one clears nothing on either device")
    func emptyCopy() async throws {
        let (mac, phone) = (try await device(person), try await device(person))
        try await mac.saveUserEdit(.empty(), previous: await mac.loadVault())
        for merged in await merges(mac, phone) + [await mac.loadVault()] {
            #expect(merged.identity == person.identity)
            #expect(merged.workAuth == person.workAuth)
        }
    }

    @Test("A school renamed differently on two devices ends up with the later name, once, on both")
    func twoRenames() async throws {
        let (mac, phone) = (try await device(person), try await device(person))
        try await edit(mac) { $0.education[0].school = "North U" }
        try await edit(phone) { $0.education[0].school = "South U" }
        for merged in await merges(mac, phone) {
            #expect(merged.education.map(\.school) == ["South U"])
            #expect(merged.tombstones?["education:north u"]?.hasPrefix("d:") == true)
        }
    }

    @Test("A second degree at a school already saved reaches the other device, and outlives deleting the first")
    func secondDegree() async throws {
        let (mac, phone) = (try await device(person), try await device(person))
        try await edit(mac) { $0.education.append(EducationEntry(id: "ms", school: "State U", degreeLevel: .masters)) }
        #expect(await phone.loadVault().isMissingItems(of: await mac.loadVault()))
        for merged in await merges(mac, phone) { #expect(merged.education.map(\.id) == ["edu", "ms"]) }
        try await edit(phone) { $0.education = [] }
        for merged in await merges(mac, phone) { #expect(merged.education.map(\.id) == ["ms"]) }
    }

    @Test("Merging what two devices already agree on changes nothing")
    func settled() async throws {
        let (mac, phone) = (try await device(person), try await device(person))
        try await edit(mac) { $0.identity.pronouns = "they/them" }
        try await edit(phone) { $0.education[0].major = "CS" }
        let both = await merges(mac, phone)
        #expect(!both[0].isMissingItems(of: both[1]))
        #expect(!both[1].isMissingItems(of: both[0]))
        var again = both[0].merged(with: both[1])
        again.updatedAt = both[0].updatedAt
        #expect(again == both[0])
    }
}
