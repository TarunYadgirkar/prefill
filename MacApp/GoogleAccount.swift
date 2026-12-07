import AppKit
import Foundation
import Security
import VaultKit

@MainActor
final class GoogleAccount {
    private static let service = "com.tarunyadgirkar.prefill.google"
    private var tokens: GoogleSheetsOAuth.Tokens?
    private var pending: CheckedContinuation<URL, any Error>?

    static var isSignedIn: Bool { storedRefreshToken() != nil }

    func signIn() async throws {
        let verifier = GoogleSheetsOAuth.newVerifier()
        let state = UUID().uuidString
        let url = GoogleSheetsOAuth.authorizationURL(verifier: verifier, state: state)
        pending?.resume(throwing: CancellationError())
        let callback = try await withCheckedThrowingContinuation { continuation in
            pending = continuation
            NSWorkspace.shared.open(url)
        }
        guard let code = GoogleSheetsOAuth.code(from: callback, state: state) else {
            throw GoogleSheetsOAuth.Failure.signInNeeded
        }
        let data = try await Self.data(GoogleSheetsOAuth.tokenRequest(code: code, verifier: verifier))
        let fresh = try GoogleSheetsOAuth.tokens(from: data, now: .now)
        guard let refresh = fresh.refreshToken else { throw GoogleSheetsOAuth.Failure.signInNeeded }
        try Self.storeRefreshToken(refresh)
        tokens = fresh
    }

    func handle(_ url: URL) {
        guard url.scheme == GoogleSheetsOAuth.callbackScheme, let pending else { return }
        self.pending = nil
        pending.resume(returning: url)
    }

    func accessToken() async throws -> String {
        if let tokens, tokens.isFresh(at: .now) { return tokens.accessToken }
        guard let refresh = Self.storedRefreshToken() else { throw GoogleSheetsOAuth.Failure.signInNeeded }
        let data = try await Self.data(GoogleSheetsOAuth.refreshRequest(refreshToken: refresh))
        let fresh = try GoogleSheetsOAuth.tokens(from: data, keeping: refresh, now: .now)
        tokens = fresh
        return fresh.accessToken
    }

    func send(_ make: (String) -> URLRequest) async throws -> Data {
        do {
            return try await Self.data(make(accessToken()))
        } catch GoogleSheetsOAuth.Failure.refused(401) {
            tokens = nil
            return try await Self.data(make(accessToken()))
        }
    }

    func signOut() {
        tokens = nil
        if let refresh = Self.storedRefreshToken() {
            Task.detached { _ = try? await URLSession.shared.data(for: GoogleSheetsOAuth.revokeRequest(token: refresh)) }
        }
        _ = SecItemDelete(Self.query() as CFDictionary)
    }

    private static func data(_ request: URLRequest) async throws -> Data {
        let (data, response) = try await URLSession.shared.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            if request.url?.host() == "oauth2.googleapis.com", [400, 401].contains(status) {
                throw GoogleSheetsOAuth.Failure.signInNeeded
            }
            throw GoogleSheetsOAuth.Failure.refused(status)
        }
        return data
    }

    private static func query() -> [CFString: Any] {
        [
            kSecClass: kSecClassGenericPassword,
            kSecAttrService: service,
            kSecAttrAccount: "refresh-token",
            kSecUseDataProtectionKeychain: true,
        ]
    }

    private static func storeRefreshToken(_ token: String) throws {
        let value = [kSecValueData: Data(token.utf8)] as CFDictionary
        var status = SecItemUpdate(query() as CFDictionary, value)
        if status == errSecItemNotFound {
            var item = query()
            item[kSecValueData] = Data(token.utf8)
            item[kSecAttrAccessible] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            status = SecItemAdd(item as CFDictionary, nil)
        }
        guard status == errSecSuccess else { throw GoogleSheetsOAuth.Failure.signInNeeded }
    }

    private static func storedRefreshToken() -> String? {
        var lookup = query()
        lookup[kSecReturnData] = true
        lookup[kSecMatchLimit] = kSecMatchLimitOne
        var item: CFTypeRef?
        guard SecItemCopyMatching(lookup as CFDictionary, &item) == errSecSuccess, let data = item as? Data else {
            return nil
        }
        return String(data: data, encoding: .utf8)
    }
}
