// These rules predate linting this path; split the file or function when next touched.
// swiftlint:disable file_length type_body_length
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
                    Circle()
                        .fill(model.cloudStatus.tone.foreground)
                        .frame(width: 6, height: 6)
                    Text(model.cloudStatus.label)
                        .font(PrefillType.caption(11))
                        .foregroundStyle(PrefillPalette.pencil)
                    Spacer()
                    Text("v2.0")
                        .font(PrefillType.mono(10))
                        .foregroundStyle(PrefillPalette.pencil)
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
        .confirmationDialog("Delete all local and iCloud Prefill data?", isPresented: $confirmDelete) {
            Button("Delete Everything", role: .destructive) {
                Task { await model.deleteAllData() }
            }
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
        case .vault:
            if model.vault.totalItemCount > 0 {
                PrefillPillBadge("\(model.vault.totalItemCount)", tone: .neutral)
            }
        case .inbox:
            if !model.vault.inbox.isEmpty {
                PrefillPillBadge("\(model.vault.inbox.count)", tone: .needsYou)
            }
        case .applications:
            if !model.applications.isEmpty {
                PrefillPillBadge("\(model.applications.count)", tone: .accent)
            }
        case .setup:
            EmptyView()
        }
    }

    // MARK: - Vault Tab

    @ViewBuilder
    private var vaultEditor: some View {
        HStack(alignment: .center) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Vault")
                    .font(PrefillType.display(20))
                    .foregroundStyle(PrefillPalette.ink)
                Text("Typed personal data synced over private iCloud.")
                    .font(PrefillType.body(13))
                    .foregroundStyle(PrefillPalette.pencil)
            }
            Spacer()
            HStack(spacing: 8) {
                Button {
                    Task { await model.importFromContacts() }
                } label: {
                    Label("Import Contacts", systemImage: "person.crop.circle")
                }
                .buttonStyle(PrefillSecondaryButtonStyle())

                Button {
                    pickingResume = true
                } label: {
                    Label("Add Resume PDF", systemImage: "doc.badge.plus")
                }
                .buttonStyle(PrefillPrimaryButtonStyle())
            }
        }

        // Summary strip
        let wa = model.vault.workAuth["US"] ?? WorkAuthEntry()
        HStack(spacing: 12) {
            PrefillMetricTile(value: "\(model.vault.totalItemCount)", label: "Saved Items", tone: .accent)
            PrefillMetricTile(value: "\(model.vault.resumes.count)", label: "Resumes (PDF)")
            PrefillMetricTile(
                value: wa.authorized ? (wa.requiresSponsorshipNow ? "Needs Visa" : "Authorized") : "Unset",
                label: "US Work Auth",
                tone: wa.authorized ? .saved : .neutral
            )
        }

        // Identity Card
        PrefillCard {
            PrefillSectionTitle("Identity") {
                PrefillPillBadge("\(model.vault.identity.emails.count) emails · \(model.vault.identity.phones.count) phones")
            }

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
                        PrefillPillBadge(email.role.rawValue.uppercased(), tone: email.role == .school ? .accent : .neutral)
                        Text(email.value)
                            .font(PrefillType.body(13.5).weight(.medium))
                            .foregroundStyle(PrefillPalette.ink)
                            .textSelection(.enabled)
                        Spacer()
                        copyButton(email.value, key: "email-\(email.id)")
                        Button("Remove") {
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
                    PrefillField("Add email address", text: $newEmail, icon: "envelope")
                    Picker("", selection: $newEmailRole) {
                        ForEach(EmailRole.allCases, id: \.self) { Text($0.rawValue.capitalized).tag($0) }
                    }
                    .labelsHidden()
                    .frame(width: 108)
                    Button("Add") {
                        let clean = newEmail.trimmingCharacters(in: .whitespaces)
                        guard !clean.isEmpty else { return }
                        var v = model.vault
                        v.identity.emails.append(EmailEntry(value: clean, role: newEmailRole))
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
                        PrefillPillBadge(phone.role.rawValue.uppercased())
                        Text(phone.value)
                            .font(PrefillType.body(13.5).weight(.medium))
                            .foregroundStyle(PrefillPalette.ink)
                            .textSelection(.enabled)
                        Spacer()
                        copyButton(phone.value, key: "phone-\(phone.id)")
                        Button("Remove") {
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
                    PrefillField("Add phone (+1 ...)", text: $newPhone, icon: "phone")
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
                    PrefillPillBadge(ym.month.map { "\($0)/\(ym.year)" } ?? "\(ym.year)", tone: .accent)
                }
            }
            HStack(spacing: 10) {
                PrefillField("School / University", text: Binding(
                    get: { model.vault.education.first?.school ?? "" },
                    set: { updatePrimaryEducation { $0.school = $1 }($0) }
                ), icon: "graduationcap")
                PrefillField("Major", text: Binding(
                    get: { model.vault.education.first?.major ?? "" },
                    set: { updatePrimaryEducation { $0.major = $1 }($0) }
                ))
            }
            HStack(spacing: 10) {
                PrefillField("Degree (e.g. Bachelor of Science)", text: Binding(
                    get: { model.vault.education.first?.degreeName ?? "" },
                    set: { val in
                        updatePrimaryEducation { e, v in
                            e.degreeName = v
                            e.degreeLevel = ContactsImporter.inferDegreeLevel(v)
                        }(val)
                    }
                ))
                PrefillField("Grad year (e.g. 2027)", text: Binding(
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
            PrefillSectionTitle("Resumes (PDF)") {
                PrefillPillBadge("\(model.vault.resumes.count)", tone: model.vault.resumes.isEmpty ? .neutral : .accent)
            }
            if model.vault.resumes.isEmpty {
                Text("Add one or more PDF resumes so Prefill attaches them automatically to job applications.")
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
                        PrefillField("Grad year", text: Binding(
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
                        .frame(maxWidth: 110)
                        if res.isDefault {
                            PrefillPillBadge("DEFAULT", tone: .accent)
                        } else {
                            Button("Set Default") { Task { await model.setDefaultResume(id: res.id) } }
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
            PrefillSectionTitle("Links") {
                PrefillPillBadge("\(model.vault.links.count)")
            }
            ForEach(model.vault.links) { link in
                HStack(spacing: 10) {
                    PrefillPillBadge(link.kind.rawValue.uppercased(), tone: .accent)
                        .frame(width: 88, alignment: .leading)
                    Text(link.url)
                        .font(PrefillType.body(13))
                        .foregroundStyle(PrefillPalette.ink)
                        .lineLimit(1)
                        .textSelection(.enabled)
                    Spacer()
                    copyButton(link.url, key: "link-\(link.id)")
                    Button("Remove") {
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
                    ForEach(LinkKind.allCases, id: \.self) { Text($0.rawValue.capitalized).tag($0) }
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
            PrefillSectionTitle("Work Authorization (US)") {
                PrefillPillBadge(wa.authorized ? "Authorized" : "Not set", tone: wa.authorized ? .saved : .neutral, showDot: true)
            }
            VStack(alignment: .leading, spacing: 10) {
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
            }
            .font(PrefillType.body(13.5))
        }

        // Reusable Facts Card
        PrefillCard {
            PrefillSectionTitle("Reusable Facts") {
                PrefillPillBadge("\(model.vault.facts.count)")
            }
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
                    Button("Remove") {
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
                PrefillField("Label (e.g. Notice period)", text: $newFactLabel)
                PrefillField("Value", text: $newFactValue)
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
            VStack(alignment: .leading, spacing: 2) {
                Text("Inbox")
                    .font(PrefillType.display(20))
                    .foregroundStyle(PrefillPalette.ink)
                Text("New emails, phones, links, and answers captured on submit wait here.")
                    .font(PrefillType.body(13))
                    .foregroundStyle(PrefillPalette.pencil)
            }
            Spacer()
            if !model.vault.inbox.isEmpty {
                PrefillPillBadge("\(model.vault.inbox.count) waiting", tone: .needsYou, showDot: true)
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
                    VStack(alignment: .leading, spacing: 3) {
                        Text("Inbox is clear")
                            .font(PrefillType.body(14.5).weight(.semibold))
                            .foregroundStyle(PrefillPalette.ink)
                        Text("Newly typed details from job applications will show up here for one-tap saving.")
                            .font(PrefillType.body(13))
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
                                HStack(spacing: 6) {
                                    PrefillPillBadge(item.label.uppercased(), tone: .accent)
                                    Text(item.sourceHost)
                                        .font(PrefillType.caption(11))
                                        .foregroundStyle(PrefillPalette.pencil)
                                }
                                Text(item.value)
                                    .font(PrefillType.body(14.5).weight(.medium))
                                    .foregroundStyle(PrefillPalette.ink)
                            }
                            Spacer()
                            Button("Save to Vault") { Task { await model.approveInboxItem(item) } }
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
            VStack(alignment: .leading, spacing: 2) {
                Text("Applications")
                    .font(PrefillType.display(20))
                    .foregroundStyle(PrefillPalette.ink)
                Text("Submitted forms captured from Chrome, Arc, and Safari.")
                    .font(PrefillType.body(13))
                    .foregroundStyle(PrefillPalette.pencil)
            }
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
            PrefillMetricTile(value: "\(model.applications.count)", label: "Total Applied", tone: .accent)
            PrefillMetricTile(value: "\(appliedLast7Days)", label: "Last 7 Days")
            PrefillMetricTile(value: "\(syncedCount)", label: "Synced to Sheet", tone: .saved)
            PrefillMetricTile(value: "\(waitingCount)", label: "Pending Sync", tone: waitingCount > 0 ? .needsYou : .neutral)
        }

        // Google Sheets Card
        PrefillCard {
            PrefillSectionTitle("Google Sheets Sync") {
                if model.sheetSettings.spreadsheet != nil {
                    PrefillPillBadge("Connected", tone: .saved, showDot: true)
                } else if model.sheetSettings.webhookURL != nil {
                    PrefillPillBadge("Apps Script", tone: .accent, showDot: true)
                } else {
                    PrefillPillBadge("Not connected")
                }
            }

            HStack(spacing: 8) {
                if let sheet = model.sheetSettings.spreadsheet {
                    Button {
                        NSWorkspace.shared.open(sheet.url)
                    } label: {
                        Label("Open Job Applications Sheet", systemImage: "arrow.up.right.square")
                    }
                    .buttonStyle(PrefillPrimaryButtonStyle())

                    Button("Sync Now") { Task { await model.syncSheetIfNeeded() } }
                        .buttonStyle(PrefillSecondaryButtonStyle())

                    Button("Disconnect") { Task { await model.disconnectGoogleSheet() } }
                        .buttonStyle(PrefillSecondaryButtonStyle())
                } else {
                    Button {
                        Task { await model.connectGoogleSheet() }
                    } label: {
                        Label("Connect Google Sheets (OAuth)", systemImage: "tablecells")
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
                    sheetFix("Google signed you out. Your sheet is still there.", button: "Sign In Again") {
                        await model.signInToGoogleAgain()
                    }
                case .refused(403), .refused(404):
                    sheetFix("Prefill can't open this sheet. It may be deleted.", button: "Make a New Sheet") {
                        await model.connectGoogleSheet()
                    }
                default: EmptyView()
                }
            }

            HStack(spacing: 8) {
                PrefillField("Or paste Apps Script /exec URL", text: $model.sheetWebhookText, icon: "link")
                Button("Save & Sync") { Task { await model.saveWebhookAndSync() } }
                    .buttonStyle(PrefillSecondaryButtonStyle(compact: true))
            }
        }

        // Search bar
        HStack(spacing: 10) {
            PrefillField("Search \(model.applications.count) applications by company, role, site, or answer...", text: $appSearch, icon: "magnifyingglass")
            if !appSearch.isEmpty {
                PrefillPillBadge("\(filteredApplications.count) matches", tone: .accent)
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
                                    PrefillPillBadge("\(app.answers.count) answers")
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
        VStack(alignment: .leading, spacing: 2) {
            Text("Setup & Data")
                .font(PrefillType.display(20))
                .foregroundStyle(PrefillPalette.ink)
            Text("Browser extensions, read-only Contacts import, and local data controls.")
                .font(PrefillType.body(13))
                .foregroundStyle(PrefillPalette.pencil)
        }

        PrefillCard {
            PrefillSectionTitle("Browser & Vault Checklist")

            HStack(spacing: 10) {
                Image(systemName: model.vault.totalItemCount > 0 ? "checkmark.circle.fill" : "circle")
                    .foregroundStyle(model.vault.totalItemCount > 0 ? PrefillPalette.saved : PrefillPalette.pencil)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Read-only Contacts import")
                        .font(PrefillType.body(13.5).weight(.medium))
                        .foregroundStyle(PrefillPalette.ink)
                    Text("Imports your card into your local Vault without modifying Apple Contacts.")
                        .font(PrefillType.body(12))
                        .foregroundStyle(PrefillPalette.pencil)
                }
                Spacer()
                Button("Import Contacts") { Task { await model.importFromContacts() } }
                    .buttonStyle(PrefillSecondaryButtonStyle(compact: true))
            }

            Divider().overlay(PrefillPalette.rule)

            HStack(spacing: 10) {
                let configured = model.browsers.filter(\.configured).map(\.name).joined(separator: ", ")
                Image(systemName: configured.isEmpty ? "circle" : "checkmark.circle.fill")
                    .foregroundStyle(configured.isEmpty ? PrefillPalette.pencil : PrefillPalette.saved)
                VStack(alignment: .leading, spacing: 2) {
                    Text(configured.isEmpty ? "Chrome / Arc native host" : "Native host ready: \(configured)")
                        .font(PrefillType.body(13.5).weight(.medium))
                        .foregroundStyle(PrefillPalette.ink)
                    Text("Load the unpacked ChromeExtension folder in chrome://extensions or arc://extensions.")
                        .font(PrefillType.body(12))
                        .foregroundStyle(PrefillPalette.pencil)
                }
                Spacer()
                Button("Reveal") { model.revealChromeExtensionFolder() }
                    .buttonStyle(PrefillSecondaryButtonStyle(compact: true))
                Button("Copy Path") { model.copyChromeExtensionPath() }
                    .buttonStyle(PrefillPrimaryButtonStyle(compact: true))
            }

            Divider().overlay(PrefillPalette.rule)

            HStack(spacing: 10) {
                Image(systemName: "icloud.fill")
                    .foregroundStyle(PrefillPalette.accentText)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Private iCloud Sync")
                        .font(PrefillType.body(13.5).weight(.medium))
                        .foregroundStyle(PrefillPalette.ink)
                    Text("Syncs VaultV2, Resume PDFs, and ApplicationsV2 between your Mac and iPhone.")
                        .font(PrefillType.body(12))
                        .foregroundStyle(PrefillPalette.pencil)
                }
                Spacer()
                PrefillPillBadge(model.cloudStatus.label, tone: model.cloudStatus.tone, showDot: true)
            }
        }

        PrefillCard {
            PrefillSectionTitle("Danger Zone") {
                PrefillPillBadge("Irreversible", tone: .danger)
            }
            HStack {
                Text("Deletes your local Vault, Resumes, Applications, and private CloudKit zones.")
                    .font(PrefillType.body(13))
                    .foregroundStyle(PrefillPalette.pencil)
                Spacer()
                Button("Delete All Data", role: .destructive) { confirmDelete = true }
                    .buttonStyle(PrefillSecondaryButtonStyle(compact: true))
                    .foregroundStyle(PrefillPalette.danger)
            }
        }
    }
}
