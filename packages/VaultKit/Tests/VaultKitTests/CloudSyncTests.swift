import Foundation
import Testing
@testable import VaultKit

private func tempStore(_ name: String) throws -> VaultStore {
    let dir = FileManager.default.temporaryDirectory.appending(path: "\(name)-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    return VaultStore(directory: dir)
}

private func vault(emails: [String]) -> VaultDocument {
    var out = VaultDocument.empty()
    out.identity.emails = emails.map { EmailEntry(value: $0) }
    return out
}

private func json(_ value: some Encodable) throws -> Data { try JSONEncoder().encode(value) }

private func application(_ id: String, at time: String = "2026-12-01T00:00:00Z", _ answers: [String: String] = [:]) -> SubmittedApplication {
    SubmittedApplication(
        id: id, submittedAt: time, host: "x.com", path: "/", title: "T",
        answers: answers.sorted { $0.key < $1.key }.map { SubmittedFieldAnswer(question: $0.key, answer: $0.value) }
    )
}

private let pdf = Data("%PDF-1.7\nresume".utf8)
private let vaultName = CloudSyncLedger.vaultName

@Suite("What gets uploaded")
struct CloudUploadTests {
    private func confirmAll(_ ledger: inout CloudSyncLedger, _ items: CloudItems) {
        for (name, hash) in items.present { ledger.confirm(name, hash: hash) }
    }

    @Test("Everything iCloud hasn't confirmed is queued, including later steps of a known application")
    func queuesWhatIsNotConfirmed() async throws {
        let store = try tempStore("queue")
        let resume = try await store.addResume(fileName: "r.pdf", label: "R", data: pdf)
        _ = try await store.appendApplication(application("one", ["Notice": "2 weeks"]))
        var ledger = CloudSyncLedger()
        let all = ledger.changes(for: await store.cloudItems())
        #expect(all.saves == [vaultName, "app-one", "resume-" + resume.sha256])
        #expect(all.newZones == [.vault, .applications])
        #expect(all.deletes.isEmpty)

        confirmAll(&ledger, await store.cloudItems())
        #expect(ledger.changes(for: await store.cloudItems()) == CloudSyncLedger.Changes())

        _ = try await store.appendApplication(application("one", at: "2026-12-01T00:01:00Z", ["Salary": "1"]))
        _ = try await store.appendApplication(application("two"))
        let later = ledger.changes(for: await store.cloudItems())
        #expect(later.saves == ["app-one", "app-two"])
        #expect(later.newZones.isEmpty)
    }

    @Test("A save that failed or whose content is unsure stays queued")
    func unsureIsQueued() async throws {
        let store = try tempStore("unsure")
        _ = try await store.appendApplication(application("one"))
        var ledger = CloudSyncLedger()
        ledger.confirm("app-one", hash: nil)
        #expect(!ledger.isSure(of: "app-one"))
        #expect(ledger.changes(for: await store.cloudItems()).saves == ["app-one"])
    }

    @Test("A deleted resume leaves iCloud once, and adding it again uploads it")
    func deletedResumes() async throws {
        let store = try tempStore("resume")
        let meta = try await store.addResume(fileName: "r.pdf", label: "R", data: pdf)
        let name = "resume-" + meta.sha256
        var ledger = CloudSyncLedger()
        confirmAll(&ledger, await store.cloudItems())

        try await store.deleteResume(id: meta.id)
        let changes = ledger.changes(for: await store.cloudItems())
        #expect(changes.saves == [vaultName])
        #expect(changes.deletes == [name])
        ledger.confirmDeleted(name)
        #expect(ledger.changes(for: await store.cloudItems()).deletes.isEmpty)

        _ = try await store.addResume(fileName: "r.pdf", label: "R", data: pdf)
        let again = ledger.changes(for: await store.cloudItems())
        #expect(again.saves == [vaultName, name])
        #expect(again.deletes.isEmpty)
    }

    @Test("A lost vault never deletes resumes from iCloud")
    func lostVaultDeletesNothing() async throws {
        let store = try tempStore("lost-resume")
        _ = try await store.addResume(fileName: "r.pdf", label: "R", data: pdf)
        var ledger = CloudSyncLedger()
        confirmAll(&ledger, await store.cloudItems())
        try FileManager.default.removeItem(at: await store.vaultURL)
        #expect(ledger.changes(for: await store.cloudItems()) == CloudSyncLedger.Changes())
    }

    @Test("The ledger survives a relaunch, and Delete All removes it with the sync state")
    func ledgerFile() async throws {
        let store = try tempStore("ledger")
        var ledger = CloudSyncLedger()
        ledger.confirm("app-one", hash: "h")
        ledger.pause(.zoneDeleted)
        try await store.saveCloudLedger(ledger)
        #expect(await store.loadCloudLedger() == ledger)
        try Data("state".utf8).write(to: store.cloudStateURL)
        try await store.deleteAllLocalData()
        #expect(try FileManager.default.contentsOfDirectory(atPath: store.directory.path(percentEncoded: false)).isEmpty)
    }
}

@Suite("Restoring from iCloud")
struct CloudRestoreTests {
    private func tracked() -> CloudSyncLedger {
        var ledger = CloudSyncLedger()
        ledger.confirm(vaultName, hash: "h")
        return ledger
    }

    @Test("A missing or undecodable file asks for everything again; one that can't be read right now doesn't")
    func lostFiles() async throws {
        let store = try tempStore("restore")
        #expect(tracked().needsFullFetch(await store.cloudItems()))
        try await store.saveVault(vault(emails: ["a@x.com"]))
        #expect(!tracked().needsFullFetch(await store.cloudItems()))

        let vaultPath = await store.vaultURL.path(percentEncoded: false)
        try FileManager.default.setAttributes([.posixPermissions: 0], ofItemAtPath: vaultPath)
        #expect(!tracked().needsFullFetch(await store.cloudItems()))
        #expect(await store.cloudItems().present.isEmpty)
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: vaultPath)

        try Data("{".utf8).write(to: await store.applicationsURL)
        #expect(tracked().needsFullFetch(await store.cloudItems()))
        #expect(await store.hasUndecodableFiles())
        try FileManager.default.removeItem(at: await store.applicationsURL)
        try Data("{".utf8).write(to: await store.vaultURL)
        #expect(tracked().needsFullFetch(await store.cloudItems()))
        #expect(await store.hasUndecodableFiles())
    }

    @Test("A sync record that can't be read yet is not taken for a missing one, because it may hold a pause")
    func unreadableLedger() async throws {
        let store = try tempStore("locked-ledger")
        #expect(await store.canReadCloudLedger())
        try await store.saveCloudLedger(CloudSyncLedger())
        for (mode, isReadable) in [(0, false), (0o600, true)] {
            try FileManager.default.setAttributes([.posixPermissions: mode], ofItemAtPath: store.cloudLedgerURL.path(percentEncoded: false))
            #expect(await store.canReadCloudLedger() == isReadable)
        }
    }

    @Test("A PDF that came before the vault that lists it again is fetched, and one still on its way isn't")
    func leftOutPDF() async throws {
        let (mac, phone) = (try tempStore("left-out-mac"), try tempStore("left-out-phone"))
        let resume = try await mac.addResume(fileName: "r.pdf", label: "R", data: pdf)
        let name = CloudSyncLedger.resumeName(resume.sha256)
        try await mac.deleteResume(id: resume.id)
        _ = try await phone.mergeRemoteVault(JSONEncoder().encode(await mac.loadVault()))

        _ = try await mac.addResume(fileName: "r.pdf", label: "R", data: pdf)
        let upload = await mac.resumeFileURL(sha256: resume.sha256)
        try await phone.importResumeBlob(sha256: resume.sha256, from: upload)
        var ledger = tracked()
        ledger.confirm(name, hash: resume.sha256)
        #expect(ledger.leftOut(await phone.cloudItems()).isEmpty)
        _ = try await phone.mergeRemoteVault(JSONEncoder().encode(await mac.loadVault()))
        #expect(ledger.leftOut(await phone.cloudItems()) == [name])
        #expect(tracked().leftOut(await phone.cloudItems()).isEmpty)

        try await phone.importResumeBlob(sha256: resume.sha256, from: upload)
        #expect(ledger.leftOut(await phone.cloudItems()).isEmpty)
        #expect(await phone.cloudItems().present[name] == resume.sha256)
    }

    @Test("An application or PDF iCloud holds but this device lost asks for everything again")
    func lostItems() async throws {
        let store = try tempStore("restore-items")
        let resume = try await store.addResume(fileName: "r.pdf", label: "R", data: pdf)
        _ = try await store.appendApplication(application("here"))
        var ledger = tracked()
        ledger.confirm("app-here", hash: "h")
        #expect(!ledger.needsFullFetch(await store.cloudItems()))
        var lost = ledger
        lost.confirm("app-gone", hash: "h")
        #expect(lost.needsFullFetch(await store.cloudItems()))

        try FileManager.default.removeItem(at: await store.resumeFileURL(sha256: resume.sha256))
        #expect(!ledger.needsFullFetch(await store.cloudItems()))
        #expect(CloudSyncLedger().needsFullFetch(await store.cloudItems()))
        ledger.confirm("resume-" + resume.sha256, hash: resume.sha256)
        #expect(ledger.needsFullFetch(await store.cloudItems()))
        ledger.confirmDeleted("resume-" + resume.sha256)
        #expect(!ledger.needsFullFetch(await store.cloudItems()))
    }

    @Test("A near-empty vault takes back what iCloud holds before it is sent")
    func nearEmptyVaultIsNotSent() async throws {
        let store = try tempStore("near-empty")
        var full = vault(emails: ["a@x.com", "b@x.com"])
        full.policies.demographics = "use_saved"
        // What an extension writes after the vault file went missing.
        _ = await BridgeDispatcher(store: store).handle(BridgeRequest(
            type: "recordMutation",
            mutation: VaultMutation(kind: "pinSiteItem", host: "x.com", slotCategory: "email", itemId: "e1")
        ))
        let upload = try #require(try await store.vaultUpload(replacing: json(full)))
        #expect(upload.restoredItems)
        let sent = try JSONDecoder().decode(VaultDocument.self, from: upload.payload)
        #expect(sent.identity.emails.count == 2)
        #expect(sent.policies.demographics == "use_saved")
        #expect(sent.memory.sitePins.count == 1)
        #expect(await store.loadVault() == sent)
        #expect(await store.cloudItems().present[vaultName] == upload.hash)
    }

    @Test("A missing or unreadable vault, or one iCloud's copy can't be compared with, is never sent")
    func nothingUnsafeIsSent() async throws {
        let store = try tempStore("unsafe")
        let full = try json(vault(emails: ["a@x.com"]))
        #expect(try await store.vaultUpload(replacing: full) == nil)
        #expect(try await store.vaultUpload(replacing: nil) == nil)
        try await store.saveVault(vault(emails: ["b@x.com"]))
        #expect(try await store.vaultUpload(replacing: Data("{}".utf8)) == nil)
        try Data("{".utf8).write(to: await store.vaultURL)
        await #expect(throws: (any Error).self) { try await store.vaultUpload(replacing: full) }
    }

    @Test("Deletes and cleared names are sent, not undone by iCloud's older copy")
    func editsAreSent() async throws {
        let store = try tempStore("edits")
        var before = vault(emails: ["a@x.com", "b@x.com"])
        before.identity.givenName = "Alex"
        before.identity.preferredName = "Al"
        try await store.saveVault(before)
        let server = try json(await store.loadVault())
        await store.vaultMatchedCloud()
        var edited = await store.loadVault()
        edited.identity.emails.removeLast()
        edited.identity.preferredName = nil
        try await store.saveUserEdit(edited, previous: await store.loadVault())
        let upload = try #require(try await store.vaultUpload(replacing: server))
        let sent = try JSONDecoder().decode(VaultDocument.self, from: upload.payload)
        #expect(!upload.restoredItems)
        #expect(sent.identity.emails.map(\.value) == ["a@x.com"])
        #expect(sent.identity.preferredName == nil)
    }
}

@Suite("Taking in iCloud's copies")
struct CloudMergeTests {
    @Test("After a merge the vault is sent back only when iCloud's copy lacks something")
    func coveredHash() async throws {
        let store = try tempStore("covered")
        try await store.saveVault(vault(emails: ["a@x.com"]))
        let before = await store.cloudItems().present[vaultName]

        let newer = try await store.mergeVaultFromCloud(json(vault(emails: ["a@x.com", "b@x.com"])))
        #expect(newer.outcome == .changed)
        #expect(newer.hashBefore == before)
        #expect(newer.coveredHash == (await store.cloudItems().present[vaultName]))

        let older = try await store.mergeVaultFromCloud(json(vault(emails: ["b@x.com"])))
        #expect(older.outcome == .unchanged)
        #expect(older.coveredHash == nil)

        let unreadable = try await store.mergeVaultFromCloud(Data("{}".utf8))
        #expect(unreadable.outcome == .unreadable)
        #expect(unreadable.coveredHash == nil)
        #expect(await store.loadVault().identity.emails.count == 2)
    }

    @Test("iCloud's earlier step of an application doesn't replace the later one here")
    func earlierStep() async throws {
        let store = try tempStore("steps")
        let first = application("one", at: "2026-12-01T00:00:00Z", ["Notice": "2 weeks", "City": "SF"])
        _ = try await store.appendApplication(application("one", at: "2026-12-01T00:05:00Z", ["Notice": "4 weeks"]))
        #expect(try await store.mergeRemoteApplication(json(first)) == nil)
        let merged = try #require(await store.loadApplications().first)
        #expect(merged.submittedAt == "2026-12-01T00:05:00Z")
        #expect(Dictionary(uniqueKeysWithValues: merged.answers.map { ($0.question, $0.answer) }) == ["Notice": "4 weeks", "City": "SF"])

        let hash = try await store.mergeRemoteApplication(json(merged))
        #expect(hash == (await store.cloudItems().present["app-one"]))
        #expect(hash != nil)
    }

    @Test("An application from another site never merges into one with the same id")
    func sameIDOnAnotherSite() async throws {
        let store = try tempStore("hosts")
        let mine = application("one", ["Notice": "2 weeks"])
        var other = application("one", at: "2026-12-02T00:00:00Z", ["Notice": "none"])
        other.host = "other.example"
        _ = try await store.appendApplication(mine)
        let list = try await store.appendApplication(other)
        #expect(list.count == 2)
        #expect(Set(list.map(\.id)).count == 2)
        #expect(list.first { $0.id == "one" } == mine)

        // iCloud's copy keeps its id, so that two devices never take turns replacing it.
        let hash = try await store.mergeRemoteApplication(json(other))
        let merged = await store.loadApplications()
        #expect(merged.first { $0.id == "one" } == other)
        #expect(merged.filter { $0.host == mine.host }.map(\.answers) == [mine.answers])
        #expect(Set(merged.map(\.id)).count == 3)
        #expect(hash == (await store.cloudItems().present["app-one"]))
    }

    @Test("Applications come back from iCloud over a file that doesn't decode, which is kept")
    func undecodableApplications() async throws {
        let store = try tempStore("apps-back")
        try Data("{".utf8).write(to: await store.applicationsURL)
        await #expect(throws: (any Error).self) { try await store.mergeRemoteApplication(Data("[]".utf8)) }
        #expect(await store.hasUndecodableFiles())
        #expect(try await store.mergeRemoteApplication(json(application("one"))) != nil)
        #expect(await store.loadApplications().map(\.id) == ["one"])
        let names = try FileManager.default.contentsOfDirectory(atPath: store.directory.path(percentEncoded: false))
        #expect(names.contains { $0.hasPrefix("applications-v2.unreadable-") })
    }
}

@Suite("Pausing sync")
struct CloudPauseTests {
    private func synced() -> CloudSyncLedger {
        var ledger = CloudSyncLedger()
        _ = ledger.signIn(as: "first")
        ledger.confirm(vaultName, hash: "h")
        ledger.confirm("app-one", hash: "h")
        return ledger
    }

    @Test("A zone someone deleted pauses sync; one that was never made is created")
    func missingZones() {
        #expect(synced().response(to: .zoneMissing, saving: vaultName) == .pause)
        #expect(synced().response(to: .zoneMissing, saving: "app-new") == .pause)
        #expect(synced().response(to: .zoneDeletedByUser, saving: vaultName) == .pause)
        #expect(CloudSyncLedger().response(to: .zoneMissing, saving: vaultName) == .createZone)
        #expect(CloudSyncLedger().response(to: .zoneDeletedByUser, saving: vaultName) == .pause)
    }

    @Test("When iCloud lost its keys to a zone, as after an account recovery, that zone goes up again without asking")
    func encryptedDataReset() {
        var ledger = synced()
        ledger.tookInVault(Data("vault".utf8), createdAt: Date(timeIntervalSince1970: 0))
        let items = CloudItems(present: [vaultName: "h", "app-one": "h"])
        #expect(ledger.changes(for: items).saves.isEmpty)
        ledger.lostKeys(to: .vault)
        #expect(ledger.pause == nil)
        #expect(ledger.changes(for: items) == CloudSyncLedger.Changes(newZones: [.vault], saves: [vaultName]))
        #expect(ledger.response(to: .zoneMissing, saving: vaultName) == .createZone)
        #expect(!ledger.isReplaced(vaultCreatedAt: Date()))
        #expect(ledger.response(to: .zoneMissing, saving: "app-new") == .pause)
    }

    @Test("Other failed saves merge, resend or wait")
    func failures() {
        #expect(synced().response(to: .changedOnServer, saving: vaultName) == .merge)
        #expect(synced().response(to: .recordMissing, saving: "resume-ab") == .resend)
        #expect(synced().response(to: .recordMissing, saving: vaultName) == .pause)
        #expect(synced().response(to: .other, saving: vaultName) == .wait)
    }

    @Test("Nothing is queued while paused")
    func pausedQueuesNothing() async throws {
        let store = try tempStore("paused")
        try await store.saveVault(vault(emails: ["a@x.com"]))
        var ledger = synced()
        ledger.pause(.zoneDeleted)
        #expect(ledger.changes(for: await store.cloudItems()) == CloudSyncLedger.Changes())
    }

    @Test("Another Apple Account pauses sync until the first one is back")
    func accounts() {
        var ledger = synced()
        ledger.signOut(of: "first")
        let sameAccount = ledger.signIn(as: "first")
        #expect(sameAccount)
        let otherAccount = ledger.signIn(as: "second")
        #expect(!otherAccount)
        #expect(ledger.pause == .accountChanged)
        let backAgain = ledger.signIn(as: "first")
        #expect(backAgain)
        #expect(ledger.pause == nil)

        // Updating from a version that didn't record the account: the sign-out names it.
        var updated = CloudSyncLedger()
        updated.signOut(of: "first")
        let afterUpdate = updated.signIn(as: "second")
        #expect(!afterUpdate)

        ledger.pause(.zoneDeleted)
        let deletedElsewhere = ledger.signIn(as: "first")
        #expect(!deletedElsewhere)
        #expect(ledger.pause == .zoneDeleted)
    }
}
