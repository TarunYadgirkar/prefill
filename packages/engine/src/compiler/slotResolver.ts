import { isResumeUpload, matchAtsSlot } from "../adapters/atsAdapters";
import type { AtsPlatform } from "../adapters/atsFrames";
import { splitNames, TITLE_BREAK } from "../graph/controls";
import type { FormNode } from "../graph/formGraph";
import type { LinkKind } from "../schema/vault";
import { demographicTopicOf, isDemographicQuestion } from "./demographics";
import { splitPart } from "./formatters";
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
  "tel-local": { kind: "identity.phone" },
  "tel-area-code": { kind: "identity.phone" },
  "tel-country-code": { kind: "identity.phoneCountryCode" },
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
const DOC_LINKS =
  /r[eé]sum[eé]|\bcv\b|project|demo|video|paper|publication|writing.?sample|calendly|schedul|exercise|submission|assignment|challenge|take.?home|case.?study|shared.?url/iu;
const ORG_LINK = /compan(?:y|ies)|start.?up|organi[sz]ation|business|employer|venture|\bfirm\b/iu;
// "School Website", "URL of your college", but not "Personal or school website".
const SCHOOL_WORD = String.raw`\b(?:school|universit(?:y|ies)|college|campus|institut(?:e|ion)|department|faculty|program(?:me)?|club|lab)\b`;
const SCHOOL_LINK = new RegExp(
  String.raw`^(?!.*(?:personal|portfolio)).*(?:${SCHOOL_WORD}(?:['’]?s)?\W+(?:(?:name|official|main|and|or)\W+){0,2}(?:web|home.?page|url|linked.?in|blog)|(?:web.?(?:site|page)|home.?page|url)\W+(?:of|for|to)\W+(?:(?:your|the|a|current|most|recent)\W+){0,3}${SCHOOL_WORD})`,
  "iu",
);
const EXAMPLES_PAREN = /\(?\s*(?:\be\.?\s?g\b\.?|\bexamples?\b|\bfor instance\b|\bsuch as\b)/iu;

const NAME_IGNORED =
  /user.?name|user.?id|nickname|maiden|\bformer\b|previous name|title|prefix|suffix|mail|school|universit|college|reference|bank|pronunc|pronounce|phonetic|preferred|how (?:do )?(?:you|we|to) say|relationship|start.?up|compan(?:y|ies)|organi[sz]ation|business|brand|store|shop|\bfirm\b|\bteam\b|project|venture|\bmanager|\bemployer|用户名|会社/iu;
const ADDRESS_NAME_IGNORED = /(?:address|location).*(?:nickname|label|type)|lookup/iu;
const MAX_SEARCH_WORDS = 8;
const SEARCH_BOX = /^q$|(?<!re)search|query|(?<!be)suche\b|\brecherche\b|\bbusca\b|検索|搜索/iu;
const IGNORED_FIELD =
  /captcha|(promo(tion|tional)?|gift|discount|coupon)[-_. ]*code|gift.?(card|cert)|attention|attn|^\W*county\W*$|tax.?district|address.?line.?(?:3|three)\b|\baddress.?3\b|(?:display|colou?r|site|page) theme|^\W*theme\W*$|dark mode|colou?r scheme|^\W*ask (?:\w+ )?(?:a question|anything|me anything)|^\W*type (?:a|your) message|chat with (?:us|our)/iu;

const WIDGET_HINT = /\b(?:choose an option or search here|search or select(?: an option)?|select or search|(?:start )?typ(?:e|ing) to search)\b\W*/giu;

const COUNTRY_RE = /country|countries|país|pais|\bpays\b|\bpaese\b|\bnazione\b|(\b|_)land(\b|_)|国家/iu;
// "Country code" on its own can also mean "US"; compileFillPlan checks that a phone box is beside it.
const PHONE_CODE_RE = /^\W*(?:(?:tele)?phone|mobile|country|dial(?:l?ing)?)\W*(?:country|dial(?:l?ing)?)?\W*(?:code|prefix)\W*(?:required)?\W*$/iu;
const NOT_COUNTRY_RE = /country.?code|(\b|_)land(\b|_).*mark/iu;
const BIRTH_OR_CITIZENSHIP = /citizen|national|born|birth|origin|geburt|natal\b|naissance|nacimiento|nascita|nascimento|staatsangeh|staatsb[uü]rger|citoyen|cittadinanza|ciudadan[ií]a/iu;
// "Cidade onde deseja trabalhar": the city where they want to work, not where they live.
const ONDE_ELSEWHERE = String.raw`\bonde\b(?!\W+(?:(?:voc[eê]|tu|eu)\W+)?(?:mor[ao]|resid|viv))`;
const OTHER_COUNTRY_CTX = new RegExp(`${BIRTH_OR_CITIZENSHIP.source}|${ONDE_ELSEWHERE}|authori|sponsor|work|visa|compan|headquarter|\\bhq\\b|business|organi[sz]ation`, "iu");
// "Region of origin", "City of birth": a place, but not where the applicant lives.
const OTHER_PLACE_CTX = new RegExp(`${BIRTH_OR_CITIZENSHIP.source}|${ONDE_ELSEWHERE}|compan|headquarter|\\bhq\\b|business|organi[sz]ation`, "iu");
// The vault has no address or phone of a school or an employer.
const OTHERS_PLACE_LABEL = /\b(?:schools?|colleges?|universit(?:y|ies)|campus|employers?|(?<!\bour )compan(?:y|ies)|facility)\b|firm(?:a\b|en)|unternehmen|arbeitgeber|schule|\beltern\b|entreprise|employeur|[ée]cole\b|\bempresa|\bempleador|escuela|azienda|scuola|\bdi studio\b/iu;
const ONLY_OTHERS_PLACE = new RegExp(`^\\W*(?:\\w+ )?(?:${OTHERS_PLACE_LABEL.source})\\W*$`, "iu");
const REMARK = /\s*\([^)]*\)?|(?<=\?)\s.*|(?<!\b\p{L})\.\s+\p{Lu}.*|\s[-–—]\s.*|,?\s+so (?:that|the|we|our)\b.*/gu;
const WHILE_THERE = /\b(?:while|during|when)\b|\b(?:at|near) (?:school|college|university)/iu;
const HISTORY_SECTION =
  /\b(?:previous|prior|past|former)\s+(?:\w+\s+)?address|\b(?:work|employment|education(?:al)?|academic)\W*(?:history|background)\b(?! check)|\bjob history\b|\b(?:previous|prior|past|former|current|present|last|most recent)\s+(?:employers?|employment)\b|\b(?:employer|school|college|company)\W{0,3}\d\b|\bpre\W?uni(?:versity)?\b|\bprofessional membership|\bmembership of professional|\bqualifications?\b.{0,20}\bstud(?:y|ied)|\bitem \d/iu;
// These also stand in job titles ("Higher Education Account Executive"), so they must be the whole section title.
const HISTORY_TITLE =
  /^(?:[\W\d]|(?:section|part|step|your|previous|prior|past|current|last|most|recent|relevant|professional|other|additional|vocational|education(?:al)?|and)\b)*(?:work\W?experience|(?:(?:higher|further|secondary)(?:\W+(?:and\W+)?))+education|training courses?)(?:[\W\d]|(?:details|information|history|section|qualifications?|entry|skills|and|optional|required)\b|\([^)]*\))*$/iu;
// Form builders number their fields ("item_1", "school1"), which says nothing about whose they are.
const HISTORY_NAME =
  /\b(?:work|employment|education(?:al)?|academic)\W*(?:history|background|experience)\b|\bjob history\b|\b(?:previous|prior|past|former|current|present|last)\W+(?:employers?|employment)\b|\b(?:employer|school|college|company)\W{0,3}\d+\W+\p{L}/iu;

const EMAIL_RE = /\be[-_ ]?mail|email|^\W*mail\W*$|\badresse mail\b|correo.*electr|courriel|メールアドレス|邮件|邮箱/iu;
// "Mobile" and "cell" alone mean a phone only as the whole label; "mobile development" is a topic.
const PHONE_RE =
  /phone(?!tic)|\b(?:mobile?|cell(?:ular)?)\W+(?:number|num|no|tel)\b|^\W*(?:\S+\s+)?(?:mobile?|cell(?:ular)?)\W*(?:$|[(/]|required)|\byour (?:mobile|cell)\W*$|\bmobilnummer\b|\btel\b|contact.?number|celular|cellulare|m[oó]vil|t[eé]l[eé]fon|^\W*handy\W*(?:required)?\W*$|\bhandy\W?(?:nummer|nr)\b|電話|电话/iu;
const FAX_RE = /\bfax\b/iu;
const PHONE_NEG = /\bext\b|extension|area.?code|country.?code|phone.?code|\bcode\b.{0,20}\bsent to\b/iu;
// Enough to ask for the number in a box of the phone type, though not in any other: "Daytime", "WhatsApp", a country picker's "US +1".
const PHONE_BOX_RE =
  /^\W*(?:(?:(?:primary|best|preferred) )?contact\b|(?:home|work|daytime|evening|primary|secondary|alternate|main|mob|ph)\W*(?:(?:number|no)\W*)?$|(?:number|usa?|united states)\W*$)|\b(?:your|best|preferred|text|sms|call.?back) number\b(?!\W+of\b)|\b(?:how|where|way|number)\b.{0,30}\b(?:reach|call|text) you\b|\b(?:mobile?|cell)\W*$|\+\d|\d{3}\W+\d{3}\W+\d{4}|whatsapp|telefoon|mobiel|\bgsm\b|(?<!\p{L})tél(?!\p{L})|\bportable\b|telemóvel|puhelin|телефон|携帯|手机|手機|전화|휴대폰|연락처|điện thoại/iu;
// "Phone Extension" and "Enter the code sent to your phone", but not "Phone number with area code".
const PHONE_PART_RE = /(?<!(?:\b(?:with|incl\w*|and)\b|[&/+])\W*(?:\w+\W+){0,2})\b(?:ext(?:ension)?|code)\b(?!\W*(?:and\b|[&/+]))/iu;
// The word names a topic or someone else's detail: "phone interview", "cold email", "employer phone".
const NOT_CONTACT_RE =
  /\bexperience\b|\b(?:cold|sales) e-?mail|\be-?mail\s+(?:subject|signature|marketing|campaign|client|platform|template|copy|sequence|outreach|tool|provider|list|design)|\bphone\s+(?:interview|screen|call|model|type|brand|carrier|sales|support|banking|app|system)|\bwhich phone\b|\b(?:employer|school|company)(?:['’]s)?\s+(?:tele)?phone|\b(?:e-?mail|phone)(?: address| number)? of (?:your|an?)\b|\S\s+e-?mails\b/iu;
const PROSE_LEAD_RE =
  /^\W*(?:why|how|where did you|describe|explain|tell us(?! your (?:e-?mail|phone|address|city|state)\b)|write (?:a|an|us)|what (?:activities|do you|are you|would you|makes))\b/iu;
const POSTAL_LABEL = /^\W*(?:cep|cap)\W*$/iu;
const POSTAL_RE = /(?<!\.)zip|(?<!\b(?:adresse|direcci[oó]n) )postal(?!\s*address)|post.*code|pcode|pin.?code|postleitzahl|\bplz\b/iu;
const STATE_RE = /(?<!(united|hist|history).?|\be)state(?!d|ment|\s+(?:your|why|how|what|the|any|if|whether|a|an|briefly)\b)|region|province|principality|estado(?![\W_]*civil)|provincia/iu;
const LICENSE_CTX = /licen[cs]|credential|certif|\bissu(?:ed|ing)\b|\bstate bar\b/iu;
const CITY_RE =
  /(?<!(?:pa|ri|li|di|ni|lo|ti|fi|na|ra|ro|da|ar))city|town|suburb|\b(?:wohn)?ort\b|\b(?:cidade|citt[aà])(?=\W*$|\W+(?:(?:d[ei] )?(?:residen|domic)|atual|attuale|onde|e (?:estado|provincia)))|stadt|ciudad|localidad|ville|commune|^(?:current |your |home )?location\b(?! of (?!residence))|where (?:are you|do you) (?:currently )?(?:located|based|live)\b/iu;
// "Which city would you like to work in?", "City applying for": where the job or a later home would be, not where they live.
const LATER_PLACE =
  /\bchoice\b|(?<!\bif\b.{0,12})\bapplying (?:for|to|in)\b|\bmoving to\b|^\W*work\b|\byou (?:currently |now )?work\b|(?:\b(?:would|will|want|wish|plan(?:ning)?|intend|hop(?:e|ing)|looking|can|could|able)|['’](?:ll|d))\b.{0,30}\b(?:work|live|living|reside|residing|based|located|intern|apply|move|be in)\b|trabaj|travail|arbeit|souhait/iu;
const CITY_NEG = new RegExp(`prefer|desired|interest|relocat|willing|office|remote|on.?site|hybrid|(?:work|job).?location|${LATER_PLACE.source}`, "iu");
const STREET2_RE = /address.?line.?(2|two)|address.?2|addr.?2|suite|\bapt\b|apartment|\bunit\b/iu;
const STREET_RE = /^address$|address.?line(one|1)?|address1|addr1|(?:shipping|billing)address$|^\W*address\b|address\W*$|\bpostal address|adresse postale|direcci[oó]n postal/iu;
// The word before "address" says whose it is. Anything not listed ("wallet", "previous", "IP") is not where the applicant lives.
const OWN_ADDRESS_RE =
  /(?:^|[^\p{L}\s]|\b(?:your|my|the|an?|and|or|of|is|what|which|home|house|street|mailing|postal|physical|residential|residence|current|present|permanent|primary|legal|full|complete|local|personal|contact|shipping|billing|delivery|preferred|best|valid|correspondence|enter|provide|list|u\.?s\.?|(?:applicant|candidate|student)(?:['’]s)?))\s*address\b(?!\s+(?:of (?!residence)|the|this|that|an?|any)\b)/iu;
const HOME_ADDRESS_LABEL =
  /^\W*(?:(?:deine|ihre|meine|votre|ton|tu|su|il tuo|seu|dein|ihr)\s+)?(?:(?:wohn)?adresse|(?:wohn)?anschrift|domicilio|indirizzo|endere[cç]o|direcci[oó]n|domicile)\W*$/iu;
// "Street" alone names the field only in a short label; "Why Jane Street?" does not ask for an address.
const STREET_WORD = /street/iu;
const STREET_ASKED = /street.?(?:address|name|line|number|and\b|&|\/)/iu;
const ASKS_ABOUT = /^\W*(?:why|how|have|has|do|does|did|are|is|was|were|will|would|tell|describe|explain)\b/iu;
// "Your full address including the street, the city, the state and the ZIP code"
const WHOLE_ADDRESS_RE = /\b(?:street|full|complete)\b.*(?:\bcity\b.*\b(?:state|zip|postal)|\bstate\b.*\b(?:zip|postal))/iu;
const HOUSE_NUMBER_RE = /haus.?(?:nummer|nr)\b|\b(?:house|street).?(?:number|no)\b|huisnummer|n[uú]mero civico/iu;
const NAMES_STREET = /stra[sß]+e|\brue\b|\bcalle\b|\bvia\b|address|street(?!.?(?:number|no\b))|\bname\b/iu;

const FULL_NAME_RE =
  /full.?(?:legal.?)?name|nombres?\W*(?:\by\b|,|\/|&)\W*apellidos?|apellidos?\W*(?:\by\b|,|\/|&)\W*nombres?|\bvor(?:name)?\W*(?:\bund\b|,|\/|&)\W*(?:nach|familien|zu)?name|name\W*(?:\bund\b|,|\/|&)\W*vorname|pr[ée]noms?\W*(?:\bet\b|,|\/|&)\W*nom|\bnom\W*(?:\bet\b|,|\/|&)\W*pr[ée]nom|\bnome\W*(?:\be\b|,|\/|&)\W*(?:cog|sobre)nome|nom(?:bre|e)? complet[oa]?|vollst[äa]ndiger.?name|氏名|姓名|(?:first|given)(?:.?name)?[\W_]*(?:and|&|\+)?[\W_]*(?:(?:last|family).?name|surname)|(?:(?:last|family)(?:.?name)?|surname)[\W_]*(?:and|&|\+)?[\W_]*(?:first|given).?name|\bname\W*\(?\s*(?:(?:first|given)\W*(?:and|&|\+)?\W*(?:last|family|surname)|(?:last|family|surname)\W*(?:and|&|\+)?\W*(?:first|given))\b/iu;
// "Last (family) name" is a surname; "Last employer name" and "Family member name" are not.
const NAME_FILLER = String.raw`(?:[\W_]|legal|family|given|middle|official|preferred|last|or|and)*`;
const FAMILY_NAME_RE = new RegExp(String.raw`(?:last|family)${NAME_FILLER}name|(?<![a-z])lname|surname(?!\d)|secondname|nachname|apellidos?|cognome|sobrenome`, "iu");
const SECOND_SURNAME_RE = /segundo apellido|apellido materno/iu;
const FIRST_SURNAME_RE = /primer apellido|apellido paterno/iu;
const GIVEN_NAME_RE = new RegExp(String.raw`first${NAME_FILLER}name|(?<![a-z])fname|given.*name|vorname|forename|prénom|prenom`, "iu");
const MIDDLE_NAME_RE = /middle.*name|mname/iu;
// "Last", "Name - Last" or legalNameLast, but not "Posted within the last".
const NAME_PART_RE = /^(?:[^\s?]+\s+){0,3}(?<!\b(?:the|this|your|at|within)\s)(first|middle|last)$/iu;
// "Name" alone or after a word that still means the applicant; "Certification name" and "Club name" are something else's.
const BARE_NAME_RE =
  /^\W*(?:(?:q?\d+|please|enter|what['’]?s?|is|the|your|my|name|nom(?:bre|e)?|full|complete|legal|official|print(?:ed)?|student|applicant|candidate|founder|primary|contact)\W+)*(?:name|contact person)$|your.?name|name of participant|participant.*name|name of (?:the )?(?:student|applicant|candidate)\b|(?:student|applicant|candidate)'?s? (?:full )?name/iu;

const FOREIGN_NAME_RE = /^\W*(?:nom|nome|nombre)\W*$|\b(?:votre|ton|tuo|seu|tu|su) (?:nom|nome|nombre)\W*$/iu;

const PREFERRED_NAME_RE = /preferred.?(?:first.?)?name|chosen.?name/iu;
const PRONOUNS_RE = /\bpronouns?\b/iu;
// HubSpot reuses a "state" or "country" property under any visible label; these labels ask for something else.
const REUSED_FIELD_LABEL = /\bmembership\b|\bprofessional body\b|\bregistration\b|\boutcome\b|judge?ment/iu;
// "Company *", "Who is your current (or most recent) employer?", but not "Why are you leaving your current employer?".
const JOB_LEAD = String.raw`(?:please (?:provide|enter|list|state) )?(?:(?:who|what) (?:is|was|is/was|was/is) )?(?:the )?(?:name of )?(?:your )?`;
const LATEST = String.raw`(?:current|present|latest|(?:most|more) recent)(?:(?: or | and |/| / )(?:last|latest|previous|(?:most|more) recent))?`;
const CURRENT_COMPANY_RE = new RegExp(
  `^${JOB_LEAD}(?:${LATEST} )?(?:company|employer|organization)(?: name)?$|^(?:what|which) (?:company|employer) (?:do|did) you (?:currently |most recently )?work (?:for|at)(?: currently| most recently)?$`,
  "iu",
);
const CURRENT_TITLE_RE = new RegExp(`^${JOB_LEAD}(?:(?:${LATEST} )?(?:job )?title|${LATEST} (?:position|role)(?: title)?)$`, "iu");
// Outside a work history, a bare "Position" is usually the job applied for.
const HELD_POSITION_RE = /^(?:position|role)(?: title| held)?$/iu;
// "Company Name *" is as likely the startup a form is about.
const BARE_JOB_RE = new RegExp(`^${JOB_LEAD}(?:company|organization|(?:job )?title)(?: name)?$`, "iu");
const PLAIN_JOB_RE = /^(?:company|organization|(?:job )?title)(?: name)?$/iu;
const WORK_SECTION = /\b(?:work|employment|job)\W*(?:history|experience)\b|\bexperience \d/iu;

const GPA_RE = /\bg\.?p\.?a\b|\bgrade point average\b/iu;
const FOUR_POINT_SCALE = /\b4(?:\.0+)?\W*(?:point\W*)?scale\b|\b(?:scale of|out of)\W*4(?:\.0+)?(?![.\d])/iu;
// "Law school GPA", "Target GPA" and "GPA of your team" are other numbers, so every word has to be known.
const OWN_GPA =
  /^(?:\W|(?:what|is|was|your|you|please|enter|provide|list|state|the|in|on|at|for|a|current|cumulative|cum|overall|total|final|undergrad|undergraduate|graduate|college|university|high school|secondary school|bachelor'?s?|master'?s?|ph\.?d|doctora(?:l|te)|degree|gpa)\b)*$/iu;
const ASIDE = /\(\s*(?:e\.?\s?g|example|if|optional|for example|such as)\b[^)]*\)/giu;
// Words before the school may qualify it ("your current school"), but a word after it can turn it into something else ("School district").
const SCHOOL_RE =
  /(?:^\W*|\b(?=(?:which|what|name of)\b))(?:(?:please|enter|list|select|provide|what|which|what['’]?s|is|the|your|my|full|official|names?|of|these|following|current|currently|most|recent|recently|latest|last|undergraduate|undergrad|attending|education|student|applicant|candidate|\d+|company|organi[sz]ation|employer|or|and)\W+)*(?:school|universit(?:y|ies)|college)s?(?:\W+(?:(?:or|and)\W+)?(?:school|university|college|company|organi[sz]ation|employer|institut(?:e|ion))s?\b|\W*(?:[,&+]|\band\b)\W*(?:major|degree|program|field of study)\b)*(?:['’]s)?(?=\s*(?:$|[*:?.]|\s[-–]\s)|\W+(?:(?:full )?name|attend(?:ed|ing)?|affiliation|you|do|did|are|is|were|was|will|have|currently|most|if|where|that|please|select)\b)|^\W*where (?:do|did|are|were) you (?:currently )?(?:go(?:ing)?|attend(?:ing)?) (?:to )?(?:school|university|college)\b/iu;
const SCHOOL_ASKED =
  /\b(?:which|what|name of(?: your| the)?)\s+(?:\w+\s+){0,2}(?:school|university|college)\b|\b(?:school|university|college)(?:\(s\))?\s+name\b|\b(?:school|university|college)\b(?:\W+\w+){0,6}\W+(?:attend|enrolled|stud(?:y|ied)|graduated?\b)|\b(?:attend(?:ed|ing)?|enrolled (?:at|in)|study(?:ing)? at)\b(?:\W+\w+){0,4}\W+(?:school|university|college)\b|\bwhere are you (?:currently )?enrolled\b/iu;
const THEN_WHICH = /\bif (?:so|yes),? (?:which|what) (?:one|school|university|college)\b/iu;
// "School Major", "Other colleges": about school, but not the name of the applicant's school.
const NOT_SCHOOL_NAME =
  /\b(?:school|university|college)(?:'s)?\s+(?:major|minor|degree|gpa|year|meals?|grade|graduat|email|id\b)|\bother (?:school|college|universit)|\b(?:graduate|grad|law|medical|business|dental) school|\bdate\b|\b(?:what|which) (?:year|degree)\b|\bg\.?p\.?a\b/iu;
const CLASS_YEAR_RE = /\byear (?:of|in) (?:school|college|university)\b/iu;
const SCHOOL_AND_MORE = /\b(?:school|university|college)\s*(?:,|&|\+|and\b)|(?:,|&|\+|\band)\s*(?:school|university|college)\b/iu;
const HIGH_SCHOOL_RE = /\b(?:high|secondary|middle|elementary|primary) ?school|\bpre\W?uni(?:versity)?\b/iu;
// "Secondary major", "Additional university", "Degree 2", but not "Major or second major".
const NEXT_SCHOOL_RE =
  /(?<!(?:\b(?:and|or)|[/&,])\s*)\b(?:second(?:ary(?! school))?|2nd|third|3rd|additional|another|other|previous|prior)\s+(?:(?!than)\p{L}+\s+)?(?:school|universit(?:y|ies)|college|degree|major|minor|field of study|discipline)s?\b|\b(?:school|university|college|degree|major|minor)\W{0,3}[2-9]\W*$/iu;
// "Do you have a Bachelor's degree?" wants yes or no, not the name of a degree or a school.
const YES_NO_QUESTION = /^\W*(?:are|is|was|were|do|does|did|have|has|will|would|can|could)\b/iu;
const DEGREE_RE = /\bdegree\b(?!\s+(?:expected )?(?:results?|classification|grade))|highest level of education|education level/iu;
const DEGREE_SUBJECT_RE = /\bdegree (?:(?:is|was) )?in\W*$/iu;
const MINOR_RE = /^\W*minor\W*$|\b(?:school|university|college|academic|degree|your) minor(?: (?:in|at) (?:school|university|college))?\W*(?:$|\()/iu;
const MAJOR_RE = /\b(?:major|field of study|concentration|area of study)\b/iu;
// "Discipline" alone is often a work field ("What discipline within communications…"), so it needs a school context.
const DEGREE_FIELD_RE = /\bdegree subject\b|\bcourse of study\b/iu;
const OTHER_COURSE = /\bteach|\btaught\b|interest|prefer|desire|\boffer/iu;
const INSTITUTION_RE = /^\W*(?:name of )?institution(?: name)?\W*$/iu;
const DISCIPLINE_RE = /\bdiscipline\b/iu;
const ACADEMIC_RE = /\b(?:qualification end|stud(?:y|ied|ying)|degree|academic|school|universit|college|graduat)/iu;
const GRADUATION_RE = /\bgraduation\b|\bgraduating\b|\bgrad\b|\bgraduate\b(?!\W*(?:school|student|program|degree|stud(?:y|ies)|level|\)))/iu;
const END_RE = /(?<!\b(?:month|quarter|year)\W)\b(?:end|completion)\b/iu;
const START_DATE_RE = /^\W*(?:(?:course|program(?:me)?|degree|school|college|university|stud(?:y|ies)|education|academic|enrol?lment|attendance) )?start(?: date)?(?: (?:month|year))?\W*$/iu;
const EDUCATION_SECTION = /\beducation(?:al)?\b|academic|\bschool|universit/iu;
// "University you are applying to", "Education & Availability": the applicant's own dates and school do not go here.
const NOT_OWN_EDUCATION =
  /\b(?:school|universit(?:y|ies)|college|program(?:me)?|degree)s?\b.{0,20}\bappl(?:ying|ied) (?:to|for)\b|availab|prefer|partner|interest|\bwant\b|recruit|continuing|budget|reimburse|assistance|benefit/iu;
const MONTH_ONLY_RE = /\bmonth\b/iu;
const YEAR_ONLY_RE = /\byear\b/iu;

export const SPONSORSHIP_RE = /sponsor|\bh-?1b\b|\bf-?1\b|\bj-?1\b|\bopt\b(?![\s-]*(?:in|out)\b)|\bvisa\b/iu;
const AUTHORIZED_RE =
  /\b(?:authori[sz]ed|eligible|permitted|entitled)\s+to\s+work\b(?!\s+(?:(?:on|the|any|flexible) )?(?:weekends?|nights?|evenings?|holidays?|shifts?|overtime))|\bright to work\b|\bwork authori[sz]ation\b|\bauthori[sz]ation to work\b|\b(?:legally|lawfully) (?:(?:authori[sz]ed|eligible|permitted)\b(?! to\b)|(?:authori[sz]ed|eligible|permitted|able) to (?:(?:live|reside|remain) and |(?:accept|obtain|gain|seek|begin|start) )?(?:work\b(?! with\b)|employment\b|be (?:\w+ )?employed\b))/iu;
// "Able to work" alone is about schedules and offices; only a country after it makes it a legal question.
const ABLE_TO_WORK_IN =
  /\bable to (?:(?:legally|lawfully) )?work in (?:the )?(?:u\.?\s?s\.?a?\b|united states|united kingdom|u\.?k\b|canada|european union|e\.?u\b|(?:this|that) country|country)(?!\W*(?:office|time.?zone|hours))/iu;
// "Do you need a work permit for on-site access?" is about a site's safety rules.
const NEEDS_PERMIT =
  /\byou\b[^.?]{0,60}\b(?:require|need)\b(?! (?:\w+ )?(?:training|certif))[^.?]{0,40}\bwork (?:authori[sz]ation\b|visa\b|permit\b(?!\s+(?:for|to)\s+(?!(?:(?:the|this|our|a)\s+)?(?:job|role|position|work|employment|be\b|live|legally|united|u\.?[sk]\b))))/iu;
const SPONSORSHIP_FOR_WORK = /(?:require|need|seeking)\s+(?:[\w-]+\s+){0,3}sponsor|sponsorship\s+(?:for|to)\s+work/iu;
const NOT_SPONSORED = /\b(?:without|not)\b[^?]{0,30}\bsponsor/iu;
// "Are you authorized to work without sponsorship?" has one reading, which both saved answers settle together.
const ASKS_ABILITY = /\b(?:are|can|could|do|will|would) you\b[^?]{0,60}\b(?:authori[sz]ed|eligible|permitted|entitled|right to|able to|work)\b/iu;
export const WITHOUT_SPONSORSHIP = /\bwithout\b[^?,;]{0,60}?\bsponsor\w*/iu;
export const DENIED = /\b(?:not|unable|cannot|ineligible)\b|n[’']t\b/iu;
const ASKS_IF_AUTHORIZED = /\bare you\b[^?]{0,30}\b(?:authori[sz]ed|eligible|permitted|entitled|allowed|able)\b/iu;
// "Visa type" in a text box wants the name of a visa, and Yes or No is not one.
const STATUS_DETAIL = /\b(?:visa|immigration|work authori[sz]ation)\b[^?]{0,20}\b(?:type|status|situation|category|class)\b|\b(?:type|kind|category) of (?:visa|work authori[sz]ation)\b/iu;

const EXPORT_RULES = /\bITAR\b|\bexport.controls?\b|\bu\.?s\.? person\b/iu;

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
  const without = WITHOUT_SPONSORSHIP.exec(question)?.[0];
  if (without && ASKS_ABILITY.test(question) && !DENIED.test(question) && !/sponsor/iu.test(question.replace(without, "")) && !asksTwoWorkQuestions(label)) {
    return { kind: "workAuth.unsponsored", jurisdiction: workCountryOf(question, label, jobCountry, false), withoutVisa: /\bvisa\b(?! sponsor)/iu.test(without) };
  }
  const isUnclear =
    asksTwoWorkQuestions(label) ||
    EXPORT_RULES.test(question) ||
    without !== undefined ||
    (hasSponsor && ASKS_IF_AUTHORIZED.test(question)) ||
    (node.control === "text" && STATUS_DETAIL.test(question)) ||
    (hasAuth && hasSponsor && (NOT_SPONSORED.test(question) || !SPONSORSHIP_FOR_WORK.test(question)));
  if (isUnclear) return { kind: "fact", questionText: label };
  const jurisdiction = workCountryOf(question, label, jobCountry, !hasSponsor);
  return hasSponsor ? { kind: "workAuth.sponsorship", jurisdiction } : { kind: "workAuth.authorized", jurisdiction };
}

function linkSlot(label: string, others: readonly string[], fullUrl: boolean): SemanticSlot | undefined {
  const texts = [label, ...others];
  if (texts.some((t) => ORG_LINK.test(t))) return undefined;
  if (texts.some((t) => SCHOOL_LINK.test(t))) return { kind: "fact", questionText: label || others[0]! };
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
  // Form builders put "url" in the id of every link question (Paperform), so a label decides when there is one.
  const seen = label ? [label] : texts;
  const hasGenericUrl = seen.some((t) => GENERIC_URL.test(t));
  const isDoc = seen.some((t) => DOC_LINKS.test(t));
  if (hasGenericUrl && !isDoc) {
    return { kind: "link", types: ["portfolio"], fullUrl };
  }
  return undefined;
}

// Form builders append required markers to the label ("Name *", "Name (required)"), and some then an id ("(required) 77cd5839").
function withoutMarker(text: string): string {
  return text.replace(/(?:\s*[*:]|\s*\(?required\)?)+(?:(?<=required\))\s+[\da-f]{8})?\s*$/iu, "");
}

function questionHead(text: string): string {
  return text.split(/\s+/u).length >= 8 ? text.slice(0, 48) : text;
}

/** A label without the remarks after it ("Zip code (used to find your nearest office)"). */
function withoutRemarks(label: string): string {
  return label.replace(REMARK, "").trim() || label;
}

function asksStreet(text: string): boolean {
  if (ADDRESS_NAME_IGNORED.test(text)) return false;
  return STREET_RE.test(text) || HOME_ADDRESS_LABEL.test(text) || STREET_ASKED.test(text) || (STREET_WORD.test(text) && text.split(/\s+/u).length <= 5 && !ASKS_ABOUT.test(text));
}

const VAGUE_PLACE = /^\W*(?:(?:current|your|home)\s+)*(?:location|address)\b/iu;

function resolveAddressPart(label: string, texts: readonly string[]): AddressPart | undefined {
  // The word the person sees decides over the field's name ("State" on a box named town).
  const seen = label || texts[0];
  if (seen && /address/iu.test(seen) && (!OWN_ADDRESS_RE.test(seen) || HISTORY_SECTION.test(seen))) return undefined;
  if (seen && texts.some((t) => t !== seen) && !VAGUE_PLACE.test(seen)) {
    const part = addressPartOf(label, [seen]);
    if (part === "city" || part === "state" || part === "postalCode" || part === "country") return part;
  }
  return addressPartOf(label, texts);
}

function addressPartOf(label: string, texts: readonly string[]): AddressPart | undefined {
  if (LATER_PLACE.test(withoutRemarks(label))) return undefined;
  // The label outranks a bare "city" or "location" in the id or placeholder.
  const isElsewhere = CITY_NEG.test(label);
  const isOtherPlace = isElsewhere || OTHER_PLACE_CTX.test(label);
  const isElsewhereItself = CITY_NEG.test(withoutRemarks(label));
  if (!isElsewhere && /\baddress/iu.test(label) && WHOLE_ADDRESS_RE.test(label)) return "full";
  const hasStreet = texts.some(asksStreet);
  const hasStreet2 = texts.some((t) => STREET2_RE.test(t) && !ADDRESS_NAME_IGNORED.test(t));
  // JazzHR titles the whole address "Location"; the street box itself says "Address".
  const isAddressTitle = /^\W*location\W*$/iu.test(label) && texts.some((t) => t !== label && asksStreet(t));
  const hasCity = !isOtherPlace && !isAddressTitle && texts.some((t) => CITY_RE.test(questionHead(t)) && !CITY_NEG.test(t) && !OTHER_PLACE_CTX.test(t));
  const hasState = !isOtherPlace && !texts.some((t) => LICENSE_CTX.test(t)) && texts.some((t) => STATE_RE.test(questionHead(t)) && !CITY_NEG.test(t) && !OTHER_PLACE_CTX.test(t));
  const hasZip = !isElsewhereItself && (POSTAL_LABEL.test(label) || texts.some((t) => POSTAL_RE.test(t)));
  const hasCountry = !isElsewhereItself && !OTHER_COUNTRY_CTX.test(label) && texts.some((t) => COUNTRY_RE.test(t) && !NOT_COUNTRY_RE.test(t));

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

/** Titles of the section a field sits in; a long sentence that happens to precede the group is not one. */
function sectionTitles(node: FormNode): string[] {
  return [node.heading ?? "", node.groupContext].flatMap((t) => t.split(TITLE_BREAK)).filter((t) => t.length <= 100);
}

function sectionTexts(node: FormNode): string[] {
  return [...sectionTitles(node), ...node.names];
}

function namesOthersPlace(label: string): boolean {
  if (WHILE_THERE.test(label)) return false;
  // "Phone (employer)" is the employer's; "Phone (the company may text you)" is not.
  const remarks = label.match(REMARK)?.map((r) => r.replace(/^[^\p{L}]+/u, "")) ?? [];
  return OTHERS_PLACE_LABEL.test(withoutRemarks(label)) || remarks.some((r) => ONLY_OTHERS_PLACE.test(r));
}

// City, State and Phone under "Previous employer" or "School address" are not the applicant's own.
function isOthersPlace(node: FormNode): boolean {
  return namesOthersPlace(node.label) || sectionTitles(node).some((t) => HISTORY_SECTION.test(t) || HISTORY_TITLE.test(t)) || node.names.some((n) => HISTORY_NAME.test(n));
}

function resolveGpaSlot(node: FormNode): SemanticSlot | undefined {
  const label = withoutMarker(node.label || node.combinedText).replace(FOUR_POINT_SCALE, "").replace(ASIDE, "");
  const isOwn = GPA_RE.test(label) && OWN_GPA.test(label.replace(new RegExp(GPA_RE, "giu"), "gpa"));
  return isOwn && node.control !== "file" && node.control !== "checkbox_group" ? { kind: "education.gpa", index: 0 } : undefined;
}

function isOwnEducation(section: string): boolean {
  return EDUCATION_SECTION.test(section) && !NOT_OWN_EDUCATION.test(section);
}

/** What the box around a field says it holds, when only its id does (Waymo's "education_question_container"). */
function isInEducationBox(node: FormNode): boolean {
  for (let box = node.element.parentElement; box !== null && !box.matches("form, body"); box = box.parentElement) {
    const id = splitNames([box.id]).at(-1) ?? "";
    if (/\beducation|employ|experience|work.?history/iu.test(id)) return isOwnEducation(id) && !/employ|experience|work/iu.test(id);
  }
  return false;
}

function resolveEducationSlot(node: FormNode): SemanticSlot | undefined {
  const q = node.label || node.combinedText;
  if (GPA_RE.test(q)) return resolveGpaSlot(node);
  const stripped = questionsIn(q.replace(/\([^)]*(?:e\.?\s?g|example|such as)[^)]*\)/giu, " ")).join(" ");
  // "Are you enrolled in a university? If so, which degree?" offers degrees, not yes and no.
  const offersYesNo = node.options.length === 0 || node.options.some((o) => /^\W*(?:yes|no)\b/iu.test(o.text));
  if (node.control === "text" && THEN_WHICH.test(stripped) && SCHOOL_ASKED.test(stripped) && !HIGH_SCHOOL_RE.test(stripped)) return { kind: "education.school", index: 0 };
  if ((YES_NO_QUESTION.test(stripped) && offersYesNo) || (CLASS_YEAR_RE.test(stripped) && !GRADUATION_RE.test(stripped))) return undefined;

  const inEduHeading = isOwnEducation(node.heading ?? "") || isInEducationBox(node);
  const isAcademic = inEduHeading || ACADEMIC_RE.test(stripped) || node.names.some((n) => /educat|school|universit|college|degree/iu.test(n));
  const takesText = node.control === "text" || node.control === "combobox" || node.control === "select";
  const asksHighest = /highest|\blevel of education/iu.test(stripped);
  const isHighSchool =
    !asksHighest && ((HIGH_SCHOOL_RE.test(stripped) && !/\b(?:college|university)\b/iu.test(stripped)) || sectionTexts(node).some((t) => HIGH_SCHOOL_RE.test(t)));

  const isNamed = SCHOOL_ASKED.test(stripped) || (node.label ? [stripped] : [node.placeholder, ...node.names]).some((t) => SCHOOL_RE.test(t.replace(/\([^)]*\)/gu, " ")));
  const isSchool = takesText && ((isNamed && !NOT_SCHOOL_NAME.test(stripped)) || (isAcademic && INSTITUTION_RE.test(withoutMarker(stripped))));
  if (isHighSchool) return isSchool ? { kind: "education.school", index: 0, level: "high_school" } : undefined;

  if (NEXT_SCHOOL_RE.test(stripped)) return undefined;

  const alsoSchool = SCHOOL_ASKED.test(stripped) || SCHOOL_AND_MORE.test(stripped);
  if (takesText && !alsoSchool) {
    const isMajor = MAJOR_RE.test(stripped) || (DEGREE_FIELD_RE.test(stripped) && !OTHER_COURSE.test(stripped)) || DEGREE_SUBJECT_RE.test(stripped) || (DISCIPLINE_RE.test(stripped) && isAcademic);
    if (isMajor) return { kind: "education.major", index: 0 };
    if (MINOR_RE.test(stripped)) return { kind: "education.minor", index: 0 };
  }
  const graduation = alsoSchool ? undefined : resolveGraduationSlot(node, stripped, isAcademic, inEduHeading);
  if (graduation) return graduation;
  if (isSchool) return { kind: "education.school", index: 0 };
  if (DEGREE_RE.test(stripped) && node.control !== "button_group" && node.control !== "file") {
    return { kind: "education.degree", index: 0 };
  }
  return undefined;
}

function resolveGraduationSlot(node: FormNode, stripped: string, isAcademic: boolean, isEduSection: boolean): SemanticSlot | undefined {
  const saysStart = node.label ? START_DATE_RE.test(withoutMarker(node.label)) : node.names.some((n) => /start.?(?:date|month|year)/iu.test(n));
  const isStartDate = isEduSection && saysStart;
  if (GRADUATION_RE.test(stripped) || isStartDate || (isAcademic && END_RE.test(stripped))) {
    const isStart = isStartDate || /\bstart\b/iu.test(stripped);
    const nameHas = (part: string): boolean => node.names.some((n) => n.toLowerCase().includes(part));
    const asksBoth = MONTH_ONLY_RE.test(stripped) && YEAR_ONLY_RE.test(stripped);
    // Two dropdowns can share the label "Graduation month and year"; their names tell them apart.
    const isHalf = node.control !== "text" && nameHas("month") !== nameHas("year");
    if (!isStart && asksBoth && !isHalf) {
      return { kind: "education.endDate", index: 0 };
    }
    if ((MONTH_ONLY_RE.test(stripped) && !(asksBoth && isHalf)) || nameHas("month")) {
      return { kind: isStart ? "education.startMonth" : "education.endMonth", index: 0 };
    }
    if (YEAR_ONLY_RE.test(stripped) || nameHas("year")) {
      return { kind: isStart ? "education.startYear" : "education.endYear", index: 0 };
    }
    if (!isStart && GRADUATION_RE.test(stripped)) {
      return { kind: "education.endDate", index: 0 };
    }
  }
  return undefined;
}

const PICK_ONE = /^\W*(?:please\s+)?(?:check|select|choose|mark|tick) (?:only )?(?:one|1)(?: (?:of|from) the (?:following|(?:boxes|options|categories|choices|statements)(?: below)?))?(?: below)?\W*$/iu;

// "Please check one of the boxes below" says nothing itself; its options tell a veteran or disability form.
// "I choose not to receive offers" declines something else.
const DECLINES =
  /\bdecline\W*$|\b(?:decline|(?:choose|prefer|rather) not|(?:not|n[’']t) (?:want|wish))(?: to)? (?:self\b|identify|answer|say|disclose|specify|state|share|respond|(?:provide|report)\b)/iu;

function demographicOptions(node: FormNode): string | undefined {
  if (node.control === "text" || !PICK_ONE.test(node.label)) return undefined;
  const texts = [...node.options.map((o) => o.text), ...node.names].join(" ");
  return node.options.some((o) => isDemographicQuestion(o.text)) && node.options.some((o) => DECLINES.test(o.text)) ? texts : undefined;
}

// A placeholder that only repeats the label ("Institution", "Search institution") says how to answer, not that this is a search box.
function repeatsLabel(placeholder: string, label: string): boolean {
  const name = withoutMarker(label).trim().toLowerCase();
  return name !== "" && placeholder.trim().toLowerCase() === `search ${name}` && !CITY_RE.test(name);
}

export function isInWorkHistory(node: FormNode): boolean {
  return sectionTexts(node).some((t) => WORK_SECTION.test(t));
}

function resolveJobSlot(node: FormNode): SemanticSlot | undefined {
  const asked = withoutMarker(node.label).replace(/[()]/gu, "").replace(/^\W+|\W+$/gu, "").replace(/\s+/gu, " ");
  const isWorkHistory = isInWorkHistory(node);
  if (!isWorkHistory && BARE_JOB_RE.test(asked) && !PLAIN_JOB_RE.test(node.label.trim())) return undefined;
  if (CURRENT_COMPANY_RE.test(asked)) return { kind: "experience.company", index: 0 };
  if (CURRENT_TITLE_RE.test(asked) || (isWorkHistory && HELD_POSITION_RE.test(asked))) return { kind: "experience.title", index: 0 };
  return undefined;
}

export function asksFax(texts: readonly string[]): boolean {
  return texts.some((t) => FAX_RE.test(t)) && !texts.some((t) => PHONE_RE.test(t));
}

// Sites give any number box the phone type for its keyboard ("ZIP code", "GPA"), so what the person reads decides.
function asksPhone(node: FormNode): boolean {
  const seen = [node.label, node.placeholder].map((t) => t.replace(/\b(?:required|optional)\b/giu, "")).filter((t) => /(?!x)\p{L}/iu.test(t));
  const isPhone = (t: string): boolean => (PHONE_RE.test(t) || PHONE_BOX_RE.test(t)) && !PHONE_PART_RE.test(withoutRemarks(t));
  return seen.length === 0 || seen.some(isPhone) || splitPart(node.element) !== undefined;
}

/** `jobCountry` is where the posting is, when the page says so; work questions that name no country are about it. */
export function resolveNodeSlot(node: FormNode, platform: AtsPlatform, jobCountry?: string): SemanticSlot {
  if (node.sensitive || node.owner === "signature" || node.owner === "other_person" || node.conditional) {
    return { kind: "ignore" };
  }

  const ats = matchAtsSlot(node, platform);
  if (ats) return ats;

  if (node.control === "file") {
    return [node.label, node.combinedText].some(isResumeUpload) ? { kind: "resume" } : { kind: "ignore" };
  }

  const leaveToPerson: SemanticSlot = { kind: "fact", questionText: node.label || node.combinedText };
  const isReusedField = REUSED_FIELD_LABEL.test(node.label);
  if (SECOND_SURNAME_RE.test(node.label)) return leaveToPerson;
  if (FIRST_SURNAME_RE.test(node.label)) return { kind: "identity.familyName" };

  const ac = isReusedField ? undefined : parseAutocompleteToken(node.autocomplete);
  if (ac) {
    if (ac.field === "url") {
      return linkSlot(node.label, [node.placeholder, ...node.names], node.inputType === "url") ?? { kind: "ignore" };
    }
    if (ac.field === "username" || ac.field === "webauthn") {
      const named = [node.label, node.placeholder, ...node.names].some((t) => EMAIL_RE.test(t));
      return node.inputType === "email" || named ? { kind: "identity.email" } : { kind: "ignore" };
    }
    const mapped = AC_MAP[ac.field];
    if ((mapped?.kind === "identity.address" || mapped?.kind === "identity.phone") && isOthersPlace(node)) return leaveToPerson;
    // Some forms (Smartsheet) mark both address lines street-address; the label knows which is line 2.
    if (mapped?.kind === "identity.address" && mapped.part === "street" && [node.label, ...node.names].some((t) => STREET2_RE.test(t))) {
      return { kind: "identity.address", part: "street2" };
    }
    if (mapped) return mapped;
    return { kind: "ignore" };
  }

  // Select widgets prepend their own instructions ("Choose an option or search here Select Your Country").
  const unhint = (t: string): string => (node.control === "combobox" ? t.replace(WIDGET_HINT, "").trim() : t);
  const placeholder = repeatsLabel(node.placeholder, node.label) ? "" : node.placeholder;
  const texts = [node.label, placeholder, ...(isReusedField ? [] : node.names)].map(unhint).filter(Boolean);
  const q = unhint(node.label) || node.combinedText;

  if (PRONOUNS_RE.test(q) && (node.control === "text" || node.control === "combobox")) {
    return { kind: "identity.pronouns" };
  }

  const selfId = demographicOptions(node);
  if (selfId) return { kind: "demographic", topic: demographicTopicOf(selfId), questionText: q };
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
  if ((node.control === "text" || node.control === "combobox") && ignoreTexts.some((t) => SEARCH_BOX.test(t) && t.split(/\s+/u).length <= MAX_SEARCH_WORDS)) return { kind: "ignore" };

  // A long prompt over a textarea ("Share 2-3 of your contributions with links (GitHub PRs...)") wants prose, not a profile URL.
  const isProse = PROSE_LEAD_RE.test(node.label);
  const isEssayPrompt = node.inputType === "textarea" && (isProse || node.label.split(/\s+/u).length >= 12);
  const namesTopic = isProse || [node.label, node.placeholder].some((t) => NOT_CONTACT_RE.test(t));
  if (node.control !== "radio_group" && node.control !== "checkbox_group" && node.control !== "button_group" && !isEssayPrompt && !namesTopic) {
    if (node.inputType === "email" || (texts.some((t) => EMAIL_RE.test(t)) && node.control === "text")) {
      return { kind: "identity.email" };
    }
    if (node.isPhoneBox ? asksPhone(node) : texts.some((t) => PHONE_RE.test(t)) && !texts.some((t) => PHONE_NEG.test(t)) && node.control === "text") {
      return asksFax(texts) || isOthersPlace(node) ? leaveToPerson : { kind: "identity.phone" };
    }
  }

  if ((node.control === "text" || node.control === "combobox") && !isEssayPrompt && !isProse) {
    const link = linkSlot(unhint(node.label), texts, node.inputType === "url");
    if (link) return link;
  }

  if (PREFERRED_NAME_RE.test(q) && node.control === "text") {
    return { kind: "identity.preferredName" };
  }
  if (PRONOUNS_RE.test(q)) {
    return { kind: "identity.pronouns" };
  }
  const job = node.control === "text" ? resolveJobSlot(node) : undefined;
  if (job) return job;
  if (PHONE_CODE_RE.test(node.label)) return { kind: "identity.phoneCountryCode" };

  if (texts.some((t) => HOUSE_NUMBER_RE.test(t)) && !NAMES_STREET.test(node.label)) return leaveToPerson;
  const wantsAddress = !namesTopic && (!isEssayPrompt || /\baddress|\badresse/iu.test(node.label));
  const addrPart = wantsAddress ? resolveAddressPart(unhint(node.label), texts) : undefined;
  if (addrPart && isOthersPlace(node)) return leaveToPerson;
  if (addrPart && (addrPart !== "country" || node.control === "select" || node.control === "combobox" || node.control === "radio_group" || node.control === "text")) {
    if (addrPart === "street2" && node.control === "text") return { kind: "identity.address", part: "street2" };
    if (addrPart === "street" && (node.control === "text" || node.control === "combobox")) return { kind: "identity.address", part: "street" };
    if (addrPart !== "street" && addrPart !== "street2") return { kind: "identity.address", part: addrPart };
  }

  if (node.control === "text") {
    const headOf = (t: string): string => withoutMarker(questionHead(t));
    const heads = texts.map(headOf);
    // The label outranks the box's own name="name" ("Certification name").
    const asked = [node.label, placeholder].filter((t) => /name\b/iu.test(t)).map(headOf);
    if (!texts.some((t) => NAME_IGNORED.test(t))) {
      const isPart = (part: string): boolean => heads.some((t) => NAME_PART_RE.exec(t)?.[1]?.toLowerCase() === part);
      if (heads.some((t) => FULL_NAME_RE.test(t))) return { kind: "identity.fullName" };
      if (heads.some((t) => FAMILY_NAME_RE.test(t)) || isPart("last")) return { kind: "identity.familyName" };
      if (heads.some((t) => GIVEN_NAME_RE.test(t)) || isPart("first")) return { kind: "identity.givenName" };
      if (heads.some((t) => MIDDLE_NAME_RE.test(t)) || isPart("middle")) return { kind: "identity.middleName" };
      if ((asked.length > 0 ? asked : heads).some((t) => BARE_NAME_RE.test(t)) || FOREIGN_NAME_RE.test(node.label)) return { kind: "identity.fullName" };
    }
  }

  const work = resolveWorkSlot(node, q, jobCountry);
  if (work) return work;

  // "What activities are you involved in at school?" wants prose, not the school's name.
  const edu = isEssayPrompt ? undefined : resolveEducationSlot(node);
  if (edu) return edu;

  return { kind: "fact", questionText: q };
}
