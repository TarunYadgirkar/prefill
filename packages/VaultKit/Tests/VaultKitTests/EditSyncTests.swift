import Foundation
import Testing
@testable import VaultKit

@Suite("Edits reaching the other device")
struct EditSyncTests {
    private var base: VaultDocument {
        var vault = VaultDocument.empty()
        vault.identity.givenName = "Alex"
        vault.identity.familyName = "Rivera"
        vault.identity.preferredName = "Lex"
        vault.education = [EducationEntry(
            id: "edu", school: "UC Berkeley", degreeName: "Bachelor of Science", major: "Math", endDate: YearMonth(year: 2027)
        )]
        vault.resumes = [
            ResumeMeta(id: "a", label: "A", fileName: "a.pdf", sizeBytes: 1, sha256: "sha-a", isDefault: true),
            ResumeMeta(id: "b", label: "B", fileName: "b.pdf", sizeBytes: 1, sha256: "sha-b"),
            ResumeMeta(id: "c", label: "C", fileName: "c.pdf", sizeBytes: 1, sha256: "sha-c")
        ]
        return vault
    }

    // Edit times are in milliseconds, so two edits in one test must not share one.
    private func edit(_ vault: VaultDocument, _ change: (inout VaultDocument) -> Void) async throws -> VaultDocument {
        try await Task.sleep(for: .milliseconds(3))
        var edited = vault
        change(&edited)
        return edited.recordingDeletes(since: vault)
    }

    private func setDefault(_ id: String, in vault: inout VaultDocument) {
        for index in vault.resumes.indices { vault.resumes[index].isDefault = vault.resumes[index].id == id }
    }

    private func bothWays(_ one: VaultDocument, _ two: VaultDocument) -> [VaultDocument] {
        [one.merged(with: two), two.merged(with: one)]
    }

    @Test("A changed major, degree and graduation year")
    func editedSchool() async throws {
        let mac = try await edit(base) {
            $0.education[0].major = "Computer Science"
            $0.education[0].degreeName = "Master of Science"
            $0.education[0].degreeLevel = .masters
            $0.education[0].endDate = YearMonth(year: 2028)
        }
        for merged in bothWays(mac, base) {
            #expect(merged.education.count == 1)
            #expect(merged.education.first?.major == "Computer Science")
            #expect(merged.education.first?.degreeLevel == .masters)
            #expect(merged.education.first?.endDate == YearMonth(year: 2028))
        }
    }

    @Test("A renamed school replaces the old name, also when every keystroke was saved")
    func renamedSchool() async throws {
        var mac = base
        for name in ["UC Berkele", "UC Berk", "Univ", "University of California, Berkeley"] {
            mac = try await edit(mac) { $0.education[0].school = name }
        }
        for merged in bothWays(mac, base) {
            #expect(merged.education.map(\.school) == ["University of California, Berkeley"])
            #expect(merged.education.first?.major == "Math")
        }
    }

    @Test("A school renamed on one device and edited later on the other is not lost")
    func renameThenEdit() async throws {
        let mac = try await edit(base) { $0.education[0].school = "Berkeley" }
        let phone = try await edit(base) { $0.education[0].major = "Physics" }
        for merged in bothWays(mac, phone) {
            #expect(merged.education.count == 1)
            #expect(merged.education.first?.major == "Physics")
        }
    }

    @Test("An older edit never replaces a newer one")
    func newerEditWins() async throws {
        let phone = try await edit(base) { $0.education[0].major = "Physics" }
        let mac = try await edit(base) { $0.education[0].major = "Computer Science" }
        for merged in bothWays(mac, phone) { #expect(merged.education.map(\.major) == ["Computer Science"]) }
    }

    @Test("An edit to one of two degrees at a school leaves the other alone")
    func twoDegreesAtOneSchool() async throws {
        var both = base
        both.education.append(EducationEntry(id: "ms", school: "UC Berkeley", degreeLevel: .masters, major: "Statistics"))
        let mac = try await edit(both) { $0.education[1].major = "Data Science" }
        for merged in bothWays(mac, both) { #expect(merged.education.map(\.major) == ["Math", "Data Science"]) }
    }

    @Test("A changed default resume, and a resume's graduation year")
    func editedResume() async throws {
        let mac = try await edit(base) {
            setDefault("b", in: &$0)
            $0.resumes[2].graduation = YearMonth(year: 2030)
        }
        for merged in bothWays(mac, base) {
            #expect(merged.resumes.filter(\.isDefault).map(\.id) == ["b"])
            #expect(merged.resumes.first { $0.id == "c" }?.graduation == YearMonth(year: 2030))
        }
    }

    @Test("When both devices picked a default, only the later one is kept")
    func twoDefaults() async throws {
        let mac = try await edit(base) { setDefault("b", in: &$0) }
        let phone = try await edit(base) { setDefault("c", in: &$0) }
        for merged in bothWays(mac, phone) { #expect(merged.resumes.filter(\.isDefault).map(\.id) == ["c"]) }
    }

    @Test("A resume deleted on one device stays deleted when the other one changes the default")
    func deletedResumeStaysDeleted() async throws {
        let mac = try await edit(base) { $0.resumes.removeAll { $0.id == "c" } }
        let phone = try await edit(base) { setDefault("b", in: &$0) }
        for merged in bothWays(mac, phone) {
            #expect(merged.resumes.map(\.id) == ["a", "b"])
            #expect(merged.resumes.filter(\.isDefault).map(\.id) == ["b"])
        }
    }

    @Test("The self-identification choice")
    func selfIdentification() async throws {
        let phone = try await edit(base) {
            $0.policies.demographics = "use_saved"
            $0.policies.savedDemographics = SavedDemographics(gender: "Woman")
        }
        for merged in bothWays(phone, base) {
            #expect(merged.policies.demographics == "use_saved")
            #expect(merged.policies.savedDemographics?.gender == "Woman")
        }
        let later = try await edit(phone) { $0.policies.demographics = "leave" }
        for merged in bothWays(phone, later) { #expect(merged.policies.demographics == "leave") }
    }

    @Test("A cleared name stays cleared on both, and typing it again brings it back")
    func clearedName() async throws {
        let mac = try await edit(base) {
            $0.identity.familyName = ""
            $0.identity.preferredName = nil
        }
        for merged in bothWays(mac, base) {
            #expect(merged.identity.familyName.isEmpty)
            #expect((merged.identity.preferredName ?? "").isEmpty)
            #expect(merged.identity.givenName == "Alex")
        }
        let retyped = try await edit(mac.merged(with: base)) { $0.identity.familyName = "Rivera-Cruz" }
        for merged in bothWays(retyped, mac) { #expect(merged.identity.familyName == "Rivera-Cruz") }
    }

    @Test("A name cleared on one device and changed later on the other keeps the change")
    func clearThenRename() async throws {
        let mac = try await edit(base) { $0.identity.familyName = "" }
        let phone = try await edit(base) { $0.identity.familyName = "Rivera-Cruz" }
        for merged in bothWays(mac, phone) { #expect(merged.identity.familyName == "Rivera-Cruz") }
    }

    private func store(_ vault: VaultDocument) async throws -> VaultStore {
        let store = VaultStore(directory: FileManager.default.temporaryDirectory.appending(path: "edit-sync-\(UUID().uuidString)"))
        try await store.saveVault(vault)
        await store.vaultMatchedCloud()
        return store
    }

    @Test("An edit from a screen opened before iCloud cleared a name doesn't bring the name back")
    func editFromAnOlderScreen() async throws {
        let mac = try await edit(base) { $0.identity.familyName = "" }
        let phone = try await store(base)
        let screen = await phone.loadVault()
        _ = try await phone.mergeRemoteVault(JSONEncoder().encode(mac))
        var typed = screen
        typed.identity.givenName = "Alexa"
        try await phone.saveUserEdit(typed, previous: screen)
        #expect(await phone.loadVault().identity.fullName == "Alexa")
    }

    @Test("iCloud gets every kind of edit it lacks, and none of them is replaced by an older upload", arguments: [
        \VaultDocument.isMajorEdited, \.isDefaultEdited, \.isChoiceEdited, \.isNameCleared
    ])
    func uploads(kind: WritableKeyPath<VaultDocument, Bool> & Sendable) async throws {
        let edited = try await edit(base) { $0[keyPath: kind] = true }
        let (old, new) = try (JSONEncoder().encode(base), JSONEncoder().encode(edited))

        // An older copy came back: this device's has to be sent again.
        let here = try await store(edited).mergeVaultFromCloud(old)
        #expect(here.outcome == .unchanged)
        #expect(here.coveredHash == nil)

        // The newer copy arrived: taken in, and nothing to send back.
        let phone = try await store(base)
        let there = try await phone.mergeVaultFromCloud(new)
        #expect(there.outcome == .changed)
        #expect(there.coveredHash != nil)
        #expect(await phone.loadVault()[keyPath: kind])

        // It never arrived here, so it is merged before anything replaces it.
        let upload = try #require(try await store(base).vaultUpload(replacing: new))
        #expect(try JSONDecoder().decode(VaultDocument.self, from: upload.payload)[keyPath: kind])
    }

    @Test("A choice made on a new device, even back to the first one, is not replaced by iCloud's")
    func choiceOnANewDevice() async throws {
        let phone = VaultStore(directory: FileManager.default.temporaryDirectory.appending(path: "choice-\(UUID().uuidString)"))
        for choice in ["leave", "decline"] {
            let before = await phone.loadVault()
            var after = before
            after.policies.demographics = choice
            try await phone.saveUserEdit(after, previous: before)
        }
        var cloud = base
        cloud.policies.demographics = "use_saved"
        cloud.policies.savedDemographics = SavedDemographics(gender: "Woman")
        _ = try await phone.mergeRemoteVault(JSONEncoder().encode(cloud))
        #expect(await phone.loadVault().policies.demographics == "decline")
        #expect(await phone.loadVault().identity.givenName == "Alex")
    }

    @Test("A new device that has only a first name does not blank the other names")
    func newDeviceKeepsNames() async throws {
        let phone = try await edit(.empty()) { $0.identity.givenName = "Sam" }
        for merged in bothWays(phone, base) {
            #expect(merged.identity.familyName == "Rivera")
            #expect(merged.identity.preferredName == "Lex")
        }
    }

    @Test("A copy re-saved by the build installed today, which drops the edit times, does not undo an edit")
    func olderBuildDropsTimes() async throws {
        let mac = try await edit(base) {
            $0.education[0].major = "Computer Science"
            setDefault("b", in: &$0)
            $0.policies.demographics = "leave"
        }
        var json = try #require(try JSONSerialization.jsonObject(with: JSONEncoder().encode(base)) as? [String: Any])
        json["profileEditedAt"] = "2099-01-01T00:00:00.000Z"
        let older = try JSONDecoder().decode(VaultDocument.self, from: JSONSerialization.data(withJSONObject: json))
        for merged in bothWays(mac, older) {
            #expect(merged.education.first?.major == "Computer Science")
            #expect(merged.resumes.filter(\.isDefault).map(\.id) == ["b"])
            #expect(merged.policies.demographics == "leave")
        }
    }

    @Test("Copies without edit times each keep their own values, as before")
    func noTimesKeepsOwn() {
        var other = base
        other.education[0].major = "Physics"
        other.policies.demographics = "leave"
        setDefault("c", in: &other)
        let merged = base.merged(with: other)
        #expect(merged.education.map(\.major) == ["Math"])
        #expect(merged.policies.demographics == "decline")
        #expect(merged.resumes.filter(\.isDefault).map(\.id) == ["a"])
    }
}

// Two values, each changed on another device.
extension EditSyncTests {
    @Test("A graduation year added on one device and a default picked on the other both stay, whichever came last")
    func yearAndDefault() async throws {
        let edits: [(inout VaultDocument) -> Void] = [
            { $0.resumes[0].graduation = YearMonth(year: 2030) }, { setDefault("b", in: &$0) }
        ]
        for order in [edits, edits.reversed()] {
            let first = try await edit(base, order[0]), second = try await edit(base, order[1])
            for merged in bothWays(first, second) {
                #expect(merged.resumes.first { $0.id == "a" }?.graduation == YearMonth(year: 2030))
                #expect(merged.resumes.filter(\.isDefault).map(\.id) == ["b"])
            }
        }
    }

    @Test("The resume that takes over from a deleted default doesn't replace one picked on the other device")
    func deletedDefault() async throws {
        let phone = try await edit(base) { setDefault("c", in: &$0) }
        let mac = try await edit(base) {
            $0.resumes.removeFirst()
            setDefault("b", in: &$0)
        }
        for merged in bothWays(mac, phone) { #expect(merged.resumes.filter(\.isDefault).map(\.id) == ["c"]) }
    }

    @Test("A work permit answer and a name changed on one device survive another name changed later on the other")
    func separateProfileEdits() async throws {
        var shared = base
        shared.workAuth["US"] = WorkAuthEntry(requiresSponsorshipNow: false)
        let phone = try await edit(shared) {
            $0.workAuth["US"]?.requiresSponsorshipNow = true
            $0.identity.familyName = "Rivera-Cruz"
        }
        let mac = try await edit(shared) { $0.identity.preferredName = "Al" }
        for merged in bothWays(mac, phone) {
            #expect(merged.workAuth["US"]?.requiresSponsorshipNow == true)
            #expect(merged.identity.familyName == "Rivera-Cruz")
            #expect(merged.identity.preferredName == "Al")
        }
    }

    @Test("A later change made with the build installed today, which has no time of its own, still wins")
    func olderBuildEditsProfile() async throws {
        var shared = base
        shared.workAuth["US"] = WorkAuthEntry(requiresSponsorshipNow: false)
        let mac = try await edit(shared) {
            $0.workAuth["US"]?.requiresSponsorshipNow = true
            $0.identity.familyName = "Rivera-Cruz"
        }
        var phone = mac
        phone.workAuth["US"]?.requiresSponsorshipNow = false
        phone.identity.familyName = "Rivera"
        phone.profileEditedAt = VaultDocument.clock(after: mac.profileEditedAt)
        for merged in bothWays(mac, phone) {
            #expect(merged.workAuth["US"]?.requiresSponsorshipNow == false)
            #expect(merged.identity.familyName == "Rivera")
        }
    }

    // It takes over the time of each value, but the values only along with a later time for all of them.
    private func mergedByInstalledBuild(_ mine: VaultDocument, _ other: VaultDocument) -> VaultDocument {
        var out = (other.profileEditedAt ?? "") > (mine.profileEditedAt ?? "") ? other : mine
        out.tombstones = VaultDocument.latestEvents(mine.tombstones, other.tombstones)
        return out
    }

    @Test("A work permit answer also reaches a device with the build installed today that changed a name later")
    func olderBuildTakesMergedProfile() async throws {
        var shared = base
        shared.workAuth["US"] = WorkAuthEntry(requiresSponsorshipNow: false)
        let edited = try await edit(shared) { $0.workAuth["US"]?.requiresSponsorshipNow = true }
        var phone = shared
        phone.identity.preferredName = "Al"
        phone.profileEditedAt = VaultDocument.clock(after: edited.profileEditedAt)
        let mac = edited.merged(with: phone)
        phone = mergedByInstalledBuild(phone, mac)
        for merged in [phone] + bothWays(mac, phone) {
            #expect(merged.workAuth["US"]?.requiresSponsorshipNow == true)
            #expect(merged.identity.preferredName == "Al")
        }
        #expect(mac.merged(with: phone).profileEditedAt == mac.profileEditedAt)
    }
}

extension VaultDocument {
    fileprivate var isMajorEdited: Bool {
        get { education[0].major == "Physics" }
        set { education[0].major = newValue ? "Physics" : "Math" }
    }

    fileprivate var isDefaultEdited: Bool {
        get { resumes.first(where: \.isDefault)?.id == "b" }
        set { for index in resumes.indices { resumes[index].isDefault = resumes[index].id == (newValue ? "b" : "a") } }
    }

    fileprivate var isChoiceEdited: Bool {
        get { policies.demographics == "leave" }
        set { policies.demographics = newValue ? "leave" : "decline" }
    }

    fileprivate var isNameCleared: Bool {
        get { identity.familyName.isEmpty }
        set { identity.familyName = newValue ? "" : "Rivera" }
    }
}
