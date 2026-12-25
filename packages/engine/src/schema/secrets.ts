// Hard security boundary: sensitive fields and values (passwords, payment cards,
// CVVs, OTPs, bank accounts, SSNs, passports, typed signatures) never get filled or saved.

export const SENSITIVE_FIELD_PATTERNS: readonly RegExp[] = [
  /(?:card|(?<![a-z0-9])cc|acct).?(?:number|#|no|num|field(?!s)|pan)|0000 ?0000 ?0000 ?0000|1234 ?1234 ?1234 ?1234/iu,
  /verification|card.?identification|security.?code|card.?code|security.?value|security.?number|card.?pin|c-v-v|(?:cvn|cvv|cvc|csc|cvd|ccv)|\bcid\b|cccid/iu,
  /\botp\b|one.?time|verification.code|2fa|six.digit/iu,
  /card.?(?:holder|owner)|name[\W_]?on[\W_]?card|\bname\b.{0,30}\bon (?:the |your )?card\b|(?:card|(?<![a-z0-9])cc).?name|expir|(?<![\p{L}\p{N}_])exp(?![\p{L}\p{N}_])|exp(?:iry|iration)?.?date/iu,
  /(?:credit|debit|payment|billing)[\W_]?card[\W_]?.{0,20}?(?:first|last|middle|full|given|family|sur)?[\W_]?name|(?<![a-z0-9])c(?:ard|c)[\W_]?(?:first|last|middle|full)[\W_]?name|\bname\b.{0,40}\b(?:credit|debit)[\W_]?card|titular de la tarjeta|nom (?:sur|du titulaire de) la carte/iu,
  /password|passwort|passcode|passwd|\bpwd\b|contraseña|mot de passe|\bssn\b|social.?security|secret|\bmfa\b/iu,
  /account.?(?:number|no\b|num|#)|routing|\biban\b|\bbic\b|swift.?code|sort.?code|\bpin\b(?!.?code)|token|(?:backup|recovery|access|auth).?code/iu,
  /national.?id|passport|tax.?id|driver.?s?.?licen[cs]e|\b(?:ein|itin|nin)\b/iu,
  /(?:social|national).?insurance|tax.?file|aadhaa?r|\b(?:cpf|dni|bsn|nie|nif|bsb)\b|nhs.?(?:number|no)|medicare|personnummer|visa.?(?:number|no\b)|transit.?number/iu,
  /steuer.?(?:id|nummer|identifikation)|sozialversicherungs?.?(?:nummer|nr)|pass.?(?:nummer|nr\b)|personalausweis|bankverbindung|(?:bestätigungs|sicherheits).?code/iu,
  /kontonummer|kartennummer|num[eé]ro de (?:carte|compte)|account.?holder|name.?on.?(?:the.?)?account/iu,
  /(?:confirmation|sms|text(?:ed)?|login|sign.?in|security|access).?code|\d.?digit.{0,12}code|security.?(?:answer|question)/iu,
  /(?<![a-z0-9])s\.?s\.?[ _-]?(?:#|(?:no|num|number)(?![a-z]))|(?<![a-z0-9])soc(?:ial)?\.?[ _-]?sec(?![a-z])|(?:digits?|last.?(?:4|four)) of (?:your |the |my )?(?:social|ss)\b(?!.?(?:media|network))|pass.?phrase/iu,
];

export const SIGNATURE_PATTERNS: readonly RegExp[] = [
  /signature|\be-?sign|\bsign (?:your|here|below|this)/iu,
  /\b(?:typing|signing) (?:and signing )?your (?:full |legal |first (?:and|&) last )?name/iu,
  /type your (?:full |legal |first (?:and|&) last )?name (?:to|as) (?:sign|your)/iu,
  /^\W*initials?\W*$|\binitial (?:here|below|each)|your initials/iu,
];

const DOB_LABEL = /\bdob\b|date.?of.?birth|birth.?date/iu;
const SENSITIVE_AUTOCOMPLETE = new Set(["new-password", "current-password", "one-time-code"]);
const SSN_VALUE = /^\s*\d{3}[-\s]\d{2}[-\s]\d{4}\s*$/u;
const CARD_DIGIT_RUN = /^\s*(?:\d[\s-]*){13,19}\s*$/u;

export function isSignatureText(text: string): boolean {
  return SIGNATURE_PATTERNS.some((pattern) => pattern.test(text));
}

// "Given name (as stated in your passport)" asks for a name, not the document. Only that hint
// phrasing on a name field is dropped; "Passport number" and the like stay protected.
const NAME_LABEL = /\bnames?\b|surname/iu;
const ASKS_FOR_ID = /\b(?:number|no|num|nr|id|ssn|card|password|secret|code|doc(?:ument)?)\b|#/iu;
const PASSPORT_HINT =
  /\(?\s*\b(?:exactly\s+)?(?:as|like)\s+(?:(?:it\s+)?(?:is\s+)?(?:stated|shown|written|appears|printed|given|listed|spelled|spelt)\s+)?(?:in|on|per)\s+(?:your |the |my )?passport\b(?!['’_-]|\s*\w)\s*\)?/giu;

// The German word, as in "geben Sie Ihre Telefonnummer ein." or "und ein Anschreiben". Only the first one is dropped, so a
// field also named "ein" stays protected, as does the capitalised EIN.
const GERMAN_EIN =
  /(?<=\b(?:[Gg]eben|[Tt]ragen|[Ll]aden|[Ff]ügen|[Rr]eichen|[Ww]ählen|[Tt]ippen) [Ss]ie\b[^.?!]{0,80}\s)ein(?=\s*[.!:*(]|\s+(?!ein|n(?:um|o\b|r\b)|id\b)\p{L})|(?<=\b(?:und|oder|sowie)\s)ein(?=\s+(?:\p{Ll}+(?:es|er)\s+)?\p{Lu}\p{Ll})/u;

export function isSensitiveLabel(raw: string, allowDob = false): boolean {
  const label = NAME_LABEL.test(raw) && !ASKS_FOR_ID.test(raw) ? raw.replace(PASSPORT_HINT, "") : raw;
  const text = label.replace(GERMAN_EIN, "");
  if (!allowDob && DOB_LABEL.test(text)) return true;
  return SENSITIVE_FIELD_PATTERNS.some((pattern) => pattern.test(text)) || isSignatureText(text);
}

export function isSensitiveAutocomplete(autocomplete: string | null): boolean {
  if (!autocomplete) return false;
  const tokens = autocomplete.toLowerCase().trim().split(/\s+/u);
  return tokens.some((token) => SENSITIVE_AUTOCOMPLETE.has(token) || token.startsWith("cc-"));
}

export function luhnCheck(digits: string): boolean {
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  let alternate = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let n = Number(digits[i]);
    if (Number.isNaN(n)) return false;
    if (alternate) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alternate = !alternate;
  }
  return sum % 10 === 0;
}

export function isSensitiveValue(value: string): boolean {
  if (SSN_VALUE.test(value)) return true;
  if (CARD_DIGIT_RUN.test(value)) {
    const digits = value.replace(/\D/gu, "");
    if (luhnCheck(digits)) return true;
  }
  return false;
}

export function isSignInForm(root: ParentNode): boolean {
  for (const el of root.querySelectorAll("input")) {
    const ac = (el.getAttribute("autocomplete")?.toLowerCase() ?? "").split(/\s+/u);
    // Identifier-first pages (Google, Microsoft, Amazon) ask for the account before showing a password box.
    if (ac.includes("current-password") || ac.includes("username") || ac.includes("webauthn")) return true;
  }
  return false;
}
