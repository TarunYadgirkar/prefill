import Contacts
import SwiftUI
import UniformTypeIdentifiers
import VaultKit

@main
struct PrefillApp: App {
    @State private var model = AppModel()

    var body: some Scene {
        WindowGroup {
            RootTabView(model: model)
                .task { await model.load() }
        }
    }
}

struct RootTabView: View {
    @Bindable var model: AppModel

    var body: some View {
        TabView {
            InboxTabView(model: model)
                .tabItem { Label("Inbox", systemImage: "tray") }
            VaultTabView(model: model)
                .tabItem { Label("Vault", systemImage: "person.text.rectangle") }
            ApplicationsTabView(model: model)
                .tabItem { Label("Applied", systemImage: "doc.plaintext") }
            SettingsTabView(model: model)
                .tabItem { Label("Settings", systemImage: "gearshape") }
        }
        .tint(PrefillPalette.ink)
    }
}

struct InboxTabView: View {
    @Bindable var model: AppModel
    @State private var pickingContact = false

    var body: some View {
        NavigationStack {
            List {
                if let status = model.statusMessage {
                    Text(status)
                        .font(PrefillType.mono(12))
                        .foregroundStyle(PrefillPalette.pencil)
                        .listRowBackground(PrefillPalette.surface)
                }

                if model.vault.totalItemCount == 0 {
                    Section {
                        VStack(alignment: .leading, spacing: 10) {
                            Text("Import your info once")
                                .font(PrefillType.display(20))
                                .foregroundStyle(PrefillPalette.ink)
                            Text("Pick your Contact card to seed your typed Vault (any legacy Prefill card is imported automatically). Your Apple Contact card is never modified.")
                                .font(PrefillType.body(14))
                                .foregroundStyle(PrefillPalette.pencil)
                            Button("Pick My Contact Card") {
                                pickingContact = true
                            }
                            .font(PrefillType.body(15).weight(.semibold))
                            .padding(.horizontal, 16)
                            .padding(.vertical, 10)
                            .background(PrefillPalette.fill)
                            .foregroundStyle(PrefillPalette.onFill)
                            .clipShape(RoundedRectangle(cornerRadius: 9))
                        }
                        .padding(.vertical, 6)
                        .listRowBackground(PrefillPalette.surface)
                    }
                }

                Section("Pending review (\(model.vault.inbox.count))") {
                    if model.vault.inbox.isEmpty {
                        Text("New emails, links, and reusable answers captured from applications appear here for one-tap approval.")
                            .font(PrefillType.body(14))
                            .foregroundStyle(PrefillPalette.pencil)
                            .listRowBackground(PrefillPalette.surface)
                    } else {
                        ForEach(model.vault.inbox) { item in
                            VStack(alignment: .leading, spacing: 6) {
                                Text("\(item.label) · \(item.sourceHost)")
                                    .font(PrefillType.mono(11))
                                    .foregroundStyle(PrefillPalette.pencil)
                                Text(item.value)
                                    .font(PrefillType.body(15).weight(.medium))
                                    .foregroundStyle(PrefillPalette.ink)
                                HStack(spacing: 10) {
                                    Button("Save") {
                                        Task { await model.approveInboxItem(item) }
                                    }
                                    .padding(.horizontal, 12)
                                    .padding(.vertical, 6)
                                    .background(PrefillPalette.fill)
                                    .foregroundStyle(PrefillPalette.onFill)
                                    .clipShape(RoundedRectangle(cornerRadius: 7))

                                    Button("Dismiss") {
                                        Task { await model.dismissInboxItem(item) }
                                    }
                                    .foregroundStyle(PrefillPalette.pencil)
                                }
                                .font(PrefillType.body(13).weight(.semibold))
                            }
                            .padding(.vertical, 4)
                            .listRowBackground(PrefillPalette.surface)
                        }
                    }
                }
            }
            .listStyle(.grouped)
            .scrollContentBackground(.hidden)
            .background(PrefillPalette.canvas)
            .navigationTitle("Inbox")
            .sheet(isPresented: $pickingContact) {
                ContactPickerView { contact in
                    Task { await model.importFromContacts(pickedContact: contact) }
                }
            }
        }
    }
}

struct VaultTabView: View {
    @Bindable var model: AppModel
    @State private var pickingResume = false
    @State private var newEmail = ""
    @State private var newLinkURL = ""
    @State private var newLinkKind: LinkKind = .linkedin
    @State private var newFactLabel = ""
    @State private var newFactValue = ""

    var body: some View {
        NavigationStack {
            List {
                Section("Identity") {
                    TextField("First name", text: Binding(
                        get: { model.vault.identity.givenName },
                        set: { var v = model.vault; v.identity.givenName = $0; Task { await model.saveVault(v) } }
                    ))
                    TextField("Last name", text: Binding(
                        get: { model.vault.identity.familyName },
                        set: { var v = model.vault; v.identity.familyName = $0; Task { await model.saveVault(v) } }
                    ))
                    ForEach(model.vault.identity.emails) { email in
                        LabeledContent(email.role.rawValue.capitalized, value: email.value)
                    }
                    HStack {
                        TextField("Add email", text: $newEmail)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                        Button("Add") {
                            guard !newEmail.trimmingCharacters(in: .whitespaces).isEmpty else { return }
                            var v = model.vault
                            v.identity.emails.append(EmailEntry(value: newEmail.trimmingCharacters(in: .whitespaces), role: .personal))
                            newEmail = ""
                            Task { await model.saveVault(v) }
                        }
                    }
                    ForEach(model.vault.identity.phones) { phone in
                        LabeledContent(phone.role.rawValue.capitalized, value: phone.value)
                    }
                }
                .listRowBackground(PrefillPalette.surface)

                Section("Work Authorization (US)") {
                    let wa = model.vault.workAuth["US"] ?? WorkAuthEntry()
                    Toggle("Authorized to work in US", isOn: Binding(
                        get: { wa.authorized },
                        set: { var v = model.vault; var w = wa; w.authorized = $0; v.workAuth["US"] = w; Task { await model.saveVault(v) } }
                    ))
                    Toggle("Requires sponsorship now", isOn: Binding(
                        get: { wa.requiresSponsorshipNow },
                        set: { var v = model.vault; var w = wa; w.requiresSponsorshipNow = $0; v.workAuth["US"] = w; Task { await model.saveVault(v) } }
                    ))
                    Toggle("Requires sponsorship in future", isOn: Binding(
                        get: { wa.requiresSponsorshipFuture },
                        set: { var v = model.vault; var w = wa; w.requiresSponsorshipFuture = $0; v.workAuth["US"] = w; Task { await model.saveVault(v) } }
                    ))
                }
                .listRowBackground(PrefillPalette.surface)

                Section("Links") {
                    ForEach(model.vault.links) { link in
                        LabeledContent(link.kind.rawValue.capitalized, value: link.url)
                    }
                    HStack {
                        Picker("", selection: $newLinkKind) {
                            ForEach(LinkKind.allCases, id: \.self) { Text($0.rawValue.capitalized).tag($0) }
                        }
                        .labelsHidden()
                        TextField("https://...", text: $newLinkURL)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                        Button("Add") {
                            guard !newLinkURL.trimmingCharacters(in: .whitespaces).isEmpty else { return }
                            var v = model.vault
                            v.links.append(LinkEntry(kind: newLinkKind, url: newLinkURL.trimmingCharacters(in: .whitespaces)))
                            newLinkURL = ""
                            Task { await model.saveVault(v) }
                        }
                    }
                }
                .listRowBackground(PrefillPalette.surface)

                Section("Education") {
                    if model.vault.education.isEmpty {
                        Text("Import from Contacts or add on Mac")
                            .foregroundStyle(PrefillPalette.pencil)
                    } else {
                        ForEach(model.vault.education) { edu in
                            VStack(alignment: .leading, spacing: 2) {
                                Text(edu.school).font(PrefillType.body(15).weight(.medium))
                                Text("\(edu.degreeName) · \(edu.major)")
                                    .font(PrefillType.mono(12))
                                    .foregroundStyle(PrefillPalette.pencil)
                            }
                        }
                    }
                }
                .listRowBackground(PrefillPalette.surface)

                Section("Resumes (PDF)") {
                    ForEach(model.vault.resumes) { res in
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(res.fileName).font(PrefillType.body(14).weight(.medium))
                                Text(res.label).font(PrefillType.mono(11)).foregroundStyle(PrefillPalette.pencil)
                            }
                            Spacer()
                            if res.isDefault {
                                Text("DEFAULT")
                                    .font(PrefillType.mono(10))
                                    .padding(.horizontal, 6)
                                    .padding(.vertical, 3)
                                    .background(PrefillPalette.fill)
                                    .foregroundStyle(PrefillPalette.onFill)
                                    .clipShape(Capsule())
                            } else {
                                Button("Default") { Task { await model.setDefaultResume(id: res.id) } }
                                    .font(PrefillType.mono(11))
                            }
                        }
                        .swipeActions {
                            Button("Delete", role: .destructive) {
                                Task { await model.deleteResume(id: res.id) }
                            }
                        }
                    }
                    Button("Add Resume PDF") { pickingResume = true }
                        .foregroundStyle(PrefillPalette.ink)
                }
                .listRowBackground(PrefillPalette.surface)

                Section("Reusable Facts") {
                    ForEach(model.vault.facts) { fact in
                        LabeledContent(fact.label, value: fact.value)
                    }
                    HStack {
                        TextField("Label", text: $newFactLabel)
                        TextField("Value", text: $newFactValue)
                        Button("Add") {
                            guard !newFactLabel.isEmpty, !newFactValue.isEmpty else { return }
                            var copy = model.vault
                            copy.facts.append(FactEntry(label: newFactLabel, value: newFactValue))
                            newFactLabel = ""
                            newFactValue = ""
                            Task { await model.saveVault(copy) }
                        }
                        .font(PrefillType.body(13).weight(.semibold))
                    }
                }
                .listRowBackground(PrefillPalette.surface)
            }
            .listStyle(.grouped)
            .scrollContentBackground(.hidden)
            .background(PrefillPalette.canvas)
            .navigationTitle("Vault")
            .fileImporter(isPresented: $pickingResume, allowedContentTypes: [.pdf]) { result in
                if case .success(let url) = result {
                    Task { await model.addResume(from: url) }
                }
            }
        }
    }
}

struct ApplicationsTabView: View {
    @Bindable var model: AppModel

    var body: some View {
        NavigationStack {
            List {
                if model.applications.isEmpty {
                    Text("Submitted applications captured by Safari and Chrome sync here over iCloud.")
                        .font(PrefillType.body(14))
                        .foregroundStyle(PrefillPalette.pencil)
                        .listRowBackground(PrefillPalette.surface)
                } else {
                    ForEach(model.applications) { app in
                        let (company, role) = ApplicationSheet.companyAndRole(app)
                        NavigationLink {
                            List(Array(app.answers.enumerated()), id: \.offset) { _, ans in
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(ans.question).font(PrefillType.mono(11)).foregroundStyle(PrefillPalette.pencil)
                                    Text(ans.answer).font(PrefillType.body(14))
                                }
                                .listRowBackground(PrefillPalette.surface)
                            }
                            .listStyle(.grouped)
                            .scrollContentBackground(.hidden)
                            .background(PrefillPalette.canvas)
                            .navigationTitle(company)
                        } label: {
                            VStack(alignment: .leading, spacing: 3) {
                                Text(company).font(PrefillType.body(15).weight(.semibold))
                                Text(role).font(PrefillType.body(14)).foregroundStyle(PrefillPalette.pencil)
                                Text("\(String(app.submittedAt.prefix(10))) · \(app.answers.count) answers")
                                    .font(PrefillType.mono(11))
                                    .foregroundStyle(PrefillPalette.pencil)
                            }
                        }
                        .listRowBackground(PrefillPalette.surface)
                    }
                }
            }
            .listStyle(.grouped)
            .scrollContentBackground(.hidden)
            .background(PrefillPalette.canvas)
            .navigationTitle("Applied (\(model.applications.count))")
            .toolbar {
                if !model.applications.isEmpty {
                    ShareLink(item: ApplicationSheet.exportCSV(model.applications)) {
                        Image(systemName: "square.and.arrow.up")
                    }
                }
            }
        }
    }
}

struct SettingsTabView: View {
    @Bindable var model: AppModel
    @State private var confirmDelete = false
    @State private var pickingContact = false

    var body: some View {
        NavigationStack {
            List {
                Section("Policies") {
                    Picker("Self-identification", selection: Binding(
                        get: { model.vault.policies.demographics },
                        set: { var v = model.vault; v.policies.demographics = $0; Task { await model.saveVault(v) } }
                    )) {
                        Text("Decline").tag("decline")
                        Text("Use saved").tag("use_saved")
                        Text("Leave empty").tag("leave")
                    }
                }
                .listRowBackground(PrefillPalette.surface)

                Section("Google Sheets") {
                    TextField("Apps Script /exec URL", text: $model.sheetWebhookText)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    Button("Sync Applications to Sheet (\(model.sheetSettings.syncedIds.count)/\(model.applications.count))") {
                        Task { await model.syncSheet() }
                    }
                }
                .listRowBackground(PrefillPalette.surface)

                Section("Data") {
                    Button("Import from Contacts (read-only)") {
                        pickingContact = true
                    }
                    Button("Delete All Prefill Data", role: .destructive) {
                        confirmDelete = true
                    }
                }
                .listRowBackground(PrefillPalette.surface)
            }
            .listStyle(.grouped)
            .scrollContentBackground(.hidden)
            .background(PrefillPalette.canvas)
            .navigationTitle("Settings")
            .sheet(isPresented: $pickingContact) {
                ContactPickerView { contact in
                    Task { await model.importFromContacts(pickedContact: contact) }
                }
            }
            .confirmationDialog("Delete all local and iCloud Prefill data?", isPresented: $confirmDelete) {
                Button("Delete Everything", role: .destructive) {
                    Task { await model.deleteAllData() }
                }
            }
        }
    }
}
