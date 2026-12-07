import Foundation

public struct SubmittedFieldAnswer: Codable, Sendable, Equatable {
    public var question: String
    public var answer: String
    public var slotKey: String?

    public init(question: String, answer: String, slotKey: String? = nil) {
        self.question = question
        self.answer = answer
        self.slotKey = slotKey
    }
}

public struct SubmittedApplication: Codable, Sendable, Equatable, Identifiable {
    public var id: String
    public var submittedAt: String
    public var host: String
    public var path: String
    public var title: String
    public var emailUsed: String?
    public var resumeFileName: String?
    public var answers: [SubmittedFieldAnswer]

    public init(
        id: String = UUID().uuidString,
        submittedAt: String = ISO8601DateFormatter().string(from: Date()),
        host: String,
        path: String,
        title: String,
        emailUsed: String? = nil,
        resumeFileName: String? = nil,
        answers: [SubmittedFieldAnswer] = []
    ) {
        self.id = id
        self.submittedAt = submittedAt
        self.host = host
        self.path = path
        self.title = title
        self.emailUsed = emailUsed
        self.resumeFileName = resumeFileName
        self.answers = answers
    }
}
