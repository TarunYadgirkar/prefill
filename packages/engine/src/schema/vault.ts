export interface YearMonth {
  year: number;
  month?: number;
}

export type EmailRole = "personal" | "work" | "school" | "other";
export type PhoneRole = "mobile" | "work" | "home" | "other";
export type AddressRole = "current" | "permanent" | "work" | "other";
export type DegreeLevel =
  | "high_school"
  | "associate"
  | "bachelors"
  | "masters"
  | "mba"
  | "phd"
  | "other";
export type LinkKind = "linkedin" | "github" | "portfolio" | "x" | "scholar" | "other";

export interface EmailEntry {
  id: string;
  value: string;
  role: EmailRole;
  label?: string;
}

export interface PhoneEntry {
  id: string;
  value: string;
  role: PhoneRole;
  countryDialCode?: string;
}

export interface AddressEntry {
  id: string;
  role: AddressRole;
  street: string;
  street2?: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
}

export interface LinkEntry {
  id: string;
  kind: LinkKind;
  url: string;
  label?: string;
}

export interface EducationEntry {
  id: string;
  school: string;
  degreeLevel: DegreeLevel;
  degreeName: string;
  major: string;
  minor?: string;
  gpa?: string;
  startDate?: YearMonth;
  endDate?: YearMonth;
  isCurrent?: boolean;
}

export interface ExperienceEntry {
  id: string;
  company: string;
  title: string;
  location?: string;
  startDate?: YearMonth;
  endDate?: YearMonth;
  isCurrent: boolean;
}

export interface WorkAuthEntry {
  authorized: boolean;
  requiresSponsorshipNow: boolean;
  requiresSponsorshipFuture: boolean;
  visaStatus?: string;
}

export interface ResumeMeta {
  id: string;
  label: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  isDefault: boolean;
  /** Graduation date this resume states; resumes may differ on purpose. */
  graduation?: YearMonth;
}

export interface FactEntry {
  id: string;
  label: string;
  value: string;
  matchWords: string[];
  scope?: string;
  source: "manual" | "imported" | "application" | "draft";
  updatedAt: string;
}

export interface SavedDemographics {
  gender?: string;
  raceEthnicity?: string;
  veteranStatus?: string;
  disabilityStatus?: string;
}

export interface SitePin {
  host: string;
  slotCategory: string;
  itemId: string;
  updatedAt: string;
}

export interface QuestionPick {
  questionKey: string;
  value: string;
  slotKey?: string;
  count: number;
  lastUsedAt: string;
}

export interface ModelBinding {
  verdict: "use" | "needsNew" | "unsure";
  slotKey?: string;
  modelVariant: string;
}

export interface UsageLogEntry {
  itemId: string;
  host: string;
  usedAt: string;
}

export interface InboxEntry {
  id: string;
  kind: "email" | "phone" | "link" | "fact";
  label: string;
  value: string;
  question?: string;
  sourceHost: string;
  createdAt: string;
}

export interface VaultDocument {
  version: 1;
  updatedAt: string;
  identity: {
    givenName: string;
    middleName?: string;
    familyName: string;
    suffix?: string;
    preferredName?: string;
    pronouns?: string;
    dateOfBirth?: string;
    emails: EmailEntry[];
    phones: PhoneEntry[];
    addresses: AddressEntry[];
  };
  links: LinkEntry[];
  education: EducationEntry[];
  experience: ExperienceEntry[];
  workAuth: Record<string, WorkAuthEntry>;
  resumes: ResumeMeta[];
  facts: FactEntry[];
  policies: {
    demographics: "decline" | "use_saved" | "leave";
    savedDemographics?: SavedDemographics;
    mutedHosts: string[];
  };
  memory: {
    sitePins: SitePin[];
    questionPicks: QuestionPick[];
    modelBindings: Record<string, ModelBinding>;
    usageLog: UsageLogEntry[];
  };
  inbox: InboxEntry[];
}

export interface CandidateChoice {
  id: string;
  value: string;
  displayLabel: string;
  provenance: string;
  slotCategory: string;
  itemId?: string;
  resumeId?: string;
  isPinned?: boolean;
}

export function createEmptyVault(now = new Date().toISOString()): VaultDocument {
  return {
    version: 1,
    updatedAt: now,
    identity: {
      givenName: "",
      familyName: "",
      emails: [],
      phones: [],
      addresses: [],
    },
    links: [],
    education: [],
    experience: [],
    workAuth: {},
    resumes: [],
    facts: [],
    policies: {
      demographics: "decline",
      mutedHosts: [],
    },
    memory: {
      sitePins: [],
      questionPicks: [],
      modelBindings: {},
      usageLog: [],
    },
    inbox: [],
  };
}
