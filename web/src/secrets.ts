import { isSensitiveText } from "./classify";

// The last check before anything a page holds is sent to the app: an answer is dropped when
// its question reads as sensitive (password, SSN, card, bank, government ID, codes) or when
// the value itself looks like a secret, whatever the label says. Labels can be missing or
// odd ("Your ID", a nearby heading), so the value is checked too.

// 123-45-6789, 123 45 6789 or 123456789: the separators, if any, match on both sides, so a
// ZIP+4 (94582-1234) or a phone number doesn't count.
const SSN = /^\s*\d{3}([- ]?)\d{2}\1\d{4}\s*$/u;
// A payment card number: 13 to 19 digits, maybe grouped, that pass the Luhn check.
const CARD = /^\s*\d(?:[ -]?\d){12,18}\s*$/u;

function passesLuhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i += 1) {
    let digit = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return sum % 10 === 0;
}

export function looksLikeSecret(value: string): boolean {
  if (SSN.test(value)) return true;
  return CARD.test(value) && passesLuhn(value.replace(/\D/gu, ""));
}

// A birth date is fine to keep (Tarun's call, Nov 15), so its words alone never make a question secret.
const BIRTH_DATE = /\bdob\b|date.?of.?birth|birth.?date|\bbirthday\b/giu;

export function isBirthDateQuestion(question: string): boolean {
  return new RegExp(BIRTH_DATE.source, "iu").test(question) && !isSensitiveText([[question.replace(BIRTH_DATE, " ")]]);
}

export function isSecret(question: string, answer: string): boolean {
  return isSensitiveText([[question.replace(BIRTH_DATE, " ")]]) || looksLikeSecret(answer);
}
