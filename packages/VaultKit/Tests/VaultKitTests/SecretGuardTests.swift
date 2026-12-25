import Foundation
import Testing
@testable import VaultKit

@Suite("Secret labels")
struct SecretGuardTests {
    private struct Labels: Decodable {
        var secret: [String]
        var ordinary: [String]
    }

    @Test("Agrees with the engine on the shared label list")
    func sharedLabels() throws {
        let packages = URL(filePath: #filePath).appending(path: "../../../..").standardizedFileURL
        let labels = try JSONDecoder().decode(
            Labels.self,
            from: Data(contentsOf: packages.appending(path: "engine/fixtures/secret-labels.json"))
        )
        #expect(labels.secret.filter { !SecretGuard.isSensitiveLabel($0) } == [])
        #expect(labels.ordinary.filter { SecretGuard.isSensitiveLabel($0) } == [])
    }

    @Test("Saved answers to ordinary questions are kept", arguments: [
        "Years of exp", "Secretary experience", "Do you have a BSN?", "Medicare billing experience",
        "CVD process experience", "Employment verification contact", "Tokenization experience",
        "5 digit ZIP code", "Scorecard notes", "Do you have a green card now?", "Six-digit salary history",
        "Czy nie masz pytań?", "Tax files you have prepared", "3-digit country code", "Phone 2-digit country code",
        "3 digit area code", "Social insurance experience", "Do you pay national insurance? Yes / No",
        "Experience with SMS code delivery", "Text code sample link"
    ])
    func ordinaryAnswers(label: String) {
        let app = SubmittedApplication(host: "x.com", path: "/", title: "T", answers: [
            SubmittedFieldAnswer(question: label, answer: "Yes")
        ])
        #expect(SecretGuard.sanitize(app).answers.count == 1)
    }

    @Test("An SS# or passphrase never reaches disk")
    func secretsNotStored() async throws {
        let dir = FileManager.default.temporaryDirectory.appending(path: "secrets-\(UUID().uuidString)")
        let store = VaultStore(directory: dir)
        let bridge = BridgeDispatcher(store: store)
        var submission = VaultMutation(kind: "recordSubmission")
        submission.application = SubmittedApplication(host: "x.com", path: "/", title: "T", answers: [
            SubmittedFieldAnswer(question: "SS#", answer: "123456789"),
            SubmittedFieldAnswer(question: "Passphrase", answer: "made up phrase"),
            SubmittedFieldAnswer(question: "Student number", answer: "987654321")
        ])
        _ = await bridge.handle(BridgeRequest(type: "recordMutation", mutation: submission))
        #expect(await store.loadApplications().first?.answers.map(\.answer) == ["987654321"])
        var fact = VaultMutation(kind: "upsertFact")
        fact.label = "SS#"
        fact.value = "123456789"
        #expect(await bridge.handle(BridgeRequest(type: "recordMutation", mutation: fact)).code == "rejected")
    }
}
