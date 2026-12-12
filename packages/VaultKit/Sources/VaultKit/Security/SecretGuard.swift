// These rules predate linting this path; split the file or function when next touched.
// swiftlint:disable force_try line_length
import Foundation

public enum SecretGuard {
    private static let sensitiveLabelPattern = try! NSRegularExpression(
        pattern: #"(password|passwort|passcode|passwd|\bpwd\b|contraseña|mot de passe|\bssn\b|social.?security|cvv|cvc|cvn|csc|ccv|card.?number|card.?holder|expir|routing|account.?number|\biban\b|\bbic\b|swift.?code|sort.?code|passport|driver.?s?.?licen[cs]e|national.?id|tax.?id|\b(?:ein|itin|nin)\b|one.?time|\botp\b|2fa|\bmfa\b|\bsecret\b|\btoken\b|\bpin\b(?!.?code)|security.?(?:code|answer|question)|signature|\be-?sign|^\W*initials?\W*$)"#,
        options: [.caseInsensitive]
    )
    private static let ssnPattern = try! NSRegularExpression(pattern: #"^\s*\d{3}[-\s]\d{2}[-\s]\d{4}\s*$"#)
    private static let cardRunPattern = try! NSRegularExpression(pattern: #"^\s*(?:\d[\s-]*){13,19}\s*$"#)

    public static func isSensitiveLabel(_ label: String) -> Bool {
        let range = NSRange(label.startIndex..<label.endIndex, in: label)
        return sensitiveLabelPattern.firstMatch(in: label, range: range) != nil
    }

    public static func isSensitiveValue(_ value: String) -> Bool {
        let range = NSRange(value.startIndex..<value.endIndex, in: value)
        if ssnPattern.firstMatch(in: value, range: range) != nil { return true }
        if cardRunPattern.firstMatch(in: value, range: range) != nil {
            let digits = value.filter(\.isNumber)
            if luhnCheck(digits) { return true }
        }
        return false
    }

    public static func luhnCheck(_ digits: String) -> Bool {
        guard digits.count >= 13 && digits.count <= 19 else { return false }
        var sum = 0
        var alternate = false
        for char in digits.reversed() {
            guard var n = char.wholeNumberValue else { return false }
            if alternate {
                n *= 2
                if n > 9 { n -= 9 }
            }
            sum += n
            alternate.toggle()
        }
        return sum % 10 == 0
    }

    public static func sanitize(_ application: SubmittedApplication) -> SubmittedApplication {
        var copy = application
        copy.answers = application.answers.filter { !isSensitiveLabel($0.question) && !isSensitiveValue($0.answer) }
        return copy
    }
}
