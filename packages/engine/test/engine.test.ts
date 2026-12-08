import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import {
  actuatePlan,
  captureSubmission,
  compileFillPlan,
  extractFormGraph,
  isSensitiveLabel,
  isSensitiveValue,
  luhnCheck,
  vaultFromLegacyPerson,
  type LegacyPerson,
} from "../src/index";

const alexLegacy: LegacyPerson = {
  name: { given: "Alex", family: "Rivera" },
  emails: ["alex.rivera@example.com", "alex.school@example.edu"],
  phones: ["+1 (510) 555-0134"],
  addresses: [
    { street: "2400 Durant Ave", city: "Berkeley", state: "CA", postalCode: "94704", country: "United States" },
  ],
  links: [
    { type: "linkedin", url: "https://www.linkedin.com/in/alex-rivera-example" },
    { type: "github", url: "https://github.com/alex-rivera-example" },
  ],
  custom: [
    { label: "School", value: "University of California, Berkeley", matchWords: ["university", "college"] },
    { label: "Degree", value: "Bachelor of Science" },
    { label: "Major", value: "Computer Science" },
    { label: "Graduation date", value: "May 2027" },
    { label: "Work authorization", value: "Yes" },
    { label: "Sponsorship", value: "No" },
    { label: "Preferred name", value: "Alex" },
    { label: "Pronouns", value: "they/them" },
    { label: "Current company", value: "Prefill Test Co" },
  ],
};

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 32));
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("@prefill/engine core", () => {
  it("promotes legacy flat custom fields into typed VaultDocument entities", () => {
    const vault = vaultFromLegacyPerson(alexLegacy);
    expect(vault.education[0]?.school).toBe("University of California, Berkeley");
    expect(vault.education[0]?.degreeLevel).toBe("bachelors");
    expect(vault.education[0]?.endDate).toEqual({ year: 2027, month: 5 });
    expect(vault.workAuth.US).toEqual({
      authorized: true,
      requiresSponsorshipNow: false,
      requiresSponsorshipFuture: false,
      visaStatus: "None",
    });
    expect(vault.experience[0]?.company).toBe("Prefill Test Co");
    expect(vault.identity.preferredName).toBe("Alex");
    expect(vault.identity.pronouns).toBe("they/them");
  });

  it("blocks Luhn cards, SSNs, sign-in forms, signatures, and emergency contacts", () => {
    expect(luhnCheck("4111111111111111")).toBe(true);
    expect(isSensitiveValue("4111-1111-1111-1111")).toBe(true);
    expect(isSensitiveValue("123-45-6789")).toBe(true);
    expect(isSensitiveValue("UC Berkeley")).toBe(false);
    expect(isSensitiveLabel("Legal given name(s) / first name (as stated in your passport)")).toBe(false);
    expect(isSensitiveLabel("Surname as it appears on your passport")).toBe(false);
    expect(isSensitiveLabel("Passport number")).toBe(true);
    expect(isSensitiveLabel("Passport number (as shown on your passport)")).toBe(true);
    expect(isSensitiveLabel("Name and passport number as in your passport")).toBe(true);
    expect(isSensitiveLabel("Country of passport")).toBe(true);
    for (const label of [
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
    ]) {
      expect(isSensitiveLabel(label), label).toBe(true);
    }

    document.body.innerHTML = `
      <form>
        <label for="fn">First Name</label><input id="fn" type="text">
        <fieldset><legend>Emergency Contact</legend>
          <label for="ec_name">Full Name</label><input id="ec_name" type="text">
          <label for="ec_phone">Phone</label><input id="ec_phone" type="tel">
        </fieldset>
        <label for="sig">Electronic Signature</label><input id="sig" type="text">
        <label for="ssn">SSN</label><input id="ssn" type="text">
      </form>
    `;
    const vault = vaultFromLegacyPerson(alexLegacy);
    const graph = extractFormGraph(document);
    const plan = compileFillPlan(graph, vault, "example.com");
    const byId = new Map(plan.slots.map((s) => [s.node.rawId, s]));

    expect(byId.get("fn")?.action).toBe("fill");
    expect(byId.get("ec_name")?.action).toBe("leave");
    expect(byId.get("ec_phone")?.action).toBe("leave");
    expect(byId.get("sig")?.action).toBe("sensitive");
    expect(byId.get("ssn")?.action).toBe("sensitive");
  });

  it("fills Greenhouse split education dates, declines demographics, attaches resume, and supports Undo", async () => {
    document.body.innerHTML = `
      <form>
        <label for="first_name">First Name</label><input id="first_name" type="text">
        <label for="last_name">Last Name</label><input id="last_name" type="text">
        <label for="email">Email</label><input id="email" type="email">
        <label for="end-month--0">End Date Month</label>
        <select id="end-month--0">
          <option value="">Select...</option>
          <option value="05">May</option>
          <option value="06">June</option>
        </select>
        <label for="end-year--0">End Date Year</label><input id="end-year--0" type="text">
        <label for="unlisted">If your school is not listed, enter it here</label><input id="unlisted" type="text">
        <label for="gender">Gender</label>
        <select id="gender">
          <option value="">Select...</option>
          <option value="m">Male</option>
          <option value="f">Female</option>
          <option value="d">Decline To Self Identify</option>
        </select>
        <label for="resume">Resume/CV</label><input id="resume" type="file" accept=".pdf">
      </form>
    `;

    const vault = vaultFromLegacyPerson(alexLegacy);
    vault.resumes.push({
      id: "res-1",
      label: "Default",
      fileName: "Alex_Rivera_Resume.pdf",
      mimeType: "application/pdf",
      sizeBytes: 4,
      sha256: "abc",
      isDefault: true,
    });

    const graph = extractFormGraph(document);
    const plan = compileFillPlan(graph, vault, "job-boards.greenhouse.io");
    const result = await actuatePlan(plan, {
      vault,
      loadResume: async () => ({
        fileName: "Alex_Rivera_Resume.pdf",
        mimeType: "application/pdf",
        bytes: new Uint8Array([37, 80, 68, 70]),
      }),
    });

    expect((document.getElementById("first_name") as HTMLInputElement).value).toBe("Alex");
    expect((document.getElementById("end-month--0") as HTMLSelectElement).value).toBe("05");
    expect((document.getElementById("end-year--0") as HTMLInputElement).value).toBe("2027");
    expect((document.getElementById("unlisted") as HTMLInputElement).value).toBe("");
    expect((document.getElementById("gender") as HTMLSelectElement).value).toBe("d");
    expect((document.getElementById("resume") as HTMLInputElement).files?.[0]?.name).toBe("Alex_Rivera_Resume.pdf");
    expect(result.filledCount).toBe(7);

    const captured = captureSubmission(document, plan, "https://job-boards.greenhouse.io/acme/jobs/123", "SWE Intern at Acme", "app-1");
    expect(captured?.emailUsed).toBe("alex.rivera@example.com");
    expect(captured?.resumeFileName).toBe("Alex_Rivera_Resume.pdf");
    expect(captured?.answers.length).toBeGreaterThanOrEqual(5);

    result.undo();
    expect((document.getElementById("first_name") as HTMLInputElement).value).toBe("");
    expect((document.getElementById("end-month--0") as HTMLSelectElement).value).toBe("");
    expect((document.getElementById("resume") as HTMLInputElement).files?.length).toBe(0);
  });

  it("handles Ashby Yes/No buttons, visa radios, and degree checkboxes cleanly", async () => {
    document.body.innerHTML = `
      <form>
        <div>
          <label for="auth">Are you legally authorized to work in the United States?</label>
          <div>
            <input type="checkbox" id="auth" name="auth">
            <button type="button" aria-pressed="false">Yes</button>
            <button type="button" aria-pressed="false">No</button>
          </div>
        </div>
        <fieldset>
          <legend>Which visa sponsorship do you require?</legend>
          <label><input type="radio" name="visa" value="J1"> J1</label>
          <label><input type="radio" name="visa" value="F1"> F1</label>
          <label><input type="radio" name="visa" value="None"> None</label>
          <label><input type="radio" name="visa" value="Other"> Other</label>
        </fieldset>
        <fieldset>
          <legend>Degree</legend>
          <label><input type="checkbox" name="deg" value="ug"> Undergraduate/Bachelors</label>
          <label><input type="checkbox" name="deg" value="ms"> Master's</label>
          <label><input type="checkbox" name="deg" value="phd"> PhD</label>
        </fieldset>
      </form>
    `;
    const vault = vaultFromLegacyPerson(alexLegacy);
    const graph = extractFormGraph(document);
    const plan = compileFillPlan(graph, vault, "jobs.ashbyhq.com");
    await actuatePlan(plan, { vault });

    const yesBtn = [...document.querySelectorAll("button")].find((b) => b.textContent === "Yes");
    expect(yesBtn?.getAttribute("aria-pressed")).toBe("true");
    const noneRadio = document.querySelector<HTMLInputElement>("input[value='None']");
    expect(noneRadio?.checked).toBe(true);
    const ugCheck = document.querySelector<HTMLInputElement>("input[value='ug']");
    expect(ugCheck?.checked).toBe(true);
  });
});
