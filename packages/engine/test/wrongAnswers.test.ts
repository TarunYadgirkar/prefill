// Boxes that got the answer to another question. When a question is unclear, the box stays empty for the person.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { actuatePlan, compileFillPlan, extractFormGraph, vaultFromLegacyPerson, type VaultDocument } from "../src/index";

const PHONE = "+1 (510) 555-0134";

const vault: VaultDocument = {
  ...vaultFromLegacyPerson({
    name: { given: "Alex", family: "Rivera" },
    emails: ["alex.rivera@example.com"],
    phones: [PHONE],
    addresses: [{ street: "2400 Durant Ave", city: "Berkeley", state: "CA", postalCode: "94704", country: "United States" }],
    links: [{ type: "linkedin", url: "https://linkedin.com/in/alexrivera" }, { type: "website", url: "https://alex.example.com" }],
    custom: [
      { label: "Work authorization", value: "Yes" },
      { label: "Sponsorship", value: "No" },
      { label: "Expected salary", value: "120,000" },
    ],
  }),
  education: [
    { id: "edu-1", school: "UC Berkeley", degreeLevel: "bachelors", degreeName: "Bachelor of Science", major: "Computer Science", gpa: "3.8", startDate: { year: 2026, month: 8 }, endDate: { year: 2028, month: 5 }, isCurrent: true },
    { id: "edu-2", school: "Laney College", degreeLevel: "associate", degreeName: "Associate of Arts", major: "Mathematics", gpa: "3.9", startDate: { year: 2024, month: 8 }, endDate: { year: 2026, month: 5 } },
  ],
};

const box = (label: string, attrs = 'type="text"', id = "a"): string => `<label for="${id}">${label}</label><input id="${id}" ${attrs}>`;

/** What each box holds after a fill, in page order. */
async function fill(html: string, from = vault): Promise<string[]> {
  document.body.innerHTML = `<form>${html}</form>`;
  await actuatePlan(compileFillPlan(extractFormGraph(document), from, "example.com"), { vault: from });
  return [...document.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input, select")].map((el) => el.value);
}

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 32));
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("phone-type boxes, which sites also use for other numbers", () => {
  it.each([
    ["ZIP code", "94704"],
    ["GPA", "3.8"],
    ["Expected salary", "120,000"],
    ["Graduation year", "2028"],
    ["Notice period (weeks)", ""],
    ["House number", ""],
    ["Area code", ""],
    ["Phone extension", ""],
    ["Enter the code sent to your phone", ""],
    ["郵便番号", ""],
  ])("gives %j %j, not the phone number", async (label, want) => {
    // Contact Form 7 names every box of this type "tel-461".
    expect(await fill(box(label, 'type="tel" name="tel-461"'))).toEqual([want]);
  });

  it("goes by the hint in a box that has no label", async () => {
    expect(await fill('<input type="tel" placeholder="ZIP code">')).toEqual(["94704"]);
  });

  it.each([
    "Phone (required)", "Phone number (with area code)", "Area code and phone number", "Phone / Ext.", "Mobile", "Cell / Text", "WhatsApp", "Contact", "Number *", "Daytime (optional)", "Best number to reach you",
    "Telefoonnummer", "Puhelin", "Телефон", "携帯番号", "手机号码", "휴대폰 번호", "Required", "(555) 555-5555",
  ])("still gives the phone number to %j", async (label) => {
    expect(await fill(box(label, 'type="tel" name="field_17"'))).toEqual([PHONE]);
  });

  it.each([
    ["no words at all", '<input type="tel" name="field_17">'],
    ["only a sample number", '<input type="tel" placeholder="(201) 555-0123">'],
    ["a country picker beside it", '<div><button type="button">United States (+1)</button><input type="tel"></div>'],
    ["a picker that shows only the country", '<div><button type="button">US</button><input type="tel"></div>'],
    ["an open list of countries beside it", '<div><ul><li>United States +1</li><li>Vatican City +39</li></ul><input type="tel"></div>'],
  ])("still gives the phone number to a box with %s", async (_, html) => {
    expect(await fill(html)).toEqual([PHONE]);
  });

  it("still splits the number over three boxes that name their parts", async () => {
    const part = (label: string, max: number): string => `<input type="tel" aria-label="${label}" maxlength="${String(max)}">`;
    expect(await fill(`<fieldset><legend>Phone</legend>${part("Area code", 3)}${part("Prefix", 3)}${part("Line number", 4)}</fieldset>`)).toEqual(["510", "555", "0134"]);
  });
});

describe("a place that is not where the person lives", () => {
  it.each([
    "Which city would you like to work in?",
    "What city do you want to live in? *",
    "What city are you planning to work from?",
    "In which city will you be living this summer?",
    "City where you'll be based during the internship",
    "City (where you would like to work)",
    "Which city are you applying for?",
    "Location applying for",
    "First choice city",
    "City you are moving to",
    "What city do you work in?",
    "Which state would you like to work in?",
    "If hired, from which US state would you work?",
    "ZIP code of where you would like to work",
    "Which country would you like to live in?",
    "Full address where you will be living this summer (street, city, state, ZIP)",
    "¿En qué ciudad te gustaría trabajar?",
    "Dans quelle ville souhaitez-vous travailler ?",
    "In welcher Stadt möchten Sie arbeiten?",
  ])("is left to the person: %s", async (label) => {
    expect(await fill(box(label, 'type="text" name="city"'))).toEqual([""]);
  });

  it("does not take home for the state to move to", async () => {
    const question = "Do you plan to move out of the state in which you currently reside within the next 6-12 months?";
    expect(await fill(`<label for="a">${question}</label><select id="a"><option value="">Select...</option><option>California</option><option>I have no plans to move</option></select>`)).toEqual([""]);
  });

  it.each([
    ["City", "Berkeley"],
    ["What city do you currently live and work in?", "Berkeley"],
    ["Where do you currently live/work out of?", "Berkeley"],
    ["What city will you be commuting from?", "Berkeley"],
    ["City (we use this to work out your time zone)", "Berkeley"],
    ["If located in the US, in what city and state do you reside?", "Berkeley, CA"],
    ["State (so we can tell you about jobs near you)", "CA"],
    ["ZIP code (used to match you with work nearby)", "94704"],
  ])("still gives home to %j", async (label, want) => {
    expect(await fill(box(label))).toEqual([want]);
  });
});

describe("the website of a school", () => {
  it.each([
    "School Website", "University URL", "College homepage *", "School name and website", "What is your school's website?",
    "Website of your current school", "URL of your university", "Program website", "School LinkedIn page",
  ])("is left to the person: %s", async (label) => {
    expect(await fill(box(label))).toEqual([""]);
    expect(await fill(box(label, 'type="url" autocomplete="url"'))).toEqual([""]);
  });

  it("is left to the person when only the box's name says whose it is", async () => {
    expect(await fill(box("Website", 'type="url" name="school_website"'))).toEqual([""]);
  });

  it.each([
    ["Website", "https://alex.example.com"],
    ["Personal or school website", "https://alex.example.com"],
    ["LinkedIn URL (for our university recruiters)", "https://linkedin.com/in/alexrivera"],
  ])("does not keep the person's own link out of %j", async (label, want) => {
    expect(await fill(box(label, 'type="url" name="university_application[website]"'))).toEqual([want]);
  });
});

describe("a second school", () => {
  const FIRST = ["UC Berkeley", "Bachelor of Science", "Computer Science", "3.8", "2028"];
  const SECOND = ["Laney College", "Associate of Arts", "Mathematics", "3.9", "2026"];
  const NOTHING = ["", "", "", "", ""];
  const DETAILS = ["School", "Degree", "Major", "GPA", "Graduation year"];
  let count = 0;
  const boxes = (...labels: string[]): string => labels.map((label) => `<div>${box(label, 'type="text"', `b${String((count += 1))}`)}</div>`).join("");
  const section = (title: string, ...labels: string[]): string => `<section><h3>${title}</h3>${boxes(...labels)}</section>`;
  const oneSchool = { ...vault, education: vault.education.slice(0, 1) };

  it.each([
    ["in a numbered section", section("Education", ...DETAILS) + section("Education 2", ...DETAILS)],
    ["when both sections have a number", section("Education 1", ...DETAILS) + section("Education 2", ...DETAILS)],
    ["asked again in the same section", section("Education", ...DETAILS, ...DETAILS)],
    ["asked again on a form without sections", boxes(...DETAILS, ...DETAILS)],
  ])("does not repeat the first one %s", async (_, html) => {
    expect(await fill(html)).toEqual([...FIRST, ...SECOND]);
    expect(await fill(html, oneSchool)).toEqual([...FIRST, ...NOTHING]);
  });

  it("is still the second one when its section is alone on the page", async () => {
    expect(await fill(section("Education 2", ...DETAILS))).toEqual(SECOND);
    expect(await fill(section("Step 2: Education", ...DETAILS))).toEqual(FIRST);
  });

  it.each(["School Nurse 2", "Education Specialist 2", "University Graduate, Engineer 2"])("is not what a job called %j is about", async (title) => {
    expect(await fill(section(title, ...DETAILS))).toEqual(FIRST);
  });

  it("does not count a high school", async () => {
    expect(await fill(section("High School", "School name") + section("College", "School name", "Degree"))).toEqual(["", "UC Berkeley", "Bachelor of Science"]);
  });

  it("takes three rows apart, whatever comes first in them", async () => {
    expect(await fill(boxes("Degree", "School", "Degree", "School", "Degree", "School"))).toEqual(["Bachelor of Science", "UC Berkeley", "Associate of Arts", "Laney College", "", ""]);
  });

  it("is left to the person under another title", async () => {
    expect(await fill(section("College", "School name", "Degree") + section("Graduate School", "School name", "Degree"))).toEqual(["UC Berkeley", "Bachelor of Science", "", ""]);
  });

  it.each(["Secondary Major", "Second degree (if any)", "Additional university", "Other degree", "Degree 2"])("is left to the person: %s", async (label) => {
    expect(await fill(boxes("University", "Degree", "Major", label))).toEqual(["UC Berkeley", "Bachelor of Science", "Computer Science", ""]);
  });

  it.each([
    ["What is your major or second major?", "Computer Science"],
    ["Highest level of education (secondary school, college, university)", "Bachelor of Science"],
  ])("does not keep the first one out of %j", async (label, want) => {
    expect(await fill(boxes(label))).toEqual([want]);
  });

  it("is not what a question of its own asks about", async () => {
    const custom = boxes("What school do you attend?", "What is your GPA?");
    expect(await fill(custom + section("Education", "School", "Degree"))).toEqual(["UC Berkeley", "3.8", "UC Berkeley", "Bachelor of Science"]);
    expect(await fill(section("Education", "School", "Degree", "School", "Degree") + custom)).toEqual(["UC Berkeley", "Bachelor of Science", "Laney College", "Associate of Arts", "UC Berkeley", "3.8"]);
  });

  it("does not split two lists that share one label", async () => {
    const list = (id: string, options: readonly string[]): string => `<select id="${id}"><option value="">Select</option>${options.map((o) => `<option>${o}</option>`).join("")}</select>`;
    const date = (id: string): string => `<label for="${id}m">Graduation date</label>${list(`${id}m`, ["May", "December"])}<label for="${id}y">Graduation date</label>${list(`${id}y`, ["2026", "2027", "2028"])}`;
    expect(await fill(boxes("School") + date("d1"))).toEqual(["UC Berkeley", "May", "2028"]);
    expect(await fill(boxes("School") + date("d1") + boxes("School") + date("d2"))).toEqual(["UC Berkeley", "May", "2028", "Laney College", "May", "2026"]);
  });
});

describe("long questions that start the same", () => {
  const FIRST_CHOICE = "Which type of engineering work are you most excited to do at Acme? Select your first choice.";
  const SECOND_CHOICE = "Which type of engineering work are you most excited to do at Acme? Select your second choice.";
  // As older versions saved both.
  const CUT = "Which type of engineering work are you most excited to do at";
  const saved = (answers: Record<string, string>): VaultDocument => ({
    ...vault,
    facts: Object.entries(answers).map(([label, value], i) => ({ id: `f${String(i)}`, label, value, matchWords: [], source: "application", updatedAt: "2026-12-24T00:00:00Z" })),
  });
  const both = box(FIRST_CHOICE, 'type="text"', "a") + box(SECOND_CHOICE, 'type="text"', "b");

  it("do not share an answer", async () => {
    expect(await fill(both, saved({ [FIRST_CHOICE]: "Compilers" }))).toEqual(["Compilers", ""]);
    expect(await fill(both, saved({ [FIRST_CHOICE]: "Compilers", [SECOND_CHOICE]: "Search" }))).toEqual(["Compilers", "Search"]);
  });

  it("do not share one across two companies' forms", async () => {
    const near = (city: string): string => `To be considered, candidates must reside within the Greater ${city} area. Do you meet these requirements?`;
    expect(await fill(box(near("Denver")), saved({ [near("Denver")]: "Yes" }))).toEqual(["Yes"]);
    expect(await fill(box(near("Austin")), saved({ [near("Denver")]: "Yes" }))).toEqual([""]);
  });

  it("still get an answer saved under the shortened question", async () => {
    expect(await fill(box(FIRST_CHOICE), saved({ [CUT]: "Compilers" }))).toEqual(["Compilers"]);
    expect(await fill(box(`${FIRST_CHOICE} *`, 'type="text"', "a") + box(FIRST_CHOICE, 'type="text"', "b"), saved({ [CUT]: "Compilers" }))).toEqual(["Compilers", "Compilers"]);
  });

  it("still get an answer to a question Prefill has a field of its own for", async () => {
    const question = "Which university are you currently attending or did you last attend? Please enter its full name, not an abbreviation.";
    for (const label of [question, "Which university are you currently attending or did you last"]) {
      expect(await fill(box(question), { ...saved({ [label]: "UC Berkeley" }), education: [] })).toEqual(["UC Berkeley"]);
    }
  });

  it("are left to the person when a shortened question fits both", async () => {
    expect(await fill(both, saved({ [CUT]: "Compilers" }))).toEqual(["", ""]);
    expect(await fill(both, saved({ [CUT]: "Compilers", [SECOND_CHOICE]: "Search" }))).toEqual(["", "Search"]);
  });

  it("are left to the person whichever comes first", async () => {
    const about = "Which of the engineering teams at Acme are you most excited about?";
    const lead = "Which of the engineering teams at Acme are you most excited to lead?";
    const cut = saved({ "Which of the engineering teams at Acme are you most excited": "Search" });
    for (const [first, second] of [[about, lead], [lead, about]] as const) {
      expect(await fill(box(first, 'type="text"', "a") + box(second, 'type="text"', "b"), cut)).toEqual(["", ""]);
    }
  });

  it("keep the newer answer when both were saved", async () => {
    expect(await fill(box(FIRST_CHOICE), saved({ [CUT]: "Compilers", [FIRST_CHOICE]: "Search" }))).toEqual(["Search"]);
    expect(await fill(box(FIRST_CHOICE), saved({ [FIRST_CHOICE]: "Search", [CUT]: "Compilers" }))).toEqual(["Search"]);
  });

  it("go by the answer to the whole question before an older one to its start", async () => {
    // What is left after the cut adds no word that tells questions apart.
    const question = "Which of the engineering teams at Acme are you most excited about?";
    const start = "Which of the engineering teams at Acme are you most excited";
    expect(await fill(box(question), saved({ [start]: "Search", [question]: "Compilers" }))).toEqual(["Compilers"]);

    const visa = (country: string): string => `Will you now or in the future require sponsorship to work in ${country}?`;
    const answers = { "Will you now or in the future require sponsorship to work in": "No", [visa("Germany")]: "No", [visa("Canada")]: "Yes" };
    expect(await fill(box(visa("Canada")), saved(answers))).toEqual(["Yes"]);
  });

  it("are told apart by their placeholder when they have no label", async () => {
    const hint = (id: string, text: string): string => `<input id="${id}" name="${id}" type="text" placeholder="${text}">`;
    expect(await fill(hint("a", FIRST_CHOICE) + hint("b", SECOND_CHOICE), saved({ [CUT]: "Compilers" }))).toEqual(["", ""]);
    expect(await fill(hint("a", FIRST_CHOICE) + hint("b", SECOND_CHOICE), saved({ [SECOND_CHOICE]: "Search" }))).toEqual(["", "Search"]);
  });
});

describe("permission to work in a place named without its country", () => {
  const yesNo = (question: string): string =>
    `<label for="a">${question}</label><select id="a"><option value="">Select...</option><option>Yes</option><option>No</option></select>`;

  it.each([
    "Are you authorized to work in London?",
    "Are You Authorized to Work in London?",
    "Do you have the right to work in our Toronto office?",
    "Are you legally authorized to work for Acme in Shanghai without sponsorship?",
    "Will you require visa sponsorship to work in the Paris office?",
    "Do you need sponsorship to work in New York or London?",
    "Are you authorized to work in London and New York?",
    "Will you require sponsorship to work in the city of Berlin?",
    "Are you authorized to work in the greater London area?",
    "Are you authorized to work in Leuven?",
    "Are you authorized to work in Cambridge?",
  ])("does not answer %j from the US record", async (question) => {
    expect(await fill(yesNo(question))).toEqual([""]);
  });

  it("answers from the record of the country the place is in", async () => {
    const uk = structuredClone(vault);
    uk.workAuth.UK = { authorized: false, requiresSponsorshipNow: true, requiresSponsorshipFuture: true };
    expect(await fill(yesNo("Are you authorized to work in London?"), uk)).toEqual(["No"]);
    expect(await fill(yesNo("Will you require sponsorship to work in our London office?"), uk)).toEqual(["Yes"]);
  });

  it.each([
    ["Are you authorized to work in New York?", "Yes"],
    ["Will you require sponsorship to work in New York City?", "No"],
    ["Will you require sponsorship to work in the State of California?", "No"],
    ["Are you authorized to work in Santa Clara, CA?", "Yes"],
    ["Are you authorized to work in London, KY?", "Yes"],
    ["Are you authorized to work in the Bay Area?", "Yes"],
    ["Are you authorized to work in San Francisco or London?", "Yes"],
    ["Are you authorized to work in this country?", "Yes"],
    ["Are you authorized to work in the Country where this job is located?", "Yes"],
    ["Are You Authorized to Work in This Country?", "Yes"],
    ["Are You Authorized To Work In The Country Where This Job Is Located?", "Yes"],
    ["Are you authorized to work full time in Summer 2027?", "Yes"],
    ["Are you authorized to work? Acme is based in London.", "Yes"],
  ])("still answers %j from the US record", async (question, want) => {
    expect(await fill(yesNo(question))).toEqual([want]);
  });

  it("still gets the answer the person gave to that question", async () => {
    const question = "Are you authorized to work in Leuven?";
    const own = { ...vault, facts: [{ id: "f", label: question, value: "No", matchWords: [], source: "application" as const, updatedAt: "2026-12-24T00:00:00Z" }] };
    expect(await fill(yesNo(question), own)).toEqual(["No"]);
  });
});
