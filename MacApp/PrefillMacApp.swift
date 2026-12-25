// These rules predate linting this path; split the file or function when next touched.
// swiftlint:disable file_length type_body_length
import AppKit
import Contacts
import Network
import SwiftUI
import UniformTypeIdentifiers
import VaultKit

@MainActor
@Observable
final class MacModel {
    static let shared = MacModel()

    let store: VaultStore
    let google = GoogleAccount()
    private(set) var dispatcher: BridgeDispatcher!
    private(set) var cloud: VaultCloudSync!
    let cloudStatus = CloudStatus()
    private var chromeServer: UnixSocketServer?
    private var safariServer: UnixSocketServer?
    private var hasBooted = false

    var vault: VaultDocument = .empty()
    var applications: [SubmittedApplication] = []
    var sheetSettings: SheetSettings = SheetSettings()
    var browsers: [BrowserHostInfo] = []
    var sheetWebhookText: String = ""
    var statusMessage: String?
    var syncNotice: CloudNotice?
    var hasUndecodableFiles = false
    // Why the last sheet sync failed, when signing in again or a new sheet can fix it.
    var sheetFailure: GoogleSheetsOAuth.Failure?
    private var sheetSync: Task<Void, Never>?
    var selectedTab: MacTab = .vault

    init() {
        let store = VaultStore(directory: UnixSocketPaths.appSupportDirectory)
        self.store = store
        self.cloud = VaultCloudSync(store: store) { [weak self] in
            await self?.reloadFromDisk(autoSyncSheet: true)
        }
        self.dispatcher = BridgeDispatcher(store: store) { [weak self] change in
            // The browser is waiting for its reply, and this can include a Google Sheets request.
            Task { await self?.handleBridgeChange(change) }
        }
    }

    func boot() async {
        guard !hasBooted else { return await cloud.pushChanges() }
        hasBooted = true
        Task { await cloudStatus.watch() }
        await reloadFromDisk(autoSyncSheet: false)
        let wasEmpty = vault.totalItemCount == 0
        if let res = try? await store.importLegacy(from: LegacyPrefillMigrator.legacyDirectories()) {
            if res.ranFullMigration, wasEmpty, CNContactStore.authorizationStatus(for: .contacts) == .authorized {
                let current = await store.loadVault()
                if let (withContacts, _) = try? await ContactsImporter.fetchAndImport(into: current) {
                    // Not an edit: names from Contacts must not beat ones already in iCloud.
                    _ = try? await store.updateVault { $0 = $0.merged(with: withContacts) }
                }
            }
            await reloadFromDisk(autoSyncSheet: false)
            if !res.applicationIDs.isEmpty || res.vaultItems > 0 || res.importedSheet {
                statusMessage = "Migrated \(res.applicationIDs.count) applications and \(res.vaultItems) vault items from Prefill."
            }
        }
        _ = try? await store.normalizeStoredVault()
        browsers = HostInstaller.installAll()
        startRelays()
        await cloud.pushChanges()
        // Runs at once when online, then again each time the network comes back.
        Task {
            for await path in NWPathMonitor() where path.status == .satisfied { await syncSheetIfNeeded() }
        }
    }

    func reloadFromDisk(autoSyncSheet: Bool = false) async {
        vault = await store.loadVault()
        applications = await store.loadApplications()
        sheetSettings = await store.loadSheetSettings()
        hasUndecodableFiles = await store.hasUndecodableFiles()
        syncNotice = await cloud.notice
        if sheetWebhookText.isEmpty, let url = sheetSettings.webhookURL {
            sheetWebhookText = url.absoluteString
        }
        if autoSyncSheet {
            await syncSheetIfNeeded()
        }
    }

    private func handleBridgeChange(_ change: BridgeChange) async {
        await reloadFromDisk(autoSyncSheet: false)
        await cloud.pushChanges()
        if case .applicationRecorded = change { await syncSheetIfNeeded() }
    }

    private func startRelays() {
        guard chromeServer == nil else { return }
        let dispatcher = self.dispatcher!
        let handleData: @Sendable (Data) async -> Data = { reqData in
            guard let req = try? JSONDecoder().decode(BridgeRequest.self, from: reqData) else {
                return Data(#"{"type":"error","code":"bad_json","message":"Invalid request"}"#.utf8)
            }
            let res = await dispatcher.handle(req)
            return (try? JSONEncoder().encode(res)) ?? Data(#"{"type":"error","code":"encode","message":"Encode failed"}"#.utf8)
        }
        chromeServer = UnixSocketServer(
            socketPath: UnixSocketPaths.chromeSocketURL.path(percentEncoded: false),
            handler: handleData
        )
        safariServer = UnixSocketServer(
            socketPath: UnixSocketPaths.safariSocketURL.path(percentEncoded: false),
            handler: handleData
        )
        chromeServer?.start()
        safariServer?.start()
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
            statusMessage = "Couldn't save. \(error.localizedDescription)"
            return false
        }
        await cloud.pushChanges()
        return true
    }

    func importFromContacts() async {
        do {
            let previous = vault
            let (merged, summary) = try await ContactsImporter.fetchAndImport(into: previous)
            guard await saveVault(merged, previous: previous) else { return }
            statusMessage = "Imported \(summary.emails) emails, \(summary.phones) phones, \(summary.links) links, \(summary.facts) facts."
        } catch {
            statusMessage = "Import failed: \(error.localizedDescription)"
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
            statusMessage = "Added \(meta.fileName) and queued iCloud sync."
        } catch {
            statusMessage = "Could not save resume: \(error.localizedDescription)"
        }
    }

    func setDefaultResume(id: String) async {
        var copy = vault
        for i in copy.resumes.indices {
            copy.resumes[i].isDefault = (copy.resumes[i].id == id)
        }
        await saveVault(copy)
    }

    func deleteResume(id: String) async {
        do {
            try await store.deleteResume(id: id)
        } catch {
            statusMessage = "Couldn't delete the resume. \(error.localizedDescription)"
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

    func copyChromeExtensionPath() {
        let path = Bundle.main.bundleURL.appending(path: "Contents/Resources/ChromeExtension").path(percentEncoded: false)
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(path, forType: .string)
        statusMessage = "Copied ChromeExtension path to clipboard."
    }

    func revealChromeExtensionFolder() {
        let url = Bundle.main.bundleURL.appending(path: "Contents/Resources/ChromeExtension")
        NSWorkspace.shared.activateFileViewerSelecting([url])
    }

    // Always makes a new sheet, which then gets every application.
    func connectGoogleSheet() async {
        do {
            try await google.signIn()
            let data = try await google.send(GoogleSheetsOAuth.createRequest)
            let created = try GoogleSheetsOAuth.spreadsheet(from: data)
            try await setSheetDestination(spreadsheet: created, webhookURL: sheetSettings.webhookURL, turnOn: true)
            statusMessage = "Connected Google Sheet: Job Applications."
            await syncSheetIfNeeded()
        } catch {
            statusMessage = "Google Sheets sign-in failed: \(error.localizedDescription)"
        }
    }

    // Keeps the sheet that is already connected.
    func signInToGoogleAgain() async {
        do {
            try await google.signIn()
            sheetFailure = nil
            await syncSheetIfNeeded()
        } catch {
            statusMessage = "Google Sheets sign-in failed: \(error.localizedDescription)"
        }
    }

    func disconnectGoogleSheet() async {
        google.signOut()
        sheetWebhookText = ""
        do {
            try await setSheetDestination(spreadsheet: nil, webhookURL: nil)
            statusMessage = "Disconnected Google Sheets."
        } catch {
            statusMessage = "Couldn't save. \(error.localizedDescription)"
        }
    }

    // Saving an empty box stops using the link.
    func saveWebhookAndSync() async {
        let url = ApplicationSheet.validatedWebhookURL(sheetWebhookText)
        guard url != nil || (sheetWebhookText.allSatisfy(\.isWhitespace) && sheetSettings.webhookURL != nil) else {
            statusMessage = "Paste a valid script.google.com/macros/s/.../exec URL."
            return
        }
        do {
            try await setSheetDestination(spreadsheet: sheetSettings.spreadsheet, webhookURL: url, turnOn: url != nil)
        } catch {
            statusMessage = "Couldn't save. \(error.localizedDescription)"
            return
        }
        guard url != nil else {
            statusMessage = "Removed the link."
            return
        }
        await syncSheetIfNeeded()
    }

    private func setSheetDestination(
        spreadsheet: GoogleSheetsOAuth.Spreadsheet?, webhookURL: URL?, turnOn: Bool = false
    ) async throws {
        await stopSheetSync()
        sheetSettings.setDestination(spreadsheet: spreadsheet, webhookURL: webhookURL)
        if turnOn { sheetSettings.isEnabled = true }
        sheetFailure = nil
        let updated = sheetSettings
        try await store.saveSheetSettings(updated)
        // A reload that read the file before this save may have put the old settings back, and begun a sync with them.
        await stopSheetSync()
        sheetSettings = updated
    }

    func syncSheetIfNeeded() async {
        guard sheetSync == nil, sheetSettings.isEnabled else { return }
        let sync = Task {
            await sendWaitingRows()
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

    private func sendWaitingRows() async {
        do {
            let count = try await ApplicationSheet.sendWaiting {
                sheetSettings.waiting(applications)
            } send: {
                try await sendRows($0)
            } didSend: {
                sheetSettings.syncedIds.formUnion($0)
                sheetSettings.lastSyncedAt = ISO8601DateFormatter().string(from: Date())
                try await store.saveSheetSettings(sheetSettings)
            }
            sheetFailure = nil
            if count > 0 { statusMessage = "Synced \(count) application row(s) to Google Sheets." }
        } catch {
            guard !Task.isCancelled else { return }
            sheetFailure = error as? GoogleSheetsOAuth.Failure
            statusMessage = "Sheet sync failed: \(error.localizedDescription)"
        }
    }

    private func sendRows(_ rows: [SubmittedApplication]) async throws -> Set<String> {
        if let sheet = sheetSettings.spreadsheet, sheet.isValid {
            let listingData = try await google.send { GoogleSheetsOAuth.listingRequest(sheet.id, token: $0) }
            let listing = try GoogleSheetsOAuth.listing(from: listingData)
            let missing = rows.filter { !listing.ids.contains($0.id) }
            if !missing.isEmpty {
                _ = try await google.send { GoogleSheetsOAuth.appendRequest(missing, to: sheet.id, tab: listing.tab, token: $0) }
            }
            return Set(rows.map(\.id))
        }
        guard let url = sheetSettings.webhookURL else { return [] }
        return try await ApplicationSheet.send(rows, toScript: url)
    }

    func exportCSV() {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = "prefill-applications.csv"
        panel.allowedContentTypes = [.commaSeparatedText]
        if panel.runModal() == .OK, let url = panel.url {
            let csv = ApplicationSheet.exportCSV(applications)
            try? Data(csv.utf8).write(to: url, options: .atomic)
            statusMessage = "Exported \(applications.count) applications to CSV."
        }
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
            statusMessage = "Couldn't start over. \(error.localizedDescription)"
        }
        await reloadFromDisk()
        await cloud.pushChanges()
    }

    // A sync still running would write its settings file again after the delete, and an edit of what is still on
    // screen would save all of it again.
    private func forgetData() async {
        await stopSheetSync()
        sheetSettings = SheetSettings()
        sheetFailure = nil
        sheetWebhookText = ""
        vault = .empty()
        applications = []
    }

    func deleteAllData(inCloud: Bool = true) async {
        do {
            let store = store, google = google
            let cloudDeleted = try await cloud.deleteEverything(inCloud: inCloud) {
                await self.forgetData()
                await google.signOut()
                try await store.deleteAllLocalData(legacyDirectories: LegacyPrefillMigrator.legacyDirectories())
                // Again, for a sync or a reload that began before the files were gone.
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

final class AppDelegate: NSObject, NSApplicationDelegate {
    func applicationWillFinishLaunching(_ notification: Notification) {
        NSAppleEventManager.shared().setEventHandler(
            self,
            andSelector: #selector(handleGetURL(_:reply:)),
            forEventClass: AEEventClass(kInternetEventClass),
            andEventID: AEEventID(kAEGetURL)
        )
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        Task { @MainActor in
            await MacModel.shared.boot()
        }
    }

    @objc private func handleGetURL(_ event: NSAppleEventDescriptor, reply: NSAppleEventDescriptor) {
        guard let text = event.paramDescriptor(forKeyword: keyDirectObject)?.stringValue,
              let url = URL(string: text) else { return }
        Task { @MainActor in
            MacModel.shared.google.handle(url)
        }
    }
}

private enum PrefillMenuIcon {
    static func image() -> NSImage {
        let size = NSSize(width: 18, height: 18)
        let img = NSImage(size: size, flipped: true) { _ in
            NSColor.labelColor.setFill()
            // Left vertical stem
            let stem = NSBezierPath(roundedRect: NSRect(x: 3.0, y: 2.5, width: 3.6, height: 13.0), xRadius: 1.8, yRadius: 1.8)
            stem.fill()
            // Upper-right autofill pill with cutout dash
            let pill = NSBezierPath(roundedRect: NSRect(x: 7.8, y: 2.5, width: 7.4, height: 6.8), xRadius: 3.4, yRadius: 3.4)
            let dash = NSBezierPath(roundedRect: NSRect(x: 9.9, y: 5.1, width: 3.2, height: 1.6), xRadius: 0.8, yRadius: 0.8)
            pill.append(dash)
            pill.windingRule = .evenOdd
            pill.fill()
            return true
        }
        img.isTemplate = true
        return img
    }
}

@main
struct PrefillMacApp: App {
    @NSApplicationDelegateAdaptor private var delegate: AppDelegate
    @State private var model = MacModel.shared

    var body: some Scene {
        MenuBarExtra {
            MacMenuView(model: model)
                .frame(width: 376)
                .task { await model.boot() }
                .onOpenURL { url in model.google.handle(url) }
        } label: {
            Image(nsImage: PrefillMenuIcon.image())
        }
        .menuBarExtraStyle(.window)

        Window("Prefill", id: "vault") {
            MacVaultWindowView(model: model)
                .frame(minWidth: 820, minHeight: 560)
                .onOpenURL { url in model.google.handle(url) }
        }
    }
}

struct MacMenuView: View {
    @Bindable var model: MacModel
    @Environment(\.openWindow) private var openWindow

    private func openTab(_ tab: MacTab) {
        model.selectedTab = tab
        openWindow(id: "vault")
        NSApp.activate(ignoringOtherApps: true)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            // Header
            HStack(spacing: 10) {
                PrefillBrandMark(size: 30)
                VStack(alignment: .leading, spacing: 1) {
                    Text(model.vault.identity.fullName.isEmpty ? "Prefill" : model.vault.identity.fullName)
                        .font(PrefillType.display(17))
                        .foregroundStyle(PrefillPalette.ink)
                        .lineLimit(1)
                    Text(model.cloudStatus.isOn ? "LOCAL VAULT · ICLOUD SYNC" : "LOCAL VAULT")
                        .font(PrefillType.mono(9.5))
                        .tracking(0.5)
                        .foregroundStyle(PrefillPalette.pencil)
                }
                Spacer()
                PrefillPillBadge("\(model.vault.totalItemCount) saved", tone: .accent)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 14)
            .background(PrefillPalette.canvas)

            Divider().overlay(PrefillPalette.rule)

            VStack(alignment: .leading, spacing: 12) {
                if let msg = model.statusMessage {
                    HStack(spacing: 6) {
                        Image(systemName: "info.circle.fill")
                            .font(.system(size: 11))
                            .foregroundStyle(PrefillPalette.accentText)
                        Text(msg)
                            .font(PrefillType.mono(10.5))
                            .foregroundStyle(PrefillPalette.ink)
                            .lineLimit(2)
                    }
                    .padding(.horizontal, 10)
                    .padding(.vertical, 7)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(PrefillPalette.fillSoft)
                    .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                }

                SyncNoticeCard(
                    notice: model.syncNotice,
                    hasUndecodableFiles: model.hasUndecodableFiles,
                    syncThisDevice: { await model.syncThisDevice() },
                    deleteFromThisDevice: { await model.deleteAllData(inCloud: false) },
                    startOver: { await model.startOver() }
                )

                // 3-stat clickable summary strip
                HStack(spacing: 8) {
                    Button { openTab(.vault) } label: {
                        PrefillMetricTile(value: "\(model.vault.totalItemCount)", label: "Vault")
                    }.buttonStyle(.plain)

                    Button { openTab(.applications) } label: {
                        PrefillMetricTile(value: "\(model.applications.count)", label: "Applied", tone: .accent)
                    }.buttonStyle(.plain)

                    Button { openTab(.inbox) } label: {
                        PrefillMetricTile(
                            value: "\(model.vault.inbox.count)",
                            label: "Inbox",
                            tone: model.vault.inbox.isEmpty ? .neutral : .needsYou
                        )
                    }.buttonStyle(.plain)
                }

                // Primary + secondary actions
                HStack(spacing: 8) {
                    Button { openTab(.vault) } label: {
                        Label("Open Vault", systemImage: "rectangle.stack.fill")
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(PrefillPrimaryButtonStyle(compact: true))

                    Button {
                        Task { await model.importFromContacts() }
                    } label: {
                        Label("Contacts", systemImage: "person.crop.circle")
                    }
                    .buttonStyle(PrefillSecondaryButtonStyle(compact: true))

                    Button {
                        model.copyChromeExtensionPath()
                    } label: {
                        Image(systemName: "puzzlepiece.extension")
                    }
                    .buttonStyle(PrefillSecondaryButtonStyle(compact: true))
                    .help("Copy ChromeExtension folder path")
                }

                // Inline Inbox
                if !model.vault.inbox.isEmpty {
                    Divider().overlay(PrefillPalette.rule)
                    PrefillSectionTitle("Pending Inbox") {
                        PrefillPillBadge("\(model.vault.inbox.count)", tone: .needsYou)
                    }
                    VStack(spacing: 6) {
                        ForEach(model.vault.inbox.prefix(3)) { item in
                            HStack(spacing: 8) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(item.value)
                                        .font(PrefillType.body(13).weight(.medium))
                                        .foregroundStyle(PrefillPalette.ink)
                                        .lineLimit(1)
                                    Text("\(item.label) · \(item.sourceHost)")
                                        .font(PrefillType.mono(10))
                                        .foregroundStyle(PrefillPalette.pencil)
                                        .lineLimit(1)
                                }
                                Spacer()
                                Button("Save") { Task { await model.approveInboxItem(item) } }
                                    .buttonStyle(PrefillPrimaryButtonStyle(compact: true))
                                Button { Task { await model.dismissInboxItem(item) } } label: {
                                    Image(systemName: "xmark")
                                        .font(.system(size: 11, weight: .semibold))
                                        .foregroundStyle(PrefillPalette.pencil)
                                        .frame(width: 24, height: 24)
                                }
                                .buttonStyle(.plain)
                            }
                            .padding(.horizontal, 10)
                            .padding(.vertical, 8)
                            .background(PrefillPalette.surfaceSubtle)
                            .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
                        }
                    }
                }

                // Recent Applications
                Divider().overlay(PrefillPalette.rule)
                PrefillSectionTitle("Recent Applications") {
                    if let sheet = model.sheetSettings.spreadsheet {
                        Button {
                            NSWorkspace.shared.open(sheet.url)
                        } label: {
                            Label("Sheet", systemImage: "arrow.up.right.square")
                                .font(PrefillType.mono(10.5))
                                .foregroundStyle(PrefillPalette.accentText)
                        }
                        .buttonStyle(.plain)
                    }
                }

                if model.applications.isEmpty {
                    Text("Submissions from Safari, Chrome, and Arc appear here.")
                        .font(PrefillType.body(12.5))
                        .foregroundStyle(PrefillPalette.pencil)
                } else {
                    VStack(spacing: 6) {
                        ForEach(model.applications.prefix(4)) { app in
                            let (company, role) = ApplicationSheet.companyAndRole(app)
                            Button { openTab(.applications) } label: {
                                HStack(spacing: 10) {
                                    PrefillCompanyMonogram(company: company, size: 28)
                                    VStack(alignment: .leading, spacing: 1) {
                                        Text(company)
                                            .font(PrefillType.body(13).weight(.semibold))
                                            .foregroundStyle(PrefillPalette.ink)
                                            .lineLimit(1)
                                        Text(role)
                                            .font(PrefillType.body(11.5))
                                            .foregroundStyle(PrefillPalette.pencil)
                                            .lineLimit(1)
                                    }
                                    Spacer()
                                    Text(ApplicationSheet.day(of: app.submittedAt))
                                        .font(PrefillType.mono(10))
                                        .monospacedDigit()
                                        .foregroundStyle(PrefillPalette.pencil)
                                }
                                .padding(.vertical, 3)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }
            .padding(16)
            .background(PrefillPalette.surface)

            Divider().overlay(PrefillPalette.rule)

            // Footer
            HStack(spacing: 8) {
                let configured = model.browsers.filter(\.configured).map(\.name).joined(separator: ", ")
                Circle()
                    .fill(configured.isEmpty ? PrefillPalette.pencil : PrefillPalette.saved)
                    .frame(width: 7, height: 7)
                Text(configured.isEmpty ? "No Chromium browsers detected" : "Host ready: \(configured)")
                    .font(PrefillType.mono(10))
                    .foregroundStyle(PrefillPalette.pencil)
                    .lineLimit(1)
                Spacer()
                Button("Quit") { NSApplication.shared.terminate(nil) }
                    .buttonStyle(.plain)
                    .font(PrefillType.mono(11))
                    .foregroundStyle(PrefillPalette.pencil)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
            .background(PrefillPalette.canvas)
        }
    }
}
