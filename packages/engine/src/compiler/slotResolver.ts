import { matchAtsSlot } from "../adapters/atsAdapters";
import type { AtsPlatform } from "../adapters/atsFrames";
import type { FormNode } from "../graph/formGraph";
import type { LinkKind } from "../schema/vault";
import { demographicTopicOf, isDemographicQuestion } from "./demographics";
import type { AddressPart, SemanticSlot } from "./slots";
import { workCountryOf } from "./workCountry";

interface AcDetail {
  field: string;
}

// HTML autofill field names; anything else ("auto-complete-off", "nope") is an anti-autofill trick.
const AUTOFILL_FIELD =
  /^(?:name|honorific-(?:prefix|suffix)|given-name|additional-name|family-name|nickname|username|new-password|current-password|one-time-code|organization(?:-title)?|street-address|address-line[123]|address-level[1-4]|country(?:-name)?|postal-code|cc-[a-z-]+|transaction-(?:currency|amount)|language|bday(?:-day|-month|-year)?|sex|url|photo|tel(?:-[a-z-]+)?|email|impp|webauthn)$/u;

function parseAutocompleteToken(raw: string | null): AcDetail | undefined {
  if (!raw) return undefined;
  const tokens = raw.toLowerCase().trim().split(/\s+/u).filter(Boolean);
  if (tokens.length === 0) return undefined;
  const last = tokens[tokens.length - 1]!;
  if (!AUTOFILL_FIELD.test(last)) return undefined;
  return { field: last };
}

const AC_MAP: Record<string, SemanticSlot> = {
  email: { kind: "identity.email" },
  tel: { kind: "identity.phone" },
  "tel-national": { kind: "identity.phone" },
  name: { kind: "identity.fullName" },
  "given-name": { kind: "identity.givenName" },
  "additional-name": { kind: "identity.middleName" },
  "family-name": { kind: "identity.familyName" },
  "street-address": { kind: "identity.address", part: "street" },
  "address-line1": { kind: "identity.address", part: "street" },
  "address-line2": { kind: "identity.address", part: "street2" },
  "address-line3": { kind: "identity.address", part: "street2" },
  "address-level2": { kind: "identity.address", part: "city" },
  "address-level1": { kind: "identity.address", part: "state" },
  "postal-code": { kind: "identity.address", part: "postalCode" },
  country: { kind: "identity.address", part: "country" },
  "country-name": { kind: "identity.address", part: "country" },
  bday: { kind: "identity.dateOfBirth" },
};

const LINK_PATTERNS: ReadonlyArray<readonly [LinkKind, RegExp]> = [
  ["github", /git.?hub/iu],
  ["linkedin", /linked.?in/iu],
  ["x", /twitter|\bx\.com\b|^x\s*[:(]|^x\s+(?:profile|handle|url|link|account)\b/iu],
  ["scholar", /google.?scholar|\bscholar\b/iu],
  ["portfolio", /portfolio|web.?site|personal.?(?:site|page)|home.?page|\bblog\b/iu],
  ["other", /other.?(?:web.?site|url|link)/iu],
];

const GENERIC_URL = /\burl\b/iu;
const DOC_LINKS = /r[eé]sum[eé]|\bcv\b|project|demo|video|paper|publication|writing.?sample|calendly|schedul/iu;
const ORG_LINK = /compan(?:y|ies)|start.?up|organi[sz]ation|business|employer|venture|\bfirm\b/iu;
const EXAMPLES_PAREN = /\(?\s*(?:\be\.?\s?g\b\.?|\bexamples?\b|\bfor instance\b|\bsuch as\b)/iu;

const NAME_IGNORED =
  /user.?name|user.?id|nickname|maiden|\bformer\b|previous name|title|prefix|suffix|mail|school|universit|college|reference|bank|pronunc|pronounce|phonetic|preferred|how (?:do )?(?:you|we|to) say|start.?up|compan(?:y|ies)|organi[sz]ation|business|brand|store|shop|\bfirm\b|\bteam\b|project|venture|用户名|会社/iu;
const ADDRESS_NAME_IGNORED = /(?:address|location).*(?:nickname|label|type)|lookup/iu;
const IGNORED_FIELD =
  /^q$|search|query|suche|recherch|busca|検索|搜索|captcha|(promo(tion|tional)?|gift|discount|coupon)[-_. ]*code|gift.?(card|cert)|attention|attn|^\W*county\W*$|tax.?district|address.?line.?(?:3|three)\b|\baddress.?3\b|(?:display|colou?r|site|page) theme|^\W*theme\W*$|dark mode|colou?r scheme|^\W*ask (?:\w+ )?(?:a question|anything|me anything)|^\W*type (?:a|your) message|chat with (?:us|our)/iu;

const WIDGET_HINT = /\b(?:choose an option or search here|search or select(?: an option)?|select or search|(?:start )?typ(?:e|ing) to search)\b\W*/giu;

const COUNTRY_RE = /country|countries|país|pais|\bpays\b|\bpaese\b|\bnazione\b|(\b|_)land(\b|_)|国家/iu;
const NOT_COUNTRY_RE = /country.?code|(\b|_)land(\b|_).*mark/iu;
const OTHER_COUNTRY_CTX = /citizen|national|authori|sponsor|work|visa|born|birth|origin|compan|headquarter|\bhq\b|business|organi[sz]ation/iu;
// "Region of origin", "City of birth": a place, but not where the applicant lives.
const OTHER_PLACE_CTX = /born|birth|origin|citizen|nationality|compan|headquarter|\bhq\b|business|organi[sz]ation/iu;

const EMAIL_RE = /\be[-_ ]?mail|email|correo.*electr|courriel|メールアドレス|邮件|邮箱/iu;
const PHONE_RE = /phone|\bmobil(?:e|nummer)?\b|\btel\b|\bcell|contact.?number|celular|m[oó]vil|telefono|teléfono|電話|电话/iu;
const PHONE_NEG = /\bext\b|extension|area.?code|country.?code|phone.?code/iu;
const POSTAL_RE = /(?<!\.)zip|postal|post.*code|pcode|pin.?code|postleitzahl|\bplz\b/iu;
const STATE_RE = /(?<!(united|hist|history).?)state(?!d|ment|\s+(?:your|why|how|what|the|any|if|whether|a|an|briefly)\b)|region|province|principality|estado|provincia/iu;
const CITY_RE =
  /(?<!(?:pa|ri|li|di|ni|lo|ti|fi|na|ra|ro|da|ar))city|town|suburb|\bort\b|stadt|ciudad|localidad|ville|commune|^(?:current |your |home )?location\b|where (?:are you|do you) (?:currently )?(?:located|based|live)\b/iu;
const CITY_NEG = /prefer|desired|relocat|willing|office|remote|on.?site|hybrid|(?:work|job).?location/iu;
const STREET2_RE = /address.?line.?(2|two)|address.?2|addr.?2|suite|\bapt\b|apartment|\bunit\b/iu;
const STREET_RE = /^address$|address.?line(one|1)?|address1|addr1|street|(?:shipping|billing)address$|^\W*address|address\W*$/iu;

const FULL_NAME_RE =
  /full.?name|nom(?:bre|e)? complet[oa]?|vollst[äa]ndiger.?name|氏名|姓名|(?:first|given)(?:.?name)?[\W_]*(?:and|&|\+)?[\W_]*(?:(?:last|family).?name|surname)|(?:(?:last|family)(?:.?name)?|surname)[\W_]*(?:and|&|\+)?[\W_]*(?:first|given).?name|\bname\W*\(?\s*(?:(?:first|given)\W*(?:and|&|\+)?\W*(?:last|family|surname)|(?:last|family|surname)\W*(?:and|&|\+)?\W*(?:first|given))\b/iu;
const FAMILY_NAME_RE = /last.*name|(?<![a-z])lname|surname(?!\d)|last$|secondname|family.*name|nachname|apellidos?/iu;
const GIVEN_NAME_RE = /first.*name|(?<![a-z])fname|first$|given.*name|vorname|forename|prénom|prenom/iu;
const MIDDLE_NAME_RE = /middle.*name|mname|middle$/iu;
const BARE_NAME_RE = /^name$|your.?name|contact.?(name|person)|(^|\W)name$|name of participant|participant.*name|name of (?:the )?(?:student|applicant|candidate)\b|(?:student|applicant|candidate)'?s? (?:full )?name/iu;

const PREFERRED_NAME_RE = /preferred.?(?:first.?)?name|chosen.?name/iu;
const PRONOUNS_RE = /\bpronouns?\b/iu;
const CURRENT_COMPANY_RE = /^(?:current\s+)?(?:company|employer|organization)(?:\s+name)?$/iu;
const CURRENT_TITLE_RE = /^(?:current\s+)?(?:job\s+)?(?:title|role|position)$/iu;

const SCHOOL_RE = /\b(?:which|what|name of(?: your| the)?)\s+(?:school|university|college)|\b(?:school|university|college)\s*(?:name|attended)?\b|\b(?:attend|attending|enrolled|study at|studying at)\b/iu;
const DEGREE_RE = /\bdegree\b|highest level of education|education level/iu;
const MAJOR_RE = /\b(?:major|field of study|concentration|area of study)\b/iu;
// "Discipline" alone is often a work field ("What discipline within communications…"), so it needs a school context.
const DISCIPLINE_RE = /\bdiscipline\b/iu;
const ACADEMIC_RE = /\b(?:stud(?:y|ied|ying)|degree|academic|school|universit|college|graduat)/iu;
const GRAD_DATE_RE = /\b(?:graduation|graduate|graduating|expected.*grad|completion|end)\s*(?:date|month|year)?\b/iu;
const MONTH_ONLY_RE = /\bmonth\b/iu;
const YEAR_ONLY_RE = /\byear\b/iu;

const SPONSORSHIP_RE = /sponsor|\bh-?1b\b|\bf-?1\b|\bj-?1\b|\bopt\b(?![\s-]*(?:in|out)\b)|\bvisa\b/iu;
const AUTHORIZED_RE =
  /\b(?:authori[sz]ed|eligible|permitted|entitled)\s+to\s+work\b(?!\s+(?:(?:on|the|any|flexible) )?(?:weekends?|nights?|evenings?|holidays?|shifts?|overtime))|\bright to work\b|\bwork authori[sz]ation\b|\bauthori[sz]ation to work\b|\b(?:legally|lawfully) (?:authori[sz]ed|eligible|permitted|able)\b/iu;
// "Able to work" alone is about schedules and offices; only a country after it makes it a legal question.
const ABLE_TO_WORK_IN =
  /\bable to (?:(?:legally|lawfully) )?work in (?:the )?(?:u\.?\s?s\.?a?\b|united states|united kingdom|u\.?k\b|canada|european union|e\.?u\b|(?:this|that) country|country)(?!\W*(?:office|time.?zone|hours))/iu;
const NEEDS_PERMIT = /\byou\b[^.?]{0,60}\b(?:require|need)\b[^.?]{0,40}\bwork (?:authori[sz]ation|permit|visa)\b/iu;
const SPONSORSHIP_FOR_WORK = /(?:require|need|seeking|require any)\s+(?:visa\s+)?sponsor|sponsorship\s+(?:for|to)\s+work/iu;
const WITHOUT_SPONSORSHIP = /\b(?:without|not)\b[^?]{0,30}\bsponsor/iu;
// "Visa type" in a text box wants the name of a visa, and Yes or No is not one.
const STATUS_DETAIL = /\b(?:visa|immigration|work authori[sz]ation)\b[^?]{0,20}\b(?:type|status|situation|category|class)\b|\b(?:type|kind|category) of (?:visa|work authori[sz]ation)\b/iu;

/** The questions in a label, without the remarks around them; the whole label when it asks none. */
function questionsIn(label: string): string[] {
  const sentences = label.split(/(?<=\?)|(?<=(?<!\b\p{L})[.!])\s+(?=\p{Lu})/u);
  const questions = sentences.filter((s) => s.includes("?"));
  return questions.length > 0 ? questions : [label];
}

/** "Are you authorized to work? Do you require sponsorship?" in one field: a single Yes or No misstates one of them. */
export function asksTwoWorkQuestions(label: string): boolean {
  const parts = questionsIn(label).flatMap((q) => q.split(/\b(?:and|or)\s+(?=(?:are|do|will|would) you\b)/iu));
  const asksPermission = (t: string): boolean => (AUTHORIZED_RE.test(t) || ABLE_TO_WORK_IN.test(t)) && !NEEDS_PERMIT.test(t);
  return parts.some((t) => SPONSORSHIP_RE.test(t)) && parts.some((t) => asksPermission(t) && !SPONSORSHIP_RE.test(t));
}

function resolveWorkSlot(node: FormNode, label: string, jobCountry: string | undefined): SemanticSlot | undefined {
  const question = questionsIn(label).join(" ");
  const needsPermit = NEEDS_PERMIT.test(question);
  const hasSponsor = SPONSORSHIP_RE.test(question) || needsPermit;
  const hasAuth = !needsPermit && (AUTHORIZED_RE.test(question) || ABLE_TO_WORK_IN.test(question));
  if (!hasSponsor && !hasAuth) return undefined;
  const isUnclear =
    asksTwoWorkQuestions(label) ||
    (node.control === "text" && STATUS_DETAIL.test(question)) ||
    (hasAuth && hasSponsor && (WITHOUT_SPONSORSHIP.test(question) || !SPONSORSHIP_FOR_WORK.test(question)));
  if (isUnclear) return { kind: "fact", questionText: label };
  const jurisdiction = workCountryOf(question, label, jobCountry, !hasSponsor);
  return hasSponsor ? { kind: "workAuth.sponsorship", jurisdiction } : { kind: "workAuth.authorized", jurisdiction };
}

function linkSlot(texts: readonly string[], fullUrl: boolean): SemanticSlot | undefined {
  if (texts.some((t) => ORG_LINK.test(t))) return undefined;
  const cleaned = texts.map((t) => {
    const idx = t.search(EXAMPLES_PAREN);
    return idx < 0 ? t : t.slice(0, idx);
  });
  const found: Array<{ kind: LinkKind; at: number }> = [];
  for (const [kind, pattern] of LINK_PATTERNS) {
    let minAt = Number.POSITIVE_INFINITY;
    for (const t of cleaned) {
      const idx = t.search(pattern);
      if (idx >= 0 && idx < minAt) minAt = idx;
    }
    if (Number.isFinite(minAt)) found.push({ kind, at: minAt });
  }
  found.sort((a, b) => a.at - b.at);
  if (found.length > 0) {
    return { kind: "link", types: found.map((f) => f.kind), fullUrl };
  }
  const hasGenericUrl = texts.some((t) => GENERIC_URL.test(t));
  const isDoc = texts.some((t) => DOC_LINKS.test(t));
  if (hasGenericUrl && !isDoc) {
    return { kind: "link", types: ["portfolio"], fullUrl };
  }
  return undefined;
}

function questionHead(text: string): string {
  return text.split(/\s+/u).length >= 8 ? text.slice(0, 48) : text;
}

function resolveAddressPart(texts: readonly string[]): AddressPart | undefined {
  const hasStreet = texts.some((t) => STREET_RE.test(t) && !ADDRESS_NAME_IGNORED.test(t));
  const hasStreet2 = texts.some((t) => STREET2_RE.test(t) && !ADDRESS_NAME_IGNORED.test(t));
  const hasCity = texts.some((t) => CITY_RE.test(questionHead(t)) && !CITY_NEG.test(t) && !OTHER_PLACE_CTX.test(t));
  const hasState = texts.some((t) => STATE_RE.test(questionHead(t)) && !CITY_NEG.test(t) && !OTHER_PLACE_CTX.test(t));
  const hasZip = texts.some((t) => POSTAL_RE.test(t));
  const hasCountry = texts.some((t) => COUNTRY_RE.test(t) && !NOT_COUNTRY_RE.test(t));

  if (hasStreet && [hasCity, hasState, hasZip].filter(Boolean).length >= 2) return "full";
  if (hasCity && hasState && !hasStreet) return "cityState";
  if (hasCity && hasCountry && !hasStreet) return "cityCountry";
  if (hasZip) return "postalCode";
  if (hasCountry && texts.some((t) => COUNTRY_RE.test(t) && t.split(/\s+/u).length <= 8 && !OTHER_COUNTRY_CTX.test(t))) return "country";
  if (hasState && !hasCity) return "state";
  if (hasCity) return "city";
  if (hasStreet2) return "street2";
  if (hasStreet) return "street";
  return undefined;
}

function resolveEducationSlot(node: FormNode): SemanticSlot | undefined {
  const q = node.label || node.combinedText;
  const stripped = q.replace(/\([^)]*(?:e\.?\s?g|example|such as)[^)]*\)/giu, " ");
  const inEduHeading = node.heading ? /education|academic|school|university/iu.test(node.heading) : false;

  if (SCHOOL_RE.test(stripped) && (node.control === "text" || node.control === "combobox" || node.control === "select")) {
    return { kind: "education.school", index: 0 };
  }
  if (DEGREE_RE.test(stripped) && (node.control === "select" || node.control === "combobox" || node.control === "checkbox_group" || node.control === "radio_group" || node.control === "text")) {
    return { kind: "education.degree", index: 0 };
  }
  const isMajor = MAJOR_RE.test(stripped) || (DISCIPLINE_RE.test(stripped) && (inEduHeading || ACADEMIC_RE.test(stripped)));
  if (isMajor && (node.control === "text" || node.control === "combobox" || node.control === "select")) {
    return { kind: "education.major", index: 0 };
  }
  if (GRAD_DATE_RE.test(stripped) || (inEduHeading && /\bend\b/iu.test(stripped))) {
    const isStart = /\bstart\b/iu.test(stripped);
    // "(month and year)" asks for both in one box.
    if (!isStart && node.control === "text" && MONTH_ONLY_RE.test(stripped) && YEAR_ONLY_RE.test(stripped)) {
      return { kind: "education.endDate", index: 0 };
    }
    if (MONTH_ONLY_RE.test(stripped) || node.names.some((n) => n.includes("month"))) {
      return { kind: isStart ? "education.startMonth" : "education.endMonth", index: 0 };
    }
    if (YEAR_ONLY_RE.test(stripped) || node.names.some((n) => n.includes("year"))) {
      return { kind: isStart ? "education.startYear" : "education.endYear", index: 0 };
    }
    if (!isStart && /grad/iu.test(stripped)) {
      return { kind: "education.endDate", index: 0 };
    }
  }
  return undefined;
}

/** `jobCountry` is where the posting is, when the page says so; work questions that name no country are about it. */
export function resolveNodeSlot(node: FormNode, platform: AtsPlatform, jobCountry?: string): SemanticSlot {
  if (node.sensitive || node.owner === "signature" || node.owner === "other_person" || node.conditional) {
    return { kind: "ignore" };
  }

  const ats = matchAtsSlot(node, platform);
  if (ats) return ats;

  if (node.control === "file") {
    return /resume|\bcv\b/iu.test(node.combinedText) ? { kind: "resume" } : { kind: "ignore" };
  }

  const ac = parseAutocompleteToken(node.autocomplete);
  if (ac) {
    if (ac.field === "url") {
      return linkSlot([node.label, node.placeholder, ...node.names], node.inputType === "url") ?? { kind: "ignore" };
    }
    if (ac.field === "username" || ac.field === "webauthn") {
      const named = [node.label, node.placeholder, ...node.names].some((t) => EMAIL_RE.test(t));
      return node.inputType === "email" || named ? { kind: "identity.email" } : { kind: "ignore" };
    }
    const mapped = AC_MAP[ac.field];
    // Some forms (Smartsheet) mark both address lines street-address; the label knows which is line 2.
    if (mapped?.kind === "identity.address" && mapped.part === "street" && [node.label, ...node.names].some((t) => STREET2_RE.test(t))) {
      return { kind: "identity.address", part: "street2" };
    }
    if (mapped) return mapped;
    return { kind: "ignore" };
  }

  // Select widgets prepend their own instructions ("Choose an option or search here Select Your Country").
  const unhint = (t: string): string => (node.control === "combobox" ? t.replace(WIDGET_HINT, "").trim() : t);
  const texts = [node.label, node.placeholder, ...node.names].map(unhint).filter(Boolean);
  const q = unhint(node.label) || node.combinedText;

  if (PRONOUNS_RE.test(q) && (node.control === "text" || node.control === "combobox")) {
    return { kind: "identity.pronouns" };
  }

  if (isDemographicQuestion(q)) {
    if (node.control === "text") return { kind: "ignore" };
    return { kind: "demographic", topic: demographicTopicOf(q), questionText: q };
  }

  // A searchable select labels its input "Search" next to the real question ("Pronouns Search").
  const BARE_SEARCH = /^search\W*$/iu;
  const ignoreTexts =
    node.control === "combobox" && !BARE_SEARCH.test(node.label)
      ? texts.map((t) => t.replace(/(?<=\S.*)\s+search\W*$/iu, "")).filter((t) => !BARE_SEARCH.test(t))
      : texts;
  if (ignoreTexts.some((t) => IGNORED_FIELD.test(t))) return { kind: "ignore" };

  if (node.control !== "radio_group" && node.control !== "checkbox_group" && node.control !== "button_group") {
    if (node.inputType === "email" || (texts.some((t) => EMAIL_RE.test(t)) && node.control === "text")) {
      return { kind: "identity.email" };
    }
    if (node.isPhoneBox || (texts.some((t) => PHONE_RE.test(t)) && !texts.some((t) => PHONE_NEG.test(t)) && node.control === "text")) {
      return { kind: "identity.phone" };
    }
  }

  // A long prompt over a textarea ("Share 2-3 of your contributions with links (GitHub PRs...)") wants prose, not a profile URL.
  const isEssayPrompt =
    node.inputType === "textarea" && (node.label.split(/\s+/u).length >= 12 || /^\W*(?:why|how|describe|explain|tell us|what (?:activities|do you|are you|would you|makes))\b/iu.test(node.label));
  if ((node.control === "text" || node.control === "combobox") && !isEssayPrompt) {
    const link = linkSlot(texts, node.inputType === "url");
    if (link) return link;
  }

  if (PREFERRED_NAME_RE.test(q) && node.control === "text") {
    return { kind: "identity.preferredName" };
  }
  if (PRONOUNS_RE.test(q)) {
    return { kind: "identity.pronouns" };
  }
  if (CURRENT_COMPANY_RE.test(node.label.trim()) && node.control === "text") {
    return { kind: "experience.company", index: 0 };
  }
  if (CURRENT_TITLE_RE.test(node.label.trim()) && node.control === "text") {
    return { kind: "experience.title", index: 0 };
  }

  const addrPart = resolveAddressPart(texts);
  if (addrPart && (addrPart !== "country" || node.control === "select" || node.control === "combobox" || node.control === "radio_group" || node.control === "text")) {
    if (addrPart === "street2" && node.control === "text") return { kind: "identity.address", part: "street2" };
    if (addrPart === "street" && (node.control === "text" || node.inputType === "textarea")) return { kind: "identity.address", part: "street" };
    if (addrPart !== "street" && addrPart !== "street2") return { kind: "identity.address", part: addrPart };
  }

  if (node.control === "text") {
    // Form builders append required markers to the label ("Name *", "Name (required)").
    const heads = texts.map((t) => questionHead(t).replace(/(?:\s*[*:]|\s*\(?required\)?)+\s*$/iu, ""));
    if (!texts.some((t) => NAME_IGNORED.test(t))) {
      if (heads.some((t) => FULL_NAME_RE.test(t))) return { kind: "identity.fullName" };
      if (heads.some((t) => FAMILY_NAME_RE.test(t))) return { kind: "identity.familyName" };
      if (heads.some((t) => GIVEN_NAME_RE.test(t))) return { kind: "identity.givenName" };
      if (heads.some((t) => MIDDLE_NAME_RE.test(t))) return { kind: "identity.middleName" };
      if (heads.some((t) => BARE_NAME_RE.test(t))) return { kind: "identity.fullName" };
    }
  }

  const work = resolveWorkSlot(node, q, jobCountry);
  if (work) return work;

  // "What activities are you involved in at school?" wants prose, not the school's name.
  const edu = isEssayPrompt ? undefined : resolveEducationSlot(node);
  if (edu) return edu;

  return { kind: "fact", questionText: q };
}
