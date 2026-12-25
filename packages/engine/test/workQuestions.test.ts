// Which country a work question is about, and what only looks like a work question.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { compileFillPlan, extractFormGraph, vaultFromLegacyPerson, type VaultDocument } from "../src/index";

const vault = vaultFromLegacyPerson({
  name: { given: "Alex", family: "Rivera" },
  emails: [],
  phones: [],
  addresses: [],
  links: [],
  custom: [
    { label: "Work authorization", value: "Yes" },
    { label: "Sponsorship", value: "No" },
  ],
});

const list = (question: string): string =>
  `<label for="a1">${question}</label><select id="a1"><option value="">Select...</option><option>Yes</option><option>No</option></select>`;
const box = (question: string): string => `<label for="a1">${question}</label><input id="a1" type="text">`;

function answer(form: string, page = "", title = "", from: VaultDocument = vault): string {
  document.title = title;
  document.body.innerHTML = `${page}<form>${form}</form>`;
  const slot = compileFillPlan(extractFormGraph(document), from, "example.com").slots.find((s) => s.node.rawId === "a1")!;
  return slot.action === "fill" ? slot.chosen!.value : slot.action;
}

const JOB_COUNTRY = "Are you authorized to work in the country where this job is located?";
const SPONSORSHIP = "Would you, now or in the future, require immigration sponsorship for work authorization?";

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 32));
});
afterEach(() => {
  vi.restoreAllMocks();
  document.title = "";
  document.head.innerHTML = "";
});

describe("questions about schedules and offices", () => {
  it.each([
    "Are you able to work a hybrid schedule in office?",
    "Are you able to work in person from our NYC office? *",
    "Are you able to work from our US office three days per week?",
    "Are you able to work in the US office three days per week?",
    "This is an onsite position in Boulder, CO. Are you able to work on site in Boulder, Colorado?",
    "Are you eligible to work weekends and holidays?",
    "Are you at least 18 years or older? If no, you may be required to provide authorization to work.",
    "We do not offer visa sponsorship. Can you start in June?",
  ])("leaves %j", (q) => {
    expect(answer(list(q))).toBe("need_you");
  });

  it.each([
    "Are you legally able to work in the United States?",
    "Are you able to work in the US?",
    "Are you authorized to work in the US and available on-site in New York?",
    "Do you have the right to work in the U.S.?",
    "This role requires work authorization. Are you authorized to work in the United States?",
  ])("still answers %j", (q) => {
    expect(answer(list(q))).toBe("Yes");
  });
});

describe("other things the law or a permit allows", () => {
  const abroad: VaultDocument = { ...structuredClone(vault), workAuth: { US: { authorized: false, requiresSponsorshipNow: true, requiresSponsorshipFuture: true } } };

  it.each([
    "Are you legally able to drive a company vehicle?", "Are you legally able to purchase alcohol?", "Are you legally able to sign a contract?", "Are you legally able to lift 50 lbs?", "Are you legally able to drive to work?",
    "Are you lawfully able to carry a firearm in this state?", "Are you legally able to start on January 5?", "Are you legally permitted to operate a forklift?", "Are you legally eligible to drive in the US?",
    "Do you require a work permit for on-site access?", "Do you need training to obtain a work permit for electrical jobs?", "Do you need a work permit to enter the plant?",
  ])("leaves %j", (q) => {
    expect([answer(list(q)), answer(list(q), "", "", abroad)]).toEqual(["need_you", "need_you"]);
  });

  it.each([
    ["Are you legally able to work?", "Yes", "No"], ["Are you legally able to be employed in the US?", "Yes", "No"], ["Are you legally eligible for employment in the United States?", "Yes", "No"], ["Are you legally permitted to live and work in the US?", "Yes", "No"],
    ["Do you need a work permit?", "No", "Yes"], ["Do you require a work permit to work in the US?", "No", "Yes"], ["Do you require a work permit for this position?", "No", "Yes"],
  ])("still answers %j", (q, citizen, other) => {
    expect([answer(list(q)), answer(list(q), "", "", abroad)]).toEqual([citizen, other]);
  });
});

describe("what the question asks about authorization", () => {
  it("does not say a citizen needs a permit", () => {
    expect(answer(list("Do you require work authorization? (required)"))).toBe("No");
  });

  // ITAR counts citizens and green card holders, not everyone who may work.
  it.each([
    "Are you legally authorized to work in the United States as per the below ITAR requirements? Citizenship Status *",
    "Are you a U.S. person authorized to work under export control rules?",
  ])("leaves %j", (q) => {
    expect(answer(list(q))).toBe("need_you");
  });

  it("answers a plain question that a remark about ITAR follows", () => {
    expect(answer(list("Are you authorized to work in the United States? This site handles ITAR data."))).toBe("Yes");
  });

  it.each([
    "Are you currently authorized to work lawfully in the United States? Do you now or in the future require visa sponsorship to continue working in the United States?",
    "Are you authorized to work in the US and do you require visa sponsorship?",
    "Are you authorized to work in the U.S. and will you not require visa sponsorship?",
  ])("leaves two questions in one field: %j", (q) => {
    expect([answer(list(q)), answer(box(q))]).toEqual(["need_you", "need_you"]);
  });

  it("does not answer two questions from a saved yes or no", () => {
    const withFact = structuredClone(vault);
    withFact.facts = [{ id: "f", label: "Authorized to work", value: "Yes", matchWords: [], source: "manual", updatedAt: "" }];
    expect(answer(list("Are you authorized to work in the US? Do you require sponsorship?"), "", "", withFact)).toBe("need_you");
  });

  it.each(["Visa situation * (required)", "Visa Type (if not British):", "What is your work authorization status?"])(
    "does not write yes or no in the text box %j",
    (q) => {
      expect(answer(box(q))).toBe("need_you");
    },
  );

  it("still answers a sponsorship question that names visas", () => {
    expect(answer(list("Do you currently, or will you in the future, require any form of work authorization or visa sponsorship (e.g., F-1 OPT, H-1B) to work in the United States?"))).toBe("No");
  });
});

describe("authorization and sponsorship in one question", () => {
  const withRecord = (authorized: boolean, now: boolean, future: boolean, visaStatus?: string): VaultDocument => ({
    ...structuredClone(vault),
    workAuth: { US: { authorized, requiresSponsorshipNow: now, requiresSponsorshipFuture: future, visaStatus } },
  });
  const WITHOUT = "Are you legally authorized to work in the U.S. without requiring sponsorship? *";

  it.each([
    WITHOUT,
    "Are you legally authorized to work in the United States without a visa or sponsorship?",
    "Can you work in the US without sponsorship?",
    "Are you authorized to work in the United States on an ongoing basis without the need for employer sponsorship now or in the future?",
  ])("answers %j from both saved answers", (q) => {
    expect([
      answer(list(q)),
      answer(list(q), "", "", withRecord(true, true, true)),
      answer(list(q), "", "", withRecord(false, false, false)),
      answer(list(q), "", "", withRecord(true, false, true)),
    ]).toEqual(["Yes", "No", "No", "need_you"]);
  });

  it("does not say someone on a visa works without one", () => {
    const onVisa = withRecord(true, false, false, "F-1 OPT");
    expect(answer(list("Are you authorized to work in the US without a visa or sponsorship?"), "", "", onVisa)).toBe("need_you");
    expect(answer(list(WITHOUT), "", "", onVisa)).toBe("Yes");
  });

  it.each([
    "Are you authorized to work in the U.S., or will you need sponsorship?",
    "Will you require sponsorship, or are you authorized without it?",
    "Are you authorized to work in the US without sponsorship, or will you need sponsorship later?",
    "Are you unable to work in the US without sponsorship?",
    "Are you authorized to work in the US or need visa sponsorship?",
    "Are you authorized to work in Canada without sponsorship?",
  ])("leaves %j", (q) => {
    expect(answer(list(q))).toBe("need_you");
  });

  it.each([
    "Will you now or in the future require company sponsorship to retain or extend your work authorization in the United States?",
    "Do you need employer visa sponsorship to be authorized to work in the US?",
  ])("answers the sponsorship question %j", (q) => {
    expect([answer(list(q)), answer(list(q), "", "", withRecord(true, true, true))]).toEqual(["No", "Yes"]);
  });

  it("picks the option for people who may work for any employer", () => {
    const status = (options: readonly string[]): string =>
      `<label for="a1">U.S. Work Authorization Status</label><select id="a1"><option value="">Select...</option>${options.map((o) => `<option>${o}</option>`).join("")}</select>`;
    const three = ["Can work for any employer", "Can work for current employer", "Seeking work authorization"];
    expect(answer(status(three))).toBe(three[0]);
    expect(answer(status(three), "", "", withRecord(true, true, true))).toBe("need_you");
    expect(answer(status(["I cannot work for any employer", "Seeking work authorization"]))).toBe("need_you");
    expect(answer(status(["Authorized to work for any employer without sponsorship", "Seeking work authorization"]))).toBe("Authorized to work for any employer without sponsorship");
  });

  it.each([
    "I require sponsorship to work for any employer", "I require sponsorship from any employer", "Authorized to work only with sponsorship by any US employer", "F-1 student: may work for any employer on OPT", "Temporary work permit valid for any employer",
  ])("does not tell a citizen's employer %j", (option) => {
    const options = ["U.S. citizen or permanent resident", "Authorized to work for my present employer only", option];
    expect(answer(`<label for="a1">Are you authorized to work in the US?</label><select id="a1"><option value="">Select...</option>${options.map((o) => `<option>${o}</option>`).join("")}</select>`)).toBe("need_you");
  });
});

describe("the country a question names", () => {
  it("answers when either of two countries is enough", () => {
    expect(answer(list("Are you currently eligible to work in the United States or Canada?"))).toBe("Yes");
  });

  it.each([
    "Are you eligible to work in Canada?",
    "Are you authorized to work in both the US and Canada?",
    "Do you require sponsorship to work in the US or Canada?",
    "Do you have the right to work in Germany?",
    "Are you authorized to work in Mexico?",
    "Are you legally permitted to work in Singapore?",
    "Are you legally authorized to work in Europe?",
    "Do you have the right to work in Croatia?",
    "Will you require sponsorship to work in Qatar?",
    "Are you authorized to work in Latin America?",
  ])("leaves %j", (q) => {
    expect(answer(list(q))).toBe("need_you");
  });

  it.each(["Are you authorized to work in New Mexico, United States?", "Are you authorized to work in Indiana?", "Will you let us know if you are not authorized to work?"])(
    "does not mistake %j for another country",
    (q) => {
      const slot = answer(list(q));
      expect(slot).toBe("Yes");
    },
  );
});

describe("a job outside the US", () => {
  it.each([
    ["a line under the title", "<h1>Developer Intern</h1><p>Vancouver, British Columbia, Canada</p>", ""],
    ["a three-letter code", "<h1>Application for</h1><div>Manufacturing Engineer Technician</div><div>Tijuana, Baja California, MEX, 22250</div>", ""],
    ["no space after the comma", "<h1>Application for</h1><div>Senior Software Engineer 5</div><div>Warsaw,Poland</div>", ""],
    ["several countries", "<h1>Engineering Manager</h1><div><h2>Location</h2><p>London, UK; Munich, Germany; Paris, France</p></div>", ""],
    ["the page title", "", "Software Engineer Intern (2027 Start) - London - Hadean"],
    ["a remote job", "<h1>Designer</h1><p>Remote - Canada</p>", ""],
    ["a country code that is also a state", "<h1>Designer</h1><p>Bengaluru, Karnataka, IN</p>", ""],
    ["a province and the country's code", "<h1>Designer</h1><p>Mississauga, Ontario, CA</p>", ""],
    ["Quebec", "<h1>Designer</h1><p>Quebec, CA</p>", ""],
    ["a province code", "<h1>Designer</h1><p>Toronto, ON</p>", ""],
    ["a country few postings name", "<h1>Designer</h1><p>Lima, Peru</p>", ""],
  ])("is not answered from the US record: %s", (_, page, title) => {
    expect([answer(list(JOB_COUNTRY), page, title), answer(list(SPONSORSHIP), page, title)]).toEqual(["need_you", "need_you"]);
  });

  it("reads the posting's structured data", () => {
    document.head.innerHTML = `<script type="application/ld+json">{"@type":"JobPosting","jobLocation":{"@type":"Place","address":{"addressLocality":"Cambridge","addressCountry":"GB"}}}</script>`;
    expect(answer(list(JOB_COUNTRY))).toBe("need_you");
  });

  it("still answers a question that names the US", () => {
    expect(answer(list("Are you authorized to work in the United States?"), "<h1>Designer</h1><p>London, UK</p>")).toBe("Yes");
  });

  it("answers from the record of the job's own country", () => {
    const uk = structuredClone(vault);
    uk.workAuth.UK = { authorized: false, requiresSponsorshipNow: true, requiresSponsorshipFuture: true };
    expect([answer(list(JOB_COUNTRY), "<h1>Designer</h1><p>London, UK</p>", "", uk), answer(list(SPONSORSHIP), "<h1>Designer</h1><p>London, UK</p>", "", uk)]).toEqual(["No", "Yes"]);
  });
});

describe("a job in the US", () => {
  it.each([
    ["no location", "<h1>Developer Intern</h1>", ""],
    ["a state code", "<h1>Developer</h1><p>San Francisco, CA</p>", ""],
    ["a town with a foreign name", "<h1>Nurse</h1><p>London, KY</p>", ""],
    ["a town named like a country", "<h1>Nurse</h1><p>Lebanon, NH</p>", ""],
    ["Ontario, California", "<h1>Warehouse Associate</h1><p>Ontario, CA</p>", ""],
    ["Ontario, California in full", "<h1>Warehouse Associate</h1><p>Ontario, California</p>", ""],
    ["Indiana", "<h1>Nurse</h1><p>Indianapolis, IN</p>", ""],
    ["also open abroad", "<h1>Developer</h1><p>New York, NY; London, UK</p>", ""],
    ["one of two offices", "<h1>Developer</h1><p>New York, NY or London, UK</p>", ""],
    ["a company blurb", "<h1>Developer</h1><p>San Mateo, CA</p><p>We have offices in London, Toronto, and Berlin.</p>", ""],
    ["a region menu", `<nav><a href="#">Canada</a><a href="#">United Kingdom</a></nav><h1>Developer</h1><ul><li><a href="#">Canada</a></li></ul>`, ""],
    ["a country list in the form", `<h1>Developer</h1><form><label for="c">Country</label><select id="c"><option>Canada</option></select><p>Canada</p></form>`, ""],
    ["a language in the title", "<h1>Support Agent</h1>", "Support Agent - German - Acme"],
  ])("is answered from the US record: %s", (_, page, title) => {
    expect([answer(list(JOB_COUNTRY), page, title), answer(list(SPONSORSHIP), page, title)]).toEqual(["Yes", "No"]);
  });
});

describe("a form embedded in another site's page", () => {
  const LOCATION = "Do you now, or will you in the future, require immigration sponsorship for work authorization to work in this location?";
  beforeEach(() => {
    vi.spyOn(window, "parent", "get").mockReturnValue({} as Window & typeof globalThis);
  });

  it("leaves questions about the job's place when only the page around it names one", () => {
    expect([answer(list(LOCATION)), answer(list(JOB_COUNTRY))]).toEqual(["need_you", "need_you"]);
  });

  it("answers when the form or the question names the place", () => {
    expect([
      answer(list(LOCATION), "<h1>Developer</h1><p>San Francisco, CA</p>"),
      answer(list("Will you require sponsorship to work in the United States?")),
      answer(list("Are you legally authorized to work?")),
    ]).toEqual(["No", "No", "Yes"]);
  });
});
