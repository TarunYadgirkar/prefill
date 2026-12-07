import AppKit
import SwiftUI
import UniformTypeIdentifiers
import VaultKit

enum MacTab: String, CaseIterable, Identifiable {
    case vault = "Vault"
    case inbox = "Inbox"
    case applications = "Applications"
    case setup = "Setup"

    var id: String { rawValue }
    var icon: String {
        switch self {
        case .vault: "person.text.rectangle"
        case .inbox: "tray"
        case .applications: "doc.plaintext"
        case .setup: "checklist"
        }
    }
}

struct MacVaultWindowView: View {
    @Bindable var model: MacModel
    @State private var tab: MacTab = .vault
    @State private var pickingResume = false
    @State private var confirmDelete = false

    @State private var newEmail = ""
    @State private var newEmailRole: EmailRole = .personal
    @State private var newPhone = ""
    @State private var newLinkKind: LinkKind = .linkedin
    @State private var newLinkURL = ""
    @State private var newFactLabel = ""
    @State private var newFactValue = ""

    var body: some View {
        NavigationSplitView {
            List(MacTab.allCases, selection: $tab) { item in
                Label(item.rawValue, systemImage: item.icon)
                    .tag(item)
            }
            .navigationSplitViewColumnWidth(min: 165, ideal: 185)
        } detail: {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    if let msg = model.statusMessage {
                        Text(msg)
                            .font(PrefillType.mono(11))
                            .foregroundStyle(PrefillPalette.pencil)
                    }
                    switch tab {
                    case .vault: vaultEditor
                    case .inbox: inboxSection
                    case .applications: applicationsSection
                    case .setup: setupSection
                    }
                }
                .padding(22)
            }
            .background(PrefillPalette.canvas)
        }
        .fileImporter(isPresented: $pickingResume, allowedContentTypes: [.pdf]) { result in
            if case .success(let url) = result {
                Task { await model.addResume(from: url) }
            }
        }
        .confirmationDialog("Delete all local and iCloud Prefill data?", isPresented: $confirmDelete) {
            Button("Delete Everything", role: .destructive) {
                Task { await model.deleteAllData() }
            }
        }
    }

    @ViewBuilder
    private var vaultEditor: some View {
        Text("Vault").font(PrefillType.display(24)).foregroundStyle(PrefillPalette.ink)

        // Identity
        GroupBox("Identity") {
            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    TextField("First name", text: Binding(
                        get: { model.vault.identity.givenName },
                        set: { var v = model.vault; v.identity.givenName = $0; Task { await model.saveVault(v) } }
                    ))
                    TextField("Last name", text: Binding(
                        get: { model.vault.identity.familyName },
                        set: { var v = model.vault; v.identity.familyName = $0; Task { await model.saveVault(v) } }
                    ))
                    TextField("Preferred name", text: Binding(
                        get: { model.vault.identity.preferredName ?? "" },
                        set: { var v = model.vault; v.identity.preferredName = $0.isEmpty ? nil : $0; Task { await model.saveVault(v) } }
                    ))
                }
                .textFieldStyle(.roundedBorder)

                ForEach(model.vault.identity.emails) { email in
                    HStack {
                        Text(email.value).font(PrefillType.body(13))
                        Text(email.role.rawValue.uppercased()).font(PrefillType.mono(10)).foregroundStyle(PrefillPalette.pencil)
                        Spacer()
                        Button("Remove") {
                            var v = model.vault
                            v.identity.emails.removeAll { $0.id == email.id }
                            Task { await model.saveVault(v) }
                        }.buttonStyle(.plain).foregroundStyle(PrefillPalette.danger).font(PrefillType.mono(11))
                    }
                }
                HStack {
                    TextField("Add email", text: $newEmail).textFieldStyle(.roundedBorder)
                    Picker("", selection: $newEmailRole) {
                        ForEach(EmailRole.allCases, id: \.self) { Text($0.rawValue.capitalized).tag($0) }
                    }.frame(width: 100)
                    Button("Add") {
                        guard !newEmail.trimmingCharacters(in: .whitespaces).isEmpty else { return }
                        var v = model.vault
                        v.identity.emails.append(EmailEntry(value: newEmail.trimmingCharacters(in: .whitespaces), role: newEmailRole))
                        newEmail = ""
                        Task { await model.saveVault(v) }
                    }
                }

                ForEach(model.vault.identity.phones) { phone in
                    HStack {
                        Text(phone.value).font(PrefillType.body(13))
                        Spacer()
                        Button("Remove") {
                            var v = model.vault
                            v.identity.phones.removeAll { $0.id == phone.id }
                            Task { await model.saveVault(v) }
                        }.buttonStyle(.plain).foregroundStyle(PrefillPalette.danger).font(PrefillType.mono(11))
                    }
                }
                HStack {
                    TextField("Add phone (+1 ...)", text: $newPhone).textFieldStyle(.roundedBorder)
                    Button("Add") {
                        guard !newPhone.trimmingCharacters(in: .whitespaces).isEmpty else { return }
                        var v = model.vault
                        v.identity.phones.append(PhoneEntry(value: newPhone.trimmingCharacters(in: .whitespaces), role: .mobile))
                        newPhone = ""
                        Task { await model.saveVault(v) }
                    }
                }
            }.padding(8)
        }

        // Resumes
        GroupBox("Resumes (PDF)") {
            VStack(alignment: .leading, spacing: 8) {
                ForEach(model.vault.resumes) { res in
                    HStack {
                        VStack(alignment: .leading) {
                            Text(res.fileName).font(PrefillType.body(13).weight(.medium))
                            Text("\(res.label) · \(res.sizeBytes / 1024) KB").font(PrefillType.mono(10)).foregroundStyle(PrefillPalette.pencil)
                        }
                        Spacer()
                        if res.isDefault {
                            Text("DEFAULT")
                                .font(PrefillType.mono(10))
                                .padding(.horizontal, 6).padding(.vertical, 2)
                                .background(PrefillPalette.fill).foregroundStyle(PrefillPalette.onFill)
                                .clipShape(Capsule())
                        } else {
                            Button("Set Default") { Task { await model.setDefaultResume(id: res.id) } }
                                .controlSize(.small)
                        }
                        Button("Delete") { Task { await model.deleteResume(id: res.id) } }
                            .buttonStyle(.plain).foregroundStyle(PrefillPalette.danger).font(PrefillType.mono(11))
                    }
                }
                Button("Add Resume PDF") { pickingResume = true }
                    .buttonStyle(.borderedProminent)
                    .tint(PrefillPalette.fill)
                    .foregroundStyle(PrefillPalette.onFill)
            }.padding(8)
        }

        // Links
        GroupBox("Links") {
            VStack(alignment: .leading, spacing: 8) {
                ForEach(model.vault.links) { link in
                    HStack {
                        Text(link.kind.rawValue.uppercased()).font(PrefillType.mono(10)).foregroundStyle(PrefillPalette.pencil).frame(width: 72, alignment: .leading)
                        Text(link.url).font(PrefillType.body(13)).lineLimit(1)
                        Spacer()
                        Button("Remove") {
                            var v = model.vault
                            v.links.removeAll { $0.id == link.id }
                            Task { await model.saveVault(v) }
                        }.buttonStyle(.plain).foregroundStyle(PrefillPalette.danger).font(PrefillType.mono(11))
                    }
                }
                HStack {
                    Picker("", selection: $newLinkKind) {
                        ForEach(LinkKind.allCases, id: \.self) { Text($0.rawValue.capitalized).tag($0) }
                    }.frame(width: 110)
                    TextField("https://...", text: $newLinkURL).textFieldStyle(.roundedBorder)
                    Button("Add") {
                        guard !newLinkURL.trimmingCharacters(in: .whitespaces).isEmpty else { return }
                        var v = model.vault
                        v.links.append(LinkEntry(kind: newLinkKind, url: newLinkURL.trimmingCharacters(in: .whitespaces)))
                        newLinkURL = ""
                        Task { await model.saveVault(v) }
                    }
                }
            }.padding(8)
        }

        // Work Auth
        GroupBox("Work Authorization (US)") {
            let wa = model.vault.workAuth["US"] ?? WorkAuthEntry()
            VStack(alignment: .leading, spacing: 8) {
                Toggle("Authorized to work in the United States", isOn: Binding(
                    get: { wa.authorized },
                    set: { var v = model.vault; var w = wa; w.authorized = $0; v.workAuth["US"] = w; Task { await model.saveVault(v) } }
                ))
                Toggle("Requires visa sponsorship now", isOn: Binding(
                    get: { wa.requiresSponsorshipNow },
                    set: { var v = model.vault; var w = wa; w.requiresSponsorshipNow = $0; v.workAuth["US"] = w; Task { await model.saveVault(v) } }
                ))
                Toggle("Requires visa sponsorship in the future", isOn: Binding(
                    get: { wa.requiresSponsorshipFuture },
                    set: { var v = model.vault; var w = wa; w.requiresSponsorshipFuture = $0; v.workAuth["US"] = w; Task { await model.saveVault(v) } }
                ))
            }.padding(8)
        }

        // Reusable Facts
        GroupBox("Reusable Facts") {
            VStack(alignment: .leading, spacing: 8) {
                ForEach(model.vault.facts) { fact in
                    HStack {
                        Text(fact.label).font(PrefillType.mono(11)).foregroundStyle(PrefillPalette.pencil).frame(width: 150, alignment: .leading)
                        Text(fact.value).font(PrefillType.body(13))
                        Spacer()
                        Button("Remove") {
                            var v = model.vault
                            v.facts.removeAll { $0.id == fact.id }
                            Task { await model.saveVault(v) }
                        }.buttonStyle(.plain).foregroundStyle(PrefillPalette.danger).font(PrefillType.mono(11))
                    }
                }
                HStack {
                    TextField("Label (e.g. Notice period)", text: $newFactLabel).textFieldStyle(.roundedBorder)
                    TextField("Value", text: $newFactValue).textFieldStyle(.roundedBorder)
                    Button("Add") {
                        guard !newFactLabel.isEmpty, !newFactValue.isEmpty else { return }
                        var v = model.vault
                        v.facts.append(FactEntry(label: newFactLabel, value: newFactValue))
                        newFactLabel = ""
                        newFactValue = ""
                        Task { await model.saveVault(v) }
                    }
                }
            }.padding(8)
        }
    }

    @ViewBuilder
    private var inboxSection: some View {
        Text("Inbox (\(model.vault.inbox.count))").font(PrefillType.display(24))
        if model.vault.inbox.isEmpty {
            Text("Newly typed emails, phones, links, and answers from applications appear here.")
                .foregroundStyle(PrefillPalette.pencil)
        } else {
            ForEach(model.vault.inbox) { item in
                HStack {
                    VStack(alignment: .leading) {
                        Text(item.value).font(PrefillType.body(14).weight(.medium))
                        Text("\(item.label) · \(item.sourceHost)").font(PrefillType.mono(11)).foregroundStyle(PrefillPalette.pencil)
                    }
                    Spacer()
                    Button("Save") { Task { await model.approveInboxItem(item) } }
                        .buttonStyle(.borderedProminent).tint(PrefillPalette.fill).foregroundStyle(PrefillPalette.onFill)
                    Button("Dismiss") { Task { await model.dismissInboxItem(item) } }
                }
                .padding(10)
                .background(PrefillPalette.surface)
                .clipShape(RoundedRectangle(cornerRadius: 8))
            }
        }
    }

    @ViewBuilder
    private var applicationsSection: some View {
        HStack {
            Text("Applications (\(model.applications.count))").font(PrefillType.display(24))
            Spacer()
            Button("Export CSV") { model.exportCSV() }
        }

        GroupBox("Google Sheets Sync") {
            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    if let sheet = model.sheetSettings.spreadsheet {
                        Button("Open Job Applications Sheet") { NSWorkspace.shared.open(sheet.url) }
                            .buttonStyle(.borderedProminent).tint(PrefillPalette.fill).foregroundStyle(PrefillPalette.onFill)
                        Button("Sync Now") { Task { await model.syncSheetIfNeeded() } }
                        Button("Disconnect") { Task { await model.disconnectGoogleSheet() } }
                    } else {
                        Button("Connect Google Sheets (OAuth)") {
                            Task { await model.connectGoogleSheet() }
                        }
                        .buttonStyle(.borderedProminent).tint(PrefillPalette.fill).foregroundStyle(PrefillPalette.onFill)
                    }
                }
                HStack {
                    TextField("Or paste Apps Script /exec URL", text: $model.sheetWebhookText).textFieldStyle(.roundedBorder)
                    Button("Save & Sync") { Task { await model.saveWebhookAndSync() } }
                }
                Text("Synced rows: \(model.sheetSettings.syncedIds.count) / \(model.applications.count)")
                    .font(PrefillType.mono(11)).foregroundStyle(PrefillPalette.pencil)
            }.padding(8)
        }

        ForEach(model.applications) { app in
            let (company, role) = ApplicationSheet.companyAndRole(app)
            GroupBox("\(company) · \(role)") {
                VStack(alignment: .leading, spacing: 4) {
                    Text("\(String(app.submittedAt.prefix(10))) · \(app.host) · \(app.answers.count) answers")
                        .font(PrefillType.mono(11)).foregroundStyle(PrefillPalette.pencil)
                    ForEach(Array(app.answers.prefix(6).enumerated()), id: \.offset) { _, ans in
                        HStack(alignment: .top) {
                            Text(ans.question).font(PrefillType.mono(10)).foregroundStyle(PrefillPalette.pencil).frame(width: 180, alignment: .leading)
                            Text(ans.answer).font(PrefillType.body(12)).lineLimit(2)
                        }
                    }
                }.padding(6)
            }
        }
    }

    @ViewBuilder
    private var setupSection: some View {
        Text("Setup & Data").font(PrefillType.display(24))
        GroupBox("Checklist") {
            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    Image(systemName: model.vault.totalItemCount > 0 ? "checkmark.circle.fill" : "circle")
                        .foregroundStyle(model.vault.totalItemCount > 0 ? PrefillPalette.saved : PrefillPalette.pencil)
                    Text("Import Contacts (read-only; never modifies your Apple Card)")
                    Spacer()
                    Button("Import Contacts") { Task { await model.importFromContacts() } }
                }
                HStack {
                    let configured = model.browsers.filter(\.configured).map(\.name).joined(separator: ", ")
                    Image(systemName: configured.isEmpty ? "circle" : "checkmark.circle.fill")
                        .foregroundStyle(configured.isEmpty ? PrefillPalette.pencil : PrefillPalette.saved)
                    Text(configured.isEmpty ? "Chrome / Arc native host" : "Native host ready: \(configured)")
                    Spacer()
                    Button("Copy Chrome Folder") { model.copyChromeExtensionPath() }
                }
            }.padding(8)
        }

        GroupBox("Danger Zone") {
            HStack {
                Text("Deletes your local Vault, Resumes, Applications, and CloudKit zones.")
                    .font(PrefillType.body(13)).foregroundStyle(PrefillPalette.pencil)
                Spacer()
                Button("Delete All Data", role: .destructive) { confirmDelete = true }
            }.padding(8)
        }
    }
}
