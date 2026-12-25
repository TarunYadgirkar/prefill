// These rules predate linting this path; split the file or function when next touched.
// swiftlint:disable force_try
import Foundation

public enum SecretGuard {
    // Follows packages/engine/src/schema/secrets.ts. Saved applications are checked again on every load and a match
    // is dropped for good, so patterns there that also hit ordinary questions ("Years of exp", "BSN") are narrower here.
    private static let sensitiveLabelPattern = try! NSRegularExpression(
        pattern: [
            #"(?:card|(?<![a-z0-9])cc|acct).?(?:number|#|no\b|num\b|pan\b)|0000 ?0000 ?0000 ?0000|1234 ?1234 ?1234 ?1234"#,
            #"card.?(?:identification|verification)|verification.?(?:code|number|value|pin)|card.?(?:code|pin)|c-v-v|cvn|cvv|cvc|csc|ccv"#,
            #"\bcvd\b.?(?:code|number|no\b)|^\W*cvd\W*$|\bcid\b|cccid|security.?(?:code|value|number|answer|question)"#,
            #"\botp\b|one.?time|2fa|(?:six|\d).?digit(?!.{0,12}(?:zip|postal|country|area)).{0,12}code"#,
            #"card.?(?:holder|owner)|name[\W_]?on[\W_]?card|\bname\b.{0,30}\bon (?:the |your )?card\b|(?:card|(?<![a-z0-9])cc).?name"#,
            #"expir|^\W*exp\W*$|\bexp\b.{0,3}(?:date|mm)|exp.?date"#,
            #"(?:credit|debit|payment|billing)[\W_]?card[\W_]?.{0,20}?name|(?<![a-z0-9])c(?:ard|c)[\W_]?(?:first|last|middle|full)[\W_]?name"#,
            #"\bname\b.{0,40}\b(?:credit|debit)[\W_]?card|titular de la tarjeta|nom (?:sur|du titulaire de) la carte"#,
            #"password|passwort|passcode|passwd|\bpwd\b|contraseña|mot de passe|\bssn\b|social.?security|\bsecret\b|\bmfa\b"#,
            #"account.?(?:number|no\b|num\b|#)|account.?holder|name.?on.?(?:the.?)?account|routing|\biban\b|\bbic\b"#,
            #"swift.?code|sort.?code|\bpin\b(?!.?code)|\btoken\b"#,
            #"(?:backup|recovery|access|auth|confirmation|sms|text(?:ed)?|login|sign.?in).?code(?!.(?:delivery|samples?)\b)"#,
            #"national.?id|passport|tax.?id|driver.?s?.?licen[cs]e|\b(?:ein|itin|nin)\b"#,
            #"(?:social|national).?insurance(?:.{0,12}(?:number|#|\bid\b)|.?n(?:o|um|r)\b)|^\W*(?:social|national).?insurance\W*$"#,
            #"tax.?file\b|aadhaa?r|\b(?:cpf|dni|nif|bsb|(?-i:NIE))\b|\bbsn\b.{0,3}(?:number|nummer|no\b|#)"#,
            #"nhs.?(?:number|no\b)|medicare.?(?:number|no\b|card|id\b|#)|personnummer|visa.?(?:number|no\b)|transit.?number"#,
            #"steuer.?(?:id|nummer|identifikation)|sozialversicherungs?.?(?:nummer|nr)|pass.?(?:nummer|nr\b)"#,
            #"personalausweis|bankverbindung|(?:bestätigungs|sicherheits).?code"#,
            #"kontonummer|kartennummer|num[eé]ro de (?:carte|compte)"#,
            #"(?<![a-z0-9])s\.?s\.?[ _-]?(?:#|(?:no|num|number)(?![a-z]))|(?<![a-z0-9])soc(?:ial)?\.?[ _-]?sec(?![a-z])"#,
            #"(?:digits?|last.?(?:4|four)) of (?:your |the |my )?(?:social|ss)\b(?!.?(?:media|network))|pass.?phrase"#,
            #"signature|\be-?sign|\bsign (?:your|here|below|this)|^\W*initials?\W*$|\binitial (?:here|below|each)|your initials"#,
            #"\b(?:typing|signing) (?:and signing )?your (?:full |legal |first (?:and|&) last )?name"#,
            #"type your (?:full |legal |first (?:and|&) last )?name (?:to|as) (?:sign|your)"#
        ].joined(separator: "|"),
        options: [.caseInsensitive]
    )
    // "Given name (as stated in your passport)" asks for a name, not the document.
    private static let nameLabelPattern = try! NSRegularExpression(pattern: #"\bnames?\b|surname"#, options: [.caseInsensitive])
    private static let asksForIDPattern = try! NSRegularExpression(
        pattern: #"\b(?:number|no|num|nr|id|ssn|card|password|secret|code|doc(?:ument)?)\b|#"#,
        options: [.caseInsensitive]
    )
    private static let passportHintPattern = try! NSRegularExpression(
        pattern: #"\(?\s*\b(?:exactly\s+)?(?:as|like)\s+"#
            + #"(?:(?:it\s+)?(?:is\s+)?(?:stated|shown|written|appears|printed|given|listed|spelled|spelt)\s+)?"#
            + #"(?:in|on|per)\s+(?:your |the |my )?passport\b(?!['’_-]|\s*\w)\s*\)?"#,
        options: [.caseInsensitive]
    )
    private static let ssnPattern = try! NSRegularExpression(pattern: #"^\s*\d{3}[-\s]\d{2}[-\s]\d{4}\s*$"#)
    private static let cardRunPattern = try! NSRegularExpression(pattern: #"^\s*(?:\d[\s-]*){13,19}\s*$"#)

    public static func isSensitiveLabel(_ label: String) -> Bool {
        func range(_ text: String) -> NSRange { NSRange(text.startIndex..<text.endIndex, in: text) }
        func matches(_ pattern: NSRegularExpression) -> Bool { pattern.firstMatch(in: label, range: range(label)) != nil }
        guard matches(sensitiveLabelPattern) else { return false }
        guard matches(nameLabelPattern), !matches(asksForIDPattern) else { return true }
        let text = passportHintPattern.stringByReplacingMatches(in: label, range: range(label), withTemplate: "")
        return sensitiveLabelPattern.firstMatch(in: text, range: range(text)) != nil
    }

    // A box the keyboard must not type into. `contentType` is the raw value of a UITextContentType.
    public static func isSecretBox(isSecure: Bool, contentType: String?) -> Bool {
        isSecure || ["password", "new-password", "one-time-code"].contains(contentType)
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
