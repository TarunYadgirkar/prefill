import Foundation
import Testing
@testable import VaultKit

@Suite("Saving over a draft")
struct DraftReplacementTests {
    @Test("An answer saved from a form replaces the draft and stops being one")
    func savedAnswerIsNotADraft() async throws {
        let store = VaultStore(directory: FileManager.default.temporaryDirectory.appending(path: "draft-\(UUID().uuidString)"))
        var vault = VaultDocument.empty()
        vault.facts = [FactEntry(id: "d", label: "Why us", value: "Dear Acme", source: "draft", updatedAt: "2025-01-01T00:00:00Z")]
        try await store.saveVault(vault)
        let response = await BridgeDispatcher(store: store).handle(BridgeRequest(
            type: "recordMutation",
            mutation: VaultMutation(kind: "upsertFact", value: "Great team", label: "Why us", source: "application")
        ))
        #expect(response.type == "mutationOk")
        let facts = await store.loadVault().facts
        #expect(facts.map(\.value) == ["Great team"])
        #expect(facts.map(\.source) == ["application"])
    }
}
