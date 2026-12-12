// These rules predate linting this path; split the file or function when next touched.
// swiftlint:disable line_length
import Foundation
#if canImport(FoundationModels)
import FoundationModels
#endif

public actor VaultIntelligence {
    public init() {}

    public nonisolated static var isAvailable: Bool {
        #if canImport(FoundationModels)
        if #available(iOS 26, macOS 26, *) {
            if case .available = SystemLanguageModel.default.availability { return true }
        }
        #endif
        return false
    }

    public func bindQuestions(_ questions: [UnmappedQuestion], slotNames: [String]) async -> [String: ModelBinding] {
        guard !questions.isEmpty, !slotNames.isEmpty else { return [:] }
        #if canImport(FoundationModels)
        if #available(iOS 26, macOS 26, *), Self.isAvailable {
            var results: [String: ModelBinding] = [:]
            for q in questions.prefix(12) {
                let prompt = """
                Question: \(q.label)
                Section: \(q.heading ?? "General")
                Choices: \(q.options.prefix(8).joined(separator: " | "))
                Available profile keys: \(slotNames.joined(separator: ", "))
                """
                let session = LanguageModelSession(
                    model: SystemLanguageModel.default,
                    instructions: "Match a questionnaire field to one profile key if it asks for the exact same fact. Reply verdict use with the key name, needsNew if none apply, or unsure."
                )
                if let reply = try? await session.respond(to: prompt, generating: SlotChoice.self).content {
                    results[q.key] = ModelBinding(
                        verdict: reply.verdict,
                        slotKey: reply.verdict == "use" ? reply.slotKey : nil,
                        modelVariant: "apple-on-device"
                    )
                }
            }
            return results
        }
        #endif
        return [:]
    }
}

#if canImport(FoundationModels)
@available(iOS 26, macOS 26, *)
@Generable
private struct SlotChoice {
    @Guide(.anyOf(["use", "needsNew", "unsure"]))
    let verdict: String
    @Guide(description: "The exact profile key when verdict is use, otherwise none")
    let slotKey: String
}
#endif
