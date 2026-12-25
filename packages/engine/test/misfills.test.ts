// Regression tests for 5f31e95, which shipped without any: questions that only mention a country,
// consent questions read as OPT visa questions, and bare "Name" labels.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { actuatePlan, compileFillPlan, extractFormGraph, vaultFromLegacyPerson } from "../src/index";

const vault = vaultFromLegacyPerson({
  name: { given: "Alex", family: "Rivera" },
  emails: ["alex.rivera@example.com"],
  phones: ["+1 (510) 555-0134"],
  addresses: [{ street: "2400 Durant Ave", city: "Berkeley", state: "CA", postalCode: "94704", country: "United States" }],
  links: [],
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

  it("fills and undoes a box that keeps edits only while focused (ADP)", async () => {
    document.body.innerHTML = `<form>${text("f", "First name")}</form>`;
    let focused = false;
    let kept = "";
    name().addEventListener("focus", () => { focused = true; });
    name().addEventListener("blur", () => { focused = false; });
    name().addEventListener("input", () => {
      if (focused) kept = name().value;
      else name().value = kept;
    });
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
