#if os(macOS)
import Darwin
import Foundation
import Security

nonisolated public enum CodeIdentity {
    public static let expectedTeamID = "5AKJYZ7USP"

    public static func isSignedByTeam(auditToken: audit_token_t, teamID: String = expectedTeamID) -> Bool {
        var token = auditToken
        let tokenData = Data(bytes: &token, count: MemoryLayout<audit_token_t>.size)
        var code: SecCode?
        let attrs: [String: Any] = [kSecGuestAttributeAudit as String: tokenData]
        guard SecCodeCopyGuestWithAttributes(nil, attrs as CFDictionary, [], &code) == errSecSuccess,
              let guest = code else {
            return false
        }
        let reqString = "anchor apple generic and certificate leaf[subject.OU] = \"\(teamID)\"" as CFString
        var requirement: SecRequirement?
        guard SecRequirementCreateWithString(reqString, [], &requirement) == errSecSuccess,
              let req = requirement else {
            return false
        }
        return SecCodeCheckValidityWithErrors(guest, [], req, nil) == errSecSuccess
    }
}
#endif
