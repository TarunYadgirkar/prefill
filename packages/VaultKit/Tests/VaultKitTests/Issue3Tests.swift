import Foundation
import Testing
@testable import VaultKit

extension BridgeDispatcher {
    // The type of the reply, which is all the extension looks at after a save.
    func record(_ mutation: VaultMutation) async -> String {
        await handle(BridgeRequest(type: "recordMutation", mutation: mutation)).type
    }
}

extension SubmittedApplication {
    static func made(_ id: String, title: String = "Engineer at Acme", _ answers: [String: String] = [:]) -> SubmittedApplication {
        SubmittedApplication(
            id: id, submittedAt: "2026-12-24T18:00:00Z", host: "jobs.example.com", path: "/apply", title: title,
            answers: answers.sorted { $0.key < $1.key }.map { SubmittedFieldAnswer(question: $0.key, answer: $0.value) }
        )
    }
}

// The cases of GitHub issue 3 that the vault decides, by their numbers there.
@Suite("Issue 3: the vault")
final class Issue3Tests {
    private let dir = FileManager.default.temporaryDirectory.appending(path: "issue3-\(UUID().uuidString)")
    private let store: VaultStore

    init() throws {
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        store = VaultStore(directory: dir)
    }

    deinit { try? FileManager.default.removeItem(at: dir) }

    private var saved: VaultDocument {
        var vault = VaultDocument.empty()
        vault.identity.givenName = "Alex"
        vault.identity.familyName = "Rivera"
        vault.identity.emails = [EmailEntry(id: "e", value: "alex@example.com")]
        vault.identity.phones = [PhoneEntry(id: "p", value: "+1 (510) 555-0134")]
        vault.education = [EducationEntry(id: "s", school: "UC Berkeley", major: "Math")]
        vault.facts = [FactEntry(id: "f", label: "Notice period", value: "2 weeks", updatedAt: "2026-12-01T00:00:00Z")]
        return vault
    }

    // MARK: - A vault file that cannot be read

    private let damaged = Data(#"{"version":1,"identity":{"givenName":"Al"#.utf8)

    @Test("10: opening the app twice on a damaged vault keeps its bytes and has nothing to send to iCloud")
    func damagedVault() async throws {
        try damaged.write(to: await store.vaultURL)
        for _ in 1...2 {
            let app = VaultStore(directory: dir)
            _ = try? await app.importLegacy(from: [])
            _ = try? await app.normalizeStoredVault()
            #expect(await app.hasUndecodableFiles())
            #expect(await app.cloudItems().present.isEmpty)
            #expect((try? await app.vaultUpload(replacing: nil)) == nil)
        }
        #expect(try Data(contentsOf: await store.vaultURL) == damaged)
    }

    @Test("33: browser writes onto a damaged vault leave its bytes, and iCloud's copy brings everything back")
    func damagedVaultThenBrowserWrite() async throws {
        try damaged.write(to: await store.vaultURL)
        let bridge = BridgeDispatcher(store: store)
        let fact = VaultMutation(kind: "upsertFact", value: "5", label: "Team size")
        for mutation in [
            VaultMutation(kind: "pinSiteItem", host: "example.com", slotCategory: "email", itemId: "e"),
            VaultMutation(kind: "setHostMuted", host: "news.example.com", muted: true), fact
        ] { #expect(await bridge.record(mutation) == "error") }
        #expect(try Data(contentsOf: await store.vaultURL) == damaged)
        #expect(await store.cloudItems().present.isEmpty)

        #expect(try await store.mergeRemoteVault(JSONEncoder().encode(saved)) == .changed)
        #expect(await store.loadVault().identity == saved.normalizingPhones().identity)
        let files = try FileManager.default.contentsOfDirectory(atPath: dir.path(percentEncoded: false))
        let copy = try #require(files.first { $0.hasPrefix("vault-v2.unreadable") })
        #expect(try Data(contentsOf: dir.appending(path: copy)) == damaged)
        #expect(await bridge.record(fact) == "mutationOk")
        #expect(await store.loadVault().facts.map(\.value) == ["2 weeks", "5"])
    }

    // MARK: - Edits in two places

    @Test("11: an answer saved in Safari while the app is open, and a phone number edited in the app, both stay")
    func safariWhileTheAppIsOpen() async throws {
        try await store.saveVault(saved)
        let shown = await store.loadVault()
        let safari = BridgeDispatcher(store: VaultStore(directory: dir))
        #expect(await safari.record(VaultMutation(kind: "upsertFact", value: "5", label: "Team size")) == "mutationOk")
        var edited = shown
        edited.identity.phones[0].value = "+1 (510) 555-0199"
        try await store.saveUserEdit(edited, previous: shown)

        let reopened = await VaultStore(directory: dir).loadVault()
        #expect(reopened.facts.map(\.value) == ["2 weeks", "5"])
        #expect(reopened.identity.phones.map(\.value) == ["5105550199"])
    }

    // What a device does with iCloud's one vault record when it is online: merge it, then send the result.
    private func sync(_ device: VaultStore, _ cloud: inout Data) async throws {
        _ = try await device.mergeVaultFromCloud(cloud)
        cloud = try #require(try await device.vaultUpload(replacing: cloud)).payload
        await device.vaultMatchedCloud()
    }

    private func summary(_ vault: VaultDocument) -> [String] {
        [vault.identity.fullName] + vault.education.map(\.major) + vault.facts.map(\.value).sorted()
            + vault.identity.emails.map(\.value).sorted() + vault.identity.phones.map(\.value).sorted()
    }

    @Test("12: two offline devices end up the same whichever reconnects first, and stay so", arguments: [true, false])
    func offlineEdits(macFirst: Bool) async throws {
        let (mac, phone) = (VaultStore(directory: dir.appending(path: "mac")), VaultStore(directory: dir.appending(path: "phone")))
        var cloud = try JSONEncoder().encode(saved)
        for device in [mac, phone] { try await sync(device, &cloud) }

        var edit = await phone.loadVault()
        edit.identity.givenName = "Alexa"
        edit.education[0].major = "Physics"
        edit.identity.phones[0].value = "+1 (510) 555-0177"
        edit.identity.emails.append(EmailEntry(value: "alexa@example.com"))
        try await phone.saveUserEdit(edit, previous: await phone.loadVault())
        try await Task.sleep(for: .milliseconds(5))
        edit = await mac.loadVault()
        edit.identity.givenName = "Alexis"
        edit.education[0].major = "Computer Science"
        edit.identity.phones[0].value = "+1 (510) 555-0199"
        edit.facts.append(FactEntry(label: "Team size", value: "5"))
        try await mac.saveUserEdit(edit, previous: await mac.loadVault())

        let order = macFirst ? [mac, phone] : [phone, mac]
        for device in order + order { try await sync(device, &cloud) }
        let expected = [
            "Alexis Rivera", "Computer Science", "2 weeks", "5", "alex@example.com", "alexa@example.com",
            "5105550177", "5105550199"
        ]
        #expect(summary(await mac.loadVault()) == expected)
        #expect(summary(await phone.loadVault()) == expected)

        // Relaunching sends each copy again. Nothing may move.
        for device in order.reversed() { try await sync(VaultStore(directory: device.directory), &cloud) }
        #expect(summary(await mac.loadVault()) == expected)
        #expect(summary(try JSONDecoder().decode(VaultDocument.self, from: cloud)) == expected)
    }

    @Test("19: iCloud sending back what this device already has adds nothing")
    func reconnect() async throws {
        try await store.saveVault(saved)
        try await store.saveApplications([.made("one"), .made("two")])
        let vault = await store.loadVault()
        #expect(vault.merged(with: vault) == vault)
        for id in ["one", "two"] { _ = try await store.appendApplication(.made(id)) }
        #expect(await store.loadApplications().map(\.id) == ["one", "two"])
    }

    // MARK: - The inbox and resumes

    @Test("52: three forms sent at once queue a new email, phone and link once each, and save all three applications")
    func inboxOnce() async {
        let bridge = BridgeDispatcher(store: store)
        await withTaskGroup(of: String.self) { group in
            for (index, typed) in [("+1 (510) 555-0134", "github"), ("510-555-0134", "portfolio"), ("5105550134", "github")].enumerated() {
                let queued = [("email", "Email", "New@example.com"), ("phone", "Phone", typed.0), ("link", typed.1, "https://github.com/alex")]
                let items = queued.map { kind, label, value in
                    VaultMutation(kind: "queueInboxItem", value: value, label: label, itemKind: kind, sourceHost: "\(index).example.com")
                }
                for mutation in items + [VaultMutation(kind: "recordSubmission", application: .made("\(index)"))] {
                    group.addTask { await bridge.record(mutation) }
                }
            }
            for await type in group { #expect(type == "mutationOk") }
        }
        #expect(await store.loadVault().inbox.map(\.kind).sorted() == ["email", "link", "phone"])
        #expect(await store.loadApplications().map(\.id).sorted() == ["0", "1", "2"])
    }

    private func found(_ id: String, _ label: String = "Email") -> InboxEntry {
        InboxEntry(id: id, kind: "email", label: label, value: "new@example.com", sourceHost: "a.example.com")
    }

    @Test("52: an email two devices each picked up is approved once", arguments: [["1", "2"], ["2", "1"]])
    func inboxOnBothDevices(ids: [String]) async throws {
        let (mac, phone) = (VaultStore(directory: dir.appending(path: "mac")), VaultStore(directory: dir.appending(path: "phone")))
        var cloud = try JSONEncoder().encode(saved)
        for (device, id) in zip([mac, phone], ids) {
            let item = found(id)
            try await device.updateVault(recordingEdits: true) { $0.inbox = [item] }
        }
        // The Mac still has its own copy when the phone approves.
        for device in [mac, phone] { try await sync(device, &cloud) }

        let before = await phone.loadVault()
        var approved = before
        approved.approve(try #require(before.inbox.first))
        try await phone.saveUserEdit(approved, previous: before)
        for device in [phone, mac, phone] { try await sync(device, &cloud) }
        for device in [mac, phone] {
            #expect(await device.loadVault().inbox.isEmpty)
            #expect(await device.loadVault().identity.emails.map(\.value).contains("new@example.com"))
        }
    }

    // Older versions keep a card per label, and send their copy again until every id is here or marked as deleted.
    @Test("52: a device with an older version stops sending an email found under two labels")
    func inboxUnderTwoLabels() async throws {
        var vault = saved
        vault.inbox = [found("1")]
        try await store.saveVault(vault)
        vault.inbox = [found("2"), found("3", "E-mail address")]
        _ = try await store.mergeVaultFromCloud(try JSONEncoder().encode(vault))
        let merged = await store.loadVault()
        #expect(merged.inbox.map(\.id).sorted() == ["1", "3"])
        #expect(merged.tombstones?["inbox:2"]?.hasPrefix("d:") == true)
    }

    @Test("52: the same answer to two questions is two things to approve")
    func inboxAnswers() async {
        let bridge = BridgeDispatcher(store: store)
        for label in ["Willing to travel?", "Willing to relocate?", "Willing to travel?"] {
            let item = VaultMutation(kind: "queueInboxItem", value: "Yes", label: label, itemKind: "fact", sourceHost: "a.example.com")
            #expect(await bridge.record(item) == "mutationOk")
        }
        #expect(await store.loadVault().inbox.map(\.label) == ["Willing to relocate?", "Willing to travel?"])
    }

    @Test("53: a resume deleted on the Mac leaves the iPhone with its PDF, also when the PDF arrives late")
    func deletedResume() async throws {
        let (mac, phone) = (VaultStore(directory: dir.appending(path: "mac")), VaultStore(directory: dir.appending(path: "phone")))
        let pdf = Data("%PDF-1.7\nresume".utf8)
        let meta = try await mac.addResume(fileName: "r.pdf", label: "R", data: pdf)
        _ = try await phone.addResume(fileName: "other.pdf", label: "Other", data: Data("%PDF-1.7\nother".utf8))
        var cloud = try JSONEncoder().encode(await mac.loadVault())
        try await sync(phone, &cloud)
        let source = await mac.resumeFileURL(sha256: meta.sha256)
        let upload = dir.appending(path: "asset.pdf")
        try FileManager.default.copyItem(at: source, to: upload)
        try await phone.importResumeBlob(sha256: meta.sha256, from: upload)
        #expect(await phone.loadVault().resumes.count == 2)

        try await sync(mac, &cloud)
        try await mac.deleteResume(id: meta.id)
        try await sync(mac, &cloud)
        try await sync(phone, &cloud)
        let onPhone = await phone.resumeFileURL(sha256: meta.sha256).path(percentEncoded: false)
        #expect(await phone.loadVault().resumes.map(\.label) == ["Other"])
        #expect(!FileManager.default.fileExists(atPath: onPhone))
        try await phone.importResumeBlob(sha256: meta.sha256, from: upload)
        #expect(!FileManager.default.fileExists(atPath: onPhone))
        #expect(await phone.cloudItems().present.keys.filter { $0.hasPrefix("resume-") }.count == 1)
    }
}
