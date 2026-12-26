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
