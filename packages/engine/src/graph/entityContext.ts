import { isSignatureText } from "../schema/secrets";

export type EntityOwner = "self" | "other_person" | "signature";

const SOMEONE_ELSE =
  /emergency|next.?of.?kin|guardian|\bparents?\b|\bmother\b|\bfather\b|spouse|husband|\bwife\b|\breferences?\b|\breferr(?:er|al|ing|ed)|recipient|\bchild(?:ren)?\b|\bdependents?\b|manager's|\b(?:hiring|direct|line|reporting) manager|supervisor|recommender|\badvis[eo]r\b|team.?mates?|\bteam.?members?\b|\b(?:member|participant|person|player)\s*#?\s*\d|co.?founder|collaborator|colleague|co.?worker|classmate|roommate|\bpartner'?s?\b/iu;

const FOLLOW_UP =
  /^\W*if\W+(?:(?:yes|no|other|so|not|applicable|any|none|unsure|selected|checked)\b|you\s+(?:answered|selected|chose|checked|said|responded|marked|picked)\b|(?:the|your)\s+answer\b)/iu;

const UNLISTED =
  /not (?:see|find)\b.{0,40}\blisted|(?:not|isn.?t|wasn.?t) listed|unlisted|other school|school not (?:listed|found)/iu;

export function detectEntityOwner(texts: readonly string[]): EntityOwner {
  if (texts.some((t) => isSignatureText(t))) return "signature";
  if (texts.some((t) => SOMEONE_ELSE.test(t))) return "other_person";
  return "self";
}

export function isConditionalFollowUp(text: string): boolean {
  return FOLLOW_UP.test(text) || UNLISTED.test(text);
}
