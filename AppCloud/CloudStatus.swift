import CloudKit
import Observation

// Whether this device has an iCloud account Prefill can sync to. It does not say the last sync succeeded.
@MainActor
@Observable
final class CloudStatus {
    private(set) var account: CKAccountStatus?

    var isOn: Bool { account == .available }

    var label: String {
        switch account {
        case .available: "iCloud on"
        case .noAccount, .restricted: "iCloud off"
        case nil: "Checking iCloud"
        default: "iCloud unavailable"
        }
    }

    var tone: PrefillBadgeTone {
        switch account {
        case .available: .saved
        case nil, .noAccount, .restricted: .neutral
        default: .needsYou
        }
    }

    func refresh() async {
        account = (try? await CKContainer(identifier: VaultCloudSync.containerID).accountStatus()) ?? .couldNotDetermine
    }

    func watch() async {
        await refresh()
        for await _ in NotificationCenter.default.notifications(named: .CKAccountChanged) {
            await refresh()
        }
    }
}
