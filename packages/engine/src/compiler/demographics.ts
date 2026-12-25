import type { ControlOption } from "../graph/controls";
import type { DemographicTopic } from "./slots";

export const DEMOGRAPHIC_PATTERN =
  /\bgender|\bsex\b|\brace\b|racial|ethnic|hispanic|latin[oax]|veteran|military status|disabilit|sexual orientation|transgender|lgbt|self.?identif/iu;

const DECLINE_OPT =
  /decline|prefer not|rather not|choose not|not (?:to )?(?:say|answer|disclose|specify|identify(?! (?:as|with)\b))|(?:do not|dont|don t) (?:wish|want) to|wish not|not wish|undisclosed|no answer|not declared/iu;

const NO_OPT = /^(?:no\b|none\b|i am not\b|im not\b|i do not have\b|i dont have\b|not a\b)/iu;
const YES_OPT = /^(?:yes\b|i am\b|im\b|i have\b|i identify\b)/iu;

const TOPIC_MAP: ReadonlyArray<readonly [DemographicTopic, RegExp]> = [
  ["gender", /\bgender|\bsex\b|transgender/iu],
  ["race", /\brace\b|racial|ethnic|hispanic|latin[oax]/iu],
  ["veteran", /veteran|military/iu],
  ["disability", /disabilit/iu],
  ["orientation", /sexual orientation|lgbt/iu],
];

function normOpt(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[’']/gu, "")
    .replace(/[^\p{L}\p{N}.]+/gu, " ")
    .trim();
}

// Clothing sizes mention gender ("Adult gender-neutral") without asking about it.
const APPAREL_SIZE = /\b(?:t-?shirt|shirt|hoodie|jacket|apparel|swag)\b.*\bsize\b|\bsize\b.*\b(?:t-?shirt|shirt|hoodie|jacket|apparel)\b/iu;

// When the label asks a question, only the question decides; an explanation that mentions
// disability ("a track for people who self-identify as disabled") does not.
export function isDemographicQuestion(text: string): boolean {
  const questions = text.match(/[^.?!]*\?/gu);
  return DEMOGRAPHIC_PATTERN.test(questions ? questions.join(" ") : text) && !APPAREL_SIZE.test(text);
}

export function demographicTopicOf(text: string): DemographicTopic {
  return TOPIC_MAP.find(([, re]) => re.test(text))?.[0] ?? "other";
}

export function isDeclineWording(text: string): boolean {
  return DECLINE_OPT.test(normOpt(text));
}

export function isDeclineText(text: string): boolean {
  return isDeclineWording(text) || NO_OPT.test(normOpt(text));
}

export function pickDeclineOption(options: readonly ControlOption[]): number {
  const texts = options.map((opt) => normOpt(opt.text || opt.value));
  const declineIdx = texts.findIndex((t) => DECLINE_OPT.test(t));
  if (declineIdx >= 0) return declineIdx;
  if (!texts.some((t) => YES_OPT.test(t))) return -1;
  return texts.findIndex((t) => NO_OPT.test(t));
}
