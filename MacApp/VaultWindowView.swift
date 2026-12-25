// These rules predate linting this path; split the file or function when next touched.
// swiftlint:disable file_length type_body_length
import AppKit
import SwiftUI
import UniformTypeIdentifiers
import VaultKit

enum MacTab: String, CaseIterable, Identifiable {
    case vault = "My info"
    case inbox = "Inbox"
    case applications = "Applications"
    case setup = "Settings"

    var id: String { rawValue }
    var icon: String {
        switch self {
        case .vault: "person.text.rectangle"
        case .inbox: "tray"
        case .applications: "doc.plaintext"
        case .setup: "gearshape"
        }
    }
}

struct MacVaultWindowView: View {
    @Bindable var model: MacModel
    @State private var pickingResume = false
    @State private var confirmDelete = false
    @State private var appSearch = ""
    @State private var expandedAppIds: Set<String> = []

    @State private var newEmail = ""
    @State private var newEmailRole: EmailRole = .personal
    @State private var newPhone = ""
    @State private var newLinkKind: LinkKind = .linkedin
    @State private var newLinkURL = ""
    @State private var copiedKey: String?
    @State private var newFactLabel = ""
    @State private var newFactValue = ""

    private var filteredApplications: [SubmittedApplication] {
        let q = appSearch.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !q.isEmpty else { return model.applications }
        return model.applications.filter { app in
            let (company, role) = ApplicationSheet.companyAndRole(app)
            return company.lowercased().contains(q)
                || role.lowercased().contains(q)
                || app.host.lowercased().contains(q)
                || app.answers.contains { $0.question.lowercased().contains(q) || $0.answer.lowercased().contains(q) }
        }
    }

    private var appliedLast7Days: Int {
        let cutoff = Date().addingTimeInterval(-7 * 86_400)
        let iso = ISO8601DateFormatter()
        let isoFractional = ISO8601DateFormatter()
        isoFractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return model.applications.filter {
            guard let d = iso.date(from: $0.submittedAt) ?? isoFractional.date(from: $0.submittedAt) else { return false }
            return d >= cutoff
        }.count
    }

    var body: some View {
        NavigationSplitView {
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 9) {
                    PrefillBrandMark(size: 26)
                    Text("Prefill")
                        .font(PrefillType.display(17))
                        .foregroundStyle(PrefillPalette.ink)
                }
                .padding(.horizontal, 14)
                .padding(.top, 12)
                .padding(.bottom, 14)

                Divider().overlay(PrefillPalette.rule)
                    .padding(.horizontal, 10)
                    .padding(.bottom, 8)

                VStack(spacing: 2) {
                    ForEach(MacTab.allCases) { item in
                        sidebarRow(item)
                    }
                }
                .padding(.horizontal, 8)

                Spacer()

                HStack(spacing: 6) {
                    Text(model.cloudStatus.label)
                        .font(PrefillType.caption(11))
                        .foregroundStyle(model.cloudStatus.tone.foreground)
                    Spacer()
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .overlay(alignment: .top) { Divider().overlay(PrefillPalette.rule) }
            }
            .background(PrefillPalette.canvas)
            .navigationSplitViewColumnWidth(min: 190, ideal: 210)
        } detail: {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    if let msg = model.statusMessage {
                        HStack(spacing: 8) {
                            Image(systemName: "info.circle.fill")
                                .foregroundStyle(PrefillPalette.accentText)
                            Text(msg)
                                .font(PrefillType.caption(11.5))
                                .foregroundStyle(PrefillPalette.ink)
                            Spacer()
                            Button {
                                model.statusMessage = nil
                            } label: {
                                Image(systemName: "xmark")
                                    .font(.system(size: 10, weight: .semibold))
                                    .foregroundStyle(PrefillPalette.pencil)
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel("Dismiss")
                        }
                        .padding(.horizontal, 12)
                        .padding(.vertical, 9)
                        .background(PrefillPalette.fillSoft)
                        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    }

                    SyncNoticeCard(
                        notice: model.syncNotice,
                        hasUndecodableFiles: model.hasUndecodableFiles,
                        syncThisDevice: { await model.syncThisDevice() },
                        deleteFromThisDevice: { await model.deleteAllData(inCloud: false) },
                        startOver: { await model.startOver() }
                    )

                    switch model.selectedTab {
                    case .vault: vaultEditor
                    case .inbox: inboxSection
                    case .applications: applicationsSection
                    case .setup: setupSection
                    }
                }
                .padding(24)
            }
            .background(PrefillPalette.canvas)
        }
        .tint(PrefillPalette.fill)
        .fileImporter(isPresented: $pickingResume, allowedContentTypes: [.pdf]) { result in
            if case .success(let url) = result {
                Task { await model.addResume(from: url) }
            }
        }
        .confirmationDialog("Delete everything Prefill saved on this Mac and in iCloud?", isPresented: $confirmDelete) {
            Button("Delete everything", role: .destructive) {
                Task { await model.deleteAllData() }
            }
        } message: {
            Text("This can't be undone. Your other devices keep their copy until you delete there too, and anything already in your Google Sheet stays.")
        }
    }

    private func sidebarRow(_ item: MacTab) -> some View {
        let selected = model.selectedTab == item
        return Button {
            model.selectedTab = item
        } label: {
            HStack(spacing: 9) {
                Image(systemName: item.icon)
                    .font(.system(size: 14, weight: .medium))
                    .frame(width: 20)
                Text(item.rawValue)
                    .font(PrefillType.body(13.5).weight(.medium))
                Spacer()
                if !selected { sidebarBadge(for: item) }
            }
            .foregroundStyle(selected ? PrefillPalette.onFill : PrefillPalette.ink)
            .padding(.horizontal, 10)
            .padding(.vertical, 7)
            .background(selected ? PrefillPalette.fill : Color.clear)
            .clipShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    @ViewBuilder
    private func sidebarBadge(for item: MacTab) -> some View {
        switch item {
        case .inbox:
            if !model.vault.inbox.isEmpty {
                PrefillPillBadge("\(model.vault.inbox.count)", tone: .needsYou)
            }
        case .vault, .applications, .setup:
            EmptyView()
        }
    }

    // MARK: - Vault Tab

    @ViewBuilder
    private var vaultEditor: some View {
        HStack(alignment: .center) {
            Text("My info")
                .font(PrefillType.display(20))
                .foregroundStyle(PrefillPalette.ink)
            Spacer()
            HStack(spacing: 8) {
                Button {
                    Task { await model.importFromContacts() }
                } label: {
                    Label("Import from Contacts", systemImage: "person.crop.circle")
                }
                .buttonStyle(PrefillSecondaryButtonStyle())

                Button {
                    pickingResume = true
                } label: {
                    Label("Add resume", systemImage: "doc.badge.plus")
                }
                .buttonStyle(PrefillPrimaryButtonStyle())
            }
        }

        // Summary strip
        let wa = model.vault.workAuth["US"] ?? WorkAuthEntry()
        HStack(spacing: 12) {
            PrefillMetricTile(value: "\(model.vault.totalItemCount)", label: "Saved", tone: .accent)
            PrefillMetricTile(value: "\(model.vault.resumes.count)", label: "Resumes")
            PrefillMetricTile(
                value: wa.authorized ? (wa.requiresSponsorshipNow ? "Needs visa" : "Authorized") : "Not set",
                label: "US work authorization",
                tone: wa.authorized ? .saved : .neutral
            )
        }

        // Identity Card
        PrefillCard {
            PrefillSectionTitle("Name and contact")

            HStack(spacing: 10) {
                PrefillField("First name", text: Binding(
                    get: { model.vault.identity.givenName },
                    set: { var v = model.vault; v.identity.givenName = $0; Task { await model.saveVault(v) } }
                ))
                PrefillField("Last name", text: Binding(
                    get: { model.vault.identity.familyName },
                    set: { var v = model.vault; v.identity.familyName = $0; Task { await model.saveVault(v) } }
                ))
                PrefillField("Preferred name", text: Binding(
                    get: { model.vault.identity.preferredName ?? "" },
                    set: { var v = model.vault; v.identity.preferredName = $0.isEmpty ? nil : $0; Task { await model.saveVault(v) } }
                ))
            }

            Divider().overlay(PrefillPalette.rule)

            VStack(spacing: 8) {
                ForEach(model.vault.identity.emails) { email in
                    HStack(spacing: 10) {
                        Text(email.role.rawValue.capitalized)
                            .font(PrefillType.caption(12))
                            .foregroundStyle(PrefillPalette.pencil)
                        Text(email.value)
                            .font(PrefillType.body(13.5).weight(.medium))
                            .foregroundStyle(PrefillPalette.ink)
                            .textSelection(.enabled)
                        Spacer()
                        copyButton(email.value, key: "email-\(email.id)")
                        Button("Delete") {
                            var v = model.vault
                            v.identity.emails.removeAll { $0.id == email.id }
                            Task { await model.saveVault(v) }
                        }
                        .buttonStyle(.plain)
                        .foregroundStyle(PrefillPalette.danger)
                        .font(PrefillType.caption(11))
                    }
                    .padding(.vertical, 2)
                }

                HStack(spacing: 8) {
                    PrefillField("Add email", text: $newEmail, icon: "envelope")
                    Picker("", selection: $newEmailRole) {
                        ForEach(EmailRole.allCases, id: \.self) { Text($0.rawValue.capitalized).tag($0) }
                    }
                    .labelsHidden()
                    .frame(width: 108)
                    Button("Add") {
                        let clean = newEmail.trimmingCharacters(in: .whitespaces)
                        guard !clean.isEmpty else { return }
                        var v = model.vault
                        v.addEmail(clean, role: newEmailRole)
                        newEmail = ""
                        Task { await model.saveVault(v) }
                    }
                    .buttonStyle(PrefillSecondaryButtonStyle(compact: true))
                }
            }

            Divider().overlay(PrefillPalette.rule)

            VStack(spacing: 8) {
                ForEach(model.vault.identity.phones) { phone in
                    HStack(spacing: 10) {
                        Text(phone.role.rawValue.capitalized)
                            .font(PrefillType.caption(12))
                            .foregroundStyle(PrefillPalette.pencil)
                        Text(phone.value)
                            .font(PrefillType.body(13.5).weight(.medium))
                            .foregroundStyle(PrefillPalette.ink)
                            .textSelection(.enabled)
                        Spacer()
                        copyButton(phone.value, key: "phone-\(phone.id)")
                        Button("Delete") {
                            var v = model.vault
                            v.identity.phones.removeAll { $0.id == phone.id }
                            Task { await model.saveVault(v) }
                        }
                        .buttonStyle(.plain)
                        .foregroundStyle(PrefillPalette.danger)
                        .font(PrefillType.caption(11))
                    }
                    .padding(.vertical, 2)
                }

                HStack(spacing: 8) {
                    PrefillField("Add phone", text: $newPhone, icon: "phone")
                    Button("Add") {
                        let clean = newPhone.trimmingCharacters(in: .whitespaces)
                        guard !clean.isEmpty else { return }
                        var v = model.vault
                        v.identity.phones.append(PhoneEntry(value: clean, role: .mobile))
                        newPhone = ""
                        Task { await model.saveVault(v) }
                    }
                    .buttonStyle(PrefillSecondaryButtonStyle(compact: true))
                }
            }
        }

        // Education Card
        PrefillCard {
            let edu = model.vault.education.first ?? EducationEntry(school: "")
            PrefillSectionTitle("Education") {
                if let ym = edu.endDate {
                    Text("Graduation: \(ym.month.map { "\($0)/\(ym.year)" } ?? "\(ym.year)")")
                        .font(PrefillType.caption(12))
                        .foregroundStyle(PrefillPalette.pencil)
                }
            }
            HStack(spacing: 10) {
                PrefillField("School", text: Binding(
                    get: { model.vault.education.first?.school ?? "" },
                    set: { updatePrimaryEducation { $0.school = $1 }($0) }
                ), icon: "graduationcap")
                PrefillField("Major", text: Binding(
                    get: { model.vault.education.first?.major ?? "" },
                    set: { updatePrimaryEducation { $0.major = $1 }($0) }
                ))
            }
            HStack(spacing: 10) {
                PrefillField("Degree, e.g. Bachelor of Science", text: Binding(
                    get: { model.vault.education.first?.degreeName ?? "" },
                    set: { val in
                        updatePrimaryEducation { e, v in
                            e.degreeName = v
                            e.degreeLevel = ContactsImporter.inferDegreeLevel(v)
                        }(val)
                    }
                ))
                PrefillField("Graduation year", text: Binding(
                    get: { model.vault.education.first?.endDate.map { String($0.year) } ?? "" },
                    set: { val in
                        if let y = Int(val.trimmingCharacters(in: .whitespaces)), y >= 1950, y <= 2100 {
                            updatePrimaryEducation { e, _ in
                                e.endDate = YearMonth(year: y, month: e.endDate?.month)
                            }(val)
                        }
                    }
                ))
                .frame(maxWidth: 160)
            }
        }

        // Resumes Card
        PrefillCard {
            PrefillSectionTitle("Resumes")
            if model.vault.resumes.isEmpty {
                Text("Add a PDF and Prefill attaches it to your applications.")
                    .font(PrefillType.body(13))
                    .foregroundStyle(PrefillPalette.pencil)
            } else {
                ForEach(model.vault.resumes) { res in
                    HStack(spacing: 10) {
                        Image(systemName: "doc.fill")
                            .font(.system(size: 16))
                            .foregroundStyle(PrefillPalette.accentText)
                            .frame(width: 32, height: 32)
                            .background(PrefillPalette.fillSoft)
                            .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                        VStack(alignment: .leading, spacing: 2) {
                            Text(res.fileName)
                                .font(PrefillType.body(13.5).weight(.medium))
                                .foregroundStyle(PrefillPalette.ink)
                            Text("\(res.label) · \(max(1, res.sizeBytes / 1024)) KB")
                                .font(PrefillType.caption(10.5))
                                .foregroundStyle(PrefillPalette.pencil)
                        }
                        Spacer()
                        PrefillField("Graduation year", text: Binding(
                            get: { res.graduation.map { String($0.year) } ?? "" },
                            set: { val in
                                let year = Int(val.trimmingCharacters(in: .whitespaces))
                                guard val.isEmpty || (year.map { (1950...2100).contains($0) } ?? false) else { return }
                                var copy = model.vault
                                guard let idx = copy.resumes.firstIndex(where: { $0.id == res.id }) else { return }
                                copy.resumes[idx].graduation = year.map { YearMonth(year: $0) }
                                Task { await model.saveVault(copy) }
                            }
                        ))
                        .frame(maxWidth: 140)
                        if res.isDefault {
                            Text("Default")
                                .font(PrefillType.caption(12))
                                .foregroundStyle(PrefillPalette.pencil)
                        } else {
                            Button("Make default") { Task { await model.setDefaultResume(id: res.id) } }
                                .buttonStyle(PrefillSecondaryButtonStyle(compact: true))
                        }
                        Button("Delete") { Task { await model.deleteResume(id: res.id) } }
                            .buttonStyle(.plain)
                            .foregroundStyle(PrefillPalette.danger)
                            .font(PrefillType.caption(11))
                    }
                    .padding(.vertical, 3)
                }
            }
        }

        // Links Card
        PrefillCard {
            PrefillSectionTitle("Links")
            ForEach(model.vault.links) { link in
                HStack(spacing: 10) {
                    Text(link.kind.displayName)
                        .font(PrefillType.caption(12))
                        .foregroundStyle(PrefillPalette.pencil)
                        .frame(width: 88, alignment: .leading)
                    Text(link.url)
                        .font(PrefillType.body(13))
                        .foregroundStyle(PrefillPalette.ink)
                        .lineLimit(1)
                        .textSelection(.enabled)
                    Spacer()
                    copyButton(link.url, key: "link-\(link.id)")
                    Button("Delete") {
                        var v = model.vault
                        v.links.removeAll { $0.id == link.id }
                        Task { await model.saveVault(v) }
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(PrefillPalette.danger)
                    .font(PrefillType.caption(11))
                }
                .contentShape(Rectangle())
                .onTapGesture { copy(link.url, key: "link-\(link.id)") }
            }
            HStack(spacing: 8) {
                Picker("", selection: $newLinkKind) {
                    ForEach(LinkKind.allCases, id: \.self) { Text($0.displayName).tag($0) }
                }
                .labelsHidden()
                .frame(width: 112)
                PrefillField("https://...", text: $newLinkURL, icon: "link")
                Button("Add") {
                    let clean = newLinkURL.trimmingCharacters(in: .whitespaces)
                    guard !clean.isEmpty else { return }
                    var v = model.vault
                    v.links.append(LinkEntry(kind: newLinkKind, url: clean))
                    newLinkURL = ""
                    Task { await model.saveVault(v) }
                }
                .buttonStyle(PrefillSecondaryButtonStyle(compact: true))
            }
        }

        // Work Auth Card
        PrefillCard {
            PrefillSectionTitle("Work authorization (US)")
            VStack(alignment: .leading, spacing: 10) {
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
            .font(PrefillType.body(13.5))
        }

        // Saved Answers Card
        PrefillCard {
            PrefillSectionTitle("Saved answers")
            ForEach(model.vault.facts) { fact in
                HStack(spacing: 10) {
                    Text(fact.label)
                        .font(PrefillType.caption(11))
                        .foregroundStyle(PrefillPalette.pencil)
                        .frame(width: 160, alignment: .leading)
                    Text(fact.value)
                        .font(PrefillType.body(13))
                        .foregroundStyle(PrefillPalette.ink)
                        .textSelection(.enabled)
                    Spacer()
                    copyButton(fact.value, key: "fact-\(fact.id)")
                    Button("Delete") {
                        var v = model.vault
                        v.facts.removeAll { $0.id == fact.id }
                        Task { await model.saveVault(v) }
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(PrefillPalette.danger)
                    .font(PrefillType.caption(11))
                }
                .padding(.vertical, 2)
            }
            HStack(spacing: 8) {
                PrefillField("Question, e.g. Notice period", text: $newFactLabel)
                PrefillField("Answer", text: $newFactValue)
                Button("Add") {
                    guard !newFactLabel.isEmpty, !newFactValue.isEmpty else { return }
                    var v = model.vault
                    v.facts.append(FactEntry(label: newFactLabel, value: newFactValue))
                    newFactLabel = ""
                    newFactValue = ""
                    Task { await model.saveVault(v) }
                }
                .buttonStyle(PrefillSecondaryButtonStyle(compact: true))
            }
        }
    }

    private func copy(_ text: String, key: String) {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
        // Keeps vault values out of clipboard-manager history (nspasteboard.org convention).
        NSPasteboard.general.setString("", forType: NSPasteboard.PasteboardType("org.nspasteboard.ConcealedType"))
        copiedKey = key
        Task {
            try? await Task.sleep(for: .seconds(1.2))
            if copiedKey == key { copiedKey = nil }
        }
    }

    private func postingURL(_ app: SubmittedApplication) -> URL? {
        guard !app.host.isEmpty,
              app.host.rangeOfCharacter(from: CharacterSet(charactersIn: "/@\\?#").union(.whitespacesAndNewlines)) == nil,
              app.path.isEmpty || app.path.hasPrefix("/") else { return nil }
        return URL(string: "https://" + app.host + app.path)
    }

    private func copyButton(_ text: String, key: String) -> some View {
        Button(copiedKey == key ? "Copied" : "Copy") { copy(text, key: key) }
            .buttonStyle(.plain)
            .foregroundStyle(copiedKey == key ? PrefillPalette.saved : PrefillPalette.pencil)
            .font(PrefillType.caption(11))
    }

    private func updatePrimaryEducation(_ mutate: @escaping (inout EducationEntry, String) -> Void) -> (String) -> Void {
        return { value in
            var v = model.vault
            if v.education.isEmpty { v.education.append(EducationEntry(school: "")) }
            mutate(&v.education[0], value)
            Task { await model.saveVault(v) }
        }
    }

    // MARK: - Inbox Tab

    @ViewBuilder
    private var inboxSection: some View {
        HStack {
            Text("Inbox")
                .font(PrefillType.display(20))
                .foregroundStyle(PrefillPalette.ink)
            Spacer()
            if !model.vault.inbox.isEmpty {
                PrefillPillBadge("\(model.vault.inbox.count) to review", tone: .needsYou)
            }
        }

        if model.vault.inbox.isEmpty {
            PrefillCard {
                HStack(spacing: 12) {
                    Image(systemName: "tray")
                        .font(.system(size: 20))
                        .foregroundStyle(PrefillPalette.accentText)
                        .frame(width: 40, height: 40)
                        .background(PrefillPalette.fillSoft)
                        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Nothing new to save")
                            .font(PrefillType.body(14.5).weight(.semibold))
                            .foregroundStyle(PrefillPalette.ink)
                        Text("New emails, phone numbers and links you type in applications show up here.")
                            .font(PrefillType.body(12))
                            .foregroundStyle(PrefillPalette.pencil)
                    }
                }
            }
        } else {
            VStack(spacing: 10) {
                ForEach(model.vault.inbox) { item in
                    PrefillCard(padding: 14) {
                        HStack(spacing: 12) {
                            VStack(alignment: .leading, spacing: 4) {
                                Text("\(item.label) · \(item.sourceHost)")
                                    .font(PrefillType.caption(11))
                                    .foregroundStyle(PrefillPalette.pencil)
                                Text(item.value)
                                    .font(PrefillType.body(14.5).weight(.medium))
                                    .foregroundStyle(PrefillPalette.ink)
                            }
                            Spacer()
                            Button("Save") { Task { await model.approveInboxItem(item) } }
                                .buttonStyle(PrefillPrimaryButtonStyle(compact: true))
                            Button("Dismiss") { Task { await model.dismissInboxItem(item) } }
                                .buttonStyle(PrefillSecondaryButtonStyle(compact: true))
                        }
                    }
                }
            }
        }
    }

    // MARK: - Applications Tab

    private func sheetFix(_ text: String, button: String, action: @escaping () async -> Void) -> some View {
        HStack(spacing: 8) {
            Text(text)
                .font(PrefillType.body(13))
                .foregroundStyle(PrefillPalette.ink)
            Spacer()
            Button(button) { Task { await action() } }
                .buttonStyle(PrefillSecondaryButtonStyle(compact: true))
        }
    }

    @ViewBuilder
    private var applicationsSection: some View {
        HStack {
            Text("Applications")
                .font(PrefillType.display(20))
                .foregroundStyle(PrefillPalette.ink)
            Spacer()
            Button {
                model.exportCSV()
            } label: {
                Label("Export CSV", systemImage: "square.and.arrow.up")
            }
            .buttonStyle(PrefillSecondaryButtonStyle())
        }

        let syncedCount = model.sheetSettings.syncedIds.count
        let waitingCount = model.sheetSettings.waiting(model.applications).count
        HStack(spacing: 12) {
            PrefillMetricTile(value: "\(model.applications.count)", label: "Applications", tone: .accent)
            PrefillMetricTile(value: "\(appliedLast7Days)", label: "Last 7 days")
            PrefillMetricTile(value: "\(syncedCount)", label: "Sent to sheet", tone: .saved)
            PrefillMetricTile(value: "\(waitingCount)", label: "Not sent yet", tone: waitingCount > 0 ? .needsYou : .neutral)
        }

        // Google Sheets Card
        PrefillCard {
            PrefillSectionTitle("Google Sheets") {
                if model.sheetSettings.spreadsheet != nil {
                    Text("Connected")
                        .font(PrefillType.caption(12))
                        .foregroundStyle(PrefillPalette.pencil)
                } else if model.sheetSettings.webhookURL != nil {
                    Text("Connected with your link")
                        .font(PrefillType.caption(12))
                        .foregroundStyle(PrefillPalette.pencil)
                }
            }

            HStack(spacing: 8) {
                if let sheet = model.sheetSettings.spreadsheet {
                    Button {
                        NSWorkspace.shared.open(sheet.url)
                    } label: {
                        Label("Open sheet", systemImage: "arrow.up.right.square")
                    }
                    .buttonStyle(PrefillPrimaryButtonStyle())

                    Button("Sync now") { Task { await model.syncSheetIfNeeded() } }
                        .buttonStyle(PrefillSecondaryButtonStyle())

                    Button("Disconnect") { Task { await model.disconnectGoogleSheet() } }
                        .buttonStyle(PrefillSecondaryButtonStyle())
                } else {
                    Button {
                        Task { await model.connectGoogleSheet() }
                    } label: {
                        Label("Connect Google Sheets", systemImage: "tablecells")
                    }
                    .buttonStyle(PrefillPrimaryButtonStyle())

                    if model.sheetSettings.webhookURL != nil {
                        Button("Disconnect") { Task { await model.disconnectGoogleSheet() } }
                            .buttonStyle(PrefillSecondaryButtonStyle())
                    }
                }
            }

            if model.sheetSettings.spreadsheet != nil {
                switch model.sheetFailure {
                case .signInNeeded:
                    sheetFix("Google signed you out. Your sheet is still there.", button: "Sign in again") {
                        await model.signInToGoogleAgain()
                    }
                case .refused(403), .refused(404):
                    sheetFix("Prefill can't open this sheet. It may be deleted.", button: "Make a new sheet") {
                        await model.connectGoogleSheet()
                    }
                default: EmptyView()
                }
            }

            HStack(spacing: 8) {
                PrefillField("Or paste a web app link (script.google.com/…)", text: $model.sheetWebhookText, icon: "link")
                Button("Save and sync") { Task { await model.saveWebhookAndSync() } }
                    .buttonStyle(PrefillSecondaryButtonStyle(compact: true))
            }
        }

        // Search bar
        HStack(spacing: 10) {
            PrefillField("Search by company, role, site or answer", text: $appSearch, icon: "magnifyingglass")
            if !appSearch.isEmpty {
                Text("\(filteredApplications.count) found")
                    .font(PrefillType.caption(12))
                    .monospacedDigit()
                    .foregroundStyle(PrefillPalette.pencil)
            }
        }

        // Expandable LazyVStack of applications
        LazyVStack(spacing: 8) {
            ForEach(filteredApplications) { app in
                let (company, role) = ApplicationSheet.companyAndRole(app)
                let isExpanded = expandedAppIds.contains(app.id)

                PrefillCard(padding: 13) {
                    Button {
                        if isExpanded { expandedAppIds.remove(app.id) } else { expandedAppIds.insert(app.id) }
                    } label: {
                        HStack(spacing: 12) {
                            PrefillCompanyMonogram(company: company, size: 34)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(company)
                                    .font(PrefillType.body(14.5).weight(.semibold))
                                    .foregroundStyle(PrefillPalette.ink)
                                Text(role)
                                    .font(PrefillType.body(13))
                                    .foregroundStyle(PrefillPalette.pencil)
                                    .lineLimit(1)
                            }
                            Spacer()
                            VStack(alignment: .trailing, spacing: 4) {
                                Text(ApplicationSheet.day(of: app.submittedAt))
                                    .font(PrefillType.caption(11))
                                    .monospacedDigit()
                                    .foregroundStyle(PrefillPalette.pencil)
                                HStack(spacing: 6) {
                                    Text("\(app.answers.count) answer\(app.answers.count == 1 ? "" : "s")")
                                        .font(PrefillType.caption(11))
                                        .monospacedDigit()
                                        .foregroundStyle(PrefillPalette.pencil)
                                    Image(systemName: isExpanded ? "chevron.up" : "chevron.down")
                                        .font(.system(size: 10, weight: .semibold))
                                        .foregroundStyle(PrefillPalette.pencil)
                                }
                            }
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)

                    if isExpanded {
                        Divider().overlay(PrefillPalette.rule)
                        VStack(alignment: .leading, spacing: 6) {
                            HStack(spacing: 10) {
                                Text(app.host + app.path)
                                    .font(PrefillType.caption(10.5))
                                    .foregroundStyle(PrefillPalette.accentText)
                                    .lineLimit(1)
                                    .textSelection(.enabled)
                                Spacer()
                                if let url = postingURL(app) {
                                    Button("Open posting") { NSWorkspace.shared.open(url) }
                                        .buttonStyle(.plain)
                                        .foregroundStyle(PrefillPalette.pencil)
                                        .font(PrefillType.caption(11))
                                }
                            }
                            ForEach(Array(app.answers.enumerated()), id: \.offset) { idx, ans in
                                HStack(alignment: .top, spacing: 12) {
                                    Text(ans.question)
                                        .font(PrefillType.caption(10.5))
                                        .foregroundStyle(PrefillPalette.pencil)
                                        .frame(width: 200, alignment: .leading)
                                    Text(ans.answer)
                                        .font(PrefillType.body(12.5))
                                        .foregroundStyle(PrefillPalette.ink)
                                        .textSelection(.enabled)
                                    Spacer()
                                    copyButton(ans.answer, key: "ans-\(app.id)-\(idx)")
                                }
                                .padding(.vertical, 2)
                            }
                        }
                    }
                }
            }
        }
    }

    // MARK: - Setup Tab

    @ViewBuilder
    private var setupSection: some View {
        Text("Settings")
            .font(PrefillType.display(20))
            .foregroundStyle(PrefillPalette.ink)

        PrefillCard {
            PrefillSectionTitle("Set up")

            HStack(spacing: 10) {
                Image(systemName: model.vault.totalItemCount > 0 ? "checkmark.circle.fill" : "circle")
                    .foregroundStyle(model.vault.totalItemCount > 0 ? PrefillPalette.saved : PrefillPalette.pencil)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Import from Contacts")
                        .font(PrefillType.body(13.5).weight(.medium))
                        .foregroundStyle(PrefillPalette.ink)
                    Text("Prefill never changes your contacts.")
                        .font(PrefillType.body(12))
                        .foregroundStyle(PrefillPalette.pencil)
                }
                Spacer()
                Button("Import") { Task { await model.importFromContacts() } }
                    .buttonStyle(PrefillSecondaryButtonStyle(compact: true))
            }

            Divider().overlay(PrefillPalette.rule)

            HStack(spacing: 10) {
                Image(systemName: "puzzlepiece.extension")
                    .foregroundStyle(PrefillPalette.accentText)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Chrome, Arc and similar browsers")
                        .font(PrefillType.body(13.5).weight(.medium))
                        .foregroundStyle(PrefillPalette.ink)
                    Text("Turn on Developer mode on your browser's Extensions page, then drag this folder onto it.")
                        .font(PrefillType.body(12))
                        .foregroundStyle(PrefillPalette.pencil)
                }
                Spacer()
                Button("Show folder") { model.revealChromeExtensionFolder() }
                    .buttonStyle(PrefillSecondaryButtonStyle(compact: true))
                Button("Copy path") { model.copyChromeExtensionPath() }
                    .buttonStyle(PrefillPrimaryButtonStyle(compact: true))
            }

            Divider().overlay(PrefillPalette.rule)

            HStack(spacing: 10) {
                Image(systemName: "icloud.fill")
                    .foregroundStyle(PrefillPalette.accentText)
                VStack(alignment: .leading, spacing: 2) {
                    Text("iCloud sync")
                        .font(PrefillType.body(13.5).weight(.medium))
                        .foregroundStyle(PrefillPalette.ink)
                    Text("Keeps your info, resumes and applications the same on your Mac and iPhone.")
                        .font(PrefillType.body(12))
                        .foregroundStyle(PrefillPalette.pencil)
                }
                Spacer()
                Text(model.cloudStatus.label)
                    .font(PrefillType.caption(12))
                    .foregroundStyle(model.cloudStatus.tone.foreground)
            }
        }

        PrefillCard {
            PrefillSectionTitle("Delete your data")
            HStack {
                Text("Deletes everything Prefill saved on this Mac and in iCloud. This can't be undone.")
                    .font(PrefillType.body(13))
                    .foregroundStyle(PrefillPalette.pencil)
                Spacer()
                Button("Delete all data", role: .destructive) { confirmDelete = true }
                    .buttonStyle(PrefillSecondaryButtonStyle(compact: true))
                    .foregroundStyle(PrefillPalette.danger)
            }
        }

        PrefillCard {
            PrefillSectionTitle("About") {
                Text("Prefill \(Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "")")
                    .font(PrefillType.caption(12))
                    .foregroundStyle(PrefillPalette.pencil)
            }
        }
    }
}
