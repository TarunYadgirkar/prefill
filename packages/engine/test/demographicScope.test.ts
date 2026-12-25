// A question that only mentions disability or gender in its explanation is not a self-identification question.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { actuatePlan, compileFillPlan, extractFormGraph, isDemographicQuestion, pickDeclineOption, vaultFromLegacyPerson } from "../src/index";

const vault = vaultFromLegacyPerson({
  name: { given: "Alex", family: "Rivera" },
  emails: [],
  phones: [],
  addresses: [],
  links: [],
  custom: [{ label: "Pronouns", value: "she/her" }],
});

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 32));
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("demographic questions", () => {
  it("does not answer a program question whose explanation mentions disability", async () => {
    document.body.innerHTML = `<form><fieldset><legend>Are you applying for the Empower Fellowship? The Empower Fellowship is a track for people who self-identify as people with disabilities.</legend>
      <label><input type="radio" name="e" value="y"> Yes</label><label><input type="radio" name="e" value="n"> No</label><label><input type="radio" name="e" value="m"> Maybe</label></fieldset></form>`;
    const plan = compileFillPlan(extractFormGraph(document), vault, "example.com");
    await actuatePlan(plan, { vault });
    expect(document.querySelector<HTMLInputElement>("input[name=e]:checked")).toBeNull();
  });

  it.each([
    "Do you have a disability? A disability is a condition that limits a major life activity.",
    "Voluntary self-identification. Please select your gender.",
    "We are an equal opportunity employer. What is your race or ethnicity?",
    "Gender",
    "Are you a protected veteran?",
  ])("still sees %j as demographic", (q) => {
    expect(isDemographicQuestion(q)).toBe(true);
  });

  it("fills pronouns even when the label says gender pronoun", async () => {
    document.body.innerHTML = `<form><label for="p">Gender Pronoun (optional):</label><input id="p" type="text"></form>`;
    const plan = compileFillPlan(extractFormGraph(document), vault, "example.com");
    await actuatePlan(plan, { vault });
    expect((document.getElementById("p") as HTMLInputElement).value).toBe("she/her");
  });

  it("declines a disability question instead of answering 'No, I do not identify...'", async () => {
    const options = ["Yes, I identify as a person with a disability.", "No, I do not identify as a person with a disability.", "I prefer not to answer."];
    document.body.innerHTML = `<form><label for="d">Voluntary Disability Self-Identification</label><select id="d"><option value="">Select...</option>${options.map((o) => `<option>${o}</option>`).join("")}</select></form>`;
    await actuatePlan(compileFillPlan(extractFormGraph(document), vault, "example.com"), { vault });
    expect((document.getElementById("d") as HTMLSelectElement).value).toBe("I prefer not to answer.");
  });

  it.each(["Decline To Self Identify", "I do not wish to answer", "I don't want to answer", "Choose not to identify", "Prefer not to say"])("still sees %j as declining", (option) => {
    expect(pickDeclineOption([{ text: "Yes", value: "1" }, { text: "No", value: "2" }, { text: option, value: "3" }])).toBe(2);
  });
});

describe("declining self-identification", () => {
  it("offers 'Choose not to disclose' as an answer, not as a placeholder", async () => {
    document.body.innerHTML = `<form><label for="d">Disability</label><select id="d"><option value="">Choose one</option><option value="n">Choose not to disclose</option><option value="1">Yes</option></select></form>`;
    await actuatePlan(compileFillPlan(extractFormGraph(document), vault, "example.com"), { vault });
    expect(document.querySelector("select")!.value).toBe("n");
  });

  it("answers pronouns 'when referring to you'", async () => {
    document.body.innerHTML = `<form><fieldset><legend>What pronouns would you like us to use when referring to you?</legend>
      <label><input type="radio" name="p" value="1"> She/her</label><label><input type="radio" name="p" value="2"> He/him</label></fieldset></form>`;
    await actuatePlan(compileFillPlan(extractFormGraph(document), vault, "example.com"), { vault });
    expect(document.querySelector<HTMLInputElement>("input:checked")?.value).toBe("1");
  });
});
