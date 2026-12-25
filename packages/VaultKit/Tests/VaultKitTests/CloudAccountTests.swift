import Foundation
import Testing
@testable import VaultKit

@Suite("Another Apple Account")
struct CloudAccountTests {
    private func synced() -> CloudSyncLedger {
        var ledger = CloudSyncLedger()
        _ = ledger.signIn(as: "first")
        ledger.confirm(CloudSyncLedger.vaultName, hash: "h")
        return ledger
    }

    @Test("Data deleted from iCloud isn't uploaded again to another Apple Account")
    func restartInAnotherAccount() {
        var ledger = synced()
        ledger.pause(.zoneDeleted)
        var offline = ledger
        let unknown = offline.restart(answering: .zoneDeleted, as: nil)
        #expect(!unknown)
        #expect(offline == ledger)

        let inOther = ledger.restart(answering: .zoneDeleted, as: "second")
        #expect(!inOther)
        #expect(ledger.pause == .accountChanged)
        // The button of the card that was still on screen.
        let late = ledger.restart(answering: .zoneDeleted, as: "second")
        #expect(!late)
        #expect(ledger.pause == .accountChanged)

        let answered = ledger.restart(answering: .accountChanged, as: "second")
        #expect(answered)
        #expect(ledger.pause == nil)
        #expect(!ledger.holds(CloudSyncLedger.vaultName, hash: "h"))
        let third = ledger.signIn(as: "third")
        #expect(!third)
    }

    @Test("Uploading again to the same account starts over")
    func restartInSameAccount() {
        var ledger = synced()
        ledger.pause(.zoneDeleted)
        let restarted = ledger.restart(answering: .zoneDeleted, as: "first")
        #expect(restarted)
        #expect(ledger.pause == nil)
        #expect(!ledger.holds(CloudSyncLedger.vaultName, hash: "h"))
    }

    @Test("Deleting this device's data in another account keeps sync stopped until the first one is back")
    func deleteInAnotherAccount() async throws {
        let dir = FileManager.default.temporaryDirectory.appending(path: "other-account-\(UUID().uuidString)")
        let store = VaultStore(directory: dir)
        var ledger = synced()
        _ = ledger.signIn(as: "second")
        ledger = ledger.afterDeletingLocalData()
        try await store.saveCloudLedger(ledger)
        var saved = try #require(await store.loadCloudLedger())
        #expect(saved.pause == .accountChanged)
        #expect(!saved.holds(CloudSyncLedger.vaultName, hash: "h"))
        let other = saved.signIn(as: "second")
        #expect(!other)
        let back = saved.signIn(as: "first")
        #expect(back)
        #expect(saved.needsFullFetch(await store.cloudItems()))

        #expect(synced().afterDeletingLocalData() == CloudSyncLedger())
        var deleted = synced()
        deleted.pause(.zoneDeleted)
        #expect(deleted.afterDeletingLocalData() == CloudSyncLedger())
    }

    @Test("Only a delete in iCloud says the iCloud data is gone")
    func deletionMessages() {
        #expect(CloudDeletion.deleted.message.contains("on this device and in iCloud"))
        #expect(CloudDeletion.inAnotherAccount.message.contains("The copy in the other Apple Account remains"))
        #expect(!CloudDeletion.notSignedIn.message.contains("on this device and in iCloud"))
    }
}
