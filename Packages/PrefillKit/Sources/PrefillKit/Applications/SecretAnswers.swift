import Foundation

// The app's own check, behind the extension's (web/src/secrets.ts): an answer is a secret when
// its question asks for one (password, SSN, card, bank, government ID) or when the value looks
// like an SSN or a card number whatever the question says. Such answers never go into the
// archive, and a record saved before this check is deleted (here and in iCloud) on launch.
public enum SecretAnswers {
    private static var questions: [Regex<Substring>] {
        [
            #/password|passcode|passwd|\bpwd\b|secret|security.?(?:answer|question|code)|\bpin\b/#,
            #/\bssn\b|social.?security|\bsin\b|\b(?:ein|itin|tin)\b|tax.?(?:id|payer)|passport/#,
            #/driver.?s?.?licen[cs]e|national.?id|\b(?:cvv|cvc|csc)\b|routing|\biban\b/#,
            #/(?:card|\bcc).?(?:number|#|no\b|num)|account.?(?:number|no\b|num|#)/#
        ].map { $0.ignoresCase() }
    }

    // 123-45-6789, 123 45 6789 or 123456789, with the same separator on both sides, so a ZIP+4
    // or a phone number doesn't count.
    private static var ssn: some RegexComponent { #/\s*\d{3}([- ]?)\d{2}\1\d{4}\s*/# }
    private static var card: some RegexComponent { #/\s*\d(?:[ -]?\d){12,18}\s*/# }

    public static func isSecret(question text: String, answer: String) -> Bool {
        questions.contains { text.firstMatch(of: $0) != nil } || looksLikeSecret(answer)
    }

    public static func looksLikeSecret(_ value: String) -> Bool {
        if value.wholeMatch(of: ssn) != nil { return true }
        guard value.wholeMatch(of: card) != nil else { return false }
        return passesLuhn(value.filter(\.isWholeNumber))
    }

    private static func passesLuhn(_ digits: String) -> Bool {
        let sum = digits.reversed().enumerated().reduce(0) { total, item in
            guard let digit = item.element.wholeNumberValue else { return total }
            let doubled = item.offset.isMultiple(of: 2) ? digit : digit * 2
            return total + (doubled > 9 ? doubled - 9 : doubled)
        }
        return sum.isMultiple(of: 10)
    }
}

extension SubmittedApplication {
    public var holdsSecret: Bool {
        fields.contains { SecretAnswers.isSecret(question: $0.question, answer: $0.answer) }
    }

    // The same record with every secret answer left out.
    var withoutSecrets: SubmittedApplication {
        guard holdsSecret else { return self }
        let kept = fields.filter { !SecretAnswers.isSecret(question: $0.question, answer: $0.answer) }
        let request = ApplicationRequest(id: id, host: host, path: path, title: title, fields: kept, files: files)
        return SubmittedApplication(date: date, request: request)
    }
}
