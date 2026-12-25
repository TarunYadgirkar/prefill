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

    // MARK: - Edits in two places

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
