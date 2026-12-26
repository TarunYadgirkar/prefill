import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { actuatePlan, compileFillPlan, extractFormGraph, factLabel, vaultFromLegacyPerson, type VaultDocument } from "../src/index";

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 32));
});
afterEach(() => {
  vi.restoreAllMocks();
});

async function answerTo(field: string, saved: string, matchWords: string[] = []): Promise<string> {
  const vault = vaultFromLegacyPerson({
    name: { given: "Alex", family: "Rivera" },
    emails: [],
    phones: [],
    addresses: [],
    links: [],
    custom: [{ label: saved, value: field.includes("radio") ? "Yes" : "Saved answer", matchWords }],
  });
  document.body.innerHTML = `<form>${field}</form>`;
  await actuatePlan(compileFillPlan(extractFormGraph(document), vault, "example.com"), { vault });
  const radio = document.querySelector<HTMLInputElement>("input[type=radio]:checked");
  return radio?.value ?? document.querySelector<HTMLInputElement>("input[type=text], textarea")?.value ?? "";
}

const box = (label: string): string => `<label for="a">${label}</label><input id="a" type="text">`;
const essay = (label: string): string => `<label for="a">${label}</label><textarea id="a"></textarea>`;
const yesNo = (label: string): string =>
  `<fieldset><legend>${label}</legend><label><input type="radio" name="r" value="Yes"> Yes</label><label><input type="radio" name="r" value="No"> No</label></fieldset>`;

it.each([
  ["Are you a US citizen?", yesNo("Are you a citizen of Cuba, Iran, North Korea, or Syria?")],
  ["Are you a US citizen?", box("Are you a citizen of Canada?")],
  ["Are you a United States citizen?", yesNo("Are you a non-U.S. citizen?")],
  ["Are you a citizen of the United States?", yesNo("Are you a citizen of the US or Canada?")],
  ["Have you ever been convicted of a crime in the United States?", yesNo("Have you ever been convicted of a crime in the US and Canada?")],
  ["How did you hear about us?", essay("We would love to hear what excites you about this team")],
  ["How did you hear about us?", essay("How did you hear about us, and why do you want to join?")],
  ["Languages", box("Programming languages")],
  ["Relocation", box("Relocation assistance")],
  ["Are you willing to relocate?", box("Are you willing to relocate to Omaha, Nebraska within 30 days?")],
  ["Start date", box("Start date of current job")],
])("does not reuse the answer to %j on another question: %s", async (saved, field) => {
  expect(await answerTo(field, saved)).toBe("");
});

it("does not reuse an imported answer because of one shared match word", async () => {
  expect(await answerTo(box("Where did you notice our ad?"), "Notice period", ["notice"])).toBe("");
});

const LONG = "Are you able to commit to being on campus every Friday afternoon from the first week of February through the end of the spring semester?";

it.each([
  ["Are you a US citizen?", yesNo("Are you a US citizen?")],
  ["Are you a US citizen?", box("Are you a U.S. citizen?")],
  ["Are you a US citizen?", box("Are you a United States citizen? *")],
  ["How did you hear about us?", box("How did you hear about us?")],
  ["How did you hear about us?", box("HOW DID YOU HEAR ABOUT US?")],
  ["How did you hear about us?", box("How did you hear about this job?")],
  ["How did you hear about us?", box("How did you first hear about Acme Robotics? *")],
  ["How did you hear about us?", box("How did you hear about this opportunity? (e.g. a career fair)")],
  ["Are you willing to relocate?", box("Are you willing to relocate for this role?")],
  ["T-shirt size", box("12. What is your T-shirt size? We will mail everyone a hoodie before the event.")],
  ["T-shirt size", `<input id="a" type="text" placeholder="T-shirt size" name="field_8812_entry">`],
  // Review saves a long question cut at a word.
  ["Are you able to commit to being on campus every Friday", box(LONG)],
])("still reuses the answer to %j on the same question: %s", async (saved, field) => {
  expect(await answerTo(field, saved)).toMatch(/^(?:Yes|Saved answer)$/u);
});

it("still reuses an imported answer through its match words", async () => {
  expect(await answerTo(box("Notice"), "Notice period", ["notice"])).toBe("Saved answer");
  expect(await answerTo(box("What is your notice period?"), "Notice period", ["notice"])).toBe("Saved answer");
});

// Review's Save to Vault keeps every answer under its question, also ones the app has a field of its own for.
describe("an answer saved from Review to a question Prefill recognizes", () => {
  const fill = async (html: string, facts: Record<string, string>, change: (v: VaultDocument) => void = () => undefined) => {
    const vault = vaultFromLegacyPerson({ name: { given: "Alex", family: "Rivera" }, emails: [], phones: [], addresses: [], links: [], custom: [] });
    vault.facts = Object.entries(facts).map(([label, value], i) => ({ id: `f${String(i)}`, label, value, matchWords: [], source: "application" as const, updatedAt: "2026-12-24T00:00:00Z" }));
    change(vault);
    document.body.innerHTML = `<form>${html}</form>`;
    for (const li of document.querySelectorAll("li")) li.addEventListener("click", () => (document.querySelector<HTMLInputElement>("[role=combobox]")!.value = li.textContent));
    const plan = compileFillPlan(extractFormGraph(document), vault, "example.com");
    await actuatePlan(plan, { vault });
    return { plan, values: [...document.querySelectorAll<HTMLInputElement>("input:not([type=radio]):not([type=file]), select, input:checked")].map((el) => el.value) };
  };
  const list = (label: string, ...options: string[]): string =>
    `<label for="a">${label}</label><select id="a"><option value="">Select...</option>${options.map((o) => `<option>${o}</option>`).join("")}</select>`;
  const AUTH = "Are you legally authorized to work in the United States?";
  const DEGREES = ["High School Diploma", "Bachelor's Degree", "Master's Degree"];
  const student = (v: VaultDocument): void => {
    v.education = [{ id: "e", school: "UC Berkeley", degreeLevel: "bachelors", degreeName: "Bachelor of Science", isCurrent: true } as VaultDocument["education"][number]];
  };

  it.each([
    ["Phone number", "+1 (510) 555-0134", `<label for="a">Phone number *</label><input id="a" type="tel">`, "+1 (510) 555-0134"],
    ["Phone number", "+1 (510) 555-0134", `<label for="a">Phone number</label><input id="a" type="tel" maxlength="10">`, "5105550134"],
    [AUTH, "Yes", yesNo(AUTH), "Yes"],
    [AUTH, "No", list(AUTH, "Yes", "No"), "No"],
    ["School", "UC Berkeley", box("School"), "UC Berkeley"],
    ["School", "UC Berkeley", list("School", "Stanford", "UC Berkeley"), "UC Berkeley"],
    ["LinkedIn URL", "https://linkedin.com/in/alex", `<label for="a">LinkedIn URL</label><input id="a" type="url">`, "https://linkedin.com/in/alex"],
    ["City", "Berkeley", list("City", "Berkeley", "Oakland"), "Berkeley"],
    ["Graduation month", "May", list("Graduation month", "April", "May", "June"), "May"],
  ])("answers %j the next time with %j", async (question, saved, html, expected) => {
    expect((await fill(html, { [question]: saved })).values).toEqual([expected]);
  });

  it("picks the saved degree, not the one still in progress", async () => {
    const question = "Highest degree obtained";
    expect((await fill(list(question, ...DEGREES), { [question]: DEGREES[0]! }, student)).values).toEqual([DEGREES[0]]);
    const search = `<label for="c">${question}</label><input id="c" role="combobox" aria-controls="l"><ul id="l" role="listbox">${DEGREES.map((d) => `<li role="option">${d}</li>`).join("")}</ul>`;
    expect((await fill(search, { [question]: DEGREES[0]! }, student)).values).toEqual([DEGREES[0]]);
  });

  it("still counts as a phone number, so a new one reaches the Inbox", async () => {
    const { plan } = await fill(`<label for="a">Phone number</label><input id="a" type="tel">`, { "Phone number": "+1 (510) 555-0134" });
    expect(plan.slots[0]!.slot.kind).toBe("identity.phone");
  });

  it("prefers what the app has", async () => {
    const { values } = await fill(box("School"), { School: "Old answer" }, student);
    expect(values).toEqual(["UC Berkeley"]);
  });

  it.each([
    ["a differently worded question", box("Work phone number"), { "Phone number": "+1 (510) 555-0134" }],
    ["another country", yesNo("Are you legally authorized to work in Canada?"), { [AUTH]: "Yes" }],
    ["a box the number does not fit", `<label for="a">Phone number</label><input id="a" type="tel" maxlength="4">`, { "Phone number": "+1 (510) 555-0134" }],
  ])("leaves %s alone", async (_, html, facts) => {
    expect((await fill(html, facts)).values.join("")).toBe("");
  });

  const HERE = "Do you have the legal right to work in the country where this position is based?";
  const SPONSOR_HERE = "Will you require visa sponsorship to work in the country where this role is located?";
  it.each([
    ["Paris", "an embedded US form", HERE, "No"], ["Paris", "an embedded US form", SPONSOR_HERE, "Yes"],
    ["an embedded US form", "Paris", HERE, "Yes"], ["an embedded US form", "Paris", SPONSOR_HERE, "No"],
  ])("does not carry a work answer from a job in %s over to %s: %s %s", async (_from, to, question, saved) => {
    if (to !== "Paris") vi.spyOn(window, "parent", "get").mockReturnValue({} as Window & typeof globalThis);
    expect((await fill(`${to === "Paris" ? "<h1>Analyst</h1><p>Paris, France</p>" : ""}${list(question, "Yes", "No")}`, { [factLabel(question)]: saved })).values).toEqual([""]);
  });

  it("does not take the answer to a work question without a country for one about the us", async () => {
    const { values } = await fill(list("are you legally authorized to work in the us?", "Yes", "No"), { "are you legally authorized to work?": "Yes" });
    expect(values).toEqual([""]);
  });

  it("does not take a work answer whose question was cut before its country", async () => {
    const ask = (country: string): string => `Are you currently legally authorized to work for any employer in ${country}?`;
    const { values } = await fill(list(ask("Canada"), "Yes", "No"), { [factLabel(ask("the United States"))]: "Yes" });
    expect(values).toEqual([""]);
  });

  const AUTH_AND = (more: string): string => `Are you legally authorized to work in the United States ${more}?`;

  it("does not take a work answer whose question an older version cut before its last words", async () => {
    const { values } = await fill(list(AUTH, "Yes", "No"), { "Are you legally authorized to work in the United States": "No" });
    expect(values).toEqual([""]);
  });

  it("does not take a work answer when the question also asks about the place of the job", async () => {
    const question = "Are you authorized to work for Acme UK in the country where this job is?";
    expect((await fill(list(question, "Yes", "No"), { [factLabel(question)]: "Yes" })).values).toEqual([""]);
  });

  const authFor = (firm: string, country: string): string => `Are you currently authorized to work for ${firm} in ${country}?`;
  const LIVE = (where: string): string => `Are you legally able to live and work in ${where}?`;
  it.each([
    [AUTH, AUTH_AND("and Canada")], [AUTH, AUTH_AND("or Mexico")], [AUTH, AUTH_AND(", and also in Canada")],
    [AUTH_AND("and Canada"), AUTH], [AUTH_AND("and Canada"), AUTH_AND("and Mexico")], [AUTH_AND("and Canada"), AUTH_AND("and its territories")],
    ...["Bank of America", "Kia North America", "Bank of America Corporation"].map((firm) => [authFor(firm, "Canada"), authFor(firm, "the United States")]),
    ["Are you authorized to work in the US or Canada?", "Are you authorized to work in the US and Canada?"],
    ["Are you authorized to work in the US and Canada?", "Are you authorized to work in the US or Canada?"],
    ["Are you authorized to work in the US & Canada?", "Are you authorized to work in the US or Canada?"],
    [LIVE("the US or UK"), LIVE("the US and UK")], [LIVE("the US and UK"), LIVE("the US or UK")],
    [AUTH, AUTH_AND("without sponsorship")], [AUTH_AND("without sponsorship"), AUTH],
    ["Are you authorized to work in the US and/or Canada?", "Are you authorized to work in the US and Canada?"],
    ["Do you live in the US and are you authorized to work in Canada?", "Do you live in Canada and are you authorized to work in the US?"],
    ["Are you legally authorized to work for Toyota North America in Ontario?", "Are you legally authorized to work for Toyota North America in Texas?"],
  ])("does not take the work answer to %j for %j", async (before, question) => {
    expect((await fill(list(question, "Yes", "No"), { [factLabel(before)]: "Yes" })).values).toEqual([""]);
  });

  it.each([
    [AUTH, "Are you legally authorized to work in the US?"], [AUTH_AND("for any employer"), AUTH_AND("for any employer")],
    ["Are you authorized to work in the US and Canada?", "Are you authorized to work in the US & Canada?"],
    [authFor("Kia North America", "Canada"), authFor("Kia North America", "Canada")], [LIVE("the US or UK"), LIVE("the US or UK")],
  ])("takes the work answer to %j for %j", async (before, question) => {
    expect((await fill(list(question, "Yes", "No"), { [factLabel(before)]: "Yes" })).values).toEqual(["Yes"]);
  });

  it.each([
    ["Yes", (country: string) => `Are you a citizen or a lawful permanent resident of ${country}?`],
    ["Yes", (country: string) => `Would you be willing to relocate, at your own expense, to our office in ${country}?`],
    ["Ontario", (country: string) => `Which state or province do you currently live and pay taxes in within ${country}?`],
  ] as const)("reuses %j only for the country that a long question ends with: %s", async (saved, ask) => {
    const facts = { [factLabel(ask("the United Kingdom"))]: saved };
    expect((await fill(list(ask("the United Kingdom"), saved, "Other"), facts)).values).toEqual([saved]);
    expect((await fill(list(ask("the United States"), saved, "Other"), facts)).values).toEqual([""]);
  });

  it("reuses an answer to a long question about the United States when a form writes it in capitals", async () => {
    const question = "Are you a citizen or a lawful permanent resident of the United States of America?";
    expect((await fill(list(question.toUpperCase(), "Yes", "No"), { [factLabel(question)]: "Yes" })).values).toEqual(["Yes"]);
  });

  it.each(["", "3. ", "(3) ", "* ", "*"])("still reuses an answer that an older version saved under a cut question, now after %j", async (start) => {
    const question = "Are you willing to undergo a background check and a drug test as a condition of employment with our company in the United States, where permitted by law?";
    expect((await fill(list(start + question, "Yes", "No"), { "Are you willing to undergo a background check and a drug": "Yes" })).values).toEqual(["Yes"]);
  });

  it("does not repeat one school in the second school block", async () => {
    const block = (n: number): string => `<label for="school--${String(n)}">School</label><input id="school--${String(n)}" name="school--${String(n)}">`;
    expect((await fill(block(0) + block(1), { School: "UC Berkeley" })).values).toEqual(["UC Berkeley", ""]);
  });

  it("wins over an imported work answer that is no clear yes or no", async () => {
    expect((await fill(yesNo(AUTH), { "Work authorization (US)": "US citizen", [AUTH]: "Yes" })).values).toEqual(["Yes"]);
  });

  it("does not offer text for a resume", async () => {
    const { plan } = await fill(`<label for="a">Resume</label><input id="a" type="file">`, { Resume: "On my website" });
    expect(plan.slots[0]!.action).toBe("need_you");
  });
});
