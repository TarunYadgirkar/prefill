import { isSignatureText } from "../schema/secrets";

export type EntityOwner = "self" | "other_person" | "signature";

const SOMEONE_ELSE =
  /emergency|next.?of.?kin|guardian|\bparents?\b|\bmother\b|\bfather\b|spouse|husband|\bwife\b|\breferences?\b|\breferr(?:er|al|ing|ed)|recipient|\bchild(?:ren)?\b|\bdependents?\b|manager's|\b(?:hiring|direct|line|reporting) manager|supervisor|recommender|\badvis[eo]r\b|team.?mates?|\bteam.?members?\b|\b(?:member|participant|person|player)\s*#?\s*\d|co.?founder|collaborator|colleague|co.?worker|classmate|roommate|\bpartner'?s?\b|\bfriends?'?s?\b|plus.?one|\battendee\s*#?\s*\d|recruiter'?s?\s+(?:name|e-?mail|phone)|interviewer|professor|\bmentor'?s?\s+(?:name|e-?mail|phone)/iu;

// A section heading names someone else only in these terms; a job title heading ("Shift Supervisor") must not.
const HEADING_SOMEONE_ELSE =
  /emergency\s+contact|next.?of.?kin|^\W*(?:professional\s+)?references?\b|\breference\s*#?\s*\d|guardian|recommender/iu;

const FOLLOW_UP =
  /^\W*if\W+(?:(?:yes|no|other|so|not|applicable|any|none|unsure|selected|checked|international|outside|abroad)\b|you\s+(?:answered|selected|chose|checked|said|responded|marked|picked)\b|(?:the|your)\s+answer\b)/iu;

const UNLISTED =
  /not (?:see|find)\b.{0,40}\blisted|(?:not|isn.?t|wasn.?t) listed|unlisted|other school|school not (?:listed|found)/iu;

export function detectEntityOwner(texts: readonly string[], heading?: string): EntityOwner {
  if (texts.some((t) => isSignatureText(t))) return "signature";
  if (texts.some((t) => SOMEONE_ELSE.test(t))) return "other_person";
  if (heading && HEADING_SOMEONE_ELSE.test(heading)) return "other_person";
  return "self";
}

// "Evening phone (if different from daytime)": only someone with a second value answers it.
const IF_DIFFERENT = /\bif (?:it is |it.?s )?(?:different|other) (?:from|than)\b/iu;

export function isConditionalFollowUp(text: string): boolean {
  return FOLLOW_UP.test(text) || UNLISTED.test(text) || IF_DIFFERENT.test(text);
}
