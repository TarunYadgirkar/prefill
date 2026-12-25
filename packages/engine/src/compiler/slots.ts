import type { LinkKind } from "../schema/vault";

export type DemographicTopic = "gender" | "race" | "veteran" | "disability" | "orientation" | "other";

export type AddressPart =
  | "street"
  | "street2"
  | "city"
  | "state"
  | "postalCode"
  | "country"
  | "cityState"
  | "cityCountry"
  | "full";

export type SemanticSlot =
  | { kind: "identity.fullName" }
  | { kind: "identity.givenName" }
  | { kind: "identity.middleName" }
  | { kind: "identity.familyName" }
  | { kind: "identity.preferredName" }
  | { kind: "identity.pronouns" }
  | { kind: "identity.dateOfBirth" }
  | { kind: "identity.email" }
  | { kind: "identity.phone" }
  | { kind: "identity.phoneCountryCode" }
  | { kind: "identity.address"; part: AddressPart }
  | { kind: "link"; types: LinkKind[]; fullUrl: boolean }
  | { kind: "education.school"; index: number; level?: "high_school" }
  | { kind: "education.degree"; index: number }
  | { kind: "education.major"; index: number }
  | { kind: "education.minor"; index: number }
  | { kind: "education.gpa"; index: number }
  | { kind: "education.startMonth"; index: number }
  | { kind: "education.startYear"; index: number }
  | { kind: "education.endMonth"; index: number }
  | { kind: "education.endYear"; index: number }
  | { kind: "education.endDate"; index: number }
  | { kind: "experience.company"; index: number }
  | { kind: "experience.title"; index: number }
  | { kind: "experience.startMonth"; index: number }
  | { kind: "experience.startYear"; index: number }
  | { kind: "experience.endMonth"; index: number }
  | { kind: "experience.endYear"; index: number }
  | { kind: "workAuth.authorized"; jurisdiction: string }
  | { kind: "workAuth.sponsorship"; jurisdiction: string }
  | { kind: "workAuth.unsponsored"; jurisdiction: string; withoutVisa: boolean }
  | { kind: "resume" }
  | { kind: "demographic"; topic: DemographicTopic; questionText: string }
  | { kind: "fact"; questionText: string }
  | { kind: "ignore" };
