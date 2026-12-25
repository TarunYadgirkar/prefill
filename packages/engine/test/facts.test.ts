import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { actuatePlan, compileFillPlan, extractFormGraph, vaultFromLegacyPerson, type VaultDocument } from "../src/index";

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 32));
});
afterEach(() => {
  vi.restoreAllMocks();
});

async function answerTo(field: string, saved: string, matchWords: string[] = []): Promise<string> {
  const vault = vaultFromLegacyPerson({
    name: { given: "Alex", family: "Rivera" },
    emails: [],
    phones: [],
    addresses: [],
    links: [],
    custom: [{ label: saved, value: field.includes("radio") ? "Yes" : "Saved answer", matchWords }],
  });
  document.body.innerHTML = `<form>${field}</form>`;
  await actuatePlan(compileFillPlan(extractFormGraph(document), vault, "example.com"), { vault });
  const radio = document.querySelector<HTMLInputElement>("input[type=radio]:checked");
  return radio?.value ?? document.querySelector<HTMLInputElement>("input[type=text], textarea")?.value ?? "";
}

const box = (label: string): string => `<label for="a">${label}</label><input id="a" type="text">`;
const essay = (label: string): string => `<label for="a">${label}</label><textarea id="a"></textarea>`;
const yesNo = (label: string): string =>
  `<fieldset><legend>${label}</legend><label><input type="radio" name="r" value="Yes"> Yes</label><label><input type="radio" name="r" value="No"> No</label></fieldset>`;

it.each([
  ["Are you a US citizen?", yesNo("Are you a citizen of Cuba, Iran, North Korea, or Syria?")],
  ["Are you a US citizen?", box("Are you a citizen of Canada?")],
  ["How did you hear about us?", essay("We would love to hear what excites you about this team")],
  ["How did you hear about us?", essay("How did you hear about us, and why do you want to join?")],
  ["Languages", box("Programming languages")],
  ["Relocation", box("Relocation assistance")],
  ["Are you willing to relocate?", box("Are you willing to relocate to Omaha, Nebraska within 30 days?")],
  ["Start date", box("Start date of current job")],
])("does not reuse the answer to %j on another question: %s", async (saved, field) => {
  expect(await answerTo(field, saved)).toBe("");
});

it("does not reuse an imported answer because of one shared match word", async () => {
  expect(await answerTo(box("Where did you notice our ad?"), "Notice period", ["notice"])).toBe("");
});

const LONG = "Are you able to commit to being on campus every Friday afternoon from the first week of February through the end of the spring semester?";

it.each([
  ["Are you a US citizen?", yesNo("Are you a US citizen?")],
  ["Are you a US citizen?", box("Are you a U.S. citizen?")],
  ["Are you a US citizen?", box("Are you a United States citizen? *")],
  ["How did you hear about us?", box("How did you hear about us?")],
  ["How did you hear about us?", box("HOW DID YOU HEAR ABOUT US?")],
  ["How did you hear about us?", box("How did you hear about this job?")],
  ["How did you hear about us?", box("How did you first hear about Acme Robotics? *")],
  ["How did you hear about us?", box("How did you hear about this opportunity? (e.g. a career fair)")],
  ["Are you willing to relocate?", box("Are you willing to relocate for this role?")],
  ["T-shirt size", box("12. What is your T-shirt size? We will mail everyone a hoodie before the event.")],
  ["T-shirt size", `<input id="a" type="text" placeholder="T-shirt size" name="field_8812_entry">`],
  // Review saves a long question cut at a word.
  ["Are you able to commit to being on campus every Friday", box(LONG)],
])("still reuses the answer to %j on the same question: %s", async (saved, field) => {
  expect(await answerTo(field, saved)).toMatch(/^(?:Yes|Saved answer)$/u);
});

it("still reuses an imported answer through its match words", async () => {
  expect(await answerTo(box("Notice"), "Notice period", ["notice"])).toBe("Saved answer");
  expect(await answerTo(box("What is your notice period?"), "Notice period", ["notice"])).toBe("Saved answer");
});
