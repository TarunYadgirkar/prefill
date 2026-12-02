import Foundation
import PrefillKit

// Sent applications travel between this iPhone and the Mac through the person's private
// iCloud, with a copy of the links and custom fields on Prefill's contact (PrefillCloud).
// Without PREFILL_CLOUD, `cloud` stays nil and every call here does nothing.
extension AppModel {
    func startCloud() {
        guard cloud == nil else { return }
        cloud = PrefillCloud.start(
            archive: archive,
            cardDirectory: StoreFactory.sharedDirectory(),
            onReceive: { [weak self] incoming in self?.receiveFromCloud(incoming) },
            onDeletedElsewhere: { [weak self] in self?.cloudCopyDeleted() },
            onRemovedElsewhere: { [weak self] ids in self?.removeApplications(ids, sync: false) },
            onSecretsFound: { removeApplications($0) }
        )
    }

    // False when iCloud couldn't confirm, so "Delete Prefill data" leaves this device alone.
    // One of the two iCloud zones may already be gone by then; deleting again finishes it.
    func deleteCloudCopy() async -> Bool {
        guard let cloud else { return true }
        do {
            try await cloud.deleteEverything()
            self.cloud = nil
            return true
        } catch {
            problem = Problem(
                title: String(localized: "Prefill couldn’t delete its data"),
                message: String(
                    localized: """
                        iCloud couldn’t confirm, so nothing on this iPhone was deleted. Check you’re online and \
                        delete again.
                        """
                )
            )
            return false
        }
    }

    // Deletes these applications here and, unless the other device deleted them, there too.
    func removeApplications(_ ids: Set<UUID>, sync: Bool = true) {
        do {
            applications = try archive.remove(ids)
        } catch {
            problem = Problem(
                title: String(localized: "Prefill couldn’t delete that application"),
                message: String(localized: "Nothing was deleted. Try again in a moment.")
            )
            return
        }
        if sync { cloud?.deleteApplications(ids) }
    }

    // What the Mac sent.
    private func receiveFromCloud(_ incoming: [SubmittedApplication]) -> [SubmittedApplication]? {
        do {
            applications = try archive.merge(incoming)
            Task { await sendToSheet() }
            return applications
        } catch {
            problem = Problem(
                title: String(localized: "Prefill couldn’t open your applications"),
                message: String(localized: "Nothing was lost. Prefill tries again the next time it opens.")
            )
            return nil
        }
    }

    // "Delete Prefill data" on the Mac, or the person removed Prefill's iCloud data.
    private func cloudCopyDeleted() {
        // The queue and anything else here from before the deletion never go up again.
        try? archive.forgetAll(queued: (try? store.readEvents())?.applications ?? events.applications)
        applications = []
    }
}
