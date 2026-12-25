export type AtsPlatform =
  | "greenhouse"
  | "ashby"
  | "lever"
  | "workable"
  | "tally"
  | "airtable"
  | "luma"
  | "icims"
  | "workday"
  | "generic";

const ATS_FRAME_HOSTS: readonly string[] = [
  "greenhouse.io",
  "lever.co",
  "ashbyhq.com",
  "workable.com",
  "tally.so",
  "airtable.com",
  "fillout.com",
  "jotform.com",
  "typeform.com",
  "lu.ma",
  "luma.com",
  "icims.com",
  "myworkdayjobs.com",
  "dover.com",
  "smartrecruiters.com",
  "breezy.hr",
  "recruitee.com",
  "comeet.co",
  "softgarden.de",
  "softgarden.io",
  "rippling.com",
  "applytojob.com",
  "jobvite.com",
  "qualtrics.com",
  "surveymonkey.com",
  "forms.office.com",
  "smartsheet.com",
];

// Path-scoped hosts: an embedded Google Form is a form, an embedded Sheet or Doc is not.
const ATS_FRAME_PATHS: ReadonlyArray<readonly [string, RegExp]> = [
  ["docs.google.com", /^\/forms\//u],
  ["*", /^\/jfe\/form\//u],
];

function hostMatches(hostname: string, domain: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === domain || lower.endsWith(`.${domain}`);
}

export function isAllowedFrameUrl(urlString: string, isTopFrame: boolean): boolean {
  let url: URL;
  try {
    url = new URL(urlString);
  } catch {
    return false;
  }
  const isLocal = url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1");
  if (!isLocal && url.protocol !== "https:") return false;
  return isTopFrame || isFormSite(url);
}

function isFormSite(url: URL): boolean {
  if (ATS_FRAME_HOSTS.some((domain) => hostMatches(url.hostname, domain))) return true;
  return ATS_FRAME_PATHS.some(([domain, path]) => (domain === "*" || hostMatches(url.hostname, domain)) && path.test(url.pathname));
}

// These name the company in the hostname; the other form sites name the company or form in the address after it.
const COMPANY_SUBDOMAIN_HOSTS: readonly string[] = ["icims.com", "myworkdayjobs.com", "breezy.hr", "recruitee.com", "applytojob.com", "softgarden.de", "softgarden.io"];

const ROUTE_WORD =
  /^(?:[a-z]|\d|to|[a-z]{2}-[a-z]{2}|embed|job_app|jobs?|apply|careers|company|oneclick-ui|forms?|jfe|event|join|app|pages|responsepage\.aspx)$/iu;

// What a picked resume or email is remembered under. Sites that many companies share get the company or form too.
export function pickScope(urlString: string): string {
  let url: URL;
  try {
    url = new URL(urlString);
  } catch {
    return "";
  }
  if (!isFormSite(url) || COMPANY_SUBDOMAIN_HOSTS.some((domain) => hostMatches(url.hostname, domain))) return url.hostname;
  // The rest of the query can hold a personal link's token, so only the form's own id is kept.
  const part =
    url.pathname.split("/").find((word) => word !== "" && !ROUTE_WORD.test(word)) ??
    ["for", "id", "cj", "token"].map((name) => url.searchParams.get(name)).find(Boolean) ??
    "";
  return `${url.hostname}/${part.toLowerCase()}`;
}

// Hosts and form markup used only for job applications, unlike the general form builders above.
const APPLICANT_HOSTS: readonly string[] = [
  "greenhouse.io",
  "lever.co",
  "ashbyhq.com",
  "workable.com",
  "icims.com",
  "myworkdayjobs.com",
  "dover.com",
  "smartrecruiters.com",
  "breezy.hr",
  "recruitee.com",
  "comeet.co",
  "softgarden.de",
  "softgarden.io",
  "ats.rippling.com",
  "applytojob.com",
  "jobvite.com",
];

export function isApplicantSystem(host: string, platform: AtsPlatform): boolean {
  return platform === "greenhouse" || platform === "ashby" || platform === "lever" ||
    APPLICANT_HOSTS.some((domain) => hostMatches(host, domain));
}

export function detectAtsPlatform(host: string, doc?: ParentNode): AtsPlatform {
  const lower = host.toLowerCase();
  // A bare #first_name is common on any contact form; embedded Greenhouse also has its question_ or job_application fields.
  const looksGreenhouse = doc?.querySelector?.("#first_name") != null &&
    doc.querySelector?.("[id^='question_'], [name^='job_application['], [id^='school--']") != null;
  if (hostMatches(lower, "greenhouse.io") || looksGreenhouse || doc?.querySelector?.("[id^='school--']") != null) {
    return "greenhouse";
  }
  if (hostMatches(lower, "ashbyhq.com") || doc?.querySelector?.("[id^='_systemfield_']") != null) {
    return "ashby";
  }
  if (hostMatches(lower, "lever.co") || doc?.querySelector?.("input[name='cards[0]'], input[name^='urls[']") != null) {
    return "lever";
  }
  if (hostMatches(lower, "workable.com")) return "workable";
  if (hostMatches(lower, "tally.so")) return "tally";
  if (hostMatches(lower, "airtable.com")) return "airtable";
  if (hostMatches(lower, "lu.ma") || hostMatches(lower, "luma.com")) return "luma";
  if (hostMatches(lower, "icims.com")) return "icims";
  if (hostMatches(lower, "myworkdayjobs.com")) return "workday";
  return "generic";
}
