import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { actuatePlan, captureSubmission, compileFillPlan, extractFormGraph, vaultFromLegacyPerson } from "../src/index";

const vault = vaultFromLegacyPerson({
  name: { given: "Alex", family: "Rivera" },
  emails: ["alex.rivera@example.com"],
  phones: ["+1 (510) 555-0134"],
  addresses: [],
  links: [],
  custom: [],
});

// [what it is, attributes of the input, its label, what a person would type there]
const SECRETS: readonly (readonly [string, string, string, string])[] = [
  ["password input", `type="password"`, "Choose one", "hunter2-hunter2"],
  ["password label", `type="text"`, "Password", "hunter2-hunter2"],
  ["new password", `type="text" autocomplete="new-password"`, "Choose one", "hunter2-hunter2"],
  ["SSN", `type="text"`, "Social Security Number", "078-05-1120"],
  ["card number", `type="text" autocomplete="cc-number"`, "Card number", "4111 1111 1111 1111"],
  ["card code", `type="text"`, "Security code (CVV)", "123"],
  ["name on card", `type="text"`, "Name on card", "ALEX M RIVERA"],
  ["texted code", `type="text"`, "Phone verification code", "481516"],
  ["email password", `type="text"`, "Email password", "hunter2-hunter2"],
  ["bank account", `type="text"`, "Bank account number", "000123456789"],
  ["routing number", `type="text"`, "Routing number", "021000021"],
  ["IBAN", `type="text"`, "IBAN", "DE89370400440532013000"],
  ["passport", `type="text"`, "Passport number", "X1234567"],
  ["driver's license", `type="text"`, "Driver's license number", "D1234567"],
  ["national ID", `type="text"`, "National ID", "AB123456C"],
  ["tax ID", `type="text"`, "Tax ID", "12-3456789"],
];

const secretForm = (): string => `
  <form>
    <label for="first">First Name</label><input id="first" type="text">
    ${SECRETS.map(([, attrs, label], i) => `<label for="s${String(i)}">${label}</label><input id="s${String(i)}" ${attrs}>`).join("\n")}
    <label for="notes">Anything else we should know?</label><textarea id="notes"></textarea>
  </form>
`;

const input = (id: string): HTMLInputElement => document.getElementById(id) as HTMLInputElement;

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 32));
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("secrets are never filled or saved", () => {
  it.each(SECRETS.map(([name], i) => [name, i] as const))("%s", async (_name, i) => {
    document.body.innerHTML = secretForm();
    const plan = compileFillPlan(extractFormGraph(document), vault, "example.com");
    await actuatePlan(plan, { vault });
    expect(input("first").value).toBe("Alex");
    expect(input(`s${String(i)}`).value).toBe("");
    expect(plan.slots.find((s) => s.node.rawId === `s${String(i)}`)?.action).toBe("sensitive");

    const typed = SECRETS[i]![3];
    input(`s${String(i)}`).value = typed;
    const saved = captureSubmission(document, plan, "https://example.com/apply", "Apply", "app-1");
    expect(saved?.answers.map((a) => a.question)).toEqual(["First Name"]);
    expect(JSON.stringify(saved)).not.toContain(typed);
  });

  it("drops a card number or SSN typed into an ordinary field", () => {
    for (const typed of ["4111 1111 1111 1111", "078-05-1120"]) {
      document.body.innerHTML = secretForm();
      const plan = compileFillPlan(extractFormGraph(document), vault, "example.com");
      input("first").value = "Alex";
      input("notes").value = typed;
      const saved = captureSubmission(document, plan, "https://example.com/apply", "Apply", "app-1");
      expect(saved?.answers.map((a) => a.question)).toEqual(["First Name"]);
    }
  });

  it("leaves a sign-in form alone", async () => {
    document.body.innerHTML = `
      <form>
        <label for="email">Email</label><input id="email" type="email" autocomplete="username">
        <label for="pw">Password</label><input id="pw" type="password" autocomplete="current-password">
      </form>
    `;
    const graph = extractFormGraph(document);
    const plan = compileFillPlan(graph, vault, "example.com");
    await actuatePlan(plan, { vault });
    expect(graph.signIn).toBe(true);
    expect(plan.slots).toEqual([]);
    expect(input("email").value).toBe("");

    input("email").value = "alex.rivera@example.com";
    input("pw").value = "hunter2-hunter2";
    expect(captureSubmission(document, plan, "https://example.com/login", "Sign in", "app-1")).toBeUndefined();
  });
});
