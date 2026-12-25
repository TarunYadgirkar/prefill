// These rules predate linting this path; split the file or function when next touched.
// swiftlint:disable force_try
import Foundation

public struct SheetSettings: Codable, Sendable, Equatable {
    public var webhookURL: URL?
    public var spreadsheet: GoogleSheetsOAuth.Spreadsheet?
    public var isEnabled: Bool
    public var syncedIds: Set<String>
    public var lastSyncedAt: String?

    public init(
        webhookURL: URL? = nil,
        spreadsheet: GoogleSheetsOAuth.Spreadsheet? = nil,
        isEnabled: Bool = false,
        syncedIds: Set<String> = [],
        lastSyncedAt: String? = nil
    ) {
        self.webhookURL = webhookURL
        self.spreadsheet = spreadsheet
        self.isEnabled = isEnabled
        self.syncedIds = syncedIds
        self.lastSyncedAt = lastSyncedAt
    }

    public func waiting(_ applications: [SubmittedApplication]) -> [SubmittedApplication] {
        applications.filter { !syncedIds.contains($0.id) }
    }

    private var destination: String? { spreadsheet?.id ?? webhookURL?.absoluteString }

    // A new sheet has none of the earlier rows, so everything is sent again. Both kinds of sheet skip rows they list.
    public mutating func setDestination(spreadsheet: GoogleSheetsOAuth.Spreadsheet?, webhookURL: URL?) {
        let previous = destination
        self.spreadsheet = spreadsheet
        self.webhookURL = webhookURL
        if destination == nil { isEnabled = false }
        guard destination != previous else { return }
        syncedIds = []
        lastSyncedAt = nil
    }
}

public enum ApplicationSheet {
    public static let columns = ["Date applied", "Company", "Role", "Type", "Status", "Last update", "Found in", "Email"]

    public struct Row: Codable, Sendable, Equatable {
        public let id: String
        public let cells: [String]
    }

    private struct Upload: Encodable {
        let rows: [Row]
    }

    private struct Reply: Decodable {
        let added: [String]?
        let skipped: [String]?
        let error: String?
    }

    private static let webhookPathPattern = try! NSRegularExpression(pattern: #"^/macros/s/[A-Za-z0-9_-]+/exec$"#)

    public static func validatedWebhookURL(_ raw: String) -> URL? {
        guard let url = URL(string: raw.trimmingCharacters(in: .whitespacesAndNewlines)),
              url.scheme == "https",
              url.host() == "script.google.com",
              url.user() == nil,
              url.password() == nil,
              url.port == nil,
              url.query() == nil,
              url.fragment() == nil else {
            return nil
        }
        let path = url.path()
        let range = NSRange(path.startIndex..<path.endIndex, in: path)
        guard webhookPathPattern.firstMatch(in: path, range: range) != nil else { return nil }
        return url
    }

    // submittedAt is in UTC, which is already tomorrow on a US evening.
    public static func day(of submittedAt: String, in zone: TimeZone = .current) -> String {
        guard let date = (try? Date(submittedAt, strategy: .iso8601))
            ?? (try? Date(submittedAt, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))) else {
            return String(submittedAt.prefix(10))
        }
        return date.formatted(Date.ISO8601FormatStyle(timeZone: zone).year().month().day())
    }

    public static func row(for application: SubmittedApplication) -> Row {
        let day = day(of: application.submittedAt)
        let (company, role) = companyAndRole(application)
        let kind = roleKind(role)
        let found = "Prefill: https://\(application.host)\(application.path)"
        return Row(
            id: application.id,
            cells: [day, company, role, kind, "Applied", day, found, application.emailUsed ?? ""]
        )
    }

    // Code.gs reads this many rows of a request and ignores the rest.
    static let batchSize = 200

    // Sends until nothing is waiting, since more can be recorded during a request. Returns how many the sheet took.
    public static func sendWaiting(
        isolation: isolated (any Actor)? = #isolation,
        _ waiting: () -> [SubmittedApplication],
        send: ([SubmittedApplication]) async throws -> Set<String>,
        didSend: (Set<String>) async throws -> Void
    ) async throws -> Int {
        var count = 0
        while true {
            let batch = waiting().prefix(batchSize)
            guard !batch.isEmpty else { return count }
            let sent = try await send(Array(batch)).intersection(batch.map(\.id))
            // Settings may have been cleared or pointed elsewhere while the request was running.
            try Task.checkCancellation()
            guard !sent.isEmpty else { return count }
            try await didSend(sent)
            count += sent.count
        }
    }

    public static func request(for applications: [SubmittedApplication], to url: URL) -> URLRequest? {
        guard let safeURL = validatedWebhookURL(url.absoluteString) else { return nil }
        var req = URLRequest(url: safeURL, timeoutInterval: 30)
        req.httpMethod = "POST"
        req.setValue("text/plain; charset=utf-8", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONEncoder().encode(Upload(rows: applications.map(row)))
        return req
    }

    // Returns the ids the script added or already had.
    public static func send(_ applications: [SubmittedApplication], toScript url: URL) async throws -> Set<String> {
        guard let req = request(for: applications, to: url) else { throw URLError(.badURL) }
        let (data, _) = try await URLSession.shared.data(for: req)
        return try parseSyncedIds(from: data)
    }

    public static func parseSyncedIds(from data: Data) throws -> Set<String> {
        guard let reply = try? JSONDecoder().decode(Reply.self, from: data) else {
            throw NSError(domain: "ApplicationSheet", code: 1, userInfo: [NSLocalizedDescriptionKey: "Google Sheets sent back something Prefill can't read."])
        }
        if let err = reply.error {
            throw NSError(domain: "ApplicationSheet", code: 2, userInfo: [NSLocalizedDescriptionKey: err])
        }
        return Set((reply.added ?? []) + (reply.skipped ?? []))
    }

    public static func exportCSV(_ applications: [SubmittedApplication]) -> String {
        func escape(_ raw: String) -> String {
            let neutralized: String
            // Not by character: a joiner after the "=" makes one character of both.
            if let first = raw.unicodeScalars.first, "=+-@\t\r\n".unicodeScalars.contains(first) {
                neutralized = "'\(raw)"
            } else {
                neutralized = raw
            }
            let needsQuote = neutralized.contains { $0 == "," || $0 == "\"" || $0.isNewline }
            return needsQuote ? "\"\(neutralized.replacingOccurrences(of: "\"", with: "\"\""))\"" : neutralized
        }
        var lines = [columns.map(escape).joined(separator: ",")]
        for app in applications {
            lines.append(row(for: app).cells.map(escape).joined(separator: ","))
        }
        return lines.joined(separator: "\n")
    }

    private static let boardsByPath: Set<String> = ["greenhouse.io", "lever.co", "ashbyhq.com", "workable.com"]
    private static let countrySuffixes: Set<String> = ["co", "com", "org", "net", "ac", "gov", "edu"]
    private static let icimsHostWords: Set<String> = ["us", "uk", "ca", "eu", "careers", "career", "jobs", "external"]

    public static func companyAndRole(_ application: SubmittedApplication) -> (String, String) {
        let host = application.host.lowercased()
        if host.hasSuffix("icims.com") {
            return (company(host: host, path: application.path), icimsRole(application))
        }
        let title = application.title.replacingOccurrences(of: "Job Application for ", with: "")
        for sep in [" @ ", " at "] {
            if let range = title.range(of: sep, options: .backwards) {
                return (String(title[range.upperBound...]), String(title[..<range.lowerBound]))
            }
        }
        if host.hasSuffix("lever.co"), let range = title.range(of: " - ") {
            return (String(title[..<range.lowerBound]), String(title[range.upperBound...]))
        }
        return (company(host: host, path: application.path), title)
    }

    private static func icimsRole(_ application: SubmittedApplication) -> String {
        let segments = application.path.split(separator: "/")
        guard segments.count > 2, segments[0] == "jobs",
              let slug = String(segments[2]).removingPercentEncoding, !slug.isEmpty else {
            return application.title
        }
        let heading = String(application.title.split(separator: "|").first ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: #" in [^|]*$"#, with: "", options: .regularExpression)
        let norm = { (text: String) in text.lowercased().filter { $0.isLetter || $0.isNumber } }
        let parts = heading.components(separatedBy: " - ")
        if let match = parts.first(where: { norm($0) == norm(slug) }) {
            return match
        }
        let words = slug.replacingOccurrences(of: "---", with: " - ").replacingOccurrences(of: "-", with: " ")
        return words.prefix(1).uppercased() + words.dropFirst()
    }

    private static func company(host: String, path: String) -> String {
        let labels = host.split(separator: ".").map(String.init)
        let domain = labels.count >= 2 ? labels.suffix(2).joined(separator: ".") : host
        let slug: String?
        if boardsByPath.contains(domain), !path.hasPrefix("/embed/") {
            slug = path.split(separator: "/").first.map(String.init)
        } else if domain == "myworkdayjobs.com" {
            slug = labels.first
        } else if domain == "icims.com" {
            slug = labels.first.map { label in
                label.split(separator: "-").filter { !icimsHostWords.contains(String($0)) }.joined(separator: "-")
            }
        } else {
            let hasCountrySuffix = labels.count > 2 && labels[labels.count - 1].count == 2
                && countrySuffixes.contains(labels[labels.count - 2])
            slug = labels.dropLast(hasCountrySuffix ? 2 : 1).last ?? labels.first
        }
        return (slug ?? host).split(whereSeparator: { $0 == "-" || $0 == "_" })
            .map { $0.prefix(1).uppercased() + $0.dropFirst() }
            .joined(separator: " ")
    }

    private static func roleKind(_ role: String) -> String {
        let lower = role.lowercased()
        if lower.contains("intern") || lower.contains("co-op") { return "Internship" }
        if lower.contains("fellowship") || lower.contains("hackathon") { return "Program" }
        return "Job"
    }
}
