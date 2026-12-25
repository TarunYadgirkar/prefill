// Questions the vault answers but whose wording used to hide it: GPA, the latest job, school pickers, pronouns, codes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { compileFillPlan, createEmptyVault, extractFormGraph, type VaultDocument } from "../src/index";

const vault: VaultDocument = createEmptyVault("2026-12-01T00:00:00.000Z");
Object.assign(vault.identity, {
  givenName: "Alex",
  familyName: "Rivera",
  pronouns: "they/them",
  emails: [{ id: "e1", value: "alex.rivera@example.com", role: "personal" }],
  phones: [{ id: "p1", value: "+1 (510) 555-0134", role: "mobile" }],
  addresses: [{ id: "a1", role: "current", street: "2400 Durant Ave", street2: "Apt 5", city: "Berkeley", state: "CA", postalCode: "94704", country: "United States" }],
});
vault.education = [
  { id: "d1", school: "University of California, Berkeley", degreeLevel: "bachelors", degreeName: "Bachelor of Science", major: "Computer Science", gpa: "3.8", startDate: { year: 2023, month: 8 }, endDate: { year: 2027, month: 5 }, isCurrent: true },
];
vault.experience = [
  { id: "x1", company: "Prefill Test Co", title: "Software Engineering Intern", startDate: { year: 2026, month: 5 }, endDate: { year: 2026, month: 8 }, isCurrent: false },
  { id: "x2", company: "Second Test Co", title: "Assistant", startDate: { year: 2025, month: 1 }, endDate: { year: 2025, month: 12 }, isCurrent: false },
];
vault.resumes = [{ id: "r1", label: "General", fileName: "Alex_Rivera.pdf", mimeType: "application/pdf", sizeBytes: 100, sha256: "0", isDefault: true }];

const text = (id: string, label: string, attrs = 'type="text"'): string => `<label for="${id}">${label}</label><input id="${id}" ${attrs}>`;
const choices = (id: string, label: string, options: readonly string[]): string =>
  `<label for="${id}">${label}</label><select id="${id}"><option value="">Select...</option>${options.map((o) => `<option>${o}</option>`).join("")}</select>`;

function answers(html: string, from: VaultDocument = vault, host = "example.com"): Record<string, string> {
  document.body.innerHTML = `<form>${html}</form>`;
  const { slots } = compileFillPlan(extractFormGraph(document), from, host);
  return Object.fromEntries(slots.map((s) => [s.node.rawId || s.node.rawName, s.action === "fill" || s.action === "decline" ? s.chosen!.value : s.action]));
}
const answer = (html: string, from?: VaultDocument, host?: string): string => Object.values(answers(html, from, host))[0]!;

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 32));
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("GPA", () => {
  it.each(["GPA *", "G.P.A.", "* What is your GPA?", "What was your cumulative GPA?", "GPA (Undergraduate)", "Grade Point Average", "Cumulative GPA (on a 4.0 scale)", "College GPA (required)", "GPA out of 4.0"])("fills %j", (label) => {
    expect(answer(text("g", label))).toBe("3.8");
  });

  it("fills an answer box as well as a line", () => {
    expect(answer(`<label for="g">What was your cumulative GPA?</label><textarea id="g"></textarea>`)).toBe("3.8");
  });

  it.each([
    "GPA (Graduate)", "High school GPA", "Major GPA", "GPA scale", "GPA out of", "GPA out of 10", "GPA (on a 5.0 scale)", "Minimum GPA required", "Is your GPA above 3.5?", "Do you have a minimum GPA of 3.0?",
    "GPA and SAT scores", "Major and GPA", "What was your GPA last semester?", "If your GPA is below 3.0, explain why",
  ])("leaves %j", (label) => {
    expect(answer(text("g", label))).toBe("need_you");
  });

  it("picks an option only when it holds the saved GPA", () => {
    expect(answer(choices("g", "GPA", ["3.8", "3.9", "4.0"]))).toBe("3.8");
    expect(answer(choices("g", "GPA", ["3.0 - 3.5", "3.5 - 4.0"]))).toBe("need_you");
  });

  it("still uses a GPA saved as an answer", () => {
    const other = structuredClone(vault);
    delete other.education[0]!.gpa;
    other.facts = [{ id: "f", label: "GPA", value: "3.7", matchWords: [], source: "manual", updatedAt: "" }];
    expect(answer(text("g", "What is your GPA?"), other)).toBe("3.7");
  });
});

describe("current or most recent job", () => {
  it.each([
    "Company", "Employer *", "Current Company *", "Current Company (required)", "Current or most recent employer *", "Who is your current or most recent employer?*", "Current or Most Recent Employer",
    "Please provide the name of your current (or most recent) company", "What company did you work for most recently? *", "Current/Previous Employer",
  ])("fills the company in %j", (label) => {
    expect(answer(text("c", label))).toBe("Prefill Test Co");
  });

  it.each(["Title", "Current Title *", "What was/is your most recent job title? *", "What is your current or more recent job title?*", "Current position"])("fills the title in %j", (label) => {
    expect(answer(text("t", label))).toBe("Software Engineering Intern");
  });

  it.each([
    "Company Name *", "What is your company name?", "Title *", "Position (required)", "Position Title", "Position applying for", "Why are you leaving your current employer?", "May we contact your most recent employer?",
    "How long were you employed with your most recent employer?", "Organisation name *", "Previous job title at this company", "Company size",
  ])("leaves %j", (label) => {
    expect(answer(text("c", label))).toBe("need_you");
  });

  it("reads a bare Position inside work history, one job per row", () => {
    const row = (n: number): string => text(`workHistory.companyName.${n}`, "Company Name <em>(required)</em>") + text(`workHistory.position.${n}`, "Position <em>(required)</em>");
    expect(Object.values(answers(row(0) + row(1) + row(2)))).toEqual(["Prefill Test Co", "Software Engineering Intern", "Second Test Co", "Assistant", "need_you", "need_you"]);
    expect(answer(`<h2>Employment History</h2>${text("p", "Position Title")}`)).toBe("Software Engineering Intern");
    expect(answer(text("profile.experience[0].title", "Title *"))).toBe("Software Engineering Intern");
  });
});

describe("boxes whose text mentions searching", () => {
  it.each(["What is your core research focus? *", "Tell us about what's prompting your search and what you're hoping your next role includes."])("asks you %j", (label) => {
    expect(answer(`<label for="t">${label}</label><textarea id="t"></textarea>`)).toBe("need_you");
  });

  it("reads the label behind a placeholder that only repeats it", () => {
    const field = (name: string): string => text(`profile.education[0].${name}`, `${name[0]!.toUpperCase()}${name.slice(1)}*`, `type="text" name="profile.education[0].${name}" placeholder="Search ${name}"`);
    expect(Object.values(answers(field("institution") + field("discipline") + field("degree")))).toEqual(["University of California, Berkeley", "Computer Science", "Bachelor of Science"]);
    expect(answer(text("s", "Location", `type="text" placeholder="Search location"`))).toBe("leave");
    expect(answer(text("s", "Institution holding your account"))).toBe("need_you");
  });

  it("reads 'degree subject' as the major", () => {
    expect(answer(text("s", "Please select your degree subject from the options provided below. You can type to search for a subject."))).toBe("Computer Science");
  });
});

describe("education written in other ways", () => {
  it("fills Waymo's education group from its container", () => {
    const date = (p: string): string =>
      `<label for="q_${p}_month">${p === "start" ? "Start" : "End"} date <small>(required)</small> <span>77cd5839</span></label><input type="number" id="q_${p}_month" name="q[][${p}_date][month]"><input type="number" id="question_7_0_4_2_0_${p}_year_--template--" name="form_submission[fields_attributes][4][job_questions][5a3e4e8][][${p}_date][year]">`;
    const box = `<h2>Submit your application</h2><div id="question_7_education_question_container"><div>${date("start")}${date("end")}${text("q_discipline", "Discipline (required) c82163b8")}</div></div>`;
    expect(Object.values(answers(box))).toEqual(["8", "2023", "5", "2027", "Computer Science"]);
  });

  it.each([["", "Start date"], [`<h2>Employment History</h2>`, "Start date"], ["", "When can you start?"]])("leaves a start date that is not about school: %s %s", (heading, label) => {
    expect(answer(`${heading}${text("s", label, 'type="text" name="start_date_month"')}`)).toBe("need_you");
  });

  it("reads the degree asked for after a yes-or-no question", () => {
    const question = "Are you actively enrolled in a University Program? If so, which degree program?*";
    expect(answer(choices("d", question, ["Bachelor's", "Master's", "PhD", "N/A - Graduated"]))).toBe("Bachelor's");
    expect(answer(choices("d", question, ["Yes", "No"]))).toBe("need_you");
  });

  it("fills a full legal name", () => {
    expect(answer(text("n", "Please provide your full legal name as it appears on your government ID (required)"))).toBe("Alex Rivera");
  });
});

describe("pronoun checkboxes", () => {
  const boxes = (options: readonly string[]): string =>
    `<fieldset><legend>Pronouns</legend>${options.map((o) => `<label><input type="checkbox" name="pronouns" value="${o}">${o}</label>`).join("")}</fieldset>`;
  it("ticks the saved pronouns only when an option is exactly them", () => {
    expect(answer(boxes(["He/him", "She/her", "They/them", "Use name only"]))).toBe("They/them");
    expect(answer(boxes(["He/him", "She/her", "Custom"]))).toBe("need_you");
    const mixed = structuredClone(vault);
    mixed.identity.pronouns = "she/they";
    expect(answer(boxes(["He/him", "She/her", "They/them"]), mixed)).toBe("need_you");
  });
});

describe("address boxes named after something else", () => {
  it("trusts the word the person sees over the field's name (Pinpoint)", () => {
    expect(answer(text("application[town]", "State"))).toBe("CA");
    expect(answer(text("application[town]", "", `type="text" placeholder="State"`))).toBe("CA");
    expect(answer(text("city", "City, State"))).toBe("Berkeley, CA");
    expect(answer(text("location_state", "Location (City, State)"))).toBe("Berkeley, CA");
  });

  it("types the street into a dropdown-style Address Line 1 (Paylocity)", () => {
    const box = `<label for="a">Address Line 1</label><input id="a" role="combobox" aria-autocomplete="list" autocomplete="off">`;
    expect(answers(box + text("b", "Address Line 2") + text("c", "City"))).toEqual({ a: "2400 Durant Ave", b: "Apt 5", c: "Berkeley" });
  });
});

describe("the phone's country code", () => {
  const phone = text("p", "Phone number", 'type="tel"');
  const OPTIONS = ["Afghanistan (+93)", "Canada (+1)", "United States (+1)", "United Kingdom (+44)"];
  it("picks the country the number belongs to", () => {
    expect(answer(choices("cc", "Country code", OPTIONS) + phone)).toBe("United States (+1)");
    expect(answer(`<label for="cc">Code</label><select id="cc" autocomplete="tel-country-code"><option value="">Select</option><option>Canada (+1)</option><option>United States (+1)</option></select>${phone}`)).toBe("United States (+1)");
    expect(answer(choices("cc", "Phone Country Code", ["+1", "+44"]) + phone)).toBe("+1");
    expect(answer(text("cc", "Country code") + phone)).toBe("+1");
    expect(answer(`<label for="cc">Country code</label><select id="cc"><option value="1">Afghanistan</option><option value="2">United States</option></select>${phone}`)).toBe("United States");
    const uk = structuredClone(vault);
    uk.identity.phones[0]!.value = "+44 20 7946 0958";
    expect(answer(choices("cc", "Country code", OPTIONS) + phone, uk)).toBe("United Kingdom (+44)");
    expect(answer(choices("cc", "Country code", ["United States", "United Kingdom"]) + phone, uk)).toBe("need_you");
  });

  it("leaves it when the number does not say, or no phone box is beside it", () => {
    expect(answer(text("cc", "Country code"))).toBe("need_you");
    const abroad = structuredClone(vault);
    abroad.identity.phones[0]!.value = "020 7946 0958";
    expect(answer(choices("cc", "Country code", OPTIONS) + phone, abroad)).toBe("need_you");
    const canadian = structuredClone(vault);
    canadian.identity.addresses = [];
    expect(answer(choices("cc", "Country code", OPTIONS) + phone, canadian)).toBe("need_you");
  });

  it("does not skip a lone phone box marked tel-local", () => {
    expect(answer(text("p", "Mobile", 'type="tel" autocomplete="tel-local"'))).not.toBe("leave");
  });
});

describe("a self-identification form titled 'Please check one of the boxes below'", () => {
  const radios = (question: string, name: string, options: readonly string[]): string =>
    `<fieldset><legend>${question}</legend>${options.map((o, i) => `<label><input type="radio" name="${name}" value="${i}">${o}</label>`).join("")}</fieldset>`;
  const VETERAN = ["I IDENTIFY AS ONE OR MORE OF THE CLASSIFICATIONS OF PROTECTED VETERAN", "I AM NOT A PROTECTED VETERAN", "I CHOOSE NOT TO SELF-IDENTIFY MY PROTECTED VETERAN STATUS"];
  it("is declined from its options", () => {
    expect(answer(radios("Please check one of the boxes below:", "eeoc.veteran_status", VETERAN))).toBe(VETERAN[2]);
  });

  it("is left when no option declines or the options are about something else", () => {
    expect(answer(radios("Please check one of the boxes below:", "q1", VETERAN.slice(0, 2)))).toBe("need_you");
    expect(answer(radios("Please select one of the following", "q1", ["Remote", "Hybrid", "Prefer not to say"]))).toBe("need_you");
    expect(answer(radios("Which program?", "q1", ["For veterans", "For everyone", "Decline"]))).toBe("need_you");
  });
});

describe("resume uploads", () => {
  it.each(["Resumé (optional: pdf, text or Word files only)", "Bitte Lebenslauf hochladen *", "Curriculum Vitae *", "Currículo", "Hoja de vida"])("recognises %j", (label) => {
    expect(answer(text("f", label, 'type="file" name="file"'))).toBe("Alex_Rivera.pdf");
  });

  it.each(["Anschreiben (kein Lebenslauf)", "Curriculum plan for the course", "Cover letter"])("leaves %j", (label) => {
    expect(answer(text("f", label, 'type="file" name="file"'))).toBe("leave");
  });
});
