import Foundation
import Testing
@testable import VaultKit

private func tempDir(_ name: String) throws -> URL {
    let dir = FileManager.default.temporaryDirectory.appending(path: "\(name)-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    return dir
}

private func path(_ url: URL) -> String { url.path(percentEncoded: false) }

private func setMode(_ mode: Int, _ url: URL) throws {
    try FileManager.default.setAttributes([.posixPermissions: mode], ofItemAtPath: path(url))
}

private let pdf = Data("%PDF-1.7\nresume".utf8)

private func pin() -> BridgeRequest {
    BridgeRequest(
        type: "recordMutation",
        mutation: VaultMutation(kind: "pinSiteItem", host: "x.com", slotCategory: "email", itemId: "e1")
    )
}

@Suite("Store file safety")
struct StoreFileSafetyTests {
    @Test("A vault this build can't decode is never replaced by an edit")
    func undecodableVaultIsNotReplaced() async throws {
        let store = VaultStore(directory: try tempDir("undecodable"))
        var vault = VaultDocument.empty()
        vault.identity.emails = [EmailEntry(value: "keep@x.com", role: .work)]
        try await store.saveVault(vault)
        let url = await store.vaultURL
        let newer = try String(contentsOf: url, encoding: .utf8)
            .replacingOccurrences(of: #""role":"work""#, with: #""role":"alumni""#)
        try Data(newer.utf8).write(to: url)

        let reply = await BridgeDispatcher(store: store).handle(pin())
        #expect(reply.code == "io_error")
        await #expect(throws: (any Error).self) {
            try await store.addResume(fileName: "r.pdf", label: "R", data: pdf)
        }
        await #expect(throws: (any Error).self) { try await store.saveVault(vault) }
        #expect(try String(contentsOf: url, encoding: .utf8) == newer)
    }

    @Test("Files that exist but can't be read are never replaced")
    func permissionDeniedFilesAreNotReplaced() async throws {
        let store = VaultStore(directory: try tempDir("denied"))
        var vault = VaultDocument.empty()
        vault.identity.emails = [EmailEntry(value: "keep@x.com")]
        try await store.saveVault(vault)
        try await store.saveApplications((1...5).map { SubmittedApplication(host: "\($0).com", path: "/", title: "T") })
        let urls = [await store.vaultURL, await store.applicationsURL]
        for url in urls { try setMode(0, url) }

        _ = await BridgeDispatcher(store: store).handle(pin())
        _ = try? await store.appendApplication(SubmittedApplication(host: "new.com", path: "/", title: "T"))
        _ = try? await store.importLegacy(from: [])
        #expect(await !store.hasLegacyMigrationRun())

        for url in urls { try setMode(0o600, url) }
        #expect(await store.loadVault().identity.emails.count == 1)
        #expect(await store.loadApplications().count == 5)
    }

    @Test("Separate stores over one folder don't lose each other's saves")
    func concurrentStoresKeepEverySave() async throws {
        let dir = try tempDir("concurrent")
        await withTaskGroup(of: Void.self) { group in
            for index in 0..<30 {
                group.addTask {
                    var item = VaultMutation(kind: "queueInboxItem")
                    item.itemKind = "fact"
                    item.label = "Label \(index)"
                    item.value = "\(index)"
                    item.sourceHost = "x.com"
                    let bridge = BridgeDispatcher(store: VaultStore(directory: dir))
                    _ = await bridge.handle(BridgeRequest(type: "recordMutation", mutation: item))
                    let app = SubmittedApplication(host: "\(index).com", path: "/", title: "T")
                    _ = try? await VaultStore(directory: dir).appendApplication(app)
                }
            }
        }
        let store = VaultStore(directory: dir)
        #expect(await store.loadVault().inbox.count == 30)
        #expect(await store.loadApplications().count == 30)
    }

    @Test("A resume keeps its PDF when the delete can't be saved")
    func failedDeleteKeepsPDF() async throws {
        let dir = try tempDir("delete-order")
        let store = VaultStore(directory: dir)
        let meta = try await store.addResume(fileName: "r.pdf", label: "R", data: pdf)
        try setMode(0o555, dir)
        _ = try? await store.deleteResume(id: meta.id)
        try setMode(0o755, dir)
        #expect(await store.loadVault().resumes.count == 1)
        #expect(await store.loadResumeData(resumeId: meta.id) != nil)
    }

    @Test("A file that is not a PDF is refused")
    func resumeMustBePDF() async throws {
        let store = VaultStore(directory: try tempDir("not-a-pdf"))
        await #expect(throws: VaultStoreError.self) {
            try await store.addResume(fileName: "r.pdf", label: "R", data: Data("This is only text.".utf8))
        }
        #expect(await store.loadVault().resumes.isEmpty)
    }

    @Test("Adding the same PDF again keeps one entry and can make it the default")
    func sameResumeTwice() async throws {
        let store = VaultStore(directory: try tempDir("same-resume"))
        let first = try await store.addResume(fileName: "a.pdf", label: "A", data: pdf)
        _ = try await store.addResume(fileName: "b.pdf", label: "B", data: Data("%PDF-other".utf8), makeDefault: true)
        let again = try await store.addResume(fileName: "copy.pdf", label: "Copy", data: pdf, makeDefault: true)
        #expect(again.id == first.id)
        let resumes = await store.loadVault().resumes
        #expect(resumes.count == 2)
        #expect(resumes.filter(\.isDefault).map(\.id) == [first.id])
    }

    @Test("A merge from iCloud reports what it did and never saves over a vault it can't read")
    func mergeOutcomes() async throws {
        let store = VaultStore(directory: try tempDir("merge"))
        var remote = VaultDocument.empty()
        remote.identity.emails = [EmailEntry(value: "a@x.com", role: .work)]
        remote.policies.demographics = "leave"
        let payload = try JSONEncoder().encode(remote)

        // Nothing stored here: iCloud's copy is taken whole, settings included.
        #expect(try await store.loadStoredVault() == nil)
        #expect(try await store.mergeRemoteVault(payload) == .changed)
        #expect(await store.loadVault().policies.demographics == "leave")
        #expect(try await store.mergeRemoteVault(payload) == .unchanged)

        let url = await store.vaultURL
        let text = try #require(String(bytes: payload, encoding: .utf8))
        let newer = Data(text.replacingOccurrences(of: #""work""#, with: #""alumni""#).utf8)
        let before = try Data(contentsOf: url)
        #expect(try await store.mergeRemoteVault(newer) == .unreadable)
        #expect(try Data(contentsOf: url) == before)

        try newer.write(to: url)
        await #expect(throws: VaultStoreError.self) { try await store.loadStoredVault() }
        #expect(try await store.mergeRemoteVault(JSONEncoder().encode(VaultDocument.empty())) == .unreadable)
        #expect(try Data(contentsOf: url) == newer)
        #expect(try await store.mergeRemoteVault(payload) == .changed)
        #expect(await store.loadVault().identity.emails.count == 1)
        let copy = try FileManager.default.contentsOfDirectory(atPath: path(store.directory)).first { $0.contains("unreadable") }
        #expect(try Data(contentsOf: store.directory.appending(path: try #require(copy))) == newer)

        try setMode(0, url)
        #expect(try await store.mergeRemoteVault(payload) == .unreadable)
        try setMode(0o600, url)
        #expect(await store.loadVault().identity.emails.count == 1)
    }

    @Test("Merges and other edits at the same time lose nothing")
    func mergeDuringEdits() async throws {
        let dir = try tempDir("merge-race")
        var remote = VaultDocument.empty()
        remote.links = [LinkEntry(kind: .github, url: "https://github.com/a")]
        let payload = try JSONEncoder().encode(remote)
        try await withThrowingTaskGroup(of: Void.self) { group in
            for index in 0..<20 {
                group.addTask { _ = try await VaultStore(directory: dir).mergeRemoteVault(payload) }
                group.addTask {
                    try await VaultStore(directory: dir).updateVault(recordingEdits: true) {
                        $0.identity.emails.append(EmailEntry(value: "\(index)@x.com"))
                    }
                }
            }
            try await group.waitForAll()
        }
        let saved = await VaultStore(directory: dir).loadVault()
        #expect(saved.identity.emails.count == 20)
        #expect(saved.links.count == 1)
    }

    @Test("A resume deleted on one device takes its PDF with it on the other")
    func deletedResumeFileGoes() async throws {
        let mac = VaultStore(directory: try tempDir("pdf-mac"))
        let phone = VaultStore(directory: try tempDir("pdf-phone"))
        let gone = try await mac.addResume(fileName: "r.pdf", label: "R", data: pdf)
        let kept = try await mac.addResume(fileName: "k.pdf", label: "K", data: Data("%PDF-kept".utf8))
        let shared = await mac.loadVault()
        _ = try await phone.mergeRemoteVault(JSONEncoder().encode(shared))
        for meta in [gone, kept] {
            try await phone.importResumeBlob(sha256: meta.sha256, from: await mac.resumeFileURL(sha256: meta.sha256))
        }
        // A copy that lists no resumes but records no delete removes nothing.
        _ = try await phone.mergeRemoteVault(JSONEncoder().encode(VaultDocument.empty()))
        #expect(await phone.loadResumeData(resumeId: gone.id) != nil)

        try await mac.deleteResume(id: gone.id)
        #expect(await mac.loadVault().deletedResumeHashes == [gone.sha256])
        #expect(try await phone.mergeRemoteVault(JSONEncoder().encode(await mac.loadVault())) == .changed)
        #expect(await !FileManager.default.fileExists(atPath: path(phone.resumeFileURL(sha256: gone.sha256))))
        #expect(await phone.loadResumeData(resumeId: kept.id) != nil)
        #expect(await phone.loadVault().resumes.map(\.isDefault) == [true])
    }

    @Test("The keyboard's copy can be refreshed after Safari saves without it")
    func keyboardRefresh() async throws {
        let dir = try tempDir("kb-vault"), keyboard = try tempDir("kb")
        let app = VaultStore(directory: dir, keyboardDirectory: keyboard)
        var fact = VaultMutation(kind: "upsertFact")
        fact.label = "Notice"
        for value in ["2 weeks", "4 weeks"] {
            fact.value = value
            _ = await BridgeDispatcher(store: VaultStore(directory: dir)).handle(BridgeRequest(type: "recordMutation", mutation: fact))
            await app.refreshKeyboardSnapshot()
            #expect(await app.loadKeyboardSnapshot().items.map(\.value) == [value])
        }
        try Data("{".utf8).write(to: await app.vaultURL)
        await app.refreshKeyboardSnapshot()
        #expect(await app.loadKeyboardSnapshot().items.map(\.value) == ["4 weeks"])
    }

    @Test("An application is still recorded when the vault can't be read")
    func submissionWithUnreadableVault() async throws {
        let store = VaultStore(directory: try tempDir("submission"))
        try Data("{".utf8).write(to: await store.vaultURL)
        var mutation = VaultMutation(kind: "recordSubmission")
        mutation.application = SubmittedApplication(host: "x.com", path: "/", title: "T")
        let reply = await BridgeDispatcher(store: store).handle(BridgeRequest(type: "recordMutation", mutation: mutation))
        #expect(reply.type == "mutationOk")
        #expect(await store.loadApplications().count == 1)
    }

    @Test("Applications stay newest first whatever order they arrive in")
    func applicationsNewestFirst() async throws {
        let store = VaultStore(directory: try tempDir("order"))
        for day in ["03", "01", "02"] {
            _ = try await store.appendApplication(SubmittedApplication(
                id: day, submittedAt: "2026-12-\(day)T00:00:00Z", host: "x.com", path: "/", title: "T"
            ))
        }
        #expect(await store.loadApplications().map(\.id) == ["03", "02", "01"])
    }

    @Test("A v1 item the user deleted stays deleted when the import runs again")
    func importKeepsDeletes() async throws {
        let legacy = try tempDir("legacy-rerun")
        try Data("not json".utf8).write(to: legacy.appending(path: "applications.json"))
        try Data(#"{"values": [{"payload": {"email": {"_0": "old@x.com"}}}]}"#.utf8)
            .write(to: legacy.appending(path: "app-state.json"))
        try Data(#"{"entries": {"f": {"body": {"field": {"_0": {"label": "School", "value": "Old College"}}}}}}"#.utf8)
            .write(to: legacy.appending(path: "card-copy.json"))
        let store = VaultStore(directory: try tempDir("v2-rerun"))
        _ = try await store.importLegacy(from: [legacy])
        let imported = await store.loadVault()
        #expect(imported.identity.emails.count == 1)
        var edited = imported
        edited.identity.emails = []
        edited.education[0].school = "New College"
        try await store.saveUserEdit(edited, previous: imported)

        let again = try await store.importLegacy(from: [legacy])
        let after = await store.loadVault()
        #expect(after.identity.emails.isEmpty)
        #expect(after.education.map(\.school) == ["New College"])
        #expect(again.vaultItems == 0)
        #expect(after.tombstones?["email:old@x.com"]?.hasPrefix("d:") == true)
    }
}
