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
  "rippling.com",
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
  if (isTopFrame) return true;
  return ATS_FRAME_HOSTS.some((domain) => hostMatches(url.hostname, domain));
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
