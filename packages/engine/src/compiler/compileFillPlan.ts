import { detectAtsPlatform, type AtsPlatform } from "../adapters/atsFrames";
import { cleanText, TITLE_BREAK, type ControlOption } from "../graph/controls";
import type { FormGraph, FormNode } from "../graph/formGraph";
import { parseBool, parseJurisdiction } from "../schema/legacyImport";
import type { CandidateChoice, DegreeLevel, EmailRole, FactEntry, LinkKind, VaultDocument } from "../schema/vault";
import { pickDeclineOption } from "./demographics";
import { fitPhoneForNode, formatAddressPart, formatYearMonth, MONTH_NAMES, normalizeText, stateName } from "./formatters";
import { chooseOption, matchDegreeLevelOption, matchMonthOption, matchOption, type OptionMatch } from "./optionMatcher";
import { asksFax, asksTwoWorkQuestions, DENIED, isInWorkHistory, resolveNodeSlot, SPONSORSHIP_RE, WITHOUT_SPONSORSHIP } from "./slotResolver";
import type { SemanticSlot } from "./slots";
import { jobCountryOf } from "./workCountry";

export type PlanAction = "fill" | "decline" | "need_you" | "leave" | "sensitive";

export interface PlannedSlot {
  node: FormNode;
  slot: SemanticSlot;
  action: PlanAction;
  slotKey: string;
  chosen?: CandidateChoice;
  alternatives: CandidateChoice[];
  reason: string;
  selectedOptionIndex?: number;
  matchTexts?: string[];
  ambiguousFits?: number;
}

export interface FillPlan {
  platform: AtsPlatform;
  host: string;
  slots: PlannedSlot[];
  readyCount: number;
  declineCount: number;
  needYouCount: number;
}

const COMPLETED_DEGREE = /\b(?:obtained|completed|earned|attained|received|achieved|awarded)\b/iu;
const ASKS_DETAIL = /\b(?:detail|explain|describe|elaborate|list)/iu;
const YES_NO_VALUE = /^\s*(?:yes|no)\s*$/iu;

const FACT_FILLERS = new Set([
  "a", "an", "the", "of", "for", "and", "or", "to", "in", "on", "at", "by", "with", "from",
  "your", "you", "my", "our", "us", "we", "i", "me", "did", "do", "does", "how", "what", "which",
  "where", "when", "who", "is", "are", "was", "were", "be", "please", "enter", "select", "choose",
  "provide", "about", "this", "that", "if", "any", "required", "optional", "e", "g", "eg",
]);

function singularize(word: string): string {
  return word.length > 3 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word;
}

// "a US citizen" names the country; "hear about us" does not.
const UNITED_STATES = /\bU\.?S\.?(?:A\b\.?)?(?![\p{L}\p{N}])|\bUnited States(?: of America)?\b/gu;

function significantTokens(text: string): Set<string> {
  const parts = text
    .replace(UNITED_STATES, " usa ")
    .replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u);
  return new Set(parts.filter((p) => p !== "" && !FACT_FILLERS.has(p)).map(singularize));
}

// "Please use a personal (non-school) email" names school only to rule it out.
const ROLE_WORD = String.raw`(?:school|university|college|student|academic|work|business|company|corporate|office|\.edu)`;
const NEGATED_ROLE = new RegExp(
  String.raw`\b(?:non|not|no|don'?t use|do not use)(?:\s+(?:a|an|your|use))*[-\s]+${ROLE_WORD}(?:\s*(?:,|/|or|and)\s*${ROLE_WORD})*\b`,
  "giu",
);

function emailRoleAsked(rawLabel: string): EmailRole | undefined {
  const ruledOut = rawLabel.match(NEGATED_ROLE)?.map(emailRoleNamed) ?? [];
  const role = emailRoleNamed(rawLabel.replace(NEGATED_ROLE, " "));
  // "Student Email (do not use a school email)" rules out the role its first word suggests.
  return role && ruledOut.includes(role) ? "personal" : role;
}

function emailRoleNamed(label: string): EmailRole | undefined {
  if (/\b(?:school|university|college|student|academic)\b|\.edu\b/iu.test(label)) return "school";
  if (/\b(?:work|business|company|corporate|office)\b/iu.test(label)) return "work";
  if (/\bpersonal\b/iu.test(label)) return "personal";
  return undefined;
}

function rankByPin<T extends CandidateChoice>(choices: T[], vault: VaultDocument, host: string, category: string): T[] {
  const pin = vault.memory.sitePins.find((p) => p.host === host && p.slotCategory === category);
  if (!pin) return choices;
  const pinnedIdx = choices.findIndex((c) => c.itemId === pin.itemId);
  if (pinnedIdx < 0) return choices;
  const pinned = { ...choices[pinnedIdx]!, isPinned: true, provenance: `Pinned on ${host.split("/")[0]!}` };
  return [pinned, ...choices.slice(0, pinnedIdx), ...choices.slice(pinnedIdx + 1)];
}

function slotKeyOf(slot: SemanticSlot): string {
  switch (slot.kind) {
    case "identity.address":
      return `${slot.kind}.${slot.part}`;
    case "link":
      return `link.${slot.types.join("+")}`;
    case "education.school":
    case "education.degree":
    case "education.major":
    case "education.minor":
    case "education.gpa":
    case "education.startMonth":
    case "education.startYear":
    case "education.endMonth":
    case "education.endYear":
    case "education.endDate":
    case "experience.company":
    case "experience.title":
    case "experience.startMonth":
    case "experience.startYear":
    case "experience.endMonth":
    case "experience.endYear":
      return `${slot.kind}.${String(slot.index)}`;
    case "workAuth.authorized":
    case "workAuth.sponsorship":
    case "workAuth.unsponsored":
      return `${slot.kind}.${slot.jurisdiction}`;
    case "demographic":
      return `demographic.${slot.topic}`;
    case "fact":
      return `fact.${cleanText(slot.questionText)}`;
    default:
      return slot.kind;
  }
}

// Older versions saved the answer to a long question under the question cut at a word.
export function factLabel(question: string): string {
  const q = question.trim();
  if (q.length <= 60) return q;
  const cut = q.lastIndexOf(" ", 60);
  return cut > 0 ? q.slice(0, cut) : q.slice(0, 60);
}

const hasSameWords = (a: Set<string>, b: Set<string>): boolean => a.size === b.size && [...a].every((w) => b.has(w));
const savedAs = (question: string): Set<string>[] => [question, factLabel(question)].map(significantTokens);

function isSameQuestion(savedLabel: string, question: string): boolean {
  const saved = significantTokens(savedLabel);
  return saved.size > 0 && savedAs(question).some((words) => hasSameWords(words, saved));
}

// The same question whatever it is about: "How did you hear about us / this job / Acme?"
const HEARD_ABOUT = /\b(?:how|where) (?:did|have) you (?:\w+ )?(?:hear|heard|learn|learned|find out) (?:about|of)(?: [^\s?.,:(*]+){1,5}\s*(?:[?.:(*]|$)/iu;

function matchFacts(questionText: string, facts: readonly FactEntry[]): FactEntry[] {
  const cleaned = questionText
    .replace(/\(\s*(?:e\.?\s?g\b\.?|for example|for instance|such as|examples?\b)[^)]*\)/giu, " ")
    .replace(/^\s*\(?\d+[.):]\s+/u, "");
  // Help text after the question does not make it another question.
  const [firstSentence] = cleaned.split(/(?<=[?!]|\p{Ll}\.)\s+/u);
  const asked = [cleaned, firstSentence ?? ""].map(significantTokens);
  const same = savedAs(questionText);
  const scored = facts
    .map((fact) => {
      const [label, ...others] = [fact.label, ...fact.matchWords].map(significantTokens);
      const known = new Set([label!, ...others].flatMap((words) => [...words]));
      const isMostOf = (page: Set<string>): boolean => [...page].filter((w) => known.has(w)).length * 2 > page.size;
      const isAsked = (words: Set<string>): boolean => asked.some((page) => [...words].every((w) => page.has(w)) && isMostOf(page));
      const isSame = same.some((words) => hasSameWords(words, label!)) || (HEARD_ABOUT.test(fact.label) && HEARD_ABOUT.test(cleaned));
      const score = isSame ? label!.size : Math.max(0, ...[label!, ...others].filter(isAsked).map((words) => words.size));
      return { fact, score };
    })
    .filter((x) => x.score > 0);
  if (scored.length === 0) return [];
  const max = Math.max(...scored.map((x) => x.score));
  return scored.filter((x) => x.score === max).map((x) => x.fact);
}

// A work entry holds both answers, so an import that found only one of them left it as a fact.
function workFactChoices(name: "work authorization" | "sponsorship", jurisdiction: string, vault: VaultDocument): CandidateChoice[] {
  return vault.facts
    .filter((f) => f.label.replace(/\(.*/u, "").trim().toLowerCase() === name && parseJurisdiction(f.label) === jurisdiction)
    .map((f) => {
      const answer = parseBool(f.value);
      return {
        id: f.id,
        value: answer === undefined ? f.value : answer ? "Yes" : "No",
        displayLabel: f.label,
        provenance: "Vault · Saved answer",
        slotCategory: "workAuth",
      };
    });
}

const ASKS_USERNAME = /\b(?:user.?name|handle|user.?id)\b/iu;
const ASKS_LINK = /\b(?:url|links?|profile page)\b/iu;

function linkUsername(url: string): string {
  return url.replace(/[?#].*$/u, "").replace(/\/+$/u, "").split("/").at(-1) ?? "";
}

function formatLinkValue(url: string, fullUrl: boolean): string {
  return fullUrl ? url : url.replace(/^https?:\/\//iu, "").replace(/\/$/u, "");
}

const SCHOOL_LEVELS: ReadonlyArray<readonly [DegreeLevel, RegExp]> = [
  ["high_school", /\b(?:high|secondary) ?school\b/iu],
  ["bachelors", /\bundergrad|\bbachelor/iu],
  ["masters", /\bgraduate\b|\bmaster/iu],
  ["phd", /\bph\.?d\b|doctora/iu],
];

function factChoices(facts: readonly FactEntry[]): CandidateChoice[] {
  return facts.map((f) => ({ id: f.id, itemId: f.id, value: f.value, displayLabel: f.label, provenance: "Vault · Saved answer", slotCategory: "fact" }));
}

// Work text like "US citizen" or "Will need H-1B" is no clear yes or no, so the user decides.
const isUnclear = (c: CandidateChoice): boolean => c.slotCategory === "workAuth" && parseBool(c.value) === undefined;

const isSavedAnswer = (choices: readonly CandidateChoice[]): boolean => choices[0]?.slotCategory === "fact";

// Review saves an answer under its question, also when the app has an empty place of its own for it.
function candidatesFor(slot: SemanticSlot, node: FormNode, vault: VaultDocument, host: string): CandidateChoice[] {
  const own = buildCandidates(slot, node, vault, host);
  if (own.some((c) => !isUnclear(c)) || ["fact", "resume", "demographic", "ignore"].includes(slot.kind)) return own;
  // The answer was for the first school or job, not the ones after it.
  if ("index" in slot && slot.index > 0) return own;
  const saved = vault.facts.filter((f) => isSameQuestion(f.label, node.label || node.placeholder || node.rawName));
  if (slot.kind !== "identity.phone") return [...factChoices(saved), ...own];
  return factChoices(saved).flatMap((c) => {
    const value = fitPhoneForNode(c.value, node);
    return value ? [{ ...c, value }] : [];
  });
}

function homeCountry(vault: VaultDocument): string {
  return vault.identity.addresses[0]?.country ?? "";
}

const US = /^\W*(?:united states|u\.?s\.?a?\.?\W*$)/iu;
const SHARES_PLUS_ONE = /^\W*(?:united states|u\.?s\.?a?\.?\W*$|canada)/iu;

// The "+1" of a saved number. A US number is often saved without it.
function dialCode(vault: VaultDocument): string | undefined {
  const phone = vault.identity.phones[0]?.value.trim() ?? "";
  const code = /^\+(\d{1,3})[\s().-]/u.exec(phone)?.[1];
  if (code) return code;
  const isUs = /^\+1\d{10}$/u.test(phone) || (!phone.startsWith("+") && phone.replace(/\D/gu, "").length === 10 && US.test(homeCountry(vault)));
  return isUs ? "1" : undefined;
}

function matchDialCode(options: readonly ControlOption[], code: string, country: string): OptionMatch {
  const hasCode = new RegExp(`(?<!\\d)\\+?${code}(?!\\d)`, "u");
  const sharing = options.filter((o) => hasCode.test(o.text));
  if (sharing.length === 1) return { index: options.indexOf(sharing[0]!), fits: 1 };
  const listed = sharing.length > 0 ? sharing : code === "1" && SHARES_PLUS_ONE.test(country) ? options : [];
  if (!country || listed.length === 0) return { index: -1, fits: sharing.length };
  const named = chooseOption(listed.map((o) => ({ text: o.text.replace(/[\d+()-]+/gu, " "), value: "" })), [country]);
  return { index: named.index < 0 ? -1 : options.indexOf(listed[named.index]!), fits: named.fits };
}

const ON_A_VISA = /\bvisa\b|\b(?:f|j|h|l|o|e)-?\d|\btn\b|\b(?:opt|cpt)\b/iu;

function buildCandidates(slot: SemanticSlot, node: FormNode, vault: VaultDocument, host: string): CandidateChoice[] {
  const id = vault.identity;
  switch (slot.kind) {
    case "identity.fullName": {
      const full = [id.givenName, id.familyName].filter(Boolean).join(" ");
      return full ? [{ id: "name-full", value: full, displayLabel: "Full name", provenance: "Vault · Identity", slotCategory: "name" }] : [];
    }
    case "identity.givenName":
      return id.givenName ? [{ id: "name-given", value: id.givenName, displayLabel: "First name", provenance: "Vault · Identity", slotCategory: "name" }] : [];
    case "identity.middleName":
      return id.middleName ? [{ id: "name-mid", value: id.middleName, displayLabel: "Middle name", provenance: "Vault · Identity", slotCategory: "name" }] : [];
    case "identity.familyName":
      return id.familyName ? [{ id: "name-family", value: id.familyName, displayLabel: "Last name", provenance: "Vault · Identity", slotCategory: "name" }] : [];
    case "identity.preferredName":
      return id.preferredName ? [{ id: "name-pref", value: id.preferredName, displayLabel: "Preferred name", provenance: "Vault · Identity", slotCategory: "preferredName" }] : [];
    case "identity.pronouns":
      return id.pronouns ? [{ id: "pronouns", value: id.pronouns, displayLabel: "Pronouns", provenance: "Vault · Identity", slotCategory: "pronouns" }] : [];
    case "identity.dateOfBirth":
      return id.dateOfBirth ? [{ id: "dob", value: id.dateOfBirth, displayLabel: "Date of birth", provenance: "Vault · Identity", slotCategory: "dob" }] : [];
    case "identity.email": {
      const list: CandidateChoice[] = id.emails.map((e) => ({
        id: e.id,
        itemId: e.id,
        value: e.value,
        displayLabel: `${e.role[0]!.toUpperCase()}${e.role.slice(1)} email`,
        provenance: `Vault · ${e.role}`,
        slotCategory: "email",
      }));
      // "School Email" or "Personal Email" asks for one kind; that outranks a site pin.
      const asked = emailRoleAsked(node.label);
      const ranked = rankByPin(list, vault, host, "email");
      if (!asked) return ranked;
      const isAsked = (c: CandidateChoice): boolean => id.emails.find((e) => e.id === c.itemId)?.role === asked;
      return [...ranked.filter(isAsked), ...ranked.filter((c) => !isAsked(c))];
    }
    case "identity.phone": {
      const raw = id.phones.flatMap((p): CandidateChoice[] => {
        const fitted = fitPhoneForNode(p.value, node);
        if (!fitted) return [];
        return [{
          id: p.id,
          itemId: p.id,
          value: fitted,
          displayLabel: `${p.role[0]!.toUpperCase()}${p.role.slice(1)} phone`,
          provenance: `Vault · ${p.role}`,
          slotCategory: "phone",
        }];
      });
      return rankByPin(raw, vault, host, "phone");
    }
    case "identity.phoneCountryCode": {
      const code = dialCode(vault);
      return code ? [{ id: "dial-code", value: `+${code}`, displayLabel: "Country code", provenance: "Vault · Phone", slotCategory: "phoneCode" }] : [];
    }
    case "identity.address": {
      const list: CandidateChoice[] = id.addresses.map((a) => ({
        id: a.id,
        itemId: a.id,
        value: formatAddressPart(a, slot.part),
        displayLabel: `${a.role[0]!.toUpperCase()}${a.role.slice(1)} address`,
        // The picker shows this beside the value, so on a city field the city would just repeat.
        provenance: `Vault · ${a.role[0]!.toUpperCase()}${a.role.slice(1)} address`,
        slotCategory: "address",
      }));
      const ranked = rankByPin(list, vault, host, "address");
      // Line 2 belongs to whichever address fills line 1; never borrow another address's apartment.
      return (slot.part === "street2" ? ranked.slice(0, 1) : ranked).filter((c) => c.value !== "");
    }
    case "link": {
      const matched = vault.links.filter((l) => slot.types.includes(l.kind));
      const ordered = [...matched].sort((a, b) => slot.types.indexOf(a.kind) - slot.types.indexOf(b.kind));
      const wantsUsername = slot.types.length === 1 && !slot.fullUrl && ASKS_USERNAME.test(node.label) && !ASKS_LINK.test(node.label);
      const choices: CandidateChoice[] = ordered.map((l) => ({
        id: l.id,
        itemId: l.id,
        value: wantsUsername ? linkUsername(l.url) : formatLinkValue(l.url, slot.fullUrl),
        displayLabel: l.kind,
        provenance: `Vault · ${l.kind}`,
        slotCategory: "link",
      }));
      // A box that asks for several links ("GitHub, portfolio, personal pages") gets them all on one line,
      // GitHub, LinkedIn and website included even when only some are named.
      if (slot.types.length >= 2 && node.inputType !== "url") {
        const kinds = [...new Set<LinkKind>(["github", "linkedin", "portfolio", ...slot.types])];
        const line = kinds.flatMap((k) => vault.links.filter((l) => l.kind === k).slice(0, 1));
        if (line.length >= 2) {
          const combined: CandidateChoice = {
            id: line.map((l) => l.id).join("+"),
            value: line.map((l) => formatLinkValue(l.url, false)).join(" - "),
            displayLabel: line.map((l) => l.kind).join(" + "),
            provenance: "Vault · Combined links",
            slotCategory: "link",
          };
          return [combined, ...rankByPin(choices, vault, host, "link")];
        }
      }
      return rankByPin(choices, vault, host, "link");
    }
    case "education.school": {
      const edu = slot.level ? vault.education.find((e) => e.degreeLevel === slot.level) : vault.education[slot.index];
      return edu?.school ? [{ id: edu.id, value: edu.school, displayLabel: "School", provenance: "Vault · Education", slotCategory: "education" }] : [];
    }
    case "education.degree": {
      const edu = vault.education[slot.index];
      // A degree still in progress is not one you "obtained" or "completed".
      if (edu?.isCurrent && COMPLETED_DEGREE.test(node.label)) return [];
      return edu?.degreeName ? [{ id: edu.id, value: edu.degreeName, displayLabel: "Degree", provenance: "Vault · Education", slotCategory: "education" }] : [];
    }
    case "education.major": {
      const edu = vault.education[slot.index];
      return edu?.major ? [{ id: edu.id, value: edu.major, displayLabel: "Major", provenance: "Vault · Education", slotCategory: "education" }] : [];
    }
    case "education.minor": {
      const edu = vault.education[slot.index];
      return edu?.minor ? [{ id: edu.id, value: edu.minor, displayLabel: "Minor", provenance: "Vault · Education", slotCategory: "education" }] : [];
    }
    case "education.gpa": {
      const level = SCHOOL_LEVELS.find(([, asks]) => asks.test(node.label))?.[0];
      const edu = level ? vault.education.find((e) => e.degreeLevel === level) : vault.education[slot.index];
      if (!edu?.gpa) return factChoices(matchFacts(node.label, vault.facts));
      return [{ id: edu.id, value: edu.gpa, displayLabel: "GPA", provenance: "Vault · Education", slotCategory: "education" }];
    }
    case "education.endMonth": {
      const edu = vault.education[slot.index];
      const m = edu?.endDate?.month;
      return m ? [{ id: `${edu.id}-end-m`, value: String(m), displayLabel: "Graduation month", provenance: "Vault · Education", slotCategory: "education" }] : [];
    }
    case "education.endYear": {
      const edu = vault.education[slot.index];
      const y = edu?.endDate?.year;
      return y ? [{ id: `${edu.id}-end-y`, value: String(y), displayLabel: "Graduation year", provenance: "Vault · Education", slotCategory: "education" }] : [];
    }
    case "education.startMonth": {
      const edu = vault.education[slot.index];
      const m = edu?.startDate?.month;
      return m ? [{ id: `${edu.id}-start-m`, value: String(m), displayLabel: "Start month", provenance: "Vault · Education", slotCategory: "education" }] : [];
    }
    case "education.startYear": {
      const edu = vault.education[slot.index];
      const y = edu?.startDate?.year;
      return y ? [{ id: `${edu.id}-start-y`, value: String(y), displayLabel: "Start year", provenance: "Vault · Education", slotCategory: "education" }] : [];
    }
    case "education.endDate": {
      const edu = vault.education[slot.index];
      return edu?.endDate ? [{ id: `${edu.id}-end`, value: formatYearMonth(edu.endDate), displayLabel: "Graduation date", provenance: "Vault · Education", slotCategory: "education" }] : [];
    }
    case "experience.company": {
      const exp = vault.experience[slot.index];
      return exp?.company ? [{ id: exp.id, value: exp.company, displayLabel: "Company", provenance: "Vault · Experience", slotCategory: "experience" }] : [];
    }
    case "experience.title": {
      const exp = vault.experience[slot.index];
      return exp?.title ? [{ id: exp.id, value: exp.title, displayLabel: "Title", provenance: "Vault · Experience", slotCategory: "experience" }] : [];
    }
    case "experience.startMonth":
    case "experience.startYear":
    case "experience.endMonth":
    case "experience.endYear": {
      const exp = vault.experience[slot.index];
      const isStart = slot.kind === "experience.startMonth" || slot.kind === "experience.startYear";
      const date = isStart ? exp?.startDate : exp?.isCurrent ? undefined : exp?.endDate;
      const isMonth = slot.kind === "experience.startMonth" || slot.kind === "experience.endMonth";
      const part = isMonth ? date?.month : date?.year;
      if (!exp || !part) return [];
      const value = isMonth && node.control === "combobox" ? MONTH_NAMES[part - 1]! : String(part);
      return [{ id: `${exp.id}-${slot.kind.split(".")[1]!}`, value, displayLabel: `${isStart ? "Start" : "End"} ${isMonth ? "month" : "year"}`, provenance: "Vault · Experience", slotCategory: "experience" }];
    }
    case "workAuth.authorized": {
      const countries = slot.jurisdiction.split("/");
      const wa = countries.map((c) => vault.workAuth[c]).find((w) => w && (w.authorized || countries.length === 1));
      if (!wa) return workFactChoices("work authorization", slot.jurisdiction, vault);
      return [{ id: `wa-auth-${slot.jurisdiction}`, value: wa.authorized ? "Yes" : "No", displayLabel: `Work auth (${slot.jurisdiction})`, provenance: `Vault · Work auth (${slot.jurisdiction})`, slotCategory: "workAuth" }];
    }
    case "workAuth.sponsorship": {
      const wa = vault.workAuth[slot.jurisdiction];
      if (!wa) return workFactChoices("sponsorship", slot.jurisdiction, vault);
      const needs = wa.requiresSponsorshipNow || wa.requiresSponsorshipFuture;
      if (wa.requiresSponsorshipNow !== wa.requiresSponsorshipFuture) return [];
      return [{ id: `wa-spon-${slot.jurisdiction}`, value: needs ? "Yes" : "No", displayLabel: `Sponsorship (${slot.jurisdiction})`, provenance: `Vault · Work auth (${slot.jurisdiction})`, slotCategory: "workAuth" }];
    }
    case "workAuth.unsponsored": {
      const wa = vault.workAuth[slot.jurisdiction];
      if (!wa) return [];
      if (wa.authorized && wa.requiresSponsorshipNow !== wa.requiresSponsorshipFuture) return [];
      if (slot.withoutVisa && ON_A_VISA.test(wa.visaStatus ?? "")) return [];
      const isFree = wa.authorized && !wa.requiresSponsorshipNow;
      return [{ id: `wa-free-${slot.jurisdiction}`, value: isFree ? "Yes" : "No", displayLabel: `Work auth without sponsorship (${slot.jurisdiction})`, provenance: `Vault · Work auth (${slot.jurisdiction})`, slotCategory: "workAuth" }];
    }
    case "resume": {
      const sorted = [...vault.resumes].sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
      const choices: CandidateChoice[] = sorted.map((r) => ({
        id: r.id,
        itemId: r.id,
        resumeId: r.id,
        value: r.fileName,
        displayLabel: r.label || "Resume",
        provenance: r.isDefault ? "Vault · Default PDF" : "Vault · Resume PDF",
        slotCategory: "resume",
      }));
      return rankByPin(choices, vault, host, "resume");
    }
    case "fact": {
      const facts = matchFacts(node.label ? slot.questionText : node.placeholder || slot.questionText, vault.facts)
        .filter((f) => !YES_NO_VALUE.test(f.value) || !asksTwoWorkQuestions(slot.questionText));
      return factChoices(facts);
    }
    case "demographic":
    case "ignore":
      return [];
  }
}

function matchTextsForSlot(slot: SemanticSlot, vault: VaultDocument, choices: readonly CandidateChoice[]): string[] {
  if (isSavedAnswer(choices)) return choices.map((c) => c.value);
  if (slot.kind === "identity.address" && slot.part === "city") {
    return vault.identity.addresses.flatMap((a) => [
      [a.city, stateName(a.state), a.country].filter(Boolean).join(", "),
      [a.city, a.state].filter(Boolean).join(", "),
      a.city,
    ]);
  }
  if (slot.kind === "identity.phoneCountryCode") {
    const country = homeCountry(vault);
    return [...(choices[0]?.value === "+1" && SHARES_PLUS_ONE.test(country) ? [country] : []), ...choices.map((c) => c.value)];
  }
  if (slot.kind === "workAuth.sponsorship") {
    if (choices[0]?.value === "No") {
      return ["No", "None", "No sponsorship required", "Not applicable"];
    }
  }
  if (slot.kind === "education.endDate") {
    const year = vault.education[slot.index]?.endDate?.year;
    return [...choices.map((c) => c.value), ...(year ? [String(year)] : [])];
  }
  return choices.map((c) => c.value);
}

// Several boxes can be ticked, so "She/her" is not close enough to "she/they".
function sameOption(options: readonly ControlOption[], value: string): OptionMatch {
  const index = options.findIndex((o) => normalizeText(o.text || o.value) === normalizeText(value));
  return { index, fits: index < 0 ? 0 : 1 };
}

const ANY_EMPLOYER = /\bany (?:u\.?s\.? )?employer\b/iu;
const TEMPORARY_PERMIT = /\bead\b|\bpermit\b|\btemporary\b/iu;

// "I require sponsorship to work for any employer" says the opposite of "Can work for any employer".
function isFreeForAnyEmployer(option: string): boolean {
  const text = option.replace(WITHOUT_SPONSORSHIP, "");
  return ANY_EMPLOYER.test(text) && ![DENIED, SPONSORSHIP_RE, ON_A_VISA, TEMPORARY_PERMIT].some((re) => re.test(text));
}

function worksForAnyEmployer(jurisdiction: string, vault: VaultDocument): boolean {
  const wa = vault.workAuth[jurisdiction];
  return wa !== undefined && wa.authorized && !wa.requiresSponsorshipNow && !wa.requiresSponsorshipFuture;
}

function resolveOptionsMatch(slot: SemanticSlot, options: readonly ControlOption[], vault: VaultDocument, choices: readonly CandidateChoice[]): { index: number; fits: number } {
  if (isSavedAnswer(choices)) return chooseOption(options, matchTextsForSlot(slot, vault, choices));
  if (slot.kind === "education.degree") {
    const edu = vault.education[slot.index];
    if (!edu) return { index: -1, fits: 0 };
    return matchDegreeLevelOption(options, edu.degreeLevel, edu.degreeName);
  }
  if (slot.kind === "education.endMonth" || slot.kind === "education.startMonth") {
    const edu = vault.education[slot.index];
    const m = slot.kind === "education.endMonth" ? edu?.endDate?.month : edu?.startDate?.month;
    return m ? matchMonthOption(options, m) : { index: -1, fits: 0 };
  }
  if (slot.kind === "experience.endMonth" || slot.kind === "experience.startMonth") {
    return matchMonthOption(options, Number(choices[0]?.value));
  }
  if (slot.kind === "identity.phoneCountryCode") {
    return matchDialCode(options, choices[0]?.value.slice(1) ?? "", homeCountry(vault));
  }
  const texts = matchTextsForSlot(slot, vault, choices);
  const match = chooseOption(options, texts);
  if (match.index >= 0 || match.fits > 0) return match;
  if (slot.kind === "education.endDate" && !options.some((o) => /\d{4}/u.test(o.text))) {
    return matchMonthOption(options, vault.education[slot.index]?.endDate?.month ?? 0);
  }
  if (slot.kind === "workAuth.authorized" && worksForAnyEmployer(slot.jurisdiction, vault)) {
    const index = options.findIndex((o) => isFreeForAnyEmployer(o.text));
    return { index, fits: options.filter((o) => ANY_EMPLOYER.test(o.text)).length };
  }
  return match;
}

// Greenhouse asks "Location (City)" on every form; it is not one box of a split address.
function isLocationBox(node: FormNode): boolean {
  return /^\W*(?:current )?location\b/iu.test(node.label);
}

function shouldUpgradeOneBoxAddress(slots: readonly { node: FormNode; slot: SemanticSlot }[]): boolean {
  const hasStreet = slots.some((s) => s.slot.kind === "identity.address" && s.slot.part === "street");
  const hasSplit = slots.some(
    (s) =>
      s.slot.kind === "identity.address" &&
      (s.slot.part === "street2" || (s.slot.part === "city" && !isLocationBox(s.node)) || s.slot.part === "state" || s.slot.part === "postalCode"),
  );
  return hasStreet && !hasSplit;
}

// "Name" beside a "Surname" field and no first-name field means given name, not full name.
function isBareGivenName(slot: SemanticSlot, all: readonly { slot: SemanticSlot }[]): boolean {
  return slot.kind === "identity.fullName" &&
    all.some((s) => s.slot.kind === "identity.familyName") &&
    !all.some((s) => s.slot.kind === "identity.givenName");
}

// "Nom" beside "Prénom" and "Name" beside "Vorname" are the surname.
const FOREIGN_GIVEN_NAME = /vorname|pr[ée]nom/iu;

function isBareFamilyName(slot: SemanticSlot, all: readonly { node: FormNode; slot: SemanticSlot }[]): boolean {
  return slot.kind === "identity.fullName" &&
    all.some((s) => s.slot.kind === "identity.givenName" && FOREIGN_GIVEN_NAME.test(s.node.label)) &&
    !all.some((s) => s.slot.kind === "identity.familyName");
}

const LATEST_JOB = /\b(?:current(?:ly)?|recent(?:ly)?|latest)\b(?! first)/iu;

// "Company" and "Position" asked again under the first ones are the job before. A row starts where its first box
// comes again. A box out of step with the rows ("Position held" after "Job title") could be from either job.
function countJobRows(slots: readonly { node: FormNode; slot: SemanticSlot }[]): { node: FormNode; slot: SemanticSlot }[] {
  const lists = new Map<boolean, { first: string; row: number; seen: Map<string, number> }>();
  return slots.map((s) => {
    const { kind } = s.slot;
    if ((kind !== "experience.company" && kind !== "experience.title") || s.slot.index > 0) return s;
    const inHistory = isInWorkHistory(s.node);
    if (LATEST_JOB.test(s.node.label) || (!inHistory && LATEST_JOB.test(s.node.heading ?? ""))) return s;
    const list = lists.get(inHistory) ?? { first: kind, row: -1, seen: new Map<string, number>() };
    lists.set(inHistory, list);
    if (kind === list.first) list.row += 1;
    const count = list.seen.get(kind) ?? 0;
    if (count <= list.row) list.seen.set(kind, count + 1);
    return { ...s, slot: count === list.row ? { ...s.slot, index: count } : { kind: "fact", questionText: s.node.label } };
  });
}

type SchoolDetail = Extract<SemanticSlot, { kind: `education.${string}` }>;
const isFirstSchool = (slot: SemanticSlot): slot is SchoolDetail => slot.kind.startsWith("education.") && "index" in slot && slot.index === 0 && !("level" in slot);

const wordsOf = (text = ""): string => (text.toLowerCase().match(/\p{L}+/gu) ?? []).join(" ");
// "Education 2", but not the job "School Nurse 2".
const SCHOOL_NUMBER = /\b(?:education(?:al)?|academic|school|university|college)(?:\W+(?:history|background|information|details|entry|item|record|number|no))*\W{0,3}([2-9])\W*$/iu;

// "School" and "Degree" asked again, word for word, are about the next school, and so is all of "Education 2".
// Under a title of its own ("Graduate School") the second one is left to the person.
function countSchoolRows(slots: readonly { node: FormNode; slot: SemanticSlot }[]): { node: FormNode; slot: SemanticSlot }[] {
  const questionOf = ({ node, slot }: { node: FormNode; slot: SemanticSlot }): string => {
    const words = wordsOf(node.label || node.placeholder);
    return isFirstSchool(slot) && words ? `${slot.kind} ${words}` : "";
  };
  const asked = new Map<string, FormNode[]>();
  for (const s of slots) asked.set(questionOf(s), [...(asked.get(questionOf(s)) ?? []), s.node]);
  const rows = Math.max(1, ...[...asked].filter(([question]) => question.startsWith("education.school ")).map(([, nodes]) => nodes.length));
  return slots.map((s) => {
    const { node, slot } = s;
    if (!isFirstSchool(slot)) return s;
    const number = (node.heading ?? "").split(TITLE_BREAK).map((title) => Number(SCHOOL_NUMBER.exec(title)?.[1])).find((n) => n > 1);
    if (number) return { node, slot: { ...slot, index: number - 1 } };
    const nodes = asked.get(questionOf(s)) ?? [];
    const place = nodes.indexOf(node);
    if (rows === 1 || place === 0 || !questionOf(s)) return s;
    const isNext = nodes.length % rows === 0 && wordsOf(node.heading) === wordsOf(nodes[0]?.heading);
    return { node, slot: isNext ? { ...slot, index: Math.floor((place * rows) / nodes.length) } : { kind: "fact", questionText: node.label } };
  });
}

const SEARCH_FILTER = /^(?!.*\?)(?=.*(?:\bkeywords?\b|\brequisition\b))\W*(?:\S+\s*){1,4}$/iu;

// A page with a keyword box and nowhere to say who you are searches for jobs; its Location is a filter.
function isJobSearch(all: readonly { node: FormNode; slot: SemanticSlot }[]): boolean {
  return all.some(({ node }) => [node.label, node.placeholder, ...node.names].some((t) => SEARCH_FILTER.test(t))) &&
    !all.some(({ node, slot }) => node.control === "file" || slot.kind === "resume" || (slot.kind === "identity.address" && slot.part === "street") || /^identity\.(?!address)/u.test(slot.kind));
}

// A "Country code" box that shows "US", or holds two characters, wants the country's letters.
function wantsCountryLetters(node: FormNode): boolean {
  return node.control === "text" && (node.maxLength <= 2 || /^\W*(?:e\.?g\.?\W*)?\p{Lu}{2,3}\W*$/u.test(node.placeholder));
}

function resolveSlots(graph: FormGraph, platform: AtsPlatform): { node: FormNode; slot: SemanticSlot }[] {
  const jobCountry = jobCountryOf(graph.root, graph.nodes.map((n) => n.element));
  const read = graph.nodes.map((node) => ({ node, slot: resolveNodeSlot(node, platform, jobCountry) }));
  const slots = countSchoolRows(countJobRows(read)).map((s, i, all): { node: FormNode; slot: SemanticSlot } => {
    const isPhone = (near: { slot: SemanticSlot } | undefined): boolean => near?.slot.kind === "identity.phone";
    const isLoneCode = !isPhone(all[i + 1]) && (s.node.control === "text" || !isPhone(all[i - 1]));
    if (s.slot.kind === "identity.phoneCountryCode" && (isLoneCode || wantsCountryLetters(s.node))) return { ...s, slot: { kind: "fact", questionText: s.node.label } };
    // "Drivers License Number", then "State": where the license is from.
    if (s.slot.kind === "identity.address" && s.slot.part === "state" && /\blicen[cs]e\b/iu.test(all[i - 1]?.node.label ?? "")) {
      return { ...s, slot: { kind: "fact", questionText: s.node.label } };
    }
    // Only the first of three boxes that share a number has the label.
    if (s.node.isPhoneBox && asksFax([all.slice(0, i + 1).reverse().find((above) => above.node.label !== "" || !above.node.isPhoneBox)?.node.label ?? ""])) {
      return { ...s, slot: { kind: "fact", questionText: s.node.label } };
    }
    if (isBareGivenName(s.slot, all)) return { ...s, slot: { kind: "identity.givenName" } };
    return isBareFamilyName(s.slot, all) ? { ...s, slot: { kind: "identity.familyName" } } : s;
  });
  if (!isJobSearch(slots)) return slots;
  return slots.map((s) => (s.slot.kind === "identity.address" ? { ...s, slot: { kind: "ignore" } } : s));
}

// Graduation fields follow the resume this site gets (its pin, else the default), so a 2028 resume
// never goes out beside a 2030 date.
function withResumeGraduation(vault: VaultDocument, host: string): VaultDocument {
  const pin = vault.memory.sitePins.find((p) => p.host === host && p.slotCategory === "resume");
  const resume = vault.resumes.find((r) => r.id === pin?.itemId) ?? vault.resumes.find((r) => r.isDefault) ?? vault.resumes[0];
  const grad = resume?.graduation;
  const [first, ...rest] = vault.education;
  if (!grad || !first) return vault;
  const endDate = { year: grad.year, month: grad.month ?? first.endDate?.month };
  return { ...vault, education: [{ ...first, endDate }, ...rest] };
}

// A question cut at a word can be any of the questions on the page that start that way,
// and gives way to an answer saved for the whole question.
function withoutUnclearFacts(vault: VaultDocument, nodes: readonly FormNode[]): VaultDocument {
  const questions = nodes.map((n) => n.label || n.placeholder || n.rawName);
  const isUnclear = ({ label }: FactEntry): boolean => {
    const asked = questions.filter((q) => factLabel(q) === label);
    const [first, ...others] = asked.map(significantTokens);
    const isWhole = (f: FactEntry): boolean => f.label.length > label.length && hasSameWords(significantTokens(f.label), first!);
    return others.some((words) => !hasSameWords(words, first!)) || (asked.some((q) => q !== label) && vault.facts.some(isWhole));
  };
  return { ...vault, facts: vault.facts.filter((f) => !isUnclear(f)) };
}

export function choicesForNode(node: FormNode, graph: FormGraph, baseVault: VaultDocument, host: string, pickHost = host): CandidateChoice[] {
  const vault = withResumeGraduation(baseVault, pickHost);
  const platform = detectAtsPlatform(host, graph.root);
  const all = resolveSlots(graph, platform);
  let slot = all.find((s) => s.node === node)?.slot ?? resolveNodeSlot(node, platform);
  if (slot.kind === "identity.address" && slot.part === "street" && shouldUpgradeOneBoxAddress(all)) {
    slot = { kind: "identity.address", part: "full" };
  }
  return candidatesFor(slot, node, vault, pickHost);
}

// Repeated boxes that ask for the same kind of link ("Link", "Link", "Link") want different links. Only the first
// gets the saved one; the rest wait for the user, who can still pick any saved link in them.
function leaveRepeatedLinks(slots: readonly PlannedSlot[]): PlannedSlot[] {
  const used = new Set<string>();
  return slots.map((planned) => {
    if (planned.slot.kind !== "link" || planned.action !== "fill" || !planned.chosen) return planned;
    const key = `${planned.slotKey}|${planned.chosen.value.trim().toLowerCase()}`;
    if (!used.has(key)) {
      used.add(key);
      return planned;
    }
    return { ...planned, action: "need_you", chosen: undefined, reason: "You already used this link above" };
  });
}

const CONFIRMS = /\b(?:confirm|re-?enter|re-?type|repeat|verify|again)\b/iu;

export const isConfirmation = (slot: PlannedSlot): boolean => slot.slot.kind === "identity.email" && CONFIRMS.test(slot.node.label);

// "Confirm your email" must repeat the address given above it, not the next best one.
function repeatConfirmedEmail(slots: readonly PlannedSlot[]): PlannedSlot[] {
  let above: CandidateChoice | undefined;
  return slots.map((planned) => {
    if (planned.slot.kind !== "identity.email" || planned.action !== "fill") return planned;
    if (above && isConfirmation(planned)) {
      return { ...planned, chosen: above, alternatives: [above, ...planned.alternatives.filter((c) => c.value !== above!.value)] };
    }
    above = planned.chosen;
    return planned;
  });
}

export function compileFillPlan(graph: FormGraph, baseVault: VaultDocument, host: string, pickHost = host): FillPlan {
  const vault = withoutUnclearFacts(withResumeGraduation(baseVault, pickHost), graph.nodes);
  const platform = detectAtsPlatform(host, graph.root);
  const resolved = resolveSlots(graph, platform);
  const upgradeAddress = shouldUpgradeOneBoxAddress(resolved);

  const planned: PlannedSlot[] = resolved.map(({ node, slot: originalSlot }) => {
    const slot: SemanticSlot =
      upgradeAddress && originalSlot.kind === "identity.address" && originalSlot.part === "street"
        ? { kind: "identity.address", part: "full" }
        : originalSlot;
    const slotKey = slotKeyOf(slot);

    if (node.sensitive || node.owner === "signature") {
      return { node, slot, action: "sensitive", slotKey, alternatives: [], reason: "Protected field" };
    }
    if (slot.kind === "ignore" || node.owner === "other_person" || node.conditional) {
      return { node, slot, action: "leave", slotKey, alternatives: [], reason: "Left untouched" };
    }

    if (slot.kind === "demographic") {
      if (vault.policies.demographics === "leave" || node.control === "text") {
        return { node, slot, action: "leave", slotKey, alternatives: [], reason: "Demographic left untouched" };
      }
      if (vault.policies.demographics === "use_saved" && vault.policies.savedDemographics) {
        const savedMap: Record<string, string | undefined> = {
          gender: vault.policies.savedDemographics.gender,
          race: vault.policies.savedDemographics.raceEthnicity,
          veteran: vault.policies.savedDemographics.veteranStatus,
          disability: vault.policies.savedDemographics.disabilityStatus,
        };
        const savedVal = savedMap[slot.topic];
        if (savedVal) {
          const m = matchOption(node.options, savedVal);
          if (m.index >= 0 && m.fits === 1) {
            const opt = node.options[m.index]!;
            const choice: CandidateChoice = {
              id: `demo-${slot.topic}`,
              value: opt.text || opt.value,
              displayLabel: slot.topic,
              provenance: "Vault · Saved self-ID",
              slotCategory: "demographic",
            };
            return { node, slot, action: "fill", slotKey, chosen: choice, alternatives: [choice], selectedOptionIndex: m.index, reason: "Saved demographic policy" };
          }
        }
        return { node, slot, action: "need_you", slotKey, alternatives: [], reason: "No saved answer that fits" };
      }
      if (node.control === "combobox") {
        const choice: CandidateChoice = {
          id: "decline",
          // Its options are not known yet, and pickDeclineOption falls back to No.
          value: "Decline, or No if that is not offered",
          displayLabel: "Decline",
          provenance: "Policy · Decline demographics",
          slotCategory: "demographic",
        };
        return { node, slot, action: "decline", slotKey, chosen: choice, alternatives: [choice], reason: "Decline self-identification" };
      }
      const declineIdx = pickDeclineOption(node.options);
      if (declineIdx < 0) {
        return { node, slot, action: "need_you", slotKey, alternatives: [], reason: "No option to decline" };
      }
      const opt = node.options[declineIdx]!;
      const choice: CandidateChoice = {
        id: "decline",
        value: opt.text || opt.value,
        displayLabel: "Decline",
        provenance: "Policy · Decline demographics",
        slotCategory: "demographic",
      };
      return {
        node,
        slot,
        action: "decline",
        slotKey,
        chosen: choice,
        alternatives: [choice],
        selectedOptionIndex: declineIdx,
        reason: "Decline self-identification",
      };
    }

    const offered = candidatesFor(slot, node, vault, pickHost);
    // A draft may be written for another company, so it is offered but never filled.
    const isDraft = (c: CandidateChoice): boolean =>
      ["fact", "workAuth"].includes(c.slotCategory) && vault.facts.find((f) => f.id === c.id)?.source === "draft";
    const drafts = offered.filter(isDraft);
    const candidates = offered.filter((c) => !isDraft(c) && !isUnclear(c));
    if (candidates.length === 0 && offered.length > 0) {
      return {
        node, slot, action: "need_you", slotKey, alternatives: offered,
        reason: drafts.length > 0 ? "Draft, check it first" : "Check it first",
      };
    }

    if (node.control === "checkbox_group") {
      if ((slot.kind === "education.degree" || slot.kind === "identity.pronouns") && candidates.length > 0) {
        const match = slot.kind === "education.degree" ? resolveOptionsMatch(slot, node.options, vault, candidates) : sameOption(node.options, candidates[0]!.value);
        if (match.index >= 0 && match.fits === 1) {
          const opt = node.options[match.index]!;
          const chosen: CandidateChoice = { ...candidates[0]!, value: opt.text || opt.value };
          return {
            node,
            slot,
            action: "fill",
            slotKey,
            chosen,
            alternatives: [chosen],
            selectedOptionIndex: match.index,
            reason: chosen.provenance,
          };
        }
      }
      return { node, slot, action: "need_you", slotKey, alternatives: [...candidates, ...drafts], reason: "Choose an answer" };
    }

    if (node.control === "text") {
      if (slot.kind === "fact" || slot.kind.startsWith("workAuth.")) {
        const q = node.label || node.combinedText;
        const wantsProse = node.inputType === "textarea" || ASKS_DETAIL.test(q);
        const filtered = wantsProse ? candidates.filter((c) => !YES_NO_VALUE.test(c.value)) : candidates;
        if (filtered.length === 0) {
          return {
            node, slot, action: "need_you", slotKey, alternatives: drafts,
            reason: drafts.length > 0 ? "Draft, check it first" : "No saved answer",
          };
        }
        return {
          node,
          slot,
          action: "fill",
          slotKey,
          chosen: filtered[0],
          alternatives: filtered,
          reason: filtered[0]!.provenance,
        };
      }
      if (candidates.length === 0) {
        return { node, slot, action: "need_you", slotKey, alternatives: [], reason: "No saved answer" };
      }
      return {
        node,
        slot,
        action: "fill",
        slotKey,
        chosen: candidates[0],
        alternatives: candidates,
        reason: candidates[0]!.provenance,
      };
    }

    if (node.control === "file") {
      if (candidates.length === 0) {
        return { node, slot, action: "need_you", slotKey, alternatives: [], reason: "No resume saved" };
      }
      return {
        node,
        slot,
        action: "fill",
        slotKey,
        chosen: candidates[0],
        alternatives: candidates,
        reason: candidates[0]!.provenance,
      };
    }

    if (node.control === "combobox") {
      if (candidates.length === 0) {
        return { node, slot, action: "need_you", slotKey, alternatives: [], reason: "No saved answer" };
      }
      const matchTexts = matchTextsForSlot(slot, vault, candidates);
      return {
        node,
        slot,
        action: "fill",
        slotKey,
        chosen: candidates[0],
        alternatives: candidates,
        matchTexts,
        reason: candidates[0]!.provenance,
      };
    }

    // select, radio_group, button_group
    if (candidates.length === 0) {
      return { node, slot, action: "need_you", slotKey, alternatives: [], reason: "No saved answer" };
    }
    const match = resolveOptionsMatch(slot, node.options, vault, candidates);
    if (match.index >= 0 && match.fits === 1) {
      const opt = node.options[match.index]!;
      const chosen: CandidateChoice = { ...candidates[0]!, value: opt.text || opt.value };
      return {
        node,
        slot,
        action: "fill",
        slotKey,
        chosen,
        alternatives: [chosen, ...candidates.slice(1)],
        selectedOptionIndex: match.index,
        reason: candidates[0]!.provenance,
      };
    }
    return {
      node,
      slot,
      action: "need_you",
      slotKey,
      alternatives: [...candidates, ...drafts],
      ambiguousFits: match.fits > 1 ? match.fits : undefined,
      reason: match.fits > 1 ? `${String(match.fits)} options fit, pick one` : "None of these match your saved answer",
    };
  });

  const slots = repeatConfirmedEmail(leaveRepeatedLinks(planned));

  const readyCount = slots.filter((s) => s.action === "fill" || s.action === "decline").length;
  const declineCount = slots.filter((s) => s.action === "decline").length;
  const needYouCount = slots.filter((s) => s.action === "need_you").length;

  return { platform, host, slots, readyCount, declineCount, needYouCount };
}
