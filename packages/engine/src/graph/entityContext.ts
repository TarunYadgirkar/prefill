import { isSignatureText } from "../schema/secrets";

export type EntityOwner = "self" | "other_person" | "signature";

const SOMEONE_ELSE =
  /emergency|next.?of.?kin|guardian|\bparents?\b|\bmother\b|\bfather\b|spouse|husband|\bwife\b|\breferences?\b|\breferees?\b|\breferr(?:er|al|ing(?! to (?:you|me)\b)|ed(?! to as\b))|household.?members?(?:'?.?s)?.?(?:name|phone|e-?mail)|recipient|\bchild(?:ren)?\b|\bdependents?\b|manager's|\b(?:hiring|direct|line|reporting) manager|supervisor|recommender|\badvis[eo]r\b|team.?mates?|\bteam.?members?\b|\b(?:member|participant|person|player)\s*#?\s*\d|co.?founder|\b(?:founder|applicant|student|delegate)\s*#?\s*[2-9]\b|collaborator|colleague|co.?worker|classmate|roommate|\bpartner'?s?\b|\bfriends?'?s?\b|plus.?one|\battendee\s*#?\s*\d|recruiter'?s?\s+(?:name|e-?mail|phone)|interviewer|professor|\bmentor'?s?\s+(?:name|e-?mail|phone)/iu;

// A section heading names someone else only in these terms; a job title heading ("Shift Supervisor") must not.
const HEADING_SOMEONE_ELSE = new RegExp(
  [
    String.raw`emergency\s+(?:contact|info|details)|\bin\s+case\s+of\s+emergency|next.?of.?kin|guardian|recommenders?\b`,
    String.raw`letters?\s+of\s+recommendation|\breferred\s+(?:by|you)\b|^[\W\d]*(?:(?:professional|personal|business|work|character)\s+)?(?:references?|referees?)\b|\b(?:reference|referee)\s*#?\s*\d`,
    // "List three professional references", but not "Resume and references".
    String.raw`^(?:(?!\b(?:and|or)\b)[^&,/+])*\breferences\b`,
    String.raw`\b(?:member|applicant|participant|person|player|attendee|guest|founder)\s*#?\s*[2-9]\b`,
    headingFor(String.raw`references?|referees?|recommendations?|referr(?:al|er)s?|parents?|mother|father|spouse|husband|wife|team.?mates?|co.?founders?|co.?applicants?|plus.?one`),
    // Job titles too, so only with a word that makes them someone's: "Previous supervisor", "Manager details".
    headingFor("manager|supervisor|partner|advis[eo]r", "+"),
    headingFor("manager|supervisor|partner|advis[eo]r", "*", "+"),
  ].join("|"),
  "iu",
);

function headingFor(person: string, before = "*", after = "*"): string {
  const whose = "your|an?|the|my|personal|professional|employment|business|academic|character|work|first|second|third|previous|current|former|last|hiring|direct|employee|additional|other";
  return String.raw`^\W*(?:(?:${whose})\s+)${before}(?:${person})(?:['’]s)?(?:\s+(?:info(?:rmation)?|details?|contacts?|name|#?\s*\d+))${after}\W*$`;
}

const FOLLOW_UP =
  /^\W*if\W+(?:(?:yes|no|other|so|not|applicable|any|none|unsure|selected|checked|international|outside|abroad)\b|you\s+(?:answered|selected|chose|checked|said|responded|marked|picked)\b|(?:the|your)\s+answer\b)/iu;

const UNLISTED =
  /not (?:see|find)\b.{0,40}\blisted|(?:not|isn.?t|wasn.?t) listed|not (?:in|on) (?:(?:the|this|our) )?list\b|unlisted|other school|school not (?:listed|found)/iu;

// Help after a question ("If your university is not listed, select 'Other'"), not a box for the unlisted name.
const PICK_OTHER_HINT =
  /(?<=\S\s+)(?:\bif\b[^.?!]*\blisted\b[^.?!]*?\b(?:select|choose|pick)\b|\b(?:select|choose|pick)\b[^.?!]*?\bother\b[^.?!]*\blisted\b)[^.?!]*/giu;

// A box labelled only "Phone" right after one of these belongs to the same person.
const SOMEONES_CONTACT = /emergency|next.?of.?kin|guardian|\breferences?\b|\breferees?\b|supervisor|spouse|\bparents?\b/iu;
const CONTACT_DETAIL =
  /^\W*(?:(?:first|last|full|cell|mobile|home|work|daytime|evening)\s+)*(?:name|(?:tele)?phone(?:\s+number)?|mobile|cell|e-?mail(?:\s+address)?|address)\W*(?:required|optional)?\W*$/iu;

export function namesSomeonesContact(label: string): boolean {
  return SOMEONES_CONTACT.test(label);
}

export function isBareContactDetail(label: string): boolean {
  return CONTACT_DETAIL.test(label);
}

export function detectEntityOwner(texts: readonly string[], heading?: string): EntityOwner {
  if (texts.some((t) => isSignatureText(t))) return "signature";
  if (texts.some((t) => SOMEONE_ELSE.test(t))) return "other_person";
  if (heading && HEADING_SOMEONE_ELSE.test(heading)) return "other_person";
  return "self";
}

// "Evening phone (if different from daytime)": only someone with a second value answers it.
const IF_DIFFERENT = /\bif (?:it is |it.?s )?(?:different|other) (?:from|than)\b/iu;

export function isConditionalFollowUp(text: string): boolean {
  return FOLLOW_UP.test(text) || UNLISTED.test(text.replace(PICK_OTHER_HINT, "")) || IF_DIFFERENT.test(text);
}
