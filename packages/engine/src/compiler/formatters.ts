import type { FormNode } from "../graph/formGraph";
import type { AddressEntry, YearMonth } from "../schema/vault";

const US_STATES: ReadonlyArray<readonly [string, string]> = [
  ["AL", "Alabama"], ["AK", "Alaska"], ["AZ", "Arizona"], ["AR", "Arkansas"], ["CA", "California"],
  ["CO", "Colorado"], ["CT", "Connecticut"], ["DE", "Delaware"], ["DC", "District of Columbia"],
  ["FL", "Florida"], ["GA", "Georgia"], ["HI", "Hawaii"], ["ID", "Idaho"], ["IL", "Illinois"],
  ["IN", "Indiana"], ["IA", "Iowa"], ["KS", "Kansas"], ["KY", "Kentucky"], ["LA", "Louisiana"],
  ["ME", "Maine"], ["MD", "Maryland"], ["MA", "Massachusetts"], ["MI", "Michigan"], ["MN", "Minnesota"],
  ["MS", "Mississippi"], ["MO", "Missouri"], ["MT", "Montana"], ["NE", "Nebraska"], ["NV", "Nevada"],
  ["NH", "New Hampshire"], ["NJ", "New Jersey"], ["NM", "New Mexico"], ["NY", "New York"],
  ["NC", "North Carolina"], ["ND", "North Dakota"], ["OH", "Ohio"], ["OK", "Oklahoma"], ["OR", "Oregon"],
  ["PA", "Pennsylvania"], ["PR", "Puerto Rico"], ["RI", "Rhode Island"], ["SC", "South Carolina"],
  ["SD", "South Dakota"], ["TN", "Tennessee"], ["TX", "Texas"], ["UT", "Utah"], ["VT", "Vermont"],
  ["VA", "Virginia"], ["WA", "Washington"], ["WV", "West Virginia"], ["WI", "Wisconsin"], ["WY", "Wyoming"],
];

export const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
] as const;

export function normalizeText(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[’']/gu, "")
    .replace(/[^\p{L}\p{N}.]+/gu, " ")
    .trim();
}

export function stateName(codeOrName: string): string {
  const upper = codeOrName.trim().toUpperCase();
  return US_STATES.find(([code]) => code === upper)?.[1] ?? codeOrName;
}

export function statePairs(): ReadonlyArray<readonly [string, string]> {
  return US_STATES;
}

const US_PREFIX = /^\s*\+1(?:(?!\d)|(?=\d{10}\s*$))\s*/u;
const NATIONAL_MASK = /^[\s(]*[0X9#_]{3}[)\s.-]*[0X9#_]{3}[\s.-]*[0X9#_]{4}(?:\s+x[0X9#_]+)?\s*$/iu;
const DIGIT_MASK = /^(?:[\s().-]*[0X9#_]){7,}[\s().-]*$/iu;

type PhoneBox = Pick<FormNode, "autocomplete" | "placeholder" | "maxLength"> & Partial<Pick<FormNode, "element">>;

export function usDigits(raw: string): string | undefined {
  const digits = raw.replace(US_PREFIX, "").replace(/\D/gu, "");
  return digits.length === 10 && !raw.replace(US_PREFIX, "").trim().startsWith("+") ? digits : undefined;
}

// The spellings of one number to try in a box, best first. A number from another country has only its own.
export function phoneForms(value: string, prefer: "national" | "full" | "as_given"): string[] {
  const digits = usDigits(value);
  if (digits === undefined) return [value];
  const national = value.replace(US_PREFIX, "");
  const full = value.trim().startsWith("+") ? value : `+1 ${value}`;
  const forms = [national, digits, full, `+1${digits}`];
  const first = { national: [national], full: [full, `+1${digits}`], as_given: [value] }[prefer];
  return [...new Set([...first, ...forms])];
}

const PHONE_PARTS = [[0, 3], [3, 6], [6, 10]] as const;

// Three boxes of 3, 3 and 4 digits side by side hold one US number between them.
export function splitPart(el: Element): readonly [number, number] | undefined {
  let box = el.parentElement;
  for (let up = 0; box !== null && up < 4; up += 1, box = box.parentElement) {
    const inputs = [...box.querySelectorAll<HTMLInputElement>("input:not([type=hidden])")];
    if (inputs.length < 3) continue;
    return inputs.length === 3 && inputs.map((i) => i.maxLength).join() === "3,3,4" ? PHONE_PARTS[inputs.indexOf(el as HTMLInputElement)] : undefined;
  }
  return undefined;
}

// tel-local means "without the area code" only when a box beside it (same section) asks for the area code.
function hasAreaCodeBox(node: PhoneBox): boolean {
  const areaCode = (node.autocomplete ?? "").replace(/tel-local/iu, "tel-area-code");
  const root = node.element?.closest("form") ?? node.element?.ownerDocument;
  return root?.querySelector(`input[autocomplete="${CSS.escape(areaCode)}"]`) != null;
}

export function fitPhoneForNode(raw: string, node: PhoneBox): string | undefined {
  const acTokens = (node.autocomplete ?? "").toLowerCase().split(/\s+/u);
  const digits = usDigits(raw);
  if (digits !== undefined && node.element !== undefined) {
    const part = splitPart(node.element);
    if (part) return digits.slice(...part);
  }
  if (acTokens.includes("tel-area-code")) return digits?.slice(0, 3);
  if (acTokens.includes("tel-local") && hasAreaCodeBox(node)) return digits && `${digits.slice(3, 6)}-${digits.slice(6)}`;

  const mask = [node.element?.getAttribute("data-mask"), node.element?.getAttribute("maskvalue"), node.placeholder].find((m) => m && DIGIT_MASK.test(m)) ?? "";
  // A mask of another country's shape would cut the number up as if it were local.
  if (mask && !NATIONAL_MASK.test(mask)) return undefined;
  const asksNational = acTokens.includes("tel-national") || mask !== "";
  let candidate = raw;
  if (asksNational && candidate.trim().startsWith("+")) {
    const stripped = candidate.replace(US_PREFIX, "");
    if (stripped.startsWith("+")) return undefined;
    candidate = stripped;
  }
  if (candidate.length <= node.maxLength) return candidate;
  const noCode = candidate.replace(US_PREFIX, "");
  const options = [noCode, noCode.replace(/\D/gu, ""), candidate.replace(/\D/gu, "")];
  return options.find((opt) => opt !== "" && opt.length <= node.maxLength);
}

export function formatAddressPart(addr: AddressEntry, part: "street" | "street2" | "city" | "state" | "postalCode" | "country" | "cityState" | "cityCountry" | "full"): string {
  switch (part) {
    case "street":
      return addr.street;
    case "street2":
      return addr.street2 ?? "";
    case "city":
      return addr.city;
    case "state":
      return addr.state;
    case "postalCode":
      return addr.postalCode;
    case "country":
      return addr.country;
    case "cityState":
      return [addr.city, addr.state].filter(Boolean).join(", ");
    case "cityCountry":
      return [addr.city, addr.country].filter(Boolean).join(", ");
    case "full":
      return [
        addr.street,
        addr.street2,
        [addr.city, addr.state].filter(Boolean).join(", "),
        addr.postalCode,
      ]
        .filter(Boolean)
        .join(", ");
  }
}

export function formatYearMonth(ym: YearMonth): string {
  if (ym.month !== undefined && ym.month >= 1 && ym.month <= 12) {
    return `${MONTH_NAMES[ym.month - 1]} ${String(ym.year)}`;
  }
  return String(ym.year);
}
