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
});
