import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import labels from "../fixtures/secret-labels.json";
import { actuatePlan, captureSubmission, compileFillPlan, extractFormGraph, vaultFromLegacyPerson } from "../src/index";
import { isSensitiveLabel } from "../src/schema/secrets";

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
  ["SS#", `type="text"`, "SS#", "078051120"],
  ["last 4 of SSN", `type="text"`, "Last 4 digits of your social", "1120"],
  ["passphrase", `type="text"`, "Passphrase", "hunter2 hunter2"],
  ["card number", `type="text" autocomplete="cc-number"`, "Card number", "4111 1111 1111 1111"],
  ["card code", `type="text"`, "Security code (CVV)", "123"],
  ["name on card", `type="text"`, "Name on card", "ALEX M RIVERA"],
  ["card first name (Jotform)", `type="text"`, "First Name Credit Card First Name", "ALEX"],
  ["card last name", `type="text"`, "Credit card last name", "RIVERA"],
  ["cardholder", `type="text"`, "Cardholder", "ALEX M RIVERA"],
  ["name on credit card", `type="text"`, "Name (as it appears on your credit card)", "ALEX M RIVERA"],
  ["name then card", `type="text"`, "First name (credit card)", "ALEX"],
  ["snake-case card name", `type="text"`, "Credit_card_last_name", "RIVERA"],
  ["cc first name", `type="text"`, "CC First Name", "ALEX"],
  ["Spanish cardholder", `type="text"`, "Titular de la tarjeta", "ALEX RIVERA"],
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

it("protects a card expiry but not the French word for experience", async () => {
  const { isSensitiveLabel } = await import("../src/index");
  expect(isSensitiveLabel("Combien d'années d'expérience as-tu dans ce domaine ?")).toBe(false);
  for (const label of ["Exp", "Exp.", "Exp date", "MM/YY exp"]) expect(isSensitiveLabel(label), label).toBe(true);
});

it("protects an employer ID number but not the German word ein", async () => {
  const { isSensitiveLabel } = await import("../src/index");
  for (const label of ["Bitte geben Sie eine gültige Telefonnummer ein.", "Bitte laden Sie Ihren Lebenslauf und ein kurzes Anschreiben hoch"]) {
    expect(isSensitiveLabel(label), label).toBe(false);
  }
  for (const label of [
    "EIN", "ein", "Employer EIN", "employer ein", "ein number", "Your EIN (required)", "Bitte geben Sie Ihre EIN ein", "Bitte EIN eingeben",
    "Bitte geben Sie die Nummer ein ein", "Tragen Sie Ihre Daten ein ein_number ein number",
  ]) {
    expect(isSensitiveLabel(label), label).toBe(true);
  }
});

it("protects German ID, bank and code questions", async () => {
  const { isSensitiveLabel } = await import("../src/index");
  for (const what of ["Steuer-ID", "Steueridentifikationsnummer", "Sozialversicherungsnummer", "Reisepassnummer", "Bankverbindung", "Bestätigungscode"]) {
    expect(isSensitiveLabel(`Bitte geben Sie Ihre ${what} ein.`), what).toBe(true);
  }
});

it.each([
  `<label for="a">Enter the code we sent you</label><textarea id="a" autocomplete="one-time-code"></textarea>`,
  `<label for="a">Membership number</label><input id="a" name="ssn" autocomplete="country">`,
])("protects a field its label does not give away: %s", (html) => {
  document.body.innerHTML = `<form>${html}</form>`;
  expect(extractFormGraph(document).nodes[0]!.sensitive).toBe(true);
});

describe("secrets are never filled or saved", () => {
  // SecretGuardTests.swift reads the same list.
  it("sorts the labels shared with the Swift guard", () => {
    expect(labels.secret.filter((label) => !isSensitiveLabel(label, true))).toEqual([]);
    expect(labels.ordinary.filter((label) => isSensitiveLabel(label, true))).toEqual([]);
  });

  it.each(["First name", "Name as it appears on your ID card", "Last name (as on your student card)"])("still fills %j", async (label) => {
    document.body.innerHTML = `<form><label for="n">${label}</label><input id="n" type="text"></form>`;
    const plan = compileFillPlan(extractFormGraph(document), vault, "example.com");
    expect(plan.slots[0]?.action).not.toBe("sensitive");
  });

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

  // "Name (as stated in your passport)" is a name field. The hint must never unprotect a field that asks for a secret.
  it.each(SECRETS.map(([name], i) => [name, i] as const))("%s stays protected beside a passport hint", async (_name, i) => {
    const [, attrs, label, typed] = SECRETS[i]!;
    document.body.innerHTML = `
      <form>
        <label for="first">First name (as stated in your passport)</label><input id="first" type="text">
        <label for="a">${label} (as stated in your passport)</label><input id="a" ${attrs}>
        <label for="b">Name and ${label} as in your passport</label><input id="b" ${attrs}>
        <label for="c">Name as ${label} in passport</label><input id="c" ${attrs}>
      </form>
    `;
    const plan = compileFillPlan(extractFormGraph(document), vault, "example.com");
    await actuatePlan(plan, { vault });
    expect(input("first").value).toBe("Alex");
    for (const id of ["a", "b", "c"]) {
      expect(input(id).value).toBe("");
      expect(plan.slots.find((slot) => slot.node.rawId === id)?.action).toBe("sensitive");
      input(id).value = typed;
    }
    const saved = captureSubmission(document, plan, "https://example.com/apply", "Apply", "app-1");
    expect(JSON.stringify(saved)).not.toContain(typed);
  });

  it.todo("fills 'Surname as it appears on your passport' on a real field, where the label arrives joined with the field's id");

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

  it("fills only the email on a sign-in form and saves nothing", async () => {
    document.body.innerHTML = `
      <form>
        <label for="email">Email Address</label><input id="email" type="text" autocomplete="email">
        <label for="pw">Password</label><input id="pw" type="password" autocomplete="current-password">
        <label for="bot">Leave blank</label><input id="bot" type="text">
      </form>
    `;
    const graph = extractFormGraph(document);
    const plan = compileFillPlan(graph, vault, "example.com");
    await actuatePlan(plan, { vault });
    expect(graph.signIn).toBe(true);
    expect(plan.slots.map((s) => s.node.element.id)).toEqual(["email"]);
    expect(input("email").value).toBe("alex.rivera@example.com");
    expect(input("pw").value).toBe("");
    expect(input("bot").value).toBe("");

    input("pw").value = "hunter2-hunter2";
    expect(captureSubmission(document, plan, "https://example.com/login", "Sign in", "app-1")).toBeUndefined();
  });

  // Input attributes as the live sign-in pages ship them.
  const SIGN_IN_PAGES: readonly (readonly [string, string])[] = [
    ["GitHub", `<label for="id">Username or email address</label><input id="id" name="login" type="text" autocomplete="username">
      <label for="pw">Password</label><input id="pw" type="password" autocomplete="current-password">`],
    ["Notion", `<label for="id">Email</label><input id="id" type="email" autocomplete="username">
      <input id="pw" type="password" autocomplete="current-password">`],
    ["LinkedIn", `<label for="id">Email or phone</label><input id="id" type="email" autocomplete="username webauthn">
      <label for="pw">Password</label><input id="pw" type="password" autocomplete="current-password">`],
    ["Microsoft", `<label for="id">Email or phone number</label><input id="id" type="email" autocomplete="username webauthn">`],
    ["Google", `<label for="id">Email or phone</label><input id="id" name="identifier" type="text" autocomplete="username">
      <input id="pw" name="hiddenPassword" type="password" aria-hidden="true">`],
    ["Amazon", `<label for="id">Enter mobile number or email</label><input id="id" name="email" type="text" autocomplete="webauthn">
      <input id="pw" name="password" type="password">`],
  ];

  for (const [site, html] of SIGN_IN_PAGES) {
    it(`fills the account email on ${site}'s sign-in page`, async () => {
      document.body.innerHTML = `<form>${html}</form>`;
      const graph = extractFormGraph(document);
      const plan = compileFillPlan(graph, vault, "example.com");
      await actuatePlan(plan, { vault });
      expect(graph.signIn).toBe(true);
      expect(plan.slots.map((s) => [s.node.element.id, s.slot.kind])).toEqual([["id", "identity.email"]]);
      expect(input("id").value).toBe("alex.rivera@example.com");
    });
  }

  it("leaves a plain username box alone", () => {
    document.body.innerHTML = `<form><label for="id">Username</label><input id="id" type="text" autocomplete="username">
      <label for="pw">Password</label><input id="pw" type="password" autocomplete="current-password"></form>`;
    expect(compileFillPlan(extractFormGraph(document), vault, "example.com").slots).toEqual([]);
  });
});

describe("ordinary questions near protected words", () => {
  const actions = (html: string): string[] => {
    document.body.innerHTML = `<form>${html}</form>`;
    return compileFillPlan(extractFormGraph(document), vault, "example.com").slots.map((s) => s.action);
  };
  const choice = (question: string): string =>
    `<fieldset><legend>${question}</legend><label><input type="radio" name="q" value="1"> Yes</label><label><input type="radio" name="q" value="0"> No</label></fieldset>`;

  it("protects the Social Security box but not the address group after it", () => {
    const html = `<label for="s">Social Security Number</label><input id="s"><fieldset><legend>Address</legend><input aria-label="City"></fieldset>`;
    expect(actions(html)).toEqual(["sensitive", expect.not.stringMatching("sensitive")]);
  });

  it("does not carry an expiry warning into the next section", () => {
    const html = `<fieldset><legend>1. Biodata</legend><label for="v">Visa Expiry Date:</label><input id="v"><span>Visa Expiry Date is required.</span></fieldset>
      <fieldset><legend>2. Current Employment</legend><label for="e">Current Employer:</label><input id="e"></fieldset>`;
    expect(actions(html)).toEqual(["sensitive", expect.not.stringMatching("sensitive")]);
  });

  it.each([
    "Are you legally eligible for employment in the United States? You must complete the employment eligibility verification document upon hire.",
    "Are you authorized to work without sponsorship, including after the expiration of any temporary work authorization?",
  ])("does not protect %j", (question) => {
    expect(actions(choice(question))).not.toEqual(["sensitive"]);
  });

  it.each(["Where is your card verification code printed?", "Did you receive the verification code?"])("still protects %j", (question) => {
    expect(actions(choice(question))).toEqual(["sensitive"]);
  });

  it("does not read a code word out of a random id (Ashby)", () => {
    expect(actions(`<label for="x">Phone Number</label><input id="x" type="tel" name="f30e44c3-5109-4c70-b2fa-a2d70b2ea6bb">`)).toEqual(["fill"]);
  });
});
