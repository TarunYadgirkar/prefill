import Foundation

private struct LegacyApplication: Decodable {
    struct Field: Decodable {
        let question: String
        let answer: String
    }
    struct File: Decodable {
        let question: String
        let name: String
    }
    let id: UUID
    let date: Date
    let host: String
    let path: String
    let title: String
    let fields: [Field]
    let files: [File]
}

// v1's saved applications, and the ones its extension had queued for the app.
extension LegacyPrefillMigrator {
    static func migrateApplications(from data: Data) -> [SubmittedApplication]? {
        (try? JSONDecoder().decode([LegacyApplication].self, from: data)).map { combined($0.map(application)) }
    }

    // Applications the v1 extension queued for its app to pick up, less the ones the user deleted. v1 kept the
    // deleted list beside applications.json, which can be in another folder than the queue.
    static func queuedApplications(in directories: [URL]) -> (applications: [SubmittedApplication], failedReads: [String]) {
        struct Events: Decodable { let applications: [LegacyApplication]? }
        var failed: [String] = []
        func read(_ name: String) -> [(url: URL, data: Data)] {
            directories.map { $0.appending(path: name) }.compactMap { url in
                guard FileManager.default.fileExists(atPath: url.path(percentEncoded: false)) else { return nil }
                if let data = try? Data(contentsOf: url) { return (url, data) }
                failed.append(url.path(percentEncoded: false))
                return nil
            }
        }
        // v1 itself replaced a queue that didn't decode, so one never holds up the migration.
        let queue = (read("ext-events.json") + read("Store/ext-events.json")).flatMap {
            (try? JSONDecoder().decode(Events.self, from: $0.data))?.applications ?? []
        }
        guard !queue.isEmpty else { return ([], failed) }
        var deleted = Set<UUID>()
        let readable = failed.count
        for (url, data) in read("applications-removed.json") {
            if let ids = try? JSONDecoder().decode(Set<UUID>.self, from: data) {
                deleted.formUnion(ids)
            } else {
                failed.append(url.path(percentEncoded: false))
            }
        }
        guard failed.count == readable else { return ([], failed) }
        return (queue.filter { !deleted.contains($0.id) }.map(application), failed)
    }

    // One record per id, newest first. A later step's answers replace earlier ones to the same question.
    static func combined(_ applications: [SubmittedApplication]) -> [SubmittedApplication] {
        Dictionary(grouping: applications, by: \.id).values.compactMap { steps in
            steps.sorted { $0.submittedAt < $1.submittedAt }.reduce(nil) { (earlier: SubmittedApplication?, step) in
                guard let earlier else { return step }
                var out = step
                let asked = Set(step.answers.map(\.question))
                out.answers = earlier.answers.filter { !asked.contains($0.question) } + step.answers
                out.emailUsed = step.emailUsed ?? earlier.emailUsed
                out.resumeFileName = step.resumeFileName ?? earlier.resumeFileName
                return out
            }
        }
        .sorted { $0.submittedAt > $1.submittedAt }
    }

    private static func application(_ item: LegacyApplication) -> SubmittedApplication {
        let emailUsed = item.fields.first {
            $0.question.lowercased().contains("email") && $0.answer.contains("@")
        }?.answer
        return SecretGuard.sanitize(SubmittedApplication(
            id: item.id.uuidString,
            submittedAt: ISO8601DateFormatter().string(from: item.date),
            host: item.host,
            path: item.path,
            title: item.title,
            emailUsed: emailUsed,
            resumeFileName: resumeName(in: item.files),
            answers: item.fields.map { SubmittedFieldAnswer(question: $0.question, answer: $0.answer) }
        ))
    }

    private static func resumeName(in files: [LegacyApplication.File]) -> String? {
        func names(_ text: String, _ pattern: String) -> Bool {
            text.range(of: pattern, options: [.regularExpression, .caseInsensitive]) != nil
        }
        let resume = "resume|résumé|(?<![a-z])cv(?![a-z])"
        let others = files.filter { !names("\($0.question) \($0.name)", "cover.?letter") }
        return (files.first { names($0.question, resume) } ?? others.first { names($0.name, resume) } ?? others.first)?.name
    }
}
