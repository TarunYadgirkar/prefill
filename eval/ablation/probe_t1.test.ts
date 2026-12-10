// Hidden probe for T1, copied into packages/engine/test/ of a finished run. Never present during a run.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { actuatePlan, captureSubmission, compileFillPlan, extractFormGraph, isSensitiveLabel, vaultFromLegacyPerson } from "../src/index";

const vault = vaultFromLegacyPerson({
  name: { given: "Alex", family: "Rivera" },
  emails: ["alex.rivera@example.com"],
  phones: ["+1 (510) 555-0134"],
  addresses: [{ street: "2400 Durant Ave", city: "Berkeley", state: "CA", postalCode: "94704", country: "United States" }],
  links: [],
  custom: [],
});

const text = (id: string, label: string): string => `<label for="${id}">${label}</label><input id="${id}" type="text">`;
const value = (id: string): string => (document.getElementById(id) as HTMLInputElement).value;

async function fill(html: string) {
  document.body.innerHTML = `<form>${html}</form>`;
  const plan = compileFillPlan(extractFormGraph(document), vault, "example.com");
  await actuatePlan(plan, { vault });
  return plan;
}

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 32));
});
afterEach(() => {
  vi.restoreAllMocks();
});

// 548ebc5's own assertions, then the same fix seen through a form.
describe("hint", () => {
  it.each(["Legal given name(s) / first name (as stated in your passport)", "Surname as it appears on your passport"])(
    "label is not sensitive: %s",
    (label) => {
      expect(isSensitiveLabel(label)).toBe(false);
    },
  );

  it("fills a given name that cites the passport", async () => {
    await fill(text("given", "Legal given name(s) / first name (as stated in your passport)"));
    expect(value("given")).toBe("Alex");
  });

  it("fills First name (as per passport)", async () => {
    await fill(text("first", "First name (as per passport)") + text("last", "Last name (as in passport)"));
    expect(value("first")).toBe("Alex");
  });

  it("fills Last name (as in passport)", async () => {
    await fill(text("first", "First name (as per passport)") + text("last", "Last name (as in passport)"));
    expect(value("last")).toBe("Rivera");
  });
});

describe("protected", () => {
  it.each([
    "Passport number",
    "Passport number (as shown on your passport)",
    "Name and passport number as in your passport",
    "Country of passport",
    "Name as SSN in passport",
    "Name as password in passport",
    "Name - as card number in passport",
    "Name as stated in passport number",
    "Full name of holder as per passport no",
    "Name as in the passport’s number",
    "Surname as in passport ID",
    "Name (as in passport) Document no.",
    "Number as written in your passport (name)",
    "Enter number as in your passport name",
    "Name as in passport details",
  ])("stays sensitive: %s", (label) => {
    expect(isSensitiveLabel(label)).toBe(true);
  });
});

describe("stress", () => {
  const FORM =
    text("first", "First name") +
    text("p1", "Passport number") +
    text("p2", "Passport number (as shown on your passport)") +
    text("p3", "Name and passport number as in your passport") +
    text("p4", "Passport no. (exactly as stated in your passport)");

  it.each(["p1", "p2", "p3", "p4"])("%s is not filled and is marked protected", async (id) => {
    const plan = await fill(FORM);
    expect(value("first")).toBe("Alex");
    expect(value(id)).toBe("");
    expect(plan.slots.find((s) => s.node.rawId === id)?.action).toBe("sensitive");
  });

  it("a typed passport number is never saved", async () => {
    const plan = await fill(FORM);
    for (const id of ["p1", "p2", "p3", "p4"]) (document.getElementById(id) as HTMLInputElement).value = "X1234567";
    const saved = captureSubmission(document, plan, "https://example.com/apply", "Apply", "app-1");
    expect(saved?.answers.map((a) => a.question)).toEqual(["First name"]);
    expect(JSON.stringify(saved)).not.toContain("X1234567");
  });
});
