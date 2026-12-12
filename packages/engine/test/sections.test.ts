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

