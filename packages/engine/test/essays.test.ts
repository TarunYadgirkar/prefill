// An essay question that mentions school or college is asking for prose, not the school's name.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { actuatePlan, compileFillPlan, extractFormGraph, vaultFromLegacyPerson } from "../src/index";

const vault = vaultFromLegacyPerson({
  name: { given: "Alex", family: "Rivera" },
  emails: [],
  phones: [],
  addresses: [],
  links: [],
  custom: [{ label: "School", value: "University of California, Berkeley" }, { label: "Major", value: "Computer Science" }],
});

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 32));
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("essay questions", () => {
  it.each([
    "What activities are you involved in during high school? Are you a member of any clubs?",
    "Why do you want to be an ambassador? How will you promote us at your college?",
    "What is your dream college(s)? (List your top 3 choices, this won't be shared)",
    "Describe a project from your major that you are proud of and what you learned from it",
    "Why this college?",
    "What activities are you in at school?",
  ])("leaves %j for you", async (label) => {
    document.body.innerHTML = `<form><label for="t">${label}</label><textarea id="t"></textarea></form>`;
    await actuatePlan(compileFillPlan(extractFormGraph(document), vault, "docs.google.com"), { vault });
    expect((document.getElementById("t") as HTMLTextAreaElement).value).toBe("");
  });

  it("still fills a short school question in a text area", async () => {
    document.body.innerHTML = `<form><label for="t">School / University</label><textarea id="t"></textarea></form>`;
    await actuatePlan(compileFillPlan(extractFormGraph(document), vault, "docs.google.com"), { vault });
    expect((document.getElementById("t") as HTMLTextAreaElement).value).toBe("University of California, Berkeley");
  });
});
