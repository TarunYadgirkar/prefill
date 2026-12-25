// Google Forms gives every paragraph answer aria-label="Your answer"; that stub is not part of the question.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { actuatePlan, compileFillPlan, extractFormGraph, vaultFromLegacyPerson } from "../src/index";

const vault = vaultFromLegacyPerson({
  name: { given: "Alex", family: "Rivera" },
  emails: [],
  phones: ["(510) 555-0134"],
  addresses: [{ street: "2400 Durant Ave", city: "Berkeley", state: "CA", postalCode: "94704", country: "United States" }],
  links: [],
  custom: [],
});

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 32));
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("question labels", () => {
  it("drops Google's 'Your answer' stub from a paragraph question", async () => {
    document.body.innerHTML = `<form><div id="q">Current Mailing Address *</div><textarea aria-label="Your answer" aria-labelledby="q"></textarea></form>`;
    const plan = compileFillPlan(extractFormGraph(document), vault, "docs.google.com");
    expect(plan.slots[0]!.node.label).toBe("Current Mailing Address *");
    await actuatePlan(plan, { vault });
    expect(document.querySelector("textarea")!.value).toBe("2400 Durant Ave, Berkeley, CA, 94704");
  });

  it("leaves an 'if different' second phone empty", async () => {
    document.body.innerHTML = `<form><label for="a">Daytime Phone Number</label><input id="a"><label for="b">Evening Phone Number (If different from daytime)</label><input id="b"></form>`;
    const plan = compileFillPlan(extractFormGraph(document), vault, "docs.google.com");
    await actuatePlan(plan, { vault });
    expect([(document.getElementById("a") as HTMLInputElement).value, (document.getElementById("b") as HTMLInputElement).value]).toEqual(["(510) 555-0134", ""]);
  });

  it("drops Microsoft Forms' screen-reader stubs and question numbers", () => {
    document.body.innerHTML = `<form><span id="n">7</span><span id="t">City or Municipality</span><span id="k">Single line text.</span><input aria-labelledby="n t k"></form>`;
    const plan = compileFillPlan(extractFormGraph(document), vault, "forms.office.com");
    expect(plan.slots[0]!.node.label).toBe("City or Municipality");
  });

  it("cleans a Microsoft Forms choice question's label", () => {
    document.body.innerHTML = `<form><div role="radiogroup" aria-labelledby="q"><span id="q">17Highest Degree ObtainedSingle choice. Single choice.</span>
      <label><input type="radio" name="d" value="a"> Bachelors Degree</label><label><input type="radio" name="d" value="b"> Masters Degree</label></div></form>`;
    const plan = compileFillPlan(extractFormGraph(document), vault, "forms.office.com");
    expect(plan.slots[0]!.node.label).toBe("Highest Degree Obtained");
  });
});

describe("labels that are not tied to their field", () => {
  const nodes = (html: string) => {
    document.body.innerHTML = `<form>${html}</form>`;
    return extractFormGraph(document).nodes;
  };
  const labels = (html: string): string[] => nodes(html).map((n) => n.label);

  it("reads Zoho's label by its id", () => {
    const row = (id: string, label: string): string => `<div><label id="crc-label-rec-form_${id}">${label}</label><div><div><div><div><div><input name="rec-form_${id}"></div></div></div></div></div></div>`;
    expect(labels(row("1", "Last Name") + row("2", "Email"))).toEqual(["Last Name", "Email"]);
    const unnamed = (id: string, label: string): string => `<div><label id="crc-label-rec-form_${id}">${label}</label><div><div id="rec-form_${id}"><div><div><div><input id="inputId"></div></div></div></div></div></div>`;
    expect(labels(row("1", "Street") + unnamed("2", "City") + unnamed("3", "Zip/Postal Code"))).toEqual(["Street", "City", "Zip/Postal Code"]);
  });

  it("reads each Pinpoint question instead of the section that holds them all", () => {
    const row = (i: number, q: string): string =>
      `<div><label for="a_${i}"><span>${q}</span></label><div>${["Yes", "No"]
        .map((a) => `<div><div id="l${i}${a}">${q} ${a}</div><input type="radio" id="a_${i}_${a}" name="a[${i}][v]" aria-labelledby="l${i}${a}"><label for="a_${i}_${a}">${a}</label></div>`)
        .join("")}</div></div>`;
    expect(labels(`<fieldset><legend><span>3.</span>Questions</legend>${row(0, "Can you relocate?")}${row(1, "Do you need a visa?")}</fieldset>`)).toEqual([
      "Can you relocate?",
      "Do you need a visa?",
    ]);
  });

  it("reads a question written inside the options' box (X)", () => {
    const options = ["Bachelor's", "PhD"].map((v) => `<label><input type="radio" name="q" value="${v}"><span>${v}</span></label>`).join("");
    expect(labels(`<div><label for="c">Cover Letter</label><input id="c" type="file"></div><div><div>Which degree program?*</div>${options}</div>`)).toEqual([
      "Which degree program?*",
      "Cover Letter",
    ]);
  });

  it("keeps the answers out of a label that wraps them (Paylocity)", () => {
    const options = ["Indeed", "Employee Referral (if yes, list name below)"]
      .map((v) => `<label><input type="radio" name="how" value="${v}"><span>${v}</span></label>`)
      .join("");
    expect(labels(`<label for="how"><span>How did you hear about us?</span><div role="radiogroup">${options}</div></label>`)).toEqual(["How did you hear about us?"]);
  });

  it("does not name a question after its first answer (Workable)", () => {
    const options = ["Male", "Female"]
      .map((v, i) => `<label><div role="radio" aria-checked="false" aria-labelledby="g r${i}"><input tabindex="-1" aria-hidden="true" type="radio" name="CA_1" value="${i}"></div><span id="r${i}">${v}</span></label>`)
      .join("");
    expect(labels(`<span id="g">Gender</span><fieldset role="radiogroup" aria-labelledby="g">${options}</fieldset>`)).toEqual(["Gender"]);
  });

  it("reads bare text after radios as their answers (JazzHR)", () => {
    const [node] = nodes(`<div>Veteran status</div><div><input type="radio" name="v" value="1"> I AM A VETERAN<br><input type="radio" name="v" value="0"> I DON'T WISH TO ANSWER</div>`);
    expect([node!.label, ...node!.options.map((o) => o.text)]).toEqual(["Veteran status", "I AM A VETERAN", "I DON'T WISH TO ANSWER"]);
  });

  it("joins a Yes box and a No box into one question (JazzHR)", () => {
    const row = (i: number, q: string): string =>
      `<div><div>${q}</div><div>${["Yes", "No"].map((a) => `<label for="c-${i}-${a}"><input type="checkbox" id="c-${i}-${a}" name="c-${i}-${a}" value="${a}">${a}</label>`).join("")}</div></div>`;
    const found = nodes(row(1, "Do you require Visa Sponsorship?*") + row(2, "Do you agree to a background check?*"));
    expect(found.map((n) => [n.control, n.label])).toEqual([
      ["radio_group", "Do you require Visa Sponsorship?*"],
      ["radio_group", "Do you agree to a background check?*"],
    ]);
  });

  it("does not join two unrelated checkboxes", () => {
    const box = (name: string, text: string): string => `<label><input type="checkbox" name="${name}">${text}</label>`;
    expect(nodes(`<div>${box("terms", "I agree to the terms")}${box("news", "Send me news")}</div>`).filter((n) => n.elements.length > 1)).toEqual([]);
  });

  it("keeps Ashby checkboxes that are named after their answers with their question", () => {
    const row = (id: string, q: string, answers: string[]): string =>
      `<fieldset><label for="${id}">${q}</label>${answers.map((a, i) => `<div><input type="checkbox" id="${id}-${i}" name="${a}"><label for="${id}-${i}">${a}</label></div>`).join("")}</fieldset>`;
    const found = nodes(row("a", "What is your orientation?", ["Gay", "Other"]) + row("b", "What is your ethnicity?", ["White", "Other"]));
    expect(found.map((n) => [n.label, ...n.options.map((o) => o.text)])).toEqual([
      ["What is your orientation?", "Gay", "Other"],
      ["What is your ethnicity?", "White", "Other"],
    ]);
  });

  it("prefers the closest group name over the section's (PayPal)", () => {
    const box = (id: string, text: string): string => `<div><input type="checkbox" id="${id}" name="eth" value="${id}"><label for="${id}">${text}</label></div>`;
    expect(
      labels(`<fieldset><legend>Application questions</legend><div><legend id="L">Race/Ethnicity:</legend></div><div role="group" aria-labelledby="L">${box("a", "Asian")}${box("w", "White")}</div></fieldset>`),
    ).toEqual(["Race/Ethnicity:"]);
  });

  it("drops Microsoft Forms' multi-line stub", () => {
    expect(labels(`<span id="q">Your address:</span><span id="k">Multi Line Text.</span><textarea aria-labelledby="q k"></textarea>`)).toEqual(["Your address:"]);
  });
});

describe("what a file box is for", () => {
  const kinds = (html: string): string[] => {
    document.body.innerHTML = `<form>${html}</form>`;
    return compileFillPlan(extractFormGraph(document), vault, "example.com").slots.map((s) => s.slot.kind);
  };
  const bamboo = (title: string): string =>
    `<div><p>${title}</p><div><button type="button">Choose File</button><p>No file selected</p><input type="file" aria-label="file-input" tabindex="-1"></div></div>`;

  it("reads past stock upload wording (BambooHR)", () => {
    expect(kinds(bamboo("Cover Letter*") + bamboo("Resume*"))).toEqual(["ignore", "resume"]);
  });

  it.each([
    ["Phenom", `<div><span>OR</span></div><div><input type="file" tabindex="-1"><button type="button">Upload Resume</button></div>`],
    [
      "Eightfold",
      `<div>Accepted file format: .pdf, .doc</div><div><input type="file"><div>Drag &amp; drop file</div><button type="button" aria-label="Select file - Upload resume">Select file</button></div>`,
    ],
    [
      "Paperform",
      `<div>Resume</div><div>PDF or Word documents only</div><div><span role="button" aria-label="Resume. Choose a file." tabindex="0">Choose a file<input type="file"></span></div>`,
    ],
    [
      "Personio",
      `<fieldset><p>Upload your CV and a reference letter.</p><div role="group" aria-labelledby="d"><div id="d">CV*</div><input type="file" aria-label="Upload CV"></div></fieldset>`,
    ],
  ])("finds the resume box on %s", (_, html) => {
    expect(kinds(html)).toEqual(["resume"]);
  });

  it("leaves a box for a reference letter", () => {
    expect(kinds(`<label for="r">Reference letter</label><input id="r" type="file">`)).toEqual(["ignore"]);
  });
});
