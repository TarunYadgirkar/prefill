// Sites put junk in autocomplete ("auto-complete-off", "nope") to stop browser autofill;
// that must not hide the label. Real tokens still decide the field.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { actuatePlan, compileFillPlan, extractFormGraph, vaultFromLegacyPerson } from "../src/index";

const vault = vaultFromLegacyPerson({
  name: { given: "Alex", family: "Rivera" },
  emails: ["alex.rivera@example.com"],
  phones: [],
  addresses: [],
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
