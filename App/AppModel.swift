import Contacts
import Foundation
import SwiftUI
import VaultKit

@MainActor
@Observable
final class AppModel {
    static let appGroup: String = (Bundle.main.object(forInfoDictionaryKey: "PrefillAppGroup") as? String)
        ?? "group.com.tarunyadgirkar.prefill.dev"
    static let keyboardGroup: String = (Bundle.main.object(forInfoDictionaryKey: "PrefillKeyboardGroup") as? String)
        ?? "group.com.tarunyadgirkar.prefill.dev.keyboard"

    let store: VaultStore
    private(set) var cloud: VaultCloudSync!
    let cloudStatus = CloudStatus()

    var vault: VaultDocument = .empty()
    var applications: [SubmittedApplication] = []
    var sheetSettings: SheetSettings = SheetSettings()
    var sheetWebhookText: String = ""
    var statusMessage: String?
    var errorMessage: String?
    var syncNotice: CloudNotice?
    var hasUndecodableFiles = false
    private var sheetSync: Task<Void, Never>?

    init() {
        let store = VaultStore.shared(appGroup: Self.appGroup, keyboardGroup: Self.keyboardGroup)
        self.store = store
        self.cloud = VaultCloudSync(store: store) { [weak self] in
            await self?.reloadFromDisk()
        }
    }

    private static var legacyDirectories: [URL] {
        LegacyPrefillMigrator.legacyDirectories(appGroups: [appGroup, keyboardGroup])
    }

    func load() async {
        let imported = try? await store.importLegacy(from: Self.legacyDirectories)
        _ = try? await store.normalizeStoredVault()
        await reloadFromDisk()
        await store.refreshKeyboardSnapshot()
        await cloud.pushChanges()
        if let imported, imported.vaultItems > 0 || !imported.applicationIDs.isEmpty || imported.importedSheet {
            let apps = imported.applicationIDs.count
            statusMessage = "Migrated \(apps) applications and \(imported.vaultItems) vault items from Prefill."
        }
    }

    func reloadFromDisk() async {
        vault = await store.loadVault()
        applications = await store.loadApplications()
        sheetSettings = await store.loadSheetSettings()
        hasUndecodableFiles = await store.hasUndecodableFiles()
        syncNotice = await cloud.notice
        if sheetWebhookText.isEmpty, let url = sheetSettings.webhookURL {
            sheetWebhookText = url.absoluteString
        }
    }

    // Safari saves to the same files while the app is in the background; pick that up before the next edit
    // overwrites it, and send it to iCloud since the extension can't.
    func catchUpWithExtensions() async {
        await reloadFromDisk()
        await store.refreshKeyboardSnapshot()
        await cloud.pushChanges()
    }

    // Pass the vault `updated` was made from as `previous` when it may have changed since.
    @discardableResult
    func saveVault(_ updated: VaultDocument, previous: VaultDocument? = nil) async -> Bool {
        let base = previous ?? vault
        vault = updated
        do {
            vault = try await store.saveUserEdit(updated, previous: base)
        } catch {
            vault = await store.loadVault()
            errorMessage = "Couldn't save. \(error.localizedDescription)"
            return false
        }
        await cloud.pushChanges()
        return true
    }

    func importFromContacts(pickedContact: CNContact? = nil) async {
        do {
            let previous = vault
            var base = previous
            var pickedSummary: ContactsImporter.ImportedSummary?
            if let pickedContact {
                let res = ContactsImporter.merge(contacts: [pickedContact], into: base)
                base = res.0
                pickedSummary = res.1
            }
            let (merged, summary) = try await ContactsImporter.fetchAndImport(into: base)
            guard await saveVault(merged, previous: previous) else { return }
            let emails = (pickedSummary?.emails ?? 0) + summary.emails
            let phones = (pickedSummary?.phones ?? 0) + summary.phones
            let links = (pickedSummary?.links ?? 0) + summary.links
            let facts = (pickedSummary?.facts ?? 0) + summary.facts
            statusMessage = "Imported \(emails) emails, \(phones) phones, \(links) links, \(facts) facts."
        } catch {
            statusMessage = "Contacts import failed: \(error.localizedDescription)"
        }
    }

    func addResume(from url: URL) async {
        let granted = url.startAccessingSecurityScopedResource()
        defer { if granted { url.stopAccessingSecurityScopedResource() } }
        guard let data = try? Data(contentsOf: url) else {
            statusMessage = "Could not read PDF file."
            return
        }
        do {
            let meta = try await store.addResume(
                fileName: url.lastPathComponent,
                label: url.deletingPathExtension().lastPathComponent,
                data: data,
                makeDefault: vault.resumes.isEmpty
            )
            vault = await store.loadVault()
            await cloud.pushChanges()
            statusMessage = "Added \(meta.fileName)."
        } catch {
            statusMessage = "Could not save resume: \(error.localizedDescription)"
        }
    }

    func setDefaultResume(id: String) async {
        var copy = vault
        for i in copy.resumes.indices { copy.resumes[i].isDefault = (copy.resumes[i].id == id) }
        await saveVault(copy)
    }

    func deleteResume(id: String) async {
        do {
            try await store.deleteResume(id: id)
        } catch {
            errorMessage = "Couldn't delete the resume. \(error.localizedDescription)"
        }
        vault = await store.loadVault()
        await cloud.pushChanges()
    }

    func approveInboxItem(_ item: InboxEntry) async {
        var copy = vault
        copy.inbox.removeAll { $0.id == item.id }
        switch item.kind {
        case "email":
            copy.identity.emails.append(EmailEntry(value: item.value, role: .personal))
        case "phone":
            copy.identity.phones.append(PhoneEntry(value: item.value, role: .mobile))
        case "link":
            copy.links.append(LinkEntry(kind: .portfolio, url: item.value))
        default:
            copy.facts.append(FactEntry(label: item.label, value: item.value, source: "application"))
        }
        await saveVault(copy)
    }

    func dismissInboxItem(_ item: InboxEntry) async {
        var copy = vault
        copy.inbox.removeAll { $0.id == item.id }
        await saveVault(copy)
    }

    // Saving an empty box stops using the link.
    func syncSheet() async {
        let url = ApplicationSheet.validatedWebhookURL(sheetWebhookText)
        guard url != nil || (sheetWebhookText.allSatisfy(\.isWhitespace) && sheetSettings.webhookURL != nil) else {
            statusMessage = "Paste a valid script.google.com/macros/s/.../exec URL."
            return
        }
        await stopSheetSync()
        sheetSettings.setDestination(spreadsheet: nil, webhookURL: url)
        sheetSettings.isEnabled = url != nil
        let updated = sheetSettings
        do {
            try await store.saveSheetSettings(updated)
        } catch {
            errorMessage = "Couldn't save. \(error.localizedDescription)"
            return
        }
        // A reload that read the file before this save may have put the old settings back.
        sheetSettings = updated
        guard let url else {
            statusMessage = "Removed the link."
            return
        }
        guard !sheetSettings.waiting(applications).isEmpty else {
            statusMessage = "All \(applications.count) applications are already synced."
            return
        }
        guard sheetSync == nil else { return }
        let sync = Task {
            await sendWaitingRows(to: url)
            sheetSync = nil
        }
        sheetSync = sync
        await sync.value
    }

    private func stopSheetSync() async {
        while let sync = sheetSync {
            sync.cancel()
            await sync.value
        }
    }

    private func sendWaitingRows(to url: URL) async {
        do {
            let count = try await ApplicationSheet.sendWaiting {
                sheetSettings.waiting(applications)
            } send: {
                try await ApplicationSheet.send($0, toScript: url)
            } didSend: {
                sheetSettings.syncedIds.formUnion($0)
                sheetSettings.lastSyncedAt = ISO8601DateFormatter().string(from: Date())
                try await store.saveSheetSettings(sheetSettings)
            }
            statusMessage = "Synced \(count) application rows to Google Sheets."
        } catch {
            guard !Task.isCancelled else { return }
            statusMessage = "Sheet sync failed: \(error.localizedDescription)"
        }
    }

    // A sync still running would write its settings file again after the delete, and an edit of what is still on
    // screen would save all of it again.
    private func forgetData() async {
        await stopSheetSync()
        sheetSettings = SheetSettings()
        sheetWebhookText = ""
        vault = .empty()
        applications = []
    }

    func syncThisDevice() async {
        syncNotice = nil
        await cloud.syncThisDevice()
        await reloadFromDisk()
    }

    func startOver() async {
        do {
            try await store.setAsideUndecodableFiles()
        } catch {
            errorMessage = "Couldn't start over. \(error.localizedDescription)"
        }
        await reloadFromDisk()
        await cloud.pushChanges()
    }

    func deleteAllData(inCloud: Bool = true) async {
        do {
            let store = store, legacy = Self.legacyDirectories
            let cloudDeleted = try await cloud.deleteEverything(inCloud: inCloud) {
                await self.forgetData()
                try await store.deleteAllLocalData(legacyDirectories: legacy)
                // Again, for a reload that began before the files were gone.
                await self.forgetData()
            }
            statusMessage = cloudDeleted
                ? "Deleted all local and iCloud Prefill data."
                : "Deleted local Prefill data. Sign in to iCloud and delete again to remove the iCloud copy."
            if !inCloud { statusMessage = "Deleted Prefill's data from this device." }
        } catch {
            statusMessage = "Delete failed: \(error.localizedDescription)"
        }
        await reloadFromDisk()
    }
}
