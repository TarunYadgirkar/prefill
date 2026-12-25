import type { ControlOption } from "../graph/controls";
import type { AddressEntry, DegreeLevel } from "../schema/vault";
import { MONTH_NAMES, normalizeText, statePairs } from "./formatters";

export interface OptionMatch {
  index: number;
  fits: number;
}

const SYNONYMS: ReadonlyArray<readonly string[]> = [
  ["united states", "united states of america", "usa", "us", "u.s.", "u.s.a.", "america",
    "vereinigte staaten", "vereinigte staaten von amerika", "etats unis", "etats unis damerique", "estados unidos", "stati uniti"],
  ["united kingdom", "uk", "u.k.", "gbr", "great britain", "britain", "england"],
  ["canada", "ca", "can"],
  ["mexico", "estados unidos mexicanos"],
  ["india", "in"],
  ["yes", "y", "true"],
  ["no", "n", "false"],
  ...statePairs().map(([code, name]) => [name.toLowerCase(), code.toLowerCase()]),
];

const FILLER = new Set([
  "of", "the", "and", "at", "in", "for", "a", "an",
  "university", "college", "school", "institute",
]);

function significantWords(text: string): string[] {
  return normalizeText(text)
    .replace(/\./gu, "")
    .split(" ")
    .filter((w) => w !== "" && !FILLER.has(w));
}

function expandSynonyms(answer: string): string[] {
  const key = normalizeText(answer);
  const related = SYNONYMS.filter((group) => group.includes(key)).flat();
  return [key, ...related];
}

const DEGREE_LEVEL_MATCHERS: Record<DegreeLevel, RegExp> = {
  high_school: /^(?:high school|secondary|ged)\b/u,
  associate: /^associates?(?: degree)?$/u,
  bachelors: /^(?:undergraduate\s*\/?\s*bachelors?|bachelors?(?:\s+degree)?(?:\s*\(?b\.?a\.?\s*\/?\s*b\.?s\.?\)?)?|undergraduate)$/u,
  masters: /^(?:masters?(?:\s+degree)?(?:\s*\(?m\.?a\.?\s*\/?\s*m\.?s\.?\)?)?|graduate)$/u,
  mba: /^(?:m\.?b\.?a\.?|master of business administration.*)$/u,
  phd: /^(?:ph\.?d\.?|doctorate|doctor of philosophy.*)$/u,
  other: /^other$/u,
};

export function matchDegreeLevelOption(options: readonly ControlOption[], level: DegreeLevel, fullName: string): OptionMatch {
  const exact = matchOption(options, fullName);
  if (exact.index >= 0 && exact.fits === 1) return exact;

  const re = DEGREE_LEVEL_MATCHERS[level];
  const levelHits = options
    .map((opt, index) => ({
      index,
      matches: [opt.text, opt.value].map(normalizeText).some((t) => re.test(t)),
    }))
    .filter((x) => x.matches);

  if (levelHits.length === 1) {
    return { index: levelHits[0]!.index, fits: 1 };
  }
  if (levelHits.length > 1) {
    return { index: levelHits[0]!.index, fits: levelHits.length };
  }
  return exact;
}

export function matchMonthOption(options: readonly ControlOption[], month: number): OptionMatch {
  if (month < 1 || month > 12) return { index: -1, fits: 0 };
  const full = MONTH_NAMES[month - 1]!.toLowerCase();
  const abbr = full.slice(0, 3);
  const num = String(month);
  const padded = num.padStart(2, "0");
  return chooseOption(options, [full, abbr, padded, num]);
}

const DIAL_CODE = /(?<=\p{L}.*)\(?\+\d[\d-]*\)?|\(?\+\d[\d-]*\)?(?=.*\p{L})/gu;

function scoreOption(option: ControlOption, answer: string): number {
  const candidates = expandSynonyms(answer);
  // "United States (+1)" is the United States; the dialing code is not part of its name.
  const texts = [option.text.slice(0, 300).replace(DIAL_CODE, " "), option.value].map(normalizeText).filter(Boolean);
  if (texts.some((t) => candidates.includes(t))) return 1;
  const namesAnother = (t: string): boolean => SYNONYMS.some((group) => group.includes(t));
  if (texts.some((t) => !namesAnother(t) && candidates.some((c) => t.startsWith(`${c} `)))) return 0.9;

  const wanted = new Set(significantWords(answer));
  if (wanted.size === 0) return 0;
  let best = 0;
  for (const t of texts) {
    const have = significantWords(t);
    const shared = have.filter((w) => wanted.has(w)).length;
    const ratio = shared / Math.max(wanted.size, have.length);
    if (ratio > best) best = ratio;
  }
  return best > 0.5 ? best * 0.8 : 0;
}

const AMBIGUOUS_MARGIN = 0.1;

export function matchOption(options: readonly ControlOption[], answer: string): OptionMatch {
  const scores = options.map((opt) => scoreOption(opt, answer));
  const best = Math.max(0, ...scores);
  if (best === 0) return { index: -1, fits: 0 };
  const index = scores.indexOf(best);
  if (best === 1) return { index, fits: 1 };
  const fits = scores.filter((s) => s > 0 && best - s < AMBIGUOUS_MARGIN).length;
  return { index, fits };
}

export function chooseOption(options: readonly ControlOption[], answers: readonly string[]): OptionMatch {
  let bestMatch: OptionMatch = { index: -1, fits: 0 };
  for (const answer of answers) {
    const m = matchOption(options, answer);
    if (m.index >= 0 && m.fits === 1) return m;
    if (m.fits > 1 && bestMatch.fits === 0) bestMatch = m;
  }
  return bestMatch;
}

// An address suggestion for another building or ZIP shares most of its words with the saved address.
export function isOtherAddress(suggestion: string, address: AddressEntry): boolean {
  const words = normalizeText(suggestion).split(" ");
  const houseNumber = /^\s*(\d+\w*)\b/u.exec(address.street)?.[1]?.toLowerCase();
  if (houseNumber !== undefined && !words.includes(houseNumber)) return true;
  const zip = /^\d{5}/u.exec(address.postalCode.trim())?.[0];
  const shownZips = words.filter((w, i) => /^\d{5}$/u.test(w) && !(i === 0 && w === houseNumber));
  return zip !== undefined && shownZips.length > 0 && !shownZips.includes(zip);
}
