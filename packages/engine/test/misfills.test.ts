// Regression tests for 5f31e95, which shipped without any: questions that only mention a country,
// consent questions read as OPT visa questions, and bare "Name" labels.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { actuatePlan, actuateSingleField, compileFillPlan, extractFormGraph, vaultFromLegacyPerson, type FillPlan, type ResumeBlob } from "../src/index";

const vault = vaultFromLegacyPerson({
  name: { given: "Alex", family: "Rivera" },
  emails: ["alex.rivera@example.com"],
  phones: ["+1 (510) 555-0134"],
  addresses: [{ street: "2400 Durant Ave", city: "Berkeley", state: "CA", postalCode: "94704", country: "United States" }],
  links: [{ type: "linkedin", url: "https://linkedin.com/in/alexrivera" }, { type: "website", url: "https://alex.example.com" }],
  custom: [
    { label: "Work authorization", value: "Yes" },
    { label: "Sponsorship", value: "No" },
    { label: "Current company", value: "Prefill Test Co" },
  ],
});

const text = (id: string, label: string): string => `<label for="${id}">${label}</label><input id="${id}" type="text">`;
const yesNo = (name: string, question: string): string =>
  `<fieldset><legend>${question}</legend><label><input type="radio" name="${name}" value="yes"> Yes</label><label><input type="radio" name="${name}" value="no"> No</label></fieldset>`;
const list = (id: string, question: string): string =>
  `<label for="${id}">${question}</label><select id="${id}"><option value="">Select...</option><option>Yes</option><option>No</option></select>`;
const value = (id: string): string => (document.getElementById(id) as HTMLInputElement | HTMLSelectElement).value;
const picked = (name: string): string => document.querySelector<HTMLInputElement>(`input[name="${name}"]:checked`)?.value ?? "";

async function fill(html: string): Promise<void> {
  document.body.innerHTML = `<form>${html}</form>`;
  const plan = compileFillPlan(extractFormGraph(document), vault, "example.com");
  await actuatePlan(plan, { vault });
}

const SPONSOR_LONG =
  "Will you now or will you in the future require employment visa sponsorship to work in the country in which the job you're applying for is located?";

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 32));
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("questions that only mention a country", () => {
  it.each([
    "Country of origin",
    "Company country",
    "Country where your company is headquartered",
    "Which country is your business registered in?",
    "Organization country",
  ])("is not the home country: %s", async (label) => {
    await fill(text("a", label));
    expect(value("a")).toBe("");
  });

  it("leaves an essay question that mentions a country", async () => {
    await fill(text("q_77", "Tell us about a time you worked with a team in another country"));
    expect(value("q_77")).toBe("");
  });

  it("does not put a country in a sponsorship question", async () => {
    await fill(text("question_1", "Will you now or in the future require visa sponsorship to work in the country where this job is located?"));
    expect(["", "No"]).toContain(value("question_1"));
  });

  it("answers the long sponsorship list from the sponsorship answer", async () => {
    await fill(list("question_1", SPONSOR_LONG));
    expect(value("question_1")).toBe("No");
  });

  it("answers the long sponsorship radios from the sponsorship answer", async () => {
    await fill(yesNo("q1", SPONSOR_LONG));
    expect(picked("q1")).toBe("no");
  });
});

describe("questions that only mention a school", () => {
  const student = vaultFromLegacyPerson({
    name: { given: "Alex", family: "Rivera" },
    emails: [],
    phones: [],
    addresses: [],
    links: [],
    custom: [
      { label: "School", value: "UC Berkeley" },
      { label: "Degree", value: "Bachelor of Science" },
      { label: "Major", value: "EECS" },
      { label: "Graduation date", value: "May 2028" },
    ],
  });
  const fillStudent = async (html: string): Promise<void> => {
    document.body.innerHTML = `<form>${html}</form>`;
    await actuatePlan(compileFillPlan(extractFormGraph(document), student, "example.com"), { vault: student });
  };

  it.each([
    "Year in school",
    "Current year in college",
    "School year",
    "High school name",
    "School district",
    "School board member",
    "Graduate school name",
    "Law school",
    "High school graduation year",
    "Did you graduate from college?",
    "School-related activities",
    "Will you attend?",
    "Why do you want to attend?",
    "How many people will attend?",
    "Are you currently in college?",
    "What did you like most about school?",
  ])("leaves %j empty", async (label) => {
    await fillStudent(text("a", label) + `<label for="b">${label}</label><textarea id="b"></textarea>`);
    expect([value("a"), value("b")]).toEqual(["", ""]);
  });

  it.each([
    ["College major", "EECS"],
    ["School graduation year", "2028"],
    ["What year will you graduate from college?", "2028"],
  ])("%s gets %j", async (label, want) => {
    await fillStudent(text("a", label));
    expect(value("a")).toBe(want);
  });

  it.each([
    "School",
    "School name *",
    "University (or college) name *",
    "College/University Attended",
    "Current school or university",
    "Undergraduate university",
    "School/Company",
    "Name of your school",
    "What is the name of your university?",
    "Which school do you attend?",
    "What college or university are you currently attending?",
    "What school did you graduate from?",
    "If you are a student, what school do you go to?",
    "Where do you go to school?",
  ])("still fills the school: %s", async (label) => {
    await fillStudent(text("a", label));
    expect(value("a")).toBe("UC Berkeley");
  });

  it("still fills a school box that has only a name or a placeholder", async () => {
    await fillStudent(`<input id="a" name="school_name"><input id="b" name="education[0][school]"><input id="c" placeholder="University">`);
    expect([value("a"), value("b"), value("c")]).toEqual(["UC Berkeley", "UC Berkeley", "UC Berkeley"]);
  });
});

describe("opt-in and opt-out questions", () => {
  it("leaves opt-in radios alone", async () => {
    await fill(yesNo("q2", "Would you like to opt in to SMS updates about your application?"));
    expect(picked("q2")).toBe("");
  });

  it("leaves an opt-in list alone", async () => {
    await fill(list("q3", "Opt in to our talent community newsletter?"));
    expect(value("q3")).toBe("");
  });

  it("leaves opt-out radios alone", async () => {
    await fill(yesNo("q4", "Do you want to opt out of marketing emails?"));
    expect(picked("q4")).toBe("");
  });
});

describe("bare Name labels", () => {
  it.each(["Name *", "Name (required)", "Name:"])("fills the full name into %s", async (label) => {
    await fill(text("a", label));
    expect(value("a")).toBe("Alex Rivera");
  });

  it("gives Name beside Surname the given name", async () => {
    await fill(text("a", "Name") + text("b", "Surname"));
    expect([value("a"), value("b")]).toEqual(["Alex", "Rivera"]);
  });

  it("gives Name * beside Surname * the given name", async () => {
    await fill(text("a", "Name *") + text("b", "Surname *"));
    expect([value("a"), value("b")]).toEqual(["Alex", "Rivera"]);
  });
});

describe("names of something else", () => {
  it.each([
    "Certification name",
    "Award name",
    "Program name",
    "Position name",
    "Employee name",
    "Current manager name",
    "Current manager's full name",
    "Club name",
    "Event name",
    "Previous employer name",
    "Last employer name",
    "First employer name",
    "Family member name",
    "Landlord contact name",
  ])("leaves %s empty, even when the box itself is called name", async (label) => {
    await fill(`${text("a", label)}<label for="b">${label}</label><input id="b" name="name" type="text">`);
    expect([value("a"), value("b")]).toEqual(["", ""]);
  });

  it.each([
    ["Your name", "Alex Rivera"],
    ["What is your name?", "Alex Rivera"],
    ["Please enter name", "Alex Rivera"],
    ["1. Name *", "Alex Rivera"],
    ["Legal name", "Alex Rivera"],
    ["Contact name", "Alex Rivera"],
    ["Primary contact person", "Alex Rivera"],
    ["Candidate name", "Alex Rivera"],
    ["Last (family) name", "Rivera"],
    ["Legal last name", "Rivera"],
    ["First/Given name", "Alex"],
    ["First and middle name", "Alex"],
    ["Most recent employer name", "Prefill Test Co"],
  ])("%s still gets %j", async (label, want) => {
    await fill(text("a", label));
    expect(value("a")).toBe(want);
  });

  it("still fills unlabeled boxes from their own names", async () => {
    await fill(`<input id="a" name="applicant_name">`);
    expect(value("a")).toBe("Alex Rivera");
    await fill(`<input id="a" name="candidate_first_name"><input id="b" name="candidateLastName">`);
    expect([value("a"), value("b")]).toEqual(["Alex", "Rivera"]);
  });
});

describe("what those fixes must not change", () => {
  it.each([
    ["Country", "United States"],
    ["Country of residence", "United States"],
    ["Full name", "Alex Rivera"],
    ["Name", "Alex Rivera"],
    ["Company name", "Prefill Test Co"],
    ["Name on card *", ""],
    ["Emergency contact name *", ""],
    ["Name of your school *", ""],
  ])("%s still gets %j", async (label, want) => {
    await fill(text("a", label));
    expect(value("a")).toBe(want);
  });

  it("First name and Last name still split", async () => {
    await fill(text("a", "First name") + text("b", "Last name"));
    expect([value("a"), value("b")]).toEqual(["Alex", "Rivera"]);
  });

  it.todo("Full name beside Surname keeps the full name");

  it("a real sponsorship question is still answered", async () => {
    await fill(yesNo("q5", "Do you require visa sponsorship (H-1B, OPT)?"));
    expect(picked("q5")).toBe("no");
  });
});

describe("fields for someone else", () => {
  it("leaves reference and emergency contact sections under their own headings", async () => {
    await fill(`${text("me", "Full name")}<h3>Professional reference</h3>${text("rn", "Full name")}${text("re", "Email")}<h3>Emergency contact</h3>${text("en", "Name")}${text("ep", "Phone")}`);
    expect(value("me")).toBe("Alex Rivera");
    for (const id of ["rn", "re", "en", "ep"]) expect(value(id)).toBe("");
  });

  it("still fills under a job-title heading", async () => {
    await fill(`<h2>Shift Supervisor</h2>${text("n", "Full name")}`);
    expect(value("n")).toBe("Alex Rivera");
  });

  it.each(["Friend's email", "Plus one name", "Attendee 2 email", "Recruiter name", "Professor's email", "Mentor email"])(
    "leaves %s",
    async (label) => {
      await fill(text("x", label));
      expect(value("x")).toBe("");
    },
  );

  it("never writes an override into a protected field", async () => {
    document.body.innerHTML = `<form><label for="pw">Password</label><input id="pw" type="password"></form>`;
    const plan = compileFillPlan(extractFormGraph(document), vault, "example.com");
    const id = plan.slots[0]?.node.id;
    if (id) await actuatePlan(plan, { vault, overrides: new Map([[id, "hello"]]) });
    expect(value("pw")).toBe("");
  });
});

describe("prose that mentions address words", () => {
  it.each([
    "Please state why you are interested in this role",
    "State your salary expectations",
    "Which region would you prefer to work in?",
    "Describe a project where authenticity mattered",
  ])("leaves %s", async (label) => {
    await fill(text("p", label));
    expect(value("p")).toBe("");
  });

  it("still fills State and City", async () => {
    await fill(`${text("c", "City")}${text("s", "State")}`);
    expect(value("c")).toBe("Berkeley");
    expect(value("s")).toBe("CA");
  });
});

describe("labels where a contact word means something else", () => {
  it.each([
    "Describe your experience with mobile development",
    "Experience with mobile development",
    "How many years of mobile experience do you have?",
    "Have you shipped a mobile app?",
    "Are you available for a phone interview?",
    "Employer phone number",
    "Write a cold email you would send to a prospective customer",
    "Email marketing experience",
    "Which email platform have you used?",
    "Real estate license number",
    "Estate planning experience",
    "State license number",
    "Wallet address",
    "ETH address",
    "Company address",
    "School address",
    "Previous address",
    "Previous address (street, city, state and ZIP code)",
    "Address of the property",
    "What challenges did you address?",
    "Addressing customer needs",
    "School city",
    "How did you hear about our website?",
    "Where did you find this job (LinkedIn, Indeed, our website)?",
    "Describe a website you built",
  ])("leaves a box and a text area empty: %s", async (label) => {
    await fill(`${text("a", label)}<label for="b">${label}</label><textarea id="b"></textarea>`);
    expect([value("a"), value("b")]).toEqual(["", ""]);
  });

  it("gives a company address nothing beside separate city and ZIP boxes", async () => {
    await fill(text("a", "Company address") + text("c", "City") + text("z", "ZIP"));
    expect([value("a"), value("c"), value("z")]).toEqual(["", "Berkeley", "94704"]);
  });

  it.each([
    ["Mobile", "+1 (510) 555-0134"],
    ["Your mobile *", "+1 (510) 555-0134"],
    ["What is your cell?", "+1 (510) 555-0134"],
    ["Mobile (for text updates)", "+1 (510) 555-0134"],
    ["Cell phone number", "+1 (510) 555-0134"],
    ["Best phone to reach you", "+1 (510) 555-0134"],
    ["Phone Enter your number", "+1 (510) 555-0134"],
    ["Email Address *", "alex.rivera@example.com"],
    ["What email should we use to contact you?", "alex.rivera@example.com"],
    ["State of residence", "CA"],
    ["Home state", "CA"],
    ["What is your home address?", "2400 Durant Ave, Berkeley, CA, 94704"],
    ["Applicant's current address", "2400 Durant Ave, Berkeley, CA, 94704"],
    ["Address of residence", "2400 Durant Ave, Berkeley, CA, 94704"],
    ["Shipping address", "2400 Durant Ave, Berkeley, CA, 94704"],
    ["What is your LinkedIn URL?", "linkedin.com/in/alexrivera"],
  ])("%s still gets %j", async (label, want) => {
    await fill(text("a", label));
    expect(value("a")).toBe(want);
  });
});

describe("Workday legal name and role-named emails", () => {
  const wd = (id: string, label: string): string =>
    `<div><label for="name--legalName--${id}">${label}<abbr title="required">*</abbr></label><input type="text" id="name--legalName--${id}" name="${id}"></div>`;

  it("reads legalName ids as their own part, not the last name", async () => {
    await fill(`<h3>Legal Name</h3>${wd("firstName", "First Name")}${wd("middleName", "Middle Name")}${wd("lastName", "Last Name")}`);
    expect(value("name--legalName--firstName")).toBe("Alex");
    expect(value("name--legalName--middleName")).toBe("");
    expect(value("name--legalName--lastName")).toBe("Rivera");
  });

  it("puts the school address in School Email and the personal one in Personal Email", async () => {
    const roles = vaultFromLegacyPerson({ name: { given: "Alex", family: "Rivera" }, emails: ["alex.rivera@example.com", "arivera@berkeley.edu"], phones: [], addresses: [], links: [], custom: [] });
    roles.identity.emails[0]!.role = "personal";
    roles.identity.emails[1]!.role = "school";
    document.body.innerHTML = `<form>${text("pe", "Personal Email")}${text("se", "School Email")}</form>`;
    await actuatePlan(compileFillPlan(extractFormGraph(document), roles, "example.com"), { vault: roles });
    expect(value("pe")).toBe("alex.rivera@example.com");
    expect(value("se")).toBe("arivera@berkeley.edu");
  });
});

describe("a box that asks for several links", () => {
  it("fills GitHub, LinkedIn and website on one line", async () => {
    const withLinks = vaultFromLegacyPerson({
      name: { given: "Alex", family: "Rivera" },
      emails: [],
      phones: [],
      addresses: [],
      links: [
        { type: "linkedin", url: "https://www.linkedin.com/in/alex-rivera" },
        { type: "github", url: "https://github.com/arivera" },
        { type: "website", url: "https://alexrivera.dev/" },
      ],
      custom: [],
    });
    document.body.innerHTML = `<form><label for="l">GitHub, portfolio, publications, personal pages , etc...</label><input id="l" type="text" placeholder="https://example.com..."></form>`;
    await actuatePlan(compileFillPlan(extractFormGraph(document), withLinks, "example.com"), { vault: withLinks });
    expect(value("l")).toBe("github.com/arivera - www.linkedin.com/in/alex-rivera - alexrivera.dev");
  });
});

describe("several resumes with different graduation dates", () => {
  it("fills the graduation year of the resume this site gets", async () => {
    const twoResumes = vaultFromLegacyPerson({ name: { given: "Alex", family: "Rivera" }, emails: [], phones: [], addresses: [], links: [], custom: [] });
    twoResumes.education = [{ id: "ed", school: "UC Berkeley", degreeLevel: "bachelors", degreeName: "BS", major: "EECS", endDate: { year: 2028, month: 5 } }];
    const meta = { mimeType: "application/pdf", sizeBytes: 1, sha256: "x" };
    twoResumes.resumes = [
      { ...meta, id: "r28", label: "2028", fileName: "Alex_2028.pdf", isDefault: true, graduation: { year: 2028 } },
      { ...meta, id: "r30", label: "2030", fileName: "Alex_2030.pdf", isDefault: false, graduation: { year: 2030 } },
    ];
    const form = `<form>${text("g", "Graduation year")}</form>`;

    document.body.innerHTML = form;
    await actuatePlan(compileFillPlan(extractFormGraph(document), twoResumes, "example.com"), { vault: twoResumes });
    expect(value("g")).toBe("2028");

    twoResumes.memory.sitePins = [{ host: "example.com", slotCategory: "resume", itemId: "r30", updatedAt: "" }];
    document.body.innerHTML = form;
    await actuatePlan(compileFillPlan(extractFormGraph(document), twoResumes, "example.com"), { vault: twoResumes });
    expect(value("g")).toBe("2030");
  });
});

describe("a name box that spells out both parts", () => {
  it.each(["Name (First and Last) *", "Name (Last, First)", "Name - first & last"])("fills the full name: %s", async (label) => {
    await fill(text("n", label));
    expect(value("n")).toBe("Alex Rivera");
  });
});

describe("platform detection and student names", () => {
  it("does not call a contact form with #first_name Greenhouse", async () => {
    const { detectAtsPlatform } = await import("../src/adapters/atsFrames");
    document.body.innerHTML = `<form>${text("first_name", "First Name")}${text("last_name", "Last Name")}</form>`;
    expect(detectAtsPlatform("www.mongodb.com", document)).not.toBe("greenhouse");
    document.body.innerHTML = `<form>${text("first_name", "First Name")}${text("question_123", "Why us?")}</form>`;
    expect(detectAtsPlatform("careers.example.com", document)).toBe("greenhouse");
  });

  it.each(["Name of Student *", "Student name", "Applicant's full name"])("fills the full name: %s", async (label) => {
    await fill(text("n", label));
    expect(value("n")).toBe("Alex Rivera");
  });
});

describe("negated email roles", () => {
  const roles = vaultFromLegacyPerson({ name: { given: "Alex", family: "Rivera" }, emails: ["alex.rivera@example.com", "arivera@berkeley.edu"], phones: [], addresses: [], links: [], custom: [] });
  roles.identity.emails[0]!.role = "personal";
  roles.identity.emails[1]!.role = "school";

  it.each([
    "Personal E-mail — Please use a personal (non-school) email address.",
    "Email (do not use your school email)",
    "Email address, not a work or school one",
  ])("gets the personal email: %s", async (label) => {
    document.body.innerHTML = `<form>${text("e", label)}</form>`;
    await actuatePlan(compileFillPlan(extractFormGraph(document), roles, "example.com"), { vault: roles });
    expect(value("e")).toBe("alex.rivera@example.com");
  });
});

describe("repeated link fields", () => {
  const siteOnly = vaultFromLegacyPerson({
    name: { given: "Alex", family: "Rivera" },
    emails: [],
    phones: [],
    addresses: [],
    links: [{ type: "website", url: "https://alexrivera.dev/" }],
    custom: [],
  });
  const work = (n: number, label: string): string =>
    `${text(`link${String(n)}`, label)}<label for="what${String(n)}">What is it, and which part was yours?</label><textarea id="what${String(n)}"></textarea>`;

  it.each(["Link", "Link {n}", "URL"])("puts one link into one of three '%s' fields, not all three", async (label) => {
    document.body.innerHTML = `<form><h3>Exceptional work</h3>${[1, 2, 3].map((n) => work(n, label.replace("{n}", String(n)))).join("")}</form>`;
    await actuatePlan(compileFillPlan(extractFormGraph(document), siteOnly, "example.com"), { vault: siteOnly });
    const filled = [1, 2, 3].map((n) => value(`link${String(n)}`)).filter((v) => v !== "");
    expect(filled.length).toBeLessThanOrEqual(1);
  });

  it("still fills website and portfolio boxes that ask for different things", async () => {
    document.body.innerHTML = `<form>${text("w", "Personal website")}${text("g", "GitHub URL")}</form>`;
    const both = { ...siteOnly, links: [...siteOnly.links, ...vaultFromLegacyPerson({ name: { given: "A", family: "R" }, emails: [], phones: [], addresses: [], links: [{ type: "github", url: "https://github.com/arivera" }], custom: [] }).links] };
    await actuatePlan(compileFillPlan(extractFormGraph(document), both, "example.com"), { vault: both });
    expect(value("w")).toContain("alexrivera.dev");
    expect(value("g")).toContain("github.com/arivera");
  });
});

describe("answers picked after the plan was made", () => {
  const SPONSOR = "Will you now or in the future require visa sponsorship?";
  const withResume = structuredClone(vault);
  withResume.resumes = [{ id: "r1", label: "Default", fileName: "general.pdf", mimeType: "application/pdf", sizeBytes: 1, sha256: "x", isDefault: true }];
  const attach = (id: string, fileName: string): void => {
    const dt = new DataTransfer();
    dt.items.add(new File(["x"], fileName, { type: "application/pdf" }));
    (document.getElementById(id) as HTMLInputElement).files = dt.files;
  };
  const attached = (id: string): string[] => [...((document.getElementById(id) as HTMLInputElement).files ?? [])].map((f) => f.name);
  const planFor = (html: string): FillPlan => {
    document.body.innerHTML = `<form>${html}</form>`;
    const plan = compileFillPlan(extractFormGraph(document), withResume, "example.com");
    expect(plan.slots[0]?.action).toBe("fill");
    return plan;
  };

  it("keeps a dropdown answer", async () => {
    const plan = planFor(list("s", SPONSOR));
    (document.getElementById("s") as HTMLSelectElement).value = "Yes";
    await actuatePlan(plan, { vault: withResume });
    expect(value("s")).toBe("Yes");
  });

  it("keeps a pressed Yes/No button", async () => {
    const plan = planFor(
      `<div><label for="b">${SPONSOR}</label><div><input type="checkbox" id="b"><button type="button" aria-pressed="false">Yes</button><button type="button" aria-pressed="false">No</button></div></div>`,
    );
    const [yes, no] = [...document.querySelectorAll("button")];
    yes!.setAttribute("aria-pressed", "true");
    await actuatePlan(plan, { vault: withResume });
    expect([yes!.getAttribute("aria-pressed"), no!.getAttribute("aria-pressed")]).toEqual(["true", "false"]);
  });

  it("keeps a chosen Google Forms option", async () => {
    const plan = planFor(
      `<div role="listitem"><div role="heading">${SPONSOR}</div><div role="listbox" aria-expanded="false"><div role="option" data-value="Yes" aria-selected="false">Yes</div><div role="option" data-value="No" aria-selected="false">No</div></div></div>`,
    );
    const options = [...document.querySelectorAll<HTMLElement>("[role=option]")];
    for (const o of options) o.addEventListener("click", () => options.forEach((x) => x.setAttribute("aria-selected", String(x === o))));
    options[0]!.click();
    await actuatePlan(plan, { vault: withResume });
    expect(options.map((o) => o.getAttribute("aria-selected"))).toEqual(["true", "false"]);
  });

  it("keeps a search dropdown answer", async () => {
    const plan = planFor(`<label for="c">${SPONSOR}</label><input id="c" role="combobox" aria-controls="c-list"><ul id="c-list" role="listbox"><li role="option">Yes</li><li role="option">No</li></ul>`);
    const input = document.getElementById("c") as HTMLInputElement;
    for (const li of document.querySelectorAll("li")) li.addEventListener("click", () => (input.value = li.textContent));
    input.value = "Yes";
    await actuatePlan(plan, { vault: withResume });
    expect(input.value).toBe("Yes");
  });

  it("keeps an attached resume, even one attached while the saved PDF is loading", async () => {
    const loadResume = async (): Promise<ResumeBlob> => ({ fileName: "general.pdf", mimeType: "application/pdf", bytes: new Uint8Array([1]) });
    let plan = planFor(`<label for="f">Resume</label><input id="f" type="file">`);
    attach("f", "tailored.pdf");
    await actuatePlan(plan, { vault: withResume, loadResume });
    expect(attached("f")).toEqual(["tailored.pdf"]);

    plan = planFor(`<label for="f">Resume</label><input id="f" type="file">`);
    await actuatePlan(plan, {
      vault: withResume,
      loadResume: async () => {
        attach("f", "tailored.pdf");
        return loadResume();
      },
    });
    expect(attached("f")).toEqual(["tailored.pdf"]);

    plan = planFor(`<label for="f">Resume</label><input id="f" type="file">`);
    await actuatePlan(plan, { vault: withResume, loadResume });
    expect(attached("f")).toEqual(["general.pdf"]);
  });
});

describe("undoing one filled field", () => {
  it("clears only that field, and undo all skips it", async () => {
    document.body.innerHTML = `<form>${text("f", "First name")}${text("l", "Last name")}${text("e", "Email")}</form>`;
    const res = await actuatePlan(compileFillPlan(extractFormGraph(document), vault, "example.com"), { vault });
    expect(res.fields.map((f) => (f.element as HTMLInputElement).id)).toEqual(["f", "l", "e"]);
    const last = res.fields.find((f) => (f.element as HTMLInputElement).id === "l")!;
    last.undo();
    expect([value("f"), value("l"), value("e")]).toEqual(["Alex", "", "alex.rivera@example.com"]);
    expect(last.isStillFilled()).toBe(false);
    (document.getElementById("l") as HTMLInputElement).value = "Typed";
    res.undo();
    expect([value("f"), value("l"), value("e")]).toEqual(["", "Typed", ""]);
  });
});

// Each of these once got a value that answers a different question.
describe("fields that only share a word with a saved answer", () => {
  const person = vaultFromLegacyPerson({
    name: { given: "Alex", family: "Rivera" },
    emails: ["alex.rivera@example.com", "alex.school@example.edu"],
    phones: ["+1 (510) 555-0134"],
    addresses: [{ street: "2400 Durant Ave", street2: "Apt 5", city: "Berkeley", state: "CA", postalCode: "94704", country: "United States" }],
    links: [{ type: "github", url: "https://github.com/alex-rivera-example" }, { type: "website", url: "https://alexrivera.example.com" }],
    custom: [
      { label: "School", value: "University of California, Berkeley" },
      { label: "Degree", value: "Bachelor of Science" },
      { label: "Major", value: "Computer Science" },
      { label: "Graduation date", value: "May 2027" },
    ],
  });
  person.identity.emails[0]!.role = "personal";
  person.identity.emails[1]!.role = "school";
  person.resumes = [{ id: "r1", label: "General", fileName: "Alex_Rivera.pdf", mimeType: "application/pdf", sizeBytes: 1, sha256: "0", isDefault: true }];

  const area = (id: string, label: string): string => `<label for="${id}">${label}</label><textarea id="${id}"></textarea>`;
  async function fillFor(html: string) {
    document.body.innerHTML = `<form>${html}</form>`;
    const plan = compileFillPlan(extractFormGraph(document), person, "example.com");
    await actuatePlan(plan, { vault: person });
    return (id: string) => plan.slots.find((s) => s.node.rawId === id)!;
  }

  it.each([
    "Phonetic pronunciation of your name",
    "Relationship to Contact Person",
    "Posted within the last",
    "Exercise Submission (Shared URL)",
    "What year of school will you be entering in Summer 2027?",
    "What year of college will you be entering, and what degree and major are you currently pursuing?",
    "Were you eligible for free school meals?",
    "School Minor:",
    "Other College(s) info",
    "High School Name *",
    "If High School not in list - fill in here.",
    "Please select your bachelor's degree results/expected results",
    "GPA (Graduate)",
    "Start Date at Current School",
    "Do you have a Ph.D. or are you currently enrolled in a Ph.D. program?",
  ])("leaves %s", async (label) => {
    await fillFor(text("a1", label));
    expect(value("a1")).toBe("");
  });

  it.each([
    ["Do you have a Bachelor's Degree or equivalent education?", ""],
    ["What is your Bachelor's Degree in?", "Computer Science"],
    ["School Major:", "Computer Science"],
    ["College or university", "University of California, Berkeley"],
    ["Which university are you currently attending?", "University of California, Berkeley"],
    ["What school do you currently attend? (Include your expected degree)", "University of California, Berkeley"],
    ["School and major", "University of California, Berkeley"],
    ["High school or college attended", "University of California, Berkeley"],
    ["What degree are you pursuing?", "Bachelor of Science"],
  ])("%s gets %j", async (label, want) => {
    await fillFor(area("a1", label));
    expect(value("a1")).toBe(want);
  });

  it("puts the high school in a high school box when one is saved", async () => {
    const both = structuredClone(person);
    both.education.push({ id: "hs", school: "Dougherty Valley High School", degreeLevel: "high_school", degreeName: "Diploma", major: "" });
    document.body.innerHTML = `<form>${text("a1", "High School Name")}${text("a2", "College")}${text("a3", "What year did you graduate high school?")}</form>`;
    await actuatePlan(compileFillPlan(extractFormGraph(document), both, "example.com"), { vault: both });
    expect([value("a1"), value("a2"), value("a3")]).toEqual(["Dougherty Valley High School", "University of California, Berkeley", ""]);
  });

  it("does not put the school in a sponsorship explanation that mentions it", async () => {
    await fillFor(text("a1", "Will you now or in the future require sponsorship to work in the US? If yes, please explain in more detail. (Note: please consult with your university's Office of International Students.)*"));
    expect(value("a1")).toBe("");
  });

  it("lets the label decide when Paperform puts 'url' in every link question's id", async () => {
    await fillFor(`<label id="field-label-url-3bjjf">Budget</label><input type="text" name="Budget" id="field-url-3bjjf" aria-labelledby="field-label-url-3bjjf">`);
    expect(value("field-url-3bjjf")).toBe("");
  });

  it("puts only the user name in a GitHub username box", async () => {
    await fillFor(text("a1", "What is your GitHub username?") + text("a2", "GitHub username or URL"));
    expect([value("a1"), value("a2")]).toEqual(["alex-rivera-example", "github.com/alex-rivera-example"]);
  });

  it("does not give a student the school email the label rules out, and repeats the choice when confirming", async () => {
    await fillFor(text("a1", "Student Email (Do not use a school email) *") + text("a2", "Please confirm your email address as entered above *") + text("a3", "Student email") + text("a4", "Confirm student email"));
    expect(["a1", "a2", "a3", "a4"].map(value)).toEqual(["alex.rivera@example.com", "alex.rivera@example.com", "alex.school@example.edu", "alex.school@example.edu"]);
  });

  it("keeps the resume out of a cover letter upload that mentions it", async () => {
    const file = (id: string, label: string): string => `<label for="${id}">${label}</label><input id="${id}" type="file">`;
    const slot = await fillFor(
      file("a1", "CV / Resume *") + file("a2", "Cover Letter (optional) Cover letters are optional. Use it to highlight experiences from your resume.") + file("a3", "Cover letter / CV (one PDF)"),
    );
    expect([slot("a1").action, slot("a2").action, slot("a3").action]).toEqual(["fill", "leave", "fill"]);
  });

  it("goes by the visible label when HubSpot reuses a state, country or name property", async () => {
    await fillFor(
      `<label for="a1">Professional body</label><input id="a1" name="state" autocomplete="address-level1">` +
      `<label for="a2">Membership number</label><input id="a2" name="country" autocomplete="country-name">` +
      `<label for="a3">Outcome/ Judgement</label><input id="a3" name="applicant_s_household_member_s_name">` +
      `<label for="a4">State</label><input id="a4" name="state" autocomplete="address-level1">`,
    );
    expect(["a1", "a2", "a3", "a4"].map(value)).toEqual(["", "", "", "CA"]);
  });

  it("asks the person about a question whose words only contain a search word", async () => {
    const slot = await fillFor(
      `<fieldset><legend>Wärst du bereit deine Kundenbesuche mit dem E-Lastenrad zu erledigen?</legend><label><input id="a1" type="radio" name="b" value="y">Yes</label><label><input type="radio" name="b" value="n">No</label></fieldset>` +
      text("a2", "What is your core research focus? *") + text("a3", "Search jobs") + text("a4", "Suche"),
    );
    expect(["a1", "a2", "a3", "a4"].map((id) => slot(id).action)).toEqual(["need_you", "need_you", "leave", "leave"]);
  });

  it("leaves the filters of a job search page", async () => {
    await fillFor(text("a1", "Keyword") + text("a2", "Location"));
    expect(value("a2")).toBe("");
    await fillFor(text("a1", "Keyword") + text("a2", "Location") + text("a3", "Email"));
    expect(value("a2")).toBe("Berkeley");
    await fillFor(text("a1", "Requisition ID") + text("a2", "Location"));
    expect(value("a2")).toBe("");
  });

  it.each(["How did you hear about this requisition?", "Requisition number"])("fills an address step that also asks %j", async (label) => {
    await fillFor(text("a1", label) + text("a2", "Street Address") + text("a3", "City") + text("a4", "Zip"));
    expect(["a2", "a3", "a4"].map(value)).toEqual(["2400 Durant Ave", "Berkeley", "94704"]);
  });

  it.each([
    ["Last", "First"],
    ["Name - Last", "Name - First"],
  ])("still splits a name into %s and %s", async (last, first) => {
    await fillFor(text("a1", first) + text("a2", last));
    expect([value("a1"), value("a2")]).toEqual(["Alex", "Rivera"]);
  });
});

describe("names in other languages", () => {
  it.each(["Nombre y Apellido *", "Vorname, Name *", "Vor- und Nachname", "Nom et prénom", "Nome e cognome", "Nome e sobrenome"])(
    "%s gets the full name",
    async (label) => {
      await fill(text("a", label));
      expect(value("a")).toBe("Alex Rivera");
    },
  );

  it.each(["Cognome", "Sobrenome"])("gives a name box beside %s the given name", async (family) => {
    await fill(`<input id="a" name="your-name">${text("b", family)}`);
    expect([value("a"), value("b")]).toEqual(["Alex", "Rivera"]);
  });

  it("puts one surname in the first of two surname boxes, whatever the autocomplete says", async () => {
    await fill(
      `<label for="g">Nombre</label><input id="g" autocomplete="given-name"><label for="p">Primer apellido</label><input id="p" autocomplete="additional-name">` +
      `<label for="s">Segundo apellido</label><input id="s" autocomplete="family-name">`,
    );
    expect([value("g"), value("p"), value("s")]).toEqual(["Alex", "Rivera", ""]);
  });
});

describe("undo on pages that keep answers in their own state", () => {
  const radios = (): HTMLInputElement[] => [...document.querySelectorAll<HTMLInputElement>("[name=w]")];
  const run = async (html: string, wire: () => void) => {
    document.body.innerHTML = `<form>${html}</form>`;
    wire();
    return actuatePlan(compileFillPlan(extractFormGraph(document), vault, "example.com"), { vault });
  };
  const question = yesNo("w", "Are you legally authorized to work in the United States?");

  it("clears a radio the page clears on a second click (Ashby)", async () => {
    let state = "";
    const res = await run(question, () => {
      for (const r of radios()) {
        r.addEventListener("click", () => {
          state = state === r.value ? "" : r.value;
          setTimeout(() => { for (const x of radios()) x.checked = x.value === state; });
        });
        // A native radio stays on when clicked again; React's controlled one ends up off.
        r.click = () => {
          r.checked = state !== r.value;
          r.dispatchEvent(new MouseEvent("click"));
        };
      }
    });
    expect(state).toBe("yes");
    expect(await res.undo()).toEqual([]);
    expect([state, picked("w")]).toEqual(["", ""]);
  });

  it("reports a radio the page puts back (Workable)", async () => {
    let state = "";
    const res = await run(`${question}${text("f", "First name")}`, () => {
      for (const r of radios()) r.addEventListener("click", () => { state = r.value; });
      document.getElementById("f")!.addEventListener("input", () => { for (const r of radios()) r.checked = r.value === state; });
    });
    const left = await res.undo();
    expect(picked("w")).toBe("yes");
    expect(left.map((f) => (f.element as HTMLInputElement).name)).toEqual(["w"]);
    expect(left[0]!.isStillFilled()).toBe(true);
  });
});

describe("text boxes that refuse a scripted value", () => {
  const name = (): HTMLInputElement => document.getElementById("f") as HTMLInputElement;

  const keepOnlyFocused = (): void => {
    let focused = false;
    let kept = "";
    name().addEventListener("focus", () => { focused = true; });
    name().addEventListener("blur", () => { focused = false; });
    name().addEventListener("input", () => {
      if (focused) kept = name().value;
      else name().value = kept;
    });
  };

  it("undoes a value picked for a box that keeps edits only while focused (ADP)", () => {
    document.body.innerHTML = `<form>${text("f", "First name")}</form>`;
    keepOnlyFocused();
    const picked = actuateSingleField(name(), "Alex")!;
    expect([value("f"), picked.took()]).toEqual(["Alex", true]);
    void picked.undo();
    expect([value("f"), picked.took()]).toEqual(["", false]);
  });

  it("fills and undoes a box that keeps edits only while focused (ADP)", async () => {
    document.body.innerHTML = `<form>${text("f", "First name")}</form>`;
    keepOnlyFocused();
    const res = await actuatePlan(compileFillPlan(extractFormGraph(document), vault, "example.com"), { vault });
    expect(value("f")).toBe("Alex");
    void res.undo();
    expect(value("f")).toBe("");
  });

  it("reports a box that refuses the value as missed", async () => {
    document.body.innerHTML = `<form>${text("f", "First name")}</form>`;
    name().addEventListener("input", () => { name().value = ""; });
    const plan = compileFillPlan(extractFormGraph(document), vault, "example.com");
    const res = await actuatePlan(plan, { vault });
    expect([res.filledCount, res.missedNodeIds]).toEqual([0, [plan.slots[0]!.node.id]]);
  });
});

it("tints over the box's own background, so a dark page does not show through", async () => {
  document.body.innerHTML = `<form><label for="f">First name</label><input id="f" style="background-color: rgb(255, 255, 255)"></form>`;
  const spy = vi.spyOn(CSSStyleDeclaration.prototype, "setProperty");
  await actuatePlan(compileFillPlan(extractFormGraph(document), vault, "example.com"), { vault });
  expect(spy.mock.calls.find(([prop]) => prop === "background-color")?.[1]).toMatch(/^color-mix\(in srgb, .* 24%, (?:rgb\(255, 255, 255\)|#fff(?:fff)?)\)$/u);
});
