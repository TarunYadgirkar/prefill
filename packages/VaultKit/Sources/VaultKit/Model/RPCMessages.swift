import Foundation

public struct UnmappedQuestion: Codable, Sendable, Equatable {
    public var key: String
    public var label: String
    public var heading: String?
    public var options: [String]

    public init(key: String, label: String, heading: String? = nil, options: [String] = []) {
        self.key = key
        self.label = label
        self.heading = heading
        self.options = options
    }
}

public struct VaultMutation: Codable, Sendable, Equatable {
    public var kind: String
    public var host: String?
    public var slotCategory: String?
    public var itemId: String?
    public var questionKey: String?
    public var value: String?
    public var slotKey: String?
    public var label: String?
    public var matchWords: [String]?
    public var scope: String?
    public var source: String?
    public var itemKind: String?
    public var question: String?
    public var sourceHost: String?
    public var muted: Bool?
    public var application: SubmittedApplication?
    public var fileName: String?
    public var base64: String?
}

public struct BridgeRequest: Codable, Sendable, Equatable {
    public var type: String
    public var host: String?
    public var resumeId: String?
    public var questions: [UnmappedQuestion]?
    public var mutation: VaultMutation?
    // Ask for part of a resume; without both, the reply holds the whole file.
    public var offset: Int?
    public var length: Int?
}

public struct BridgeResponse: Codable, Sendable, Equatable {
    public var type: String
    public var vault: VaultDocument?
    public var intelligenceAvailable: Bool?
    public var applicationCount: Int?
    public var resumeId: String?
    public var fileName: String?
    public var mimeType: String?
    public var base64: String?
    public var bindings: [String: ModelBinding]?
    public var code: String?
    public var message: String?
    public var total: Int?

    public static func snapshot(_ vault: VaultDocument, intelligenceAvailable: Bool, applicationCount: Int) -> BridgeResponse {
        BridgeResponse(
            type: "snapshot",
            vault: vault,
            intelligenceAvailable: intelligenceAvailable,
            applicationCount: applicationCount
        )
    }

    public static func resumeData(id: String, fileName: String, mimeType: String, base64: String, total: Int? = nil) -> BridgeResponse {
        BridgeResponse(type: "resumeData", resumeId: id, fileName: fileName, mimeType: mimeType, base64: base64, total: total)
    }

    public static func resolved(_ bindings: [String: ModelBinding]) -> BridgeResponse {
        BridgeResponse(type: "resolvedQuestions", bindings: bindings)
    }

    public static func mutationOk(_ vault: VaultDocument) -> BridgeResponse {
        BridgeResponse(type: "mutationOk", vault: vault)
    }

    public static func error(code: String, message: String) -> BridgeResponse {
        BridgeResponse(type: "error", code: code, message: message)
    }
}
