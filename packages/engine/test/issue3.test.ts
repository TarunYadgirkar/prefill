// The cases of GitHub issue #3 that are about which answer goes where, by their number.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  actuatePlan,
  captureSubmission,
  compileFillPlan,
  extractFormGraph,
  vaultFromLegacyPerson,
  type ActuationResult,
  type FillPlan,
  type VaultDocument,
} from "../src/index";

function makeVault(): VaultDocument {
  const vault = vaultFromLegacyPerson({
    name: { given: "Alex", family: "Rivera" },
    emails: ["alex.rivera@example.com", "arivera@example.edu"],
    // The app keeps US numbers as ten digits.
    phones: ["5105550134"],
    addresses: [{ street: "2400 Durant Ave", city: "Berkeley", state: "CA", postalCode: "94704", country: "United States" }],
    links: [
      { type: "linkedin", url: "https://www.linkedin.com/in/alex-rivera" },
      { type: "github", url: "https://github.com/arivera" },
      { type: "website", url: "https://alexrivera.dev/" },
    ],
    custom: [
      { label: "Work authorization", value: "Yes" },
      { label: "Sponsorship", value: "No" },
      { label: "Current company", value: "Prefill Test Co" },
    ],
  });
  vault.identity.emails[0]!.role = "personal";
  vault.identity.emails[1]!.role = "school";
  return vault;
}

const box = (id: string, label: string, attrs = 'type="text"'): string => `<label for="${id}">${label}</label><input id="${id}" ${attrs}>`;
const at = (id: string): HTMLInputElement => document.getElementById(id) as HTMLInputElement;
const values = (...ids: string[]): string[] => ids.map((id) => at(id).value);

let plan: FillPlan;
async function fill(html: string, vault = makeVault()): Promise<ActuationResult> {
  document.body.innerHTML = `<form>${html}</form>`;
  plan = compileFillPlan(extractFormGraph(document), vault, "example.com");
  return actuatePlan(plan, { vault });
}

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 32));
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("01: someone else's section", () => {
  const person = (id: string): string => box(`${id}n`, "Name") + box(`${id}e`, "Email") + box(`${id}p`, "Phone");
  const mine = ["Alex Rivera", "alex.rivera@example.com", "5105550134"];

  it.each([
    "Reference", "Your references", "Personal references", "Employment reference", "Please provide two references", "Reference 1", "First reference",
    "Referees", "Referee 1", "Letters of recommendation", "Recommendations", "Recommender 1", "Emergency contact", "In case of emergency",
    "Parent or guardian", "Parent information", "Spouse", "Team member 2", "Teammates", "Co-founder", "Co-applicant", "Guest 2", "Plus one",
    "Referral", "Referred by", "Who referred you?", "Employee referral", "Supervisor contact", "Previous supervisor", "Hiring manager",
  ])("fills only the applicant beside %j", async (heading) => {
    await fill(`<h2>About you</h2>${person("a")}<h2>${heading}</h2>${person("r")}`);
    expect(values("an", "ae", "ap")).toEqual(mine);
    expect(values("rn", "re", "rp")).toEqual(["", "", ""]);
    await fill(`<h2>${heading}</h2>${person("r")}<h2>Applicant</h2>${person("a")}`);
    expect(values("an", "ae", "ap")).toEqual(mine);
    expect(values("rn", "re", "rp")).toEqual(["", "", ""]);
  });

  it.each([
    "Applicant 1", "Your details", "Work preferences", "Shift Supervisor", "Team Member", "Team member 1", "Parent Educator", "Engineering Manager",
    "Recommendation Systems Engineer", "Referral Coordinator", "Emergency Room Nurse", "Partner", "Guest Services Associate", "Resume and references",
  ])("still fills the applicant under %j", async (heading) => {
    await fill(`<h2>${heading}</h2>${person("a")}`);
    expect(values("an", "ae", "ap")).toEqual(mine);
  });
});

it("02: leaves a signature, a certification and a marketing box alone beside ordinary fields", async () => {
  const check = (id: string, label: string): string => `<label><input type="checkbox" id="${id}"> ${label}</label>`;
  await fill(
    box("first", "First name") +
      box("sign", "Signature") +
      box("typed", "Type your full name to sign") +
      box("date", "Date signed", 'type="date"') +
      check("certify", "I certify that the information above is true and complete") +
      check("consent", "I consent to a background check") +
      check("news", "Send me news and job alerts by email"),
  );
  expect(values("first", "sign", "typed", "date")).toEqual(["Alex", "", "", ""]);
  expect(["certify", "consent", "news"].map((id) => at(id).checked)).toEqual([false, false, false]);
});

describe("03 and 28: passwords and one-time codes beside applicant details", () => {
  const secrets = (hint: (token: string) => string): string =>
    box("pass", "Password", `type="password" ${hint("current-password")}`) +
    box("shown", "Password (shown)", 'type="text" name="password_plain"') +
    box("code", "One-time code", `type="text" ${hint("one-time-code")}`) +
    box("verify", "Enter the 6-digit verification code we sent you");
  const details = box("first", "First name") + box("mail", "Email");

  async function submitWithMarkers(html: string): Promise<string> {
    await fill(html);
    expect(values("pass", "shown", "code", "verify")).toEqual(["", "", "", ""]);
    for (const id of ["pass", "shown", "code", "verify"]) at(id).value = `MARKER-${id}`;
    return JSON.stringify(captureSubmission(document, plan, "https://example.com/apply/7?token=MARKER-query#MARKER-hash", "Engineer", "id") ?? null);
  }

  it("saves the details without them", async () => {
    const saved = await submitWithMarkers(secrets(() => "") + details);
    expect(saved).not.toContain("MARKER");
    expect(values("first", "mail")).toEqual(["Alex", "alex.rivera@example.com"]);
    expect(saved).toContain("alex.rivera@example.com");
  });

  it("saves nothing when the page marks them as a sign-in", async () => {
    expect(await submitWithMarkers(box("user", "Sign-in email", 'autocomplete="username"') + secrets((token) => `autocomplete="${token}"`) + details)).toBe("null");
  });
});

it("22: puts names only in name fields", async () => {
  await fill(box("first", "First name") + box("avail", "First available date") + box("last", "Last name") + box("employer", "Last employer"));
  expect(values("first", "avail", "last", "employer")).toEqual(["Alex", "", "Rivera", ""]);
});

it("23: matches school and personal email to their labels, and a confirmation to its email", async () => {
  await fill(box("personal", "Personal email") + box("school", "School email") + box("again", "Confirm school email"));
  expect(values("personal", "school", "again")).toEqual(["alex.rivera@example.com", "arivera@example.edu", "arivera@example.edu"]);
  await fill(box("mail", "Email") + box("again", "Confirm email"));
  expect(values("mail", "again")).toEqual(["alex.rivera@example.com", "alex.rivera@example.com"]);
});

describe("24: one US number", () => {
  const codes = '<option value="">Select...</option><option value="GB">United Kingdom (+44)</option><option value="US">United States (+1)</option><option value="CA">Canada (+1)</option>';

  it("gives a ten-digit box beside a +1 selector the ten digits", async () => {
    await fill(`<label for="cc">Country code</label><select id="cc">${codes}</select>${box("p", "Phone number", 'type="tel" maxlength="10" pattern="[0-9]{10}"')}`);
    expect(values("p")).toEqual(["5105550134"]);
    expect(at("p").checkValidity()).toBe(true);
    expect(["", "US"]).toContain(values("cc")[0]);
  });

  it("does not add a second country code to a box that starts with +1", async () => {
    document.body.innerHTML = "";
    const native = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    const mask = (): void => {
      const digits = at("p").value.replace(/\D/gu, "").replace(/^1(?=\d{10}$)/u, "");
      native.call(at("p"), digits ? `+1 (${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}` : "+1 ");
    };
    document.addEventListener("input", mask, { once: true });
    await fill(box("p", "Mobile phone", 'type="tel"'));
    expect(values("p")).toEqual(["+1 (510) 555-0134"]);
  });
});

it("25: puts each link once, in the box that asks for it", async () => {
  await fill(box("gh", "GitHub") + box("li", "LinkedIn profile") + box("web", "Personal website", 'type="url"'));
  expect(values("gh", "li", "web")).toEqual(["github.com/arivera", "www.linkedin.com/in/alex-rivera", "https://alexrivera.dev/"]);

  await fill(box("all", "Links (GitHub, LinkedIn, website)"));
  for (const site of ["github.com/arivera", "linkedin.com/in/alex-rivera", "alexrivera.dev"]) {
    expect(values("all")[0]!.split(site)).toHaveLength(2);
  }
});
