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
        let normalized = (try? await store.normalizeStoredVault()) == true
        await reloadFromDisk()
        await cloud.start()
        // Pushing on every launch merges iCloud's copy into this one and sends the union back.
        if normalized || vault.totalItemCount > 0 { await cloud.pushVault() }
        if let imported, imported.vaultItems > 0 || !imported.applicationIDs.isEmpty || imported.importedSheet {
            if imported.vaultItems > 0 { await cloud.pushVault() }
            await cloud.pushApplications(ids: imported.applicationIDs)
            let apps = imported.applicationIDs.count
            statusMessage = "Brought over \(apps) applications and \(imported.vaultItems) saved details from the old Prefill."
        }
    }

    func reloadFromDisk() async {
        vault = await store.loadVault()
        applications = await store.loadApplications()
        sheetSettings = await store.loadSheetSettings()
        if sheetWebhookText.isEmpty, let url = sheetSettings.webhookURL {
            sheetWebhookText = url.absoluteString
        }
    }

    // Safari saves to the same files while the app is in the background; pick that up before the next edit
    // overwrites it, and send it to iCloud since the extension can't.
    func catchUpWithExtensions() async {
        let oldVault = vault
        let oldIDs = Set(applications.map(\.id))
        await reloadFromDisk()
        if vault != oldVault { await cloud.pushVault() }
        await cloud.pushApplications(ids: applications.map(\.id).filter { !oldIDs.contains($0) })
    }

    func saveVault(_ updated: VaultDocument) async {
        let previous = vault
        vault = updated
        try? await store.saveUserEdit(updated, previous: previous)
        vault = await store.loadVault()
        await cloud.pushVault()
    }

    func importFromContacts(pickedContact: CNContact? = nil) async {
        do {
            var base = vault
            var pickedSummary: ContactsImporter.ImportedSummary?
            if let pickedContact {
                let res = ContactsImporter.merge(contacts: [pickedContact], into: base)
                base = res.0
                pickedSummary = res.1
            }
            let (merged, summary) = try await ContactsImporter.fetchAndImport(into: base)
            await saveVault(merged)
            let emails = (pickedSummary?.emails ?? 0) + summary.emails
            let phones = (pickedSummary?.phones ?? 0) + summary.phones
            let links = (pickedSummary?.links ?? 0) + summary.links
            let facts = (pickedSummary?.facts ?? 0) + summary.facts
            statusMessage = "Added from Contacts. Emails: \(emails), phones: \(phones), links: \(links), answers: \(facts)."
        } catch {
            statusMessage = "Couldn't import from Contacts: \(error.localizedDescription)"
        }
    }

    func addResume(from url: URL) async {
        let granted = url.startAccessingSecurityScopedResource()
        defer { if granted { url.stopAccessingSecurityScopedResource() } }
        guard let data = try? Data(contentsOf: url) else {
            statusMessage = "Couldn't read that PDF."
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
            await cloud.pushVault()
            await cloud.pushResume(sha256: meta.sha256)
            statusMessage = "Added \(meta.fileName)."
        } catch {
            statusMessage = "Couldn't save the resume: \(error.localizedDescription)"
        }
    }

    func setDefaultResume(id: String) async {
        var copy = vault
        for i in copy.resumes.indices { copy.resumes[i].isDefault = (copy.resumes[i].id == id) }
        await saveVault(copy)
    }

    func deleteResume(id: String) async {
        try? await store.deleteResume(id: id)
        vault = await store.loadVault()
        await cloud.pushVault()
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

    func syncSheet() async {
        guard let url = ApplicationSheet.validatedWebhookURL(sheetWebhookText) else {
            statusMessage = "That link doesn't look right. It should start with https://script.google.com/macros/s/ and end with /exec."
            return
        }
        sheetSettings.webhookURL = url
        sheetSettings.isEnabled = true
        let waiting = sheetSettings.waiting(applications)
        guard !waiting.isEmpty else {
            try? await store.saveSheetSettings(sheetSettings)
            statusMessage = "Your sheet is up to date."
            return
        }
        do {
            guard let req = ApplicationSheet.request(for: waiting, to: url) else {
                statusMessage = "That link doesn't look right. Copy it again from Google."
                return
            }
            let (data, _) = try await URLSession.shared.data(for: req)
            let synced = try ApplicationSheet.parseSyncedIds(from: data)
            sheetSettings.syncedIds.formUnion(synced)
            sheetSettings.lastSyncedAt = ISO8601DateFormatter().string(from: Date())
            try? await store.saveSheetSettings(sheetSettings)
            statusMessage = "Added \(synced.count) application\(synced.count == 1 ? "" : "s") to your sheet."
        } catch {
            statusMessage = "Couldn't update your sheet: \(error.localizedDescription)"
        }
    }

    func deleteAllData() async {
        do {
            let cloudDeleted = try await cloud.deleteCloudZones()
            try await store.deleteAllLocalData(legacyDirectories: Self.legacyDirectories)
            vault = .empty()
            applications = []
            sheetSettings = SheetSettings()
            sheetWebhookText = ""
            statusMessage = cloudDeleted
                ? "Deleted everything Prefill saved on this iPhone and in iCloud."
                : "Deleted everything on this iPhone. To delete the iCloud copy too, sign in to iCloud and delete again."
        } catch {
            statusMessage = "Couldn't delete everything: \(error.localizedDescription)"
        }
    }
}
