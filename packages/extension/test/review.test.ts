import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { input, makeVault, openPage, shownText, until, valueOf, wait, type TestPage } from "./page";

let page: TestPage;

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 60, 240, 34));
});

afterEach(() => {
  page.close();
  vi.restoreAllMocks();
});

const FORM = `<form><div id="new"></div>${input("email", "Email", 'type="email"')}${input("salary", "Desired salary")}
  ${input("notice", "Notice period")}<label for="cv">Resume</label><input id="cv" type="file"></form>`;

// A page question that shows up while the panel is open, and gets clicked into.
async function revealQuestion(): Promise<void> {
  document.getElementById("new")!.innerHTML = input("team", "Which team interests you?");
  document.getElementById("team")!.focus();
  document.getElementById("team")!.dispatchEvent(new FocusEvent("focusin", { bubbles: true, composed: true }));
  await wait(60);
}

it("puts typed answers in the questions they were typed for when the form gains a question", async () => {
  page = await openPage(FORM);
  await page.openReview();
  page.answer("Desired salary", "100000");
  page.answer("Notice period", "2 weeks");
  await revealQuestion();
  page.click(".pf-commit-btn");
  await until(() => valueOf("email"));
  expect([valueOf("team"), valueOf("salary"), valueOf("notice")]).toEqual(["", "100000", "2 weeks"]);
});

it("takes a double click on Fill, and one on Undo in the same place, as one click", async () => {
  page = await openPage(FORM);
  await page.openReview();
  const isFilled = (): boolean => page.root.querySelector(".pf-title")!.textContent!.startsWith("Filled");
  page.click(".pf-commit-btn");
  await until(isFilled);
  page.click(".pf-commit-btn");
  await wait(100);
  expect(valueOf("email")).toBe("alex.rivera@example.com");
  await until(() => !isFilled(), () => page.click(".pf-commit-btn"));
  page.click(".pf-commit-btn");
  await wait(100);
  expect(valueOf("email")).toBe("");
});

it("keeps typed answers with their questions when another resume is picked in the panel", async () => {
  const vault = makeVault();
  const pdf = { mimeType: "application/pdf", sizeBytes: 1, sha256: "x" };
  vault.resumes = [
    { ...pdf, id: "a", label: "A", fileName: "Alex_A.pdf", isDefault: true },
    { ...pdf, id: "b", label: "B", fileName: "Alex_B.pdf", isDefault: false },
  ];
  page = await openPage(FORM, vault);
  await page.openReview();
  page.answer("Desired salary", "100000");
  page.answer("Notice period", "2 weeks");
  await revealQuestion();
  page.click(".pf-swap-btn");
  await until(() => page.root.querySelector(".pf-drawer")?.textContent?.includes("Which team interests you?"));
  const shown = [...page.root.querySelectorAll(".pf-row")].map((r) => [r.querySelector(".pf-row-label")?.textContent, r.querySelector<HTMLInputElement>(".pf-input")?.value]);
  expect(shown).toEqual([["Which team interests you?", ""], ["Desired salary", "100000"], ["Notice period", "2 weeks"]]);
  page.click(".pf-commit-btn");
  await until(() => (document.getElementById("cv") as HTMLInputElement).files?.length);
  expect([valueOf("team"), valueOf("salary"), valueOf("notice")]).toEqual(["", "100000", "2 weeks"]);
  expect((document.getElementById("cv") as HTMLInputElement).files![0]!.name).toBe("Alex_B.pdf");
  await until(() => page.mutations.filter((m) => m.kind === "upsertFact").length === 2);
  expect(page.mutations.flatMap((m) => (m.kind === "upsertFact" ? [[m.label, m.value]] : []))).toEqual([
    ["Desired salary", "100000"],
    ["Notice period", "2 weeks"],
  ]);
});

it("fills an answer saved from Review the next time the same form opens", async () => {
  const AUTH = "Are you legally authorized to work in the United States?";
  const form = `<form>${input("email", "Email", 'type="email"')}${input("phone", "Phone number", 'type="tel"')}
    <label for="auth">${AUTH}</label><select id="auth"><option value="">Select...</option><option>Yes</option><option>No</option></select>
    ${input("school", "School")}</form>`;
  const answers = { phone: "(510) 555-0134", auth: "Yes", school: "UC Berkeley" };
  const vault = makeVault({ phones: [] });
  page = await openPage(form, vault);
  await page.openReview();
  page.answer("Phone number", answers.phone);
  page.answer(AUTH, answers.auth);
  page.answer("School", answers.school);
  page.click(".pf-commit-btn");
  await until(() => vault.facts.length === 3);
  page.close();

  page = await openPage(form, vault);
  await until(() => valueOf("email"), () => page.click(".pf-pill-primary"));
  await until(() => valueOf("phone"));
  expect({ phone: valueOf("phone"), auth: valueOf("auth"), school: valueOf("school") }).toEqual(answers);
});

it("shows the answers a self-identification question will get, not always 'Decline'", async () => {
  page = await openPage(`<form>${input("email", "Email", 'type="email"')}
    <label for="gender">Gender</label><select id="gender"><option value="">Select...</option><option>Woman</option><option>Man</option><option>I don't wish to answer</option></select>
    <label for="race">Race</label><select id="race"><option value="">Select...</option><option>Asian</option><option>White</option><option>I don't wish to answer</option></select>
    </form>`);
  await page.openReview();
  const row = [...page.root.querySelectorAll(".pf-ledger-row")].find((el) => el.textContent!.includes("Self-identification (2)"))!;
  expect(shownText(row.querySelector(".pf-row-value"))).toBe("I don't wish to answer");
});

it("says that a self-identification question with a searchable dropdown may get No", async () => {
  page = await openPage(`<form>${input("first", "First name")}<label for="vet">Are you a veteran?</label><input id="vet" role="combobox"></form>`);
  await page.openReview();
  const row = [...page.root.querySelectorAll(".pf-ledger-row")].find((el) => el.textContent!.includes("Self-identification (1)"))!;
  expect(shownText(row.querySelector(".pf-row-value"))).toBe("Decline, or No if that is not offered");
});

const choice = (which: string): string => `Which type of engineering work are you most excited to do at Acme? Select your ${which} choice.`;

it("keeps an answer from Review to its own question when another one starts the same", async () => {
  const vault = makeVault();
  const form = `<form>${input("email", "Email", 'type="email"')}${input("name", "Full name")}${input("one", choice("first"))}${input("two", choice("second"))}</form>`;
  page = await openPage(form, vault);
  await page.openReview();
  page.answer(choice("first"), "Compilers");
  page.click(".pf-commit-btn");
  await until(() => vault.facts.length === 1);
  page.close();

  page = await openPage(form, vault);
  await until(() => valueOf("email"), () => page.click(".pf-pill-primary"));
  await until(() => valueOf("one"));
  expect([valueOf("one"), valueOf("two")]).toEqual(["Compilers", ""]);
});

it("leaves a box whose question ends differently by the time Review is confirmed", async () => {
  page = await openPage(`<form>${input("email", "Email", 'type="email"')}${input("one", choice("first"))}</form>`);
  await page.openReview();
  page.answer(choice("first"), "Compilers");
  document.querySelector("label[for=one]")!.textContent = choice("second");
  page.click(".pf-commit-btn");
  await until(() => valueOf("email"));
  await wait(100);
  expect(valueOf("one")).toBe("");
});

it("saves only the readable part of a name that a page made endless", async () => {
  const name = `What is your notice period?${"\u200b".repeat(5000)}`;
  page = await openPage(`<form>${input("email", "Email", 'type="email"')}<input name="${name}"></form>`);
  await page.openReview();
  page.answer(name, "2 weeks");
  page.click(".pf-commit-btn");
  await until(() => page.mutations.some((m) => m.kind === "upsertFact"));
  expect(page.mutations.flatMap((m) => (m.kind === "upsertFact" ? [m.label] : []))).toEqual(["What is your notice period?"]);
});
