// Tally puts each question in an h3, so the h2 above it is what says whose details these are.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { actuatePlan, compileFillPlan, extractFormGraph, vaultFromLegacyPerson } from "../src/index";

const vault = vaultFromLegacyPerson({
  name: { given: "Alex", family: "Rivera" },
  emails: ["alex.rivera@example.com"],
  phones: ["(510) 555-0134"],
  addresses: [],
  links: [],
  custom: [],
});

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 32));
});
afterEach(() => {
  vi.restoreAllMocks();
});

const q = (id: string, text: string): string => `<h3 id="${id}-l">${text}</h3><input id="${id}" aria-labelledby="${id}-l">`;
const value = (id: string): string => (document.getElementById(id) as HTMLInputElement).value;

describe("section headings above question headings", () => {
  it("leaves an emergency contact's name and phone empty (Tally)", async () => {
    document.body.innerHTML = `<form><h2>Volunteer Information</h2>${q("me", "Full Legal Name")}${q("mp", "Phone:")}
      <h2>Emergency Contact</h2>${q("en", "Name")}${q("er", "Relationship")}${q("ep", "Phone")}</form>`;
    await actuatePlan(compileFillPlan(extractFormGraph(document), vault, "tally.so"), { vault });
    expect([value("me"), value("mp"), value("en"), value("ep")]).toEqual(["Alex Rivera", "(510) 555-0134", "", ""]);
  });

  it.each(["Business Name *", "Brand name", "Store name", "Organisation name"])("leaves %j empty", async (label) => {
    document.body.innerHTML = `<form><label for="b">${label}</label><input id="b"></form>`;
    await actuatePlan(compileFillPlan(extractFormGraph(document), vault, "docs.google.com"), { vault });
    expect(value("b")).toBe("");
  });
});

describe("whose details a section asks for", () => {
  const row = (id: string, label: string): string => `<div><label for="${id}">${label}</label><div><input id="${id}"></div></div>`;
  const fill = async (html: string, ids: string[]): Promise<string[]> => {
    document.body.innerHTML = `<form>${html}</form>`;
    await actuatePlan(compileFillPlan(extractFormGraph(document), vault, "example.com"), { vault });
    return ids.map(value);
  };

  it("reads past a Name legend to the Reference 1 heading (Cognito), and stops where that section ends", async () => {
    const html = `<section aria-labelledby="h"><h3 id="h">Reference 1</h3><fieldset><legend>Name</legend><input id="f" aria-label="First"></fieldset>${row("p", "Phone")}</section>
      ${row("mine", "Phone")}`;
    expect(await fill(html, ["f", "p", "mine"])).toEqual(["", "", "(510) 555-0134"]);
  });

  it("reads a legend nested in a References fieldset", async () => {
    const html = `<fieldset><legend>12. References</legend><div>Please give two referees.</div><fieldset><legend>Referee 1</legend>${row("n", "Full Name:")}${row("e", "Email:")}</fieldset></fieldset>`;
    expect(await fill(html, ["n", "e"])).toEqual(["", ""]);
  });

  it("reads a title written as ordinary text, up to the next title", async () => {
    const html = `<div><p><strong>Emergency Contact(s) Information:</strong></p></div>${row("n", "Name")}${row("p", "Phone")}<div><p>Your details</p></div>${row("mine", "Phone")}`;
    expect(await fill(html, ["n", "p", "mine"])).toEqual(["", "", "(510) 555-0134"]);
  });

  it("does not take a sentence that mentions references for a title", async () => {
    expect(await fill(`<p>We check references before we make an offer.</p>${row("p", "Phone")}`, ["p"])).toEqual(["(510) 555-0134"]);
  });

  it("leaves a bare Phone right after an Emergency Contact box, but not the next section's", async () => {
    const html = `<div>${row("c", "Emergency Contact")}${row("p", "Phone")}</div><h2>Your details</h2>${row("mine", "Phone")}`;
    expect(await fill(html, ["c", "p", "mine"])).toEqual(["", "", "(510) 555-0134"]);
  });

  it("reads a row title that no box is tied to (Wufoo)", async () => {
    const cell = (id: string, label: string): string => `<span><input id="${id}"><label for="${id}">${label}</label></span>`;
    const html = `<ul><li><label>Emergency Contact Name</label>${cell("a", "First")}${cell("b", "Last")}</li><li><label>Name</label>${cell("c", "First")}${cell("d", "Last")}</li></ul>`;
    expect(await fill(html, ["a", "b", "c", "d"])).toEqual(["", "", "Alex", "Rivera"]);
  });

  it("puts the applicant in the first founder box only", async () => {
    expect(await fill(row("a", "Founder 1 name") + row("b", "Founder 2 Name"), ["a", "b"])).toEqual(["Alex Rivera", ""]);
  });

  it("names the work history section a field sits in", () => {
    document.body.innerHTML = `<form>${row("n", "Name")}<div><div>Work History 1</div></div>${row("c", "Company Name")}</form>`;
    expect(extractFormGraph(document).nodes.map((n) => n.heading)).toEqual([undefined, "Work History 1"]);
  });
});
