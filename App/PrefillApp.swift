// These rules predate linting this path; split the file or function when next touched.
// swiftlint:disable file_length line_length
import Contacts
import SwiftUI
import UniformTypeIdentifiers
import VaultKit

@main
struct PrefillApp: App {
    @State private var model = AppModel()
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            RootTabView(model: model)
                .task { await model.load() }
                .task { await model.cloudStatus.watch() }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active {
                Task { await model.catchUpWithExtensions() }
                Task { await model.cloudStatus.refresh() }
            }
        }
    }
}

struct RootTabView: View {
    @Bindable var model: AppModel

    var body: some View {
        TabView {
            InboxTabView(model: model)
                .tabItem { Label("Inbox", systemImage: "tray") }
                .badge(model.vault.inbox.count)
            VaultTabView(model: model)
                .tabItem { Label("My info", systemImage: "person.text.rectangle") }
            ApplicationsTabView(model: model)
                .tabItem { Label("Applications", systemImage: "doc.plaintext") }
            SettingsTabView(model: model)
                .tabItem { Label("Settings", systemImage: "gearshape") }
        }
        .tint(PrefillPalette.fill)
        .alert(
            model.errorMessage ?? "",
            isPresented: Binding(get: { model.errorMessage != nil }, set: { if !$0 { model.errorMessage = nil } })
        ) {}
    }
}

struct InboxTabView: View {
    @Bindable var model: AppModel
    @State private var pickingContact = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    HStack(spacing: 10) {
                        PrefillMetricTile(value: "\(model.vault.totalItemCount)", label: "Saved", tone: .accent)
                        PrefillMetricTile(value: "\(model.applications.count)", label: "Applications")
                        PrefillMetricTile(
                            value: "\(model.vault.inbox.count)",
                            label: "To review",
                            tone: model.vault.inbox.isEmpty ? .neutral : .needsYou
                        )
                    }

                    SyncNoticeCard(
                        notice: model.syncNotice,
                        hasUndecodableFiles: model.hasUndecodableFiles,
                        syncThisDevice: { await model.syncThisDevice() },
                        deleteFromThisDevice: { await model.deleteAllData(inCloud: false) },
                        startOver: { await model.startOver() }
                    )

                    if let status = model.statusMessage {
                        HStack(spacing: 8) {
                            Image(systemName: "info.circle.fill")
                                .foregroundStyle(PrefillPalette.accentText)
                            Text(status)
                                .font(PrefillType.caption(11.5))
                                .foregroundStyle(PrefillPalette.ink)
                        }
                        .padding(12)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(PrefillPalette.fillSoft)
                        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    }

                    if model.vault.totalItemCount == 0, !model.hasUndecodableFiles {
                        PrefillCard {
                            HStack(spacing: 10) {
                                PrefillBrandMark(size: 32)
                                Text("Add your info")
                                    .font(PrefillType.display(20))
                                    .foregroundStyle(PrefillPalette.ink)
                            }
                            Text("Start with your contact card. Prefill copies your details and never changes your contacts.")
                                .font(PrefillType.body(14))
                                .foregroundStyle(PrefillPalette.pencil)
                            Button("Choose my contact card") {
                                pickingContact = true
                            }
                            .buttonStyle(PrefillPrimaryButtonStyle())
                        }
                    }

                    PrefillSectionTitle("To review")

                    if model.vault.inbox.isEmpty {
                        PrefillCard {
                            Text("Nothing new to save. New emails, phone numbers and links you type in applications show up here.")
                                .font(PrefillType.body(14))
                                .foregroundStyle(PrefillPalette.pencil)
                        }
                    } else {
                        ForEach(model.vault.inbox) { item in
                            PrefillCard(padding: 14) {
                                HStack(spacing: 6) {
                                    Text("\(item.label) · \(item.sourceHost)")
                                        .font(PrefillType.caption(11))
                                        .foregroundStyle(PrefillPalette.pencil)
                                }
                                Text(item.value)
                                    .font(PrefillType.body(15).weight(.medium))
                                    .foregroundStyle(PrefillPalette.ink)
                                HStack(spacing: 10) {
                                    Button("Save") {
                                        Task { await model.approveInboxItem(item) }
                                    }
                                    .buttonStyle(PrefillPrimaryButtonStyle(compact: true))

                                    Button("Dismiss") {
                                        Task { await model.dismissInboxItem(item) }
                                    }
                                    .buttonStyle(PrefillSecondaryButtonStyle(compact: true))
                                }
                            }
                        }
                    }
                }
                .padding(16)
            }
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
    @State private var newPhone = ""
    @State private var newFactLabel = ""
    @State private var newFactValue = ""

    var body: some View {
        NavigationStack {
            List {
                Section {
                    HStack(spacing: 12) {
                        PrefillBrandMark(size: 38)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(model.vault.identity.fullName.isEmpty ? "Your info" : model.vault.identity.fullName)
                                .font(PrefillType.display(18))
                                .foregroundStyle(PrefillPalette.ink)
                            Text("\(model.vault.totalItemCount) saved")
                                .font(PrefillType.caption(11))
                                .foregroundStyle(PrefillPalette.pencil)
                        }
                        Spacer()
                        Text(model.cloudStatus.label)
                            .font(PrefillType.caption(11))
                            .foregroundStyle(model.cloudStatus.tone.foreground)
                    }
                    .padding(.vertical, 4)
                }
                .listRowBackground(PrefillPalette.surface)

                Section("Name and contact") {
                    NameField(title: "First name", saved: model.vault.identity.givenName) {
                        var v = model.vault; v.identity.givenName = $0; Task { await model.saveVault(v) }
                    }
                    NameField(title: "Last name", saved: model.vault.identity.familyName) {
                        var v = model.vault; v.identity.familyName = $0; Task { await model.saveVault(v) }
                    }
                    ForEach(model.vault.identity.emails) { email in
                        HStack {
                            Text(email.role.rawValue.capitalized)
                                .font(PrefillType.caption(12))
                                .foregroundStyle(PrefillPalette.pencil)
                            Text(email.value).font(PrefillType.body(14)).foregroundStyle(PrefillPalette.ink)
                        }
                        .swipeActions {
                            Button("Delete", role: .destructive) {
                                var v = model.vault
                                v.identity.emails.removeAll { $0.id == email.id }
                                Task { await model.saveVault(v) }
                            }
                            .tint(.red)
                        }
                    }
                    HStack {
                        TextField("Add email", text: $newEmail)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                        Button("Add") {
                            let clean = newEmail.trimmingCharacters(in: .whitespaces)
                            guard !clean.isEmpty else { return }
                            var v = model.vault
                            v.addEmail(clean, role: .personal)
                            newEmail = ""
                            Task { await model.saveVault(v) }
                        }
                        .buttonStyle(.borderless)
                        .foregroundStyle(PrefillPalette.accentText)
                        .font(PrefillType.body(14).weight(.semibold))
                    }
                    ForEach(model.vault.identity.phones) { phone in
                        LabeledContent(phone.role.rawValue.capitalized, value: phone.value)
                            .swipeActions {
                                Button("Delete", role: .destructive) {
                                    var v = model.vault
                                    v.identity.phones.removeAll { $0.id == phone.id }
                                    Task { await model.saveVault(v) }
                                }
                                .tint(.red)
                            }
                    }
                    HStack {
                        TextField("Add phone", text: $newPhone)
                            .keyboardType(.phonePad)
                        Button("Add") {
                            let clean = newPhone.trimmingCharacters(in: .whitespaces)
                            guard !clean.isEmpty else { return }
                            var v = model.vault
                            v.identity.phones.append(PhoneEntry(value: clean))
                            newPhone = ""
                            Task { await model.saveVault(v) }
                        }
                        .buttonStyle(.borderless)
                        .foregroundStyle(PrefillPalette.accentText)
                        .font(PrefillType.body(14).weight(.semibold))
                    }
                }
                .listRowBackground(PrefillPalette.surface)

                AddressesSection(model: model)

                Section("Work authorization (US)") {
                    let wa = model.vault.workAuth["US"] ?? WorkAuthEntry()
                    Toggle("Authorized to work in the US", isOn: Binding(
                        get: { wa.authorized },
                        set: { var v = model.vault; var w = wa; w.authorized = $0; v.workAuth["US"] = w; Task { await model.saveVault(v) } }
                    ))
                    Toggle("Need visa sponsorship now", isOn: Binding(
                        get: { wa.requiresSponsorshipNow },
                        set: { var v = model.vault; var w = wa; w.requiresSponsorshipNow = $0; v.workAuth["US"] = w; Task { await model.saveVault(v) } }
                    ))
                    Toggle("Will need visa sponsorship later", isOn: Binding(
                        get: { wa.requiresSponsorshipFuture },
                        set: { var v = model.vault; var w = wa; w.requiresSponsorshipFuture = $0; v.workAuth["US"] = w; Task { await model.saveVault(v) } }
                    ))
                }
                .listRowBackground(PrefillPalette.surface)

                Section("Links") {
                    ForEach(model.vault.links) { link in
                        HStack {
                            Text(link.kind.displayName)
                                .font(PrefillType.caption(12))
                                .foregroundStyle(PrefillPalette.pencil)
                            Text(link.url).font(PrefillType.body(13.5)).lineLimit(1)
                        }
                        .swipeActions {
                            Button("Delete", role: .destructive) {
                                var v = model.vault
                                v.links.removeAll { $0.id == link.id }
                                Task { await model.saveVault(v) }
                            }
                            .tint(.red)
                        }
                    }
                    // A Picker and a Button in one List row share one tap target, so Add never ran.
                    Picker("New link", selection: $newLinkKind) {
                        ForEach(LinkKind.allCases, id: \.self) { Text($0.displayName).tag($0) }
                    }
                    HStack {
                        TextField("https://...", text: $newLinkURL)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                        Button("Add") {
                            let clean = newLinkURL.trimmingCharacters(in: .whitespaces)
                            guard !clean.isEmpty else { return }
                            var v = model.vault
                            v.links.append(LinkEntry(kind: newLinkKind, url: clean))
                            newLinkURL = ""
                            Task { await model.saveVault(v) }
                        }
                        .buttonStyle(.borderless)
                        .foregroundStyle(PrefillPalette.accentText)
                        .font(PrefillType.body(14).weight(.semibold))
                    }
                }
                .listRowBackground(PrefillPalette.surface)

                Section("Education") {
                    if model.vault.education.isEmpty {
                        Text("Import from Contacts, or add it on your Mac")
                            .foregroundStyle(PrefillPalette.pencil)
                    } else {
                        ForEach(model.vault.education) { edu in
                            VStack(alignment: .leading, spacing: 3) {
                                Text(edu.school).font(PrefillType.body(15).weight(.semibold)).foregroundStyle(PrefillPalette.ink)
                                Text("\(edu.degreeName) · \(edu.major)")
                                    .font(PrefillType.caption(11.5))
                                    .foregroundStyle(PrefillPalette.pencil)
                            }
                        }
                    }
                }
                .listRowBackground(PrefillPalette.surface)

                Section("Resumes") {
                    ForEach(model.vault.resumes) { res in
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(res.fileName).font(PrefillType.body(14).weight(.medium)).foregroundStyle(PrefillPalette.ink)
                                Text(res.label).font(PrefillType.caption(11)).foregroundStyle(PrefillPalette.pencil)
                            }
                            Spacer()
                            if res.isDefault {
                                Text("Default")
                                    .font(PrefillType.caption(11))
                                    .foregroundStyle(PrefillPalette.pencil)
                            } else {
                                Button("Make default") { Task { await model.setDefaultResume(id: res.id) } }
                                    .buttonStyle(.borderless)
                                    .font(PrefillType.caption(11))
                                    .foregroundStyle(PrefillPalette.accentText)
                            }
                        }
                        .swipeActions {
                            Button("Delete", role: .destructive) {
                                Task { await model.deleteResume(id: res.id) }
                            }
                            .tint(.red)
                        }
                    }
                    Button {
                        pickingResume = true
                    } label: {
                        Label("Add resume", systemImage: "doc.badge.plus")
                            .foregroundStyle(PrefillPalette.accentText)
                            .font(PrefillType.body(14.5).weight(.semibold))
                    }
                }
                .listRowBackground(PrefillPalette.surface)

                Section("Saved answers") {
                    ForEach(model.vault.facts) { fact in
                        LabeledContent(fact.label, value: fact.value)
                            .swipeActions {
                                Button("Delete", role: .destructive) {
                                    var v = model.vault
                                    v.facts.removeAll { $0.id == fact.id }
                                    Task { await model.saveVault(v) }
                                }
                                .tint(.red)
                            }
                    }
                    HStack {
                        TextField("Question", text: $newFactLabel)
                        TextField("Answer", text: $newFactValue)
                        Button("Add") {
                            guard !newFactLabel.isEmpty, !newFactValue.isEmpty else { return }
                            var copy = model.vault
                            copy.facts.append(FactEntry(label: newFactLabel, value: newFactValue))
                            newFactLabel = ""
                            newFactValue = ""
                            Task { await model.saveVault(copy) }
                        }
                        .buttonStyle(.borderless)
                        .foregroundStyle(PrefillPalette.accentText)
                        .font(PrefillType.body(13.5).weight(.semibold))
                    }
                }
                .listRowBackground(PrefillPalette.surface)
            }
            .listStyle(.insetGrouped)
            .textCase(nil)
            .scrollContentBackground(.hidden)
            .background(PrefillPalette.canvas)
            .scrollDismissesKeyboard(.immediately)
            .navigationTitle("My info")
            .fileImporter(isPresented: $pickingResume, allowedContentTypes: [.pdf]) { result in
                if case .success(let url) = result {
                    Task { await model.addResume(from: url) }
                }
            }
        }
    }
}

// Keeps its own text while typing: each keystroke saves, and an earlier save finishing late would undo newer letters.
private struct NameField: View {
    let title: String
    let saved: String
    let save: (String) -> Void
    @State private var draft = ""
    // The saved value last put in the field, or nil once the user has changed it.
    @State private var shown: String?
    @FocusState private var isFocused: Bool

    var body: some View {
        TextField(title, text: $draft)
            .focused($isFocused)
            .onChange(of: draft) {
                guard draft != shown else { return }
                shown = nil
                save(draft)
            }
            .onChange(of: saved, initial: true) { if !isFocused { showSaved() } }
            .onChange(of: isFocused) { if !isFocused { showSaved() } }
    }

    private func showSaved() {
        shown = saved
        draft = saved
    }
}

struct ApplicationsTabView: View {
    @Bindable var model: AppModel
    @State private var searchText = ""

    private var filtered: [SubmittedApplication] {
        let q = searchText.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !q.isEmpty else { return model.applications }
        return model.applications.filter { app in
            let (company, role) = ApplicationSheet.companyAndRole(app)
            return company.lowercased().contains(q)
                || role.lowercased().contains(q)
                || app.host.lowercased().contains(q)
        }
    }

    var body: some View {
        NavigationStack {
            List {
                if filtered.isEmpty {
                    Text(model.applications.isEmpty
                         ? "Applications you send with Prefill in Safari, or on your Mac, show up here."
                         : "No matching applications")
                        .font(PrefillType.body(14))
                        .foregroundStyle(PrefillPalette.pencil)
                        .listRowBackground(PrefillPalette.surface)
                } else {
                    ForEach(filtered) { app in
                        let (company, role) = ApplicationSheet.companyAndRole(app)
                        NavigationLink {
                            List(Array(app.answers.enumerated()), id: \.offset) { _, ans in
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(ans.question)
                                        .font(PrefillType.caption(11))
                                        .foregroundStyle(PrefillPalette.pencil)
                                    Text(ans.answer)
                                        .font(PrefillType.body(14.5))
                                        .foregroundStyle(PrefillPalette.ink)
                                }
                                .padding(.vertical, 2)
                                .listRowBackground(PrefillPalette.surface)
                            }
                            .listStyle(.insetGrouped)
                            .scrollContentBackground(.hidden)
                            .background(PrefillPalette.canvas)
                            .navigationTitle(company)
                        } label: {
                            HStack(spacing: 12) {
                                PrefillCompanyMonogram(company: company, size: 34)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(company)
                                        .font(PrefillType.body(15).weight(.semibold))
                                        .foregroundStyle(PrefillPalette.ink)
                                    Text(role)
                                        .font(PrefillType.body(13.5))
                                        .foregroundStyle(PrefillPalette.pencil)
                                        .lineLimit(1)
                                    Text("\(ApplicationSheet.day(of: app.submittedAt)) · \(app.answers.count) answer\(app.answers.count == 1 ? "" : "s")")
                                        .font(PrefillType.caption(10.5))
                                        .monospacedDigit()
                                        .foregroundStyle(PrefillPalette.pencil)
                                }
                            }
                            .padding(.vertical, 2)
                        }
                        .listRowBackground(PrefillPalette.surface)
                    }
                }
            }
            .listStyle(.insetGrouped)
            .textCase(nil)
            .scrollContentBackground(.hidden)
            .background(PrefillPalette.canvas)
            .searchable(text: $searchText, prompt: "Search company, role or site")
            .navigationTitle("Applications")
            .toolbar {
                if !model.applications.isEmpty {
                    ShareLink(item: ApplicationSheet.exportCSV(model.applications)) {
                        Image(systemName: "square.and.arrow.up")
                            .accessibilityLabel("Export applications")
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
                Section("Filling forms") {
                    Picker("Self-identification", selection: Binding(
                        get: { model.vault.policies.demographics },
                        set: { var v = model.vault; v.policies.demographics = $0; Task { await model.saveVault(v) } }
                    )) {
                        Text("Decline to answer").tag("decline")
                        Text("Use saved self-identification").tag("use_saved")
                        Text("Leave blank").tag("leave")
                    }
                }
                .listRowBackground(PrefillPalette.surface)

                Section("Google Sheets") {
                    TextField("Web app link (script.google.com/…)", text: $model.sheetWebhookText)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    Button {
                        Task { await model.syncSheet() }
                    } label: {
                        HStack {
                            Text("Send applications to sheet")
                                .foregroundStyle(PrefillPalette.accentText)
                            Spacer()
                            if !model.applications.isEmpty {
                                Text("\(model.sheetSettings.syncedIds.count) of \(model.applications.count)")
                                    .font(PrefillType.caption(12))
                                    .monospacedDigit()
                                    .foregroundStyle(PrefillPalette.pencil)
                            }
                        }
                    }
                }
                .listRowBackground(PrefillPalette.surface)

                Section {
                    Button("Import from Contacts") {
                        pickingContact = true
                    }
                    .foregroundStyle(PrefillPalette.accentText)

                    Button("Delete all Prefill data", role: .destructive) {
                        confirmDelete = true
                    }
                    .confirmationDialog(
                        "Delete everything Prefill saved on this iPhone and in iCloud?", isPresented: $confirmDelete, titleVisibility: .visible
                    ) {
                        Button("Delete everything", role: .destructive) {
                            Task { await model.deleteAllData() }
                        }
                    } message: {
                        Text("This can't be undone. Your other devices keep their copy until you delete there too, and anything already in your Google Sheet stays.")
                    }
                } header: {
                    Text("Data")
                } footer: {
                    if let status = model.statusMessage { Text(status) }
                }
                .listRowBackground(PrefillPalette.surface)
            }
            .listStyle(.insetGrouped)
            .textCase(nil)
            .scrollContentBackground(.hidden)
            .background(PrefillPalette.canvas)
            .navigationTitle("Settings")
            .sheet(isPresented: $pickingContact) {
                ContactPickerView { contact in
                    Task { await model.importFromContacts(pickedContact: contact) }
                }
            }
        }
    }
}

struct AddressesSection: View {
    @Bindable var model: AppModel
    @State private var newAddress = AddressEntry()

    var body: some View {
            Section("Addresses") {
                ForEach(model.vault.identity.addresses) { addr in
                    Text([addr.street, addr.city, addr.state, addr.postalCode].filter { !$0.isEmpty }.joined(separator: ", "))
                        .font(PrefillType.body(13.5))
                        .swipeActions {
                            Button("Delete", role: .destructive) {
                                var v = model.vault
                                v.identity.addresses.removeAll { $0.id == addr.id }
                                Task { await model.saveVault(v) }
                            }
                            .tint(.red)
                        }
                }
                TextField("Street", text: $newAddress.street)
                HStack {
                    TextField("City", text: $newAddress.city)
                    TextField("State", text: $newAddress.state).frame(maxWidth: 70)
                    TextField("ZIP", text: $newAddress.postalCode).frame(maxWidth: 80).keyboardType(.numbersAndPunctuation)
                }
                Button("Add address") {
                    guard !newAddress.city.isEmpty || !newAddress.street.isEmpty else { return }
                    var v = model.vault
                    v.identity.addresses.append(newAddress)
                    newAddress = AddressEntry()
                    Task { await model.saveVault(v) }
                }
                .foregroundStyle(PrefillPalette.accentText)
            }
            .listRowBackground(PrefillPalette.surface)
    }
}
