import SwiftUI
import VaultKit

// Asks what to do when syncing is paused or saved data can't be read, and says when uploads are stuck. Shows nothing otherwise.
struct SyncNoticeCard: View {
    let notice: CloudNotice?
    let hasUndecodableFiles: Bool
    let syncThisDevice: () async -> Void
    let deleteFromThisDevice: () async -> Void
    let startOver: () async -> Void
    @State private var confirmDelete = false

    var body: some View {
        switch notice {
        case .paused(.zoneDeleted):
            card("Prefill's data was deleted from iCloud, so syncing is paused. This device still has its copy.") {
                Button("Upload and sync again") { Task { await syncThisDevice() } }
                deleteButton
            }
        case .paused(.accountChanged):
            card("This device now uses a different Apple Account, so syncing is paused.") {
                Button("Sync with this account") { Task { await syncThisDevice() } }
                deleteButton
            }
        case .needsUpdate:
            card("iCloud has data this version of Prefill can't read. Update Prefill to sync it.") {}
        case .uploadsStuck:
            card(
                "Some changes on this device haven't reached iCloud yet, so your other devices don't have them. "
                    + "Keep Prefill open on Wi-Fi for a minute to finish."
            ) {}
        case nil:
            EmptyView()
        }
        if hasUndecodableFiles {
            card("Prefill can't read some of its saved data, so changes can't be saved.") {
                Button("Save a copy and start over") { Task { await startOver() } }
            }
        }
    }

    private var deleteButton: some View {
        Button("Delete from this device", role: .destructive) { confirmDelete = true }
            .confirmationDialog("Delete Prefill's data from this device?", isPresented: $confirmDelete) {
                Button("Delete", role: .destructive) { Task { await deleteFromThisDevice() } }
            }
    }

    private func card(_ text: String, @ViewBuilder actions: () -> some View) -> some View {
        PrefillCard(padding: 14) {
            Text(text)
                .font(PrefillType.body(13))
                .foregroundStyle(PrefillPalette.ink)
                .fixedSize(horizontal: false, vertical: true)
            actions()
                .buttonStyle(PrefillSecondaryButtonStyle(compact: true))
        }
    }
}
