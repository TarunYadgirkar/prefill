import {
  createEmptyVault,
  type DegreeLevel,
  type EmailRole,
  type LinkKind,
  type VaultDocument,
  type YearMonth,
} from "./vault";

export interface LegacyPerson {
  name: { given: string; middle?: string; family: string };
  emails: string[];
  phones: string[];
  addresses: Array<{
    street: string;
    street2?: string;
    city: string;
    state: string;
    postalCode: string;
    country: string;
  }>;
  links: Array<{ type: string; url: string }>;
  custom: Array<{ label: string; value: string; matchWords?: string[] }>;
}

const MONTHS = new Map<string, number>([
  ["january", 1], ["jan", 1],
  ["february", 2], ["feb", 2],
  ["march", 3], ["mar", 3],
  ["april", 4], ["apr", 4],
  ["may", 5],
  ["june", 6], ["jun", 6],
  ["july", 7], ["jul", 7],
  ["august", 8], ["aug", 8],
  ["september", 9], ["sep", 9], ["sept", 9],
  ["october", 10], ["oct", 10],
  ["november", 11], ["nov", 11],
  ["december", 12], ["dec", 12],
]);

export function parseYearMonth(raw: string): YearMonth | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const iso = /^(\d{4})[-/](\d{1,2})(?:[-/]\d{1,2})?$/u.exec(trimmed);
  if (iso) {
    const year = Number(iso[1]);
    const month = Number(iso[2]);
    return month >= 1 && month <= 12 ? { year, month } : { year };
  }
  const mmyyyy = /^(\d{1,2})[-/](\d{4})$/u.exec(trimmed);
  if (mmyyyy) {
    const month = Number(mmyyyy[1]);
    const year = Number(mmyyyy[2]);
    return month >= 1 && month <= 12 ? { year, month } : { year };
  }
  const wordYear = /^([a-z]+)\.?\s+(?:\d{1,2},?\s+)?(\d{4})$/iu.exec(trimmed);
  if (wordYear) {
    const month = MONTHS.get(wordYear[1]!.toLowerCase());
    const year = Number(wordYear[2]);
    return month !== undefined ? { year, month } : { year };
  }
  const yearOnly = /^(\d{4})$/u.exec(trimmed);
  if (yearOnly) return { year: Number(yearOnly[1]) };
  return undefined;
}

export function inferDegreeLevel(raw: string): DegreeLevel {
  const lower = raw.toLowerCase();
  if (/\bph\.?d\b|doctor/u.test(lower)) return "phd";
  if (/\bm\.?b\.?a\b/u.test(lower)) return "mba";
  if (/\bmaster|\bm\.?s\.?\b|\bm\.?a\.?\b|\bm\.?eng\b/u.test(lower)) return "masters";
  if (/\bbachelor|\bb\.?s\.?\b|\bb\.?a\.?\b|undergrad/u.test(lower)) return "bachelors";
  if (/\bassociate/u.test(lower)) return "associate";
  if (/\bhigh\s*school|ged/u.test(lower)) return "high_school";
  return "other";
}

function inferEmailRole(email: string, index: number): EmailRole {
  const lower = email.toLowerCase();
  if (lower.endsWith(".edu")) return "school";
  if (/\bwork\b/u.test(lower) || !/@(gmail|icloud|yahoo|outlook|hotmail|proton|example\.com)\b/u.test(lower)) {
    return index === 0 ? "personal" : "work";
  }
  return "personal";
}

function mapLinkKind(raw: string): LinkKind {
  const lower = raw.toLowerCase();
  if (lower === "linkedin") return "linkedin";
  if (lower === "github") return "github";
  if (lower === "x" || lower === "twitter") return "x";
  if (lower === "scholar") return "scholar";
  if (lower === "website" || lower === "portfolio") return "portfolio";
  return "other";
}

export function parseJurisdiction(label: string): string {
  const m = /\(([^)]+)\)/u.exec(label);
  const raw = m?.[1]?.trim().toUpperCase();
  if (!raw) return "US";
  if (raw === "CANADA" || raw === "CA") return "CA";
  if (raw === "UNITED KINGDOM" || raw === "UK") return "UK";
  if (raw === "EU" || raw === "EEA") return "EU";
  if (raw === "UNITED STATES" || raw === "USA" || raw === "US") return "US";
  if (raw === "INDIA") return "IN";
  if (raw === "AUSTRALIA") return "AU";
  return raw;
}

export function parseBool(value: string): boolean | undefined {
  const lower = value.trim().toLowerCase();
  if (/^(yes|y|true)$/u.test(lower)) return true;
  if (/^(no|n|false|none)$/u.test(lower)) return false;
  return undefined;
}

export function vaultFromLegacyPerson(person: LegacyPerson, now = "2026-12-01T00:00:00.000Z"): VaultDocument {
  const vault = createEmptyVault(now);
  vault.identity.givenName = person.name.given;
  if (person.name.middle) vault.identity.middleName = person.name.middle;
  vault.identity.familyName = person.name.family;

  vault.identity.emails = person.emails.map((value, i) => ({
    id: `email-${i + 1}`,
    value,
    role: inferEmailRole(value, i),
  }));
  vault.identity.phones = person.phones.map((value, i) => ({
    id: `phone-${i + 1}`,
    value,
    role: i === 0 ? "mobile" : "home",
  }));
  vault.identity.addresses = person.addresses.map((addr, i) => ({
    id: `addr-${i + 1}`,
    role: i === 0 ? "current" : "work",
    ...addr,
  }));
  vault.links = person.links.map((link, i) => ({
    id: `link-${i + 1}`,
    kind: mapLinkKind(link.type),
    url: link.url,
  }));

  let school = "";
  let degreeName = "";
  let major = "";
  let endDate: YearMonth | undefined;
  let currentCompany = "";

  for (const item of person.custom) {
    const key = item.label.trim().toLowerCase();
    if (key === "school") {
      school = item.value;
    } else if (key === "degree") {
      degreeName = item.value;
    } else if (key === "major") {
      major = item.value;
    } else if (key === "graduation date" || key === "graduation") {
      endDate = parseYearMonth(item.value);
    } else if (key === "preferred name") {
      vault.identity.preferredName = item.value;
    } else if (key === "pronouns") {
      vault.identity.pronouns = item.value;
    } else if (key === "current company") {
      currentCompany = item.value;
    } else if (key.startsWith("work authorization")) {
      const jur = parseJurisdiction(item.label);
      const auth = parseBool(item.value);
      if (auth !== undefined) {
        const prev = vault.workAuth[jur] ?? {
          authorized: auth,
          requiresSponsorshipNow: false,
          requiresSponsorshipFuture: false,
        };
        vault.workAuth[jur] = { ...prev, authorized: auth };
      }
    } else if (key.startsWith("sponsorship")) {
      const jur = parseJurisdiction(item.label);
      const needs = parseBool(item.value);
      if (needs !== undefined) {
        const prev = vault.workAuth[jur] ?? {
          authorized: true,
          requiresSponsorshipNow: needs,
          requiresSponsorshipFuture: needs,
        };
        vault.workAuth[jur] = {
          ...prev,
          requiresSponsorshipNow: needs,
          requiresSponsorshipFuture: needs,
          visaStatus: needs ? prev.visaStatus : "None",
        };
      }
    } else {
      vault.facts.push({
        id: `fact-${vault.facts.length + 1}`,
        label: item.label,
        value: item.value,
        matchWords: item.matchWords ?? [],
        source: "imported",
        updatedAt: now,
      });
    }
  }

  if (school || degreeName || major || endDate) {
    vault.education.push({
      id: "edu-1",
      school,
      degreeLevel: inferDegreeLevel(degreeName),
      degreeName,
      major,
      endDate,
      isCurrent: endDate ? endDate.year >= 2026 : undefined,
    });
  }

  if (currentCompany) {
    vault.experience.push({
      id: "exp-1",
      company: currentCompany,
      title: "",
      isCurrent: true,
    });
  }

  return vault;
}
