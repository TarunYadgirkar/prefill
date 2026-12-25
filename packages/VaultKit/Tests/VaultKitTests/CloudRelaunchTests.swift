import Foundation
import Testing
@testable import VaultKit

private func tempStore(_ name: String) throws -> VaultStore {
    let dir = FileManager.default.temporaryDirectory.appending(path: "\(name)-\(UUID().uuidString)")
    return VaultStore(directory: dir)
}

private func json(_ value: some Encodable) throws -> Data { try JSONEncoder().encode(value) }
private func decode(_ data: Data) throws -> VaultDocument { try JSONDecoder().decode(VaultDocument.self, from: data) }
private let vaultName = CloudSyncLedger.vaultName

@Suite("The first save after a launch")
struct CloudRelaunchTests {
    private func full() -> VaultDocument {
        var out = VaultDocument.empty()
        out.identity.emails = [EmailEntry(value: "a@x.com")]
        out.identity.preferredName = "Al"
        out.facts = [
            FactEntry(id: "E", label: "Languages", value: "English"),
            FactEntry(id: "S", label: "Languages", value: "Spanish")
        ]
        return out
    }

    // The save has no change tag, so iCloud answers with `server`, the copy this device already knows.
    private func editAndConflict(_ store: VaultStore, server: Data, ledger: CloudSyncLedger) async throws {
        try await store.saveCloudLedger(ledger)
        let before = await store.loadVault()
        var edited = before
        edited.identity.preferredName = nil
        edited.facts.removeAll { $0.id == "S" }
        try await store.saveUserEdit(edited, previous: before)

        let saved = try #require(await store.loadCloudLedger())
        let merge = try await store.mergeVaultFromCloud(server, isTakenIn: saved.hasTakenIn(vault: server))
        #expect(merge.outcome == .unchanged)
        #expect(!saved.holds(vaultName, hash: merge.hashBefore))
        let sent = try decode(try #require(try await store.vaultUpload(replacing: server)).payload)
        for vault in [await store.loadVault(), sent] {
            #expect(vault.identity.preferredName == nil)
            #expect(vault.facts.map(\.id) == ["E"])
        }
    }

    @Test("Doesn't bring back a cleared name or a deleted fact from this device's own upload")
    func ownUpload() async throws {
        let store = try tempStore("own")
        try await store.saveVault(full())
        let upload = try #require(try await store.vaultUpload(replacing: nil))
        var ledger = CloudSyncLedger()
        ledger.confirm(vaultName, hash: upload.hash)
        ledger.tookInVault(upload.payload, createdAt: nil)
        await store.vaultMatchedCloud()
        try await editAndConflict(store, server: upload.payload, ledger: ledger)
    }

    @Test("Doesn't bring them back from another device's upload that was already merged here")
    func otherUpload() async throws {
        let store = try tempStore("other")
        let server = try json(full())
        let merge = try await store.mergeVaultFromCloud(server)
        var ledger = CloudSyncLedger()
        ledger.confirm(vaultName, hash: merge.coveredHash)
        ledger.tookInVault(server, createdAt: nil)
        try await editAndConflict(store, server: server, ledger: ledger)
    }

    @Test("Still merges a copy another device changed, and restores what was lost here")
    func otherCopies() async throws {
        let store = try tempStore("changed")
        try await store.saveVault(full())
        let known = try json(await store.loadVault())
        var ledger = CloudSyncLedger()
        ledger.tookInVault(known, createdAt: nil)
        var theirs = full()
        theirs.links = [LinkEntry(kind: .github, url: "https://github.com/a")]
        #expect(!ledger.hasTakenIn(vault: try json(theirs)))

        try FileManager.default.removeItem(at: await store.vaultURL)
        #expect(try await store.mergeVaultFromCloud(known, isTakenIn: true).outcome == .changed)
        #expect(await store.loadVault().identity.preferredName == "Al")
        #expect(await store.loadVault().facts.count == 2)
    }

    @Test("A vault recreated after its file went missing keeps the settings in iCloud", arguments: [true, false])
    func recreatedVault(isTagged: Bool) async throws {
        let store = try tempStore("recreated")
        var server = full()
        server.identity.suffix = "Jr"
        server.policies.demographics = "use_saved"
        server.policies.savedDemographics = SavedDemographics(gender: "Woman")
        try await store.saveVault(server)
        let payload = try json(await store.loadVault())
        await store.vaultMatchedCloud()
        try FileManager.default.removeItem(at: await store.vaultURL)
        var fact = VaultMutation(kind: "upsertFact")
        fact.label = "Notice"
        fact.value = "2 weeks"
        _ = await BridgeDispatcher(store: store).handle(BridgeRequest(type: "recordMutation", mutation: fact))

        if !isTagged { _ = try await store.mergeVaultFromCloud(payload, isTakenIn: true) }
        let sent = try decode(try #require(try await store.vaultUpload(replacing: payload)).payload)
        #expect(sent.policies.demographics == "use_saved")
        #expect(sent.policies.savedDemographics?.gender == "Woman")
        #expect(sent.identity.suffix == "Jr")
        #expect(sent.facts.count == 3)

        // Once merged, it is an ordinary vault again, and turning the setting off lasts.
        let before = await store.loadVault()
        var edited = before
        edited.policies.demographics = "decline"
        edited.policies.savedDemographics = nil
        try await store.saveUserEdit(edited, previous: before)
        let later = try decode(try #require(try await store.vaultUpload(replacing: json(before))).payload)
        #expect(later.policies.demographics == "decline")
        try await store.deleteAllLocalData()
        #expect(try FileManager.default.contentsOfDirectory(atPath: store.directory.path(percentEncoded: false)).isEmpty)
    }

    @Test("A new vault's own choices beat iCloud's")
    func newVaultChoices() async throws {
        let store = try tempStore("choices")
        var mine = full()
        mine.policies.demographics = "use_saved"
        mine.policies.savedDemographics = SavedDemographics(gender: "Man")
        try await store.saveVault(mine)
        _ = try await store.mergeVaultFromCloud(json(full()))
        #expect(await store.loadVault().policies == mine.policies)
    }

    @Test("An edit made from the deleted vault doesn't bring it back")
    func editAfterDeleteAll() async throws {
        let store = try tempStore("stale")
        try await store.saveVault(full())
        let before = await store.loadVault()
        try await store.deleteAllLocalData()
        var edited = before
        edited.links = [LinkEntry(kind: .github, url: "https://github.com/a")]
        #expect(try await store.saveUserEdit(edited, previous: before).itemKeys().isEmpty)
        #expect(try await store.loadStoredVault() == nil)

        var fresh = VaultDocument.empty()
        fresh.identity.emails = [EmailEntry(value: "new@x.com")]
        try await store.saveUserEdit(fresh, previous: .empty())
        #expect(await store.loadVault().identity.emails.map(\.value) == ["new@x.com"])
    }

    @Test("After updating, every application is fetched once")
    func updateFetchesApplications() async throws {
        let store = try tempStore("update")
        #expect(!CloudSyncLedger().mayLackApplications)
        var ledger = CloudSyncLedger.afterUpdate()
        #expect(ledger.response(to: .zoneMissing, saving: vaultName) == .pause)
        try await store.saveCloudLedger(ledger)
        #expect(await store.loadCloudLedger()?.mayLackApplications == true)
        ledger.fetchedAllApplications()
        try await store.saveCloudLedger(ledger)
        #expect(await store.loadCloudLedger()?.mayLackApplications == false)
    }

    @Test("A vault record made after the known one means its zone was deleted")
    func replacedVault() async throws {
        let store = try tempStore("replaced")
        let created = Date(timeIntervalSince1970: 1_780_000_000.123)
        #expect(!CloudSyncLedger().isReplaced(vaultCreatedAt: created))
        var ledger = CloudSyncLedger()
        ledger.tookInVault(Data(), createdAt: created)
        try await store.saveCloudLedger(ledger)
        let saved = try #require(await store.loadCloudLedger())
        #expect(!saved.isReplaced(vaultCreatedAt: created))
        #expect(!saved.isReplaced(vaultCreatedAt: nil))
        #expect(saved.isReplaced(vaultCreatedAt: created.addingTimeInterval(60)))
    }
}
