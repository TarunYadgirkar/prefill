import CryptoKit
import Foundation

public enum GoogleSheetsOAuth {
    public static let scope = "https://www.googleapis.com/auth/drive.file"
    public static let title = "Job Applications"
    public static let tab = "Applications"
    public static let clientID = "954823334855-u2fe0qpv01c43s86iit84ccfp93o0vem.apps.googleusercontent.com"
    public static let callbackScheme = "com.googleusercontent.apps.954823334855-u2fe0qpv01c43s86iit84ccfp93o0vem"
    public static let redirectURI = "\(callbackScheme):/oauth2redirect"
    private static let notePrefix = "Prefill "

    public struct Tokens: Codable, Sendable, Equatable {
        public let accessToken: String
        public let expiresAt: Date
        public let refreshToken: String?

        public func isFresh(at now: Date) -> Bool {
            expiresAt.timeIntervalSince(now) > 60
        }
    }

    public struct Spreadsheet: Codable, Sendable, Equatable {
        public let id: String
        public let url: URL

        public var isValid: Bool {
            !id.isEmpty && id.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") }
                && url.scheme == "https" && url.host() == "docs.google.com"
        }
    }

    public struct Listing: Sendable, Equatable {
        public let tab: Int
        public let ids: Set<String>
    }

    public enum Failure: LocalizedError, Equatable {
        case unreadable
        case signInNeeded
        case refused(Int)

        public var errorDescription: String? {
            switch self {
            case .unreadable: "Google Sheets sent back something Prefill can't read."
            case .signInNeeded: "Google sign-in didn't work. If you're already connected, disconnect Google Sheets and connect it again."
            case .refused(let status): "Google Sheets turned down the request (error \(status))."
            }
        }
    }

    public static func newVerifier() -> String {
        let bytes = (0..<48).map { _ in UInt8.random(in: 0...255) }
        return base64URL(Data(bytes))
    }

    public static func authorizationURL(verifier: String, state: String) -> URL {
        var comps = URLComponents(string: "https://accounts.google.com/o/oauth2/v2/auth")!
        let challenge = base64URL(Data(SHA256.hash(data: Data(verifier.utf8))))
        comps.queryItems = [
            URLQueryItem(name: "client_id", value: clientID),
            URLQueryItem(name: "redirect_uri", value: redirectURI),
            URLQueryItem(name: "response_type", value: "code"),
            URLQueryItem(name: "scope", value: scope),
            URLQueryItem(name: "code_challenge", value: challenge),
            URLQueryItem(name: "code_challenge_method", value: "S256"),
            URLQueryItem(name: "state", value: state),
            URLQueryItem(name: "access_type", value: "offline"),
            URLQueryItem(name: "prompt", value: "consent")
        ]
        return comps.url!
    }

    public static func code(from callback: URL, state: String) -> String? {
        let items = URLComponents(url: callback, resolvingAgainstBaseURL: false)?.queryItems ?? []
        guard items.first(where: { $0.name == "state" })?.value == state else { return nil }
        return items.first { $0.name == "code" }?.value
    }

    public static func tokenRequest(code: String, verifier: String) -> URLRequest {
        form([
            "code": code,
            "code_verifier": verifier,
            "client_id": clientID,
            "redirect_uri": redirectURI,
            "grant_type": "authorization_code"
        ])
    }

    public static func refreshRequest(refreshToken: String) -> URLRequest {
        form([
            "refresh_token": refreshToken,
            "client_id": clientID,
            "grant_type": "refresh_token"
        ])
    }

    public static func revokeRequest(token: String) -> URLRequest {
        var req = form(["token": token])
        req.url = URL(string: "https://oauth2.googleapis.com/revoke")
        return req
    }

    public static func tokens(from data: Data, keeping refreshToken: String? = nil, now: Date = .now) throws -> Tokens {
        struct Answer: Decodable {
            let access_token: String
            let expires_in: Double
            let refresh_token: String?
        }
        guard let ans = try? JSONDecoder().decode(Answer.self, from: data) else { throw Failure.unreadable }
        return Tokens(
            accessToken: ans.access_token,
            expiresAt: now.addingTimeInterval(ans.expires_in),
            refreshToken: ans.refresh_token ?? refreshToken
        )
    }

    public static func createRequest(token: String) -> URLRequest {
        let header = ApplicationSheet.columns.map { ["userEnteredValue": ["stringValue": $0]] }
        let body: [String: Any] = [
            "properties": ["title": title],
            "sheets": [[
                "properties": ["title": tab, "gridProperties": ["frozenRowCount": 1]],
                "data": [["rowData": [["values": header]]]]
            ]]
        ]
        return json(URL(string: "https://sheets.googleapis.com/v4/spreadsheets")!, token: token, body: body)
    }

    public static func spreadsheet(from data: Data) throws -> Spreadsheet {
        struct Answer: Decodable {
            let spreadsheetId: String
            let spreadsheetUrl: URL
        }
        guard let ans = try? JSONDecoder().decode(Answer.self, from: data) else { throw Failure.unreadable }
        let sheet = Spreadsheet(id: ans.spreadsheetId, url: ans.spreadsheetUrl)
        guard sheet.isValid else { throw Failure.unreadable }
        return sheet
    }

    public static func listingRequest(_ sheetID: String, token: String) -> URLRequest {
        var parts = URLComponents(string: "https://sheets.googleapis.com")!
        parts.path = "/v4/spreadsheets/\(sheetID)"
        parts.queryItems = [
            URLQueryItem(name: "fields", value: "sheets(properties(sheetId,title),data(rowData(values(note))))")
        ]
        var req = URLRequest(url: parts.url!, timeoutInterval: 30)
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        return req
    }

    public static func listing(from data: Data) throws -> Listing {
        guard let answer = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let sheets = answer["sheets"] as? [[String: Any]],
              let sheet = sheets.first(where: { ($0["properties"] as? [String: Any])?["title"] as? String == tab }) ?? sheets.first else {
            throw Failure.unreadable
        }
        let rows = (sheet["data"] as? [[String: Any]] ?? []).flatMap { $0["rowData"] as? [[String: Any]] ?? [] }
        let notes = rows.flatMap { $0["values"] as? [[String: Any]] ?? [] }.compactMap { $0["note"] as? String }
        let ids = notes.filter { $0.hasPrefix(notePrefix) }.map { String($0.dropFirst(notePrefix.count)) }
        let tabID = (sheet["properties"] as? [String: Any])?["sheetId"] as? Int ?? 0
        return Listing(tab: tabID, ids: Set(ids))
    }

    public static func appendRequest(_ applications: [SubmittedApplication], to sheetID: String, tab: Int, token: String) -> URLRequest {
        let rows = applications.map { app -> [String: Any] in
            let cells = ApplicationSheet.row(for: app).cells.enumerated().map { idx, text -> [String: Any] in
                var cell: [String: Any] = ["userEnteredValue": ["stringValue": text]]
                if idx == 0 { cell["note"] = notePrefix + app.id }
                return cell
            }
            return ["values": cells]
        }
        let append: [String: Any] = ["sheetId": tab, "rows": rows, "fields": "userEnteredValue,note"]
        let url = URL(string: "https://sheets.googleapis.com/v4/spreadsheets/\(sheetID):batchUpdate")!
        return json(url, token: token, body: ["requests": [["appendCells": append]]])
    }

    private static func form(_ fields: [String: String]) -> URLRequest {
        var req = URLRequest(url: URL(string: "https://oauth2.googleapis.com/token")!, timeoutInterval: 30)
        req.httpMethod = "POST"
        req.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        var parts = URLComponents()
        parts.queryItems = fields.sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) }
        req.httpBody = Data((parts.percentEncodedQuery ?? "").replacingOccurrences(of: "+", with: "%2B").utf8)
        return req
    }

    private static func json(_ url: URL, token: String, body: [String: Any]) -> URLRequest {
        var req = URLRequest(url: url, timeoutInterval: 30)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.httpBody = try? JSONSerialization.data(withJSONObject: body, options: [.sortedKeys])
        return req
    }

    private static func base64URL(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }
}
