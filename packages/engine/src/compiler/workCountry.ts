import { statePairs } from "./formatters";

interface Country {
  code: string;
  names: string;
  people?: string;
  iso3: string;
  cities?: string;
}

// "UK" and "EU" are the codes the vault uses. Cities that are also common US place names (Cambridge, Birmingham) are left out.
const COUNTRIES: readonly Country[] = [
  { code: "US", names: "united states of america|united states|u\\.?s\\.?a\\.?|america", iso3: "USA" },
  { code: "CA", names: "canada", people: "canadian", iso3: "CAN", cities: "toronto|vancouver|montr[eé]al|ottawa|calgary|edmonton|waterloo|qu[eé]bec" },
  { code: "UK", names: "united kingdom|great britain|britain|(?<!new )england|scotland|wales|northern ireland|u\\.?k\\.?", people: "british", iso3: "GBR", cities: "london|manchester|edinburgh|glasgow|leeds|bristol|belfast" },
  { code: "EU", names: "european union|e\\.?u\\.?|eea", people: "european", iso3: "EUR" },
  { code: "IE", names: "ireland", people: "irish", iso3: "IRL", cities: "dublin" },
  { code: "DE", names: "germany|deutschland", people: "german", iso3: "DEU", cities: "berlin|munich|m[uü]nchen|hamburg|frankfurt|cologne|k[oö]ln|stuttgart|d[uü]sseldorf" },
  { code: "FR", names: "france", people: "french", iso3: "FRA", cities: "paris|lyon|toulouse|marseille" },
  { code: "ES", names: "spain|espa[nñ]a", people: "spanish", iso3: "ESP", cities: "madrid|barcelona" },
  { code: "PT", names: "portugal", people: "portuguese", iso3: "PRT", cities: "lisbon|lisboa" },
  { code: "IT", names: "italy|italia", people: "italian", iso3: "ITA", cities: "milan|milano|rome|roma" },
  { code: "NL", names: "netherlands|holland", people: "dutch", iso3: "NLD", cities: "amsterdam|rotterdam|eindhoven|utrecht" },
  { code: "BE", names: "belgium", people: "belgian", iso3: "BEL", cities: "brussels" },
  { code: "CH", names: "switzerland", people: "swiss", iso3: "CHE", cities: "zurich|z[uü]rich|geneva" },
  { code: "AT", names: "austria", people: "austrian", iso3: "AUT", cities: "vienna|wien" },
  { code: "SE", names: "sweden", people: "swedish", iso3: "SWE", cities: "stockholm|gothenburg|malm[oö]" },
  { code: "NO", names: "norway", people: "norwegian", iso3: "NOR", cities: "oslo" },
  { code: "DK", names: "denmark", people: "danish", iso3: "DNK", cities: "copenhagen" },
  { code: "FI", names: "finland", people: "finnish", iso3: "FIN", cities: "helsinki" },
  { code: "PL", names: "poland", people: "polish", iso3: "POL", cities: "warsaw|krakow|krak[oó]w|wroc[lł]aw|gda[nń]sk" },
  { code: "CZ", names: "czech republic|czechia", iso3: "CZE", cities: "prague|brno" },
  { code: "RO", names: "romania", people: "romanian", iso3: "ROU", cities: "bucharest|cluj" },
  { code: "HU", names: "hungary", people: "hungarian", iso3: "HUN", cities: "budapest" },
  { code: "GR", names: "greece", people: "greek", iso3: "GRC" },
  { code: "TR", names: "t[uü]rkiye", iso3: "TUR", cities: "istanbul|ankara" },
  { code: "UA", names: "ukraine", people: "ukrainian", iso3: "UKR", cities: "kyiv|lviv" },
  { code: "IL", names: "israel", people: "israeli", iso3: "ISR", cities: "tel aviv" },
  { code: "AE", names: "united arab emirates|u\\.?a\\.?e\\.?", iso3: "ARE", cities: "dubai|abu dhabi" },
  { code: "SA", names: "saudi arabia", iso3: "SAU", cities: "riyadh" },
  { code: "IN", names: "india", people: "indian", iso3: "IND", cities: "bangalore|bengaluru|hyderabad|mumbai|pune|chennai|new delhi|delhi|gurgaon|gurugram|noida" },
  { code: "CN", names: "china", people: "chinese", iso3: "CHN", cities: "shanghai|beijing|shenzhen" },
  { code: "HK", names: "hong kong", iso3: "HKG" },
  { code: "TW", names: "taiwan", iso3: "TWN", cities: "taipei|hsinchu" },
  { code: "JP", names: "japan", people: "japanese", iso3: "JPN", cities: "tokyo|osaka" },
  { code: "KR", names: "south korea|korea|republic of korea", iso3: "KOR", cities: "seoul" },
  { code: "SG", names: "singapore", iso3: "SGP" },
  { code: "MY", names: "malaysia", iso3: "MYS", cities: "kuala lumpur" },
  { code: "PH", names: "philippines", iso3: "PHL", cities: "manila" },
  { code: "VN", names: "vietnam", iso3: "VNM", cities: "hanoi|ho chi minh city" },
  { code: "TH", names: "thailand", iso3: "THA", cities: "bangkok" },
  { code: "ID", names: "indonesia", iso3: "IDN", cities: "jakarta" },
  { code: "AU", names: "australia", people: "australian", iso3: "AUS", cities: "sydney|melbourne|brisbane|perth" },
  { code: "NZ", names: "new zealand", iso3: "NZL", cities: "auckland|wellington" },
  { code: "MX", names: "(?<!new )mexico|méxico", people: "mexican", iso3: "MEX", cities: "mexico city|guadalajara|monterrey|tijuana" },
  { code: "BR", names: "brazil|brasil", people: "brazilian", iso3: "BRA", cities: "s[aã]o paulo|rio de janeiro" },
  { code: "AR", names: "argentina", iso3: "ARG", cities: "buenos aires" },
  { code: "CL", names: "chile", iso3: "CHL", cities: "santiago" },
  { code: "CO", names: "colombia", iso3: "COL", cities: "bogot[aá]|medell[ií]n" },
  { code: "ZA", names: "south africa", iso3: "ZAF", cities: "cape town|johannesburg" },
  { code: "NG", names: "nigeria", iso3: "NGA", cities: "lagos" },
  { code: "KE", names: "kenya", iso3: "KEN", cities: "nairobi" },
  { code: "EG", names: "egypt", iso3: "EGY", cities: "cairo" },
];

// Places the US answer must never go out for. Georgia is left out because on these forms it is the US state.
const OTHER_PLACES =
  "afghanistan|africa|albania|algeria|andorra|angola|armenia|asia|azerbaijan|bahamas|bahrain|bangladesh|barbados|belarus|belize|benin|bermuda|bhutan|bolivia|bosnia|botswana|brunei|bulgaria|burkina faso|burma|burundi|cambodia|cameroon|cape verde|cayman islands|central america|chad|congo|costa rica|croatia|cuba|cyprus|djibouti|dominica|dominican republic|ecuador|el salvador|eritrea|estonia|eswatini|ethiopia|europe|fiji|gabon|gambia|ghana|gibraltar|greenland|grenada|guatemala|guinea|guyana|haiti|honduras|iceland|iran|iraq|isle of man|ivory coast|jamaica|jordan|kazakhstan|kosovo|kuwait|kyrgyzstan|laos|latin america|latvia|lebanon|lesotho|liberia|libya|liechtenstein|lithuania|luxembourg|macao|macau|macedonia|madagascar|malawi|maldives|mali|malta|mauritania|mauritius|middle east|moldova|monaco|mongolia|montenegro|morocco|mozambique|myanmar|namibia|nepal|nicaragua|niger|oman|pakistan|palestine|panama|paraguay|peru|qatar|russia|rwanda|senegal|serbia|seychelles|sierra leone|slovakia|slovenia|somalia|south america|sri lanka|sudan|suriname|syria|tajikistan|tanzania|togo|trinidad|tunisia|turkey|turkmenistan|uganda|uruguay|uzbekistan|venezuela|viet nam|yemen|zambia|zimbabwe".split("|");

const PROVINCE = /^(?:ontario|british columbia|alberta|manitoba|saskatchewan|nova scotia|new brunswick|qu[eé]bec|on|bc|ab|qc|mb|sk|ns|nb)$/iu;
const US_STATE_NAMES = new Set(statePairs().map(([, name]) => name.toLowerCase()));
const US_STATE_CODES = new Set(statePairs().map(([code]) => code));
const US_CITY = /^(?:san francisco|sf|bay area|silicon valley|los angeles|seattle|boston|chicago|austin|denver|atlanta|miami|nyc|new york city)$/iu;

const bounded = (names: string): string => `(?<![\\p{L}\\p{N}.])(?:${names})(?![\\p{L}\\p{N}])`;
const MATCHERS = [...COUNTRIES, ...OTHER_PLACES.map((name): Country => ({ code: name.toUpperCase(), names: name, iso3: name }))].map((c) => ({
  ...c,
  named: new RegExp(bounded([c.names, c.people].filter(Boolean).join("|")), "iu"),
  exact: new RegExp(`^(?:the )?(?:${c.names}|${c.iso3})$`, "iu"),
  city: c.cities ? new RegExp(`^(?:greater )?(?:${c.cities})$`, "iu") : undefined,
}));
// In running text "us" is usually the pronoun.
const US_ABBREVIATION = /(?<![\p{L}\p{N}])(?:US|U\.\s?S\.?)(?![\p{L}\p{N}])|\bthe u\.?s\b|\bin us\b/u;

export function countriesNamed(text: string): string[] {
  const found = MATCHERS.filter((c) => c.named.test(text)).map((c) => c.code);
  return US_ABBREVIATION.test(text) && !found.includes("US") ? ["US", ...found] : found;
}

export const ASKS_JOB_PLACE =
  /\b(?:job|position|role|posting|work|office)(?:'s)? (?:location|country)\b|\b(?:this|that|the) (?:location|country)\b|\bwhere (?:this|the) (?:job|role|position|office)\b/iu;
const UNSEEN = "unseen";
const HOME_COUNTRY = /\b(?:reside|residence|residing|live|living)\b/iu;

/**
 * The vault's work record a question asks about: "US", "US/CA" when any one of several countries is enough, and
 * "US+CA" (which no vault has) when one saved answer cannot cover them all. A question that names no country is about
 * the job's own country, and about the US when the page does not say where the job is. In an embedded form the page
 * around it usually does say, out of reach, so a question about "this location" gets no answer.
 */
export function workCountryOf(question: string, label: string, jobCountry: string | undefined, anyIsEnough: boolean): string {
  const asked = countriesNamed(question);
  const named = asked.length > 0 ? asked : countriesNamed(label);
  if (named.length === 0) {
    if (HOME_COUNTRY.test(question)) return "US";
    return jobCountry && (jobCountry !== UNSEEN || ASKS_JOB_PLACE.test(question)) ? jobCountry : "US";
  }
  if (named.length === 1) return named[0]!;
  return named.join(anyIsEnough && /\bor\b|\//iu.test(question) && !/\band\b/iu.test(question) ? "/" : "+");
}

const PLACES = /[;|/•·\n]+|\sor\s/u;
const PIECES = /\s+[-–—]\s+|[,()]+/u;
const PROSE = /\b(?:[Ww]e|[Oo]ur|is|are|in|with|from|and|[Oo]ffices|[Tt]eams?)\b/u;
const WORK_MODE = /\b(?:fully |100% )?(?:remote|hybrid|on.?site)\b(?:\s+(?:in|from|within)\b)?/giu;

function countriesInLine(raw: string): string[] {
  const line = raw.replace(WORK_MODE, "").replace(/^\W*locations?\b\s*:?/iu, "");
  return line.length > 160 || PROSE.test(line) ? [] : line.split(PLACES).flatMap(countriesOfPlace);
}

function countriesOfPlace(place: string): string[] {
  const pieces = place.split(PIECES).map((p) => p.trim().replace(/\s+(?:office|hq|(?:metro(?:politan)? )?area)$/iu, "")).filter(Boolean);
  const usState = pieces.some((p) => US_STATE_NAMES.has(p.toLowerCase()) || US_STATE_CODES.has(p));
  const found = new Set<string>();
  for (const [i, piece] of pieces.entries()) {
    const country = MATCHERS.find((c) => c.exact.test(piece));
    // "Lebanon, NH" is a town; "India, IN" is not.
    const isTown = i === 0 && usState && !pieces.includes(country?.code ?? "");
    if (country && !isTown) found.add(country.code);
    // "Ontario, CA" is a city in California; "Quebec, CA" and "Mississauga, Ontario, CA" are in Canada.
    else if (i === 0 && usState && (/^ontario$/iu.test(piece) || !pieces.includes("CA"))) continue;
    else if (PROVINCE.test(piece) && (piece.length > 2 || piece === piece.toUpperCase())) found.add("CA");
  }
  for (const piece of pieces) {
    const home = MATCHERS.find((c) => c.city?.test(piece))?.code;
    // "London, KY" and "Vancouver, WA" are in the US; "Bengaluru, IN" and "Toronto, CA" are not in Indiana or California.
    if (home && (!usState || pieces.includes(home))) found.add(home);
  }
  if (found.size === 0 && (usState || pieces.some((p) => p === "US" || US_CITY.test(p)))) found.add("US");
  return [...found];
}

function countriesInPostingData(doc: Document): string[] {
  const found: string[] = [];
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(visit);
    else if (typeof value === "object" && value !== null) {
      for (const [key, inner] of Object.entries(value)) {
        if (key === "addressCountry") {
          const raw = typeof inner === "object" && inner !== null ? (inner as { name?: unknown }).name : inner;
          if (typeof raw !== "string" || !raw.trim()) continue;
          const text = raw.trim();
          const code = text.toUpperCase() === "GB" ? "UK" : text.toUpperCase();
          found.push(MATCHERS.find((c) => c.exact.test(text))?.code ?? code);
        } else visit(inner);
      }
    }
  };
  for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const data = [JSON.parse(script.textContent ?? "")].flat() as Array<Record<string, unknown> | null>;
      const items = data.flatMap((d) => (Array.isArray(d?.["@graph"]) ? (d["@graph"] as typeof data) : [d]));
      for (const item of items) if (item?.["@type"] === "JobPosting") visit(item.jobLocation);
    } catch {
      // Broken JSON-LD says nothing about the job.
    }
  }
  return found;
}

const CONTROLS = "nav, header nav, footer, button, select, option, label, script, style, [role=navigation]";
const NOT_POSTING = `a, ${CONTROLS}`;
const MAX_LINES = 40;

const isAfter = (later: Node, earlier: Node): boolean => (earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

// The job's place stands in the page title, the posting heading, or a short line soon after it, always above the form.
function placeLines(doc: Document, fields: readonly Element[], heading: Element | null = doc.querySelector("h1") ?? doc.querySelector("h2"), most = MAX_LINES, skipped = NOT_POSTING): string[] {
  const lines = doc.title.split(/\s+[-–—|@]\s+/u);
  if (!heading || !doc.body) return lines;
  const formFields = fields.filter((el) => isAfter(el, heading));
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  walker.currentNode = heading;
  for (let node = walker.nextNode(), seen = 0; node !== null && seen < most; node = walker.nextNode()) {
    if (formFields.some((el) => isAfter(node!, el))) break;
    const text = (node.textContent ?? "").replace(/\s+/gu, " ").trim();
    if (!/\p{L}{2}/u.test(text) || node.parentElement?.closest(skipped)) continue;
    lines.push(text);
    seen += 1;
  }
  return lines;
}

/** The country the posting is in, when the page says so. A job also open in the US counts as a US job. */
export function jobCountryOf(root: ParentNode, fields: readonly Element[]): string | undefined {
  const doc = (root as Node).ownerDocument ?? (root as Document);
  const stated = countriesInPostingData(doc);
  const found = [...new Set(stated.length > 0 ? stated : placeLines(doc, fields).flatMap(countriesInLine))];
  if (found.length === 0) return doc.defaultView && doc.defaultView.parent !== doc.defaultView ? UNSEEN : undefined;
  return found.includes("US") ? "US" : found.join("+");
}

const SAVE_STATUS = /\b(?:draft|(?:un|auto-?)?sav(?:e|ed|ing))\b/iu;

/** What the page says about its job above the form's boxes, without what changes by itself ("3 minutes ago", "Draft saved"). */
export function jobLines(doc: Document, boxes: readonly Element[]): string[] {
  const headings = [...doc.querySelectorAll("h1, h2, h3, h4, h5, h6, [role=heading]")].map((h) => (h.textContent ?? "").replace(/\s+/gu, " ").trim());
  const start = doc.querySelector("h1") ?? doc.querySelector("h2") ?? doc.body;
  // The first box is enough. Text and a box in a shadow root have no order.
  let first: Element | undefined;
  for (const el of boxes) if (doc.contains(el) && isAfter(el, start) && !(first && isAfter(el, first))) first = el;
  const lines = placeLines(doc, first ? [first] : [], start, Infinity, CONTROLS)
    .map((l) => l.replace(/^\(\d+\+?\)\s*/u, "").replace(/\d+/gu, "0"))
    .filter((l) => !SAVE_STATUS.test(l));
  return [...headings, ...lines].filter(Boolean);
}
