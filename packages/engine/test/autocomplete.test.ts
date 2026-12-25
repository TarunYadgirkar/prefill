// Sites put junk in autocomplete ("auto-complete-off", "nope") to stop browser autofill;
// that must not hide the label. Real tokens still decide the field.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { actuatePlan, compileFillPlan, extractFormGraph, vaultFromLegacyPerson } from "../src/index";

const vault = vaultFromLegacyPerson({
  name: { given: "Alex", family: "Rivera" },
  emails: ["alex.rivera@example.com"],
  phones: [],
  addresses: [{ street: "2400 Durant Ave", city: "Berkeley", state: "CA", postalCode: "94704", country: "United States" }],
  links: [],
  custom: [{ label: "Pronouns", value: "they/them" }],
});

const field = (id: string, label: string, ac: string): string =>
  `<label for="${id}">${label}</label><input id="${id}" type="text" autocomplete="${ac}">`;
const value = (id: string): string => (document.getElementById(id) as HTMLInputElement).value;

async function fill(html: string): Promise<void> {
  document.body.innerHTML = `<form>${html}</form>`;
  const plan = compileFillPlan(extractFormGraph(document), vault, "example.com");
  await actuatePlan(plan, { vault });
}

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 32));
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("autocomplete attribute", () => {
  it.each(["auto-complete-off", "nope", "chrome-off", "disabled"])("ignores the junk value %s", async (ac) => {
    await fill(field("a", "Pronouns", ac) + field("b", "Email", ac));
    expect([value("a"), value("b")]).toEqual(["they/them", "alex.rivera@example.com"]);
  });

  it("still trusts a real token", async () => {
    await fill(field("a", "Email", "one-time-code"));
    expect(value("a")).toBe("");
  });
});

describe("code and password tokens on ordinary questions", () => {
  it("fills contact boxes marked one-time-code, but not a box for a code (Eightfold)", async () => {
    await fill(field("a", "Address", "one-time-code") + field("b", "City", "one-time-code") + field("c", "Verification code", "one-time-code") + field("d", "", "one-time-code"));
    expect([value("a"), value("b"), value("c"), value("d")]).toEqual(["2400 Durant Ave", "Berkeley", "", ""]);
  });

  it("leaves a short box marked one-time-code, whatever its label says", async () => {
    await fill(`<label for="a">City</label><input id="a" maxlength="6" autocomplete="one-time-code">`);
    expect(value("a")).toBe("");
  });

  it("fills an email marked new-password, but not a password (Paycom)", async () => {
    await fill(field("a", "Confirm Email", "new-password") + field("b", "Email password", "new-password") + field("c", "Choose one", "new-password"));
    expect([value("a"), value("b"), value("c")]).toEqual(["alex.rivera@example.com", "", ""]);
  });
});
