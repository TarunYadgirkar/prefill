// The cases of GitHub issue #3 that are about Fill, Undo and Review on one page, by their number.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VaultDocument } from "@prefill/engine";
import { input, makeVault, openPage, shownText, until, valueOf, wait, type TestPage } from "./page";

const at = <T extends HTMLElement = HTMLInputElement>(id: string): T => document.getElementById(id) as unknown as T;
const yesNo = (name: string, question: string): string =>
  `<fieldset><legend>${question}</legend>${["Yes", "No"].map((o) => `<label><input type="radio" name="${name}" value="${o}"> ${o}</label>`).join("")}</fieldset>`;
const list = (id: string, label: string, ...options: string[]): string =>
  `<label for="${id}">${label}</label><select id="${id}"><option value="">Select...</option>${options.map((o) => `<option>${o}</option>`).join("")}</select>`;
const picked = (name: string): string => document.querySelector<HTMLInputElement>(`input[name="${name}"]:checked`)?.value ?? "";

function withEverything(): VaultDocument {
  const vault = makeVault({
    emails: ["alex.rivera@example.com", "arivera@example.org", "alex@example.net"],
    custom: [
      { label: "Work authorization", value: "Yes" },
      { label: "Sponsorship", value: "No" },
    ],
  });
  vault.resumes.push({ id: "r1", label: "Systems", fileName: "systems.pdf", mimeType: "application/pdf", sizeBytes: 4, sha256: "one", isDefault: true });
  return vault;
}

let page: TestPage | undefined;
beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 60, 200, 32));
});
afterEach(() => {
  page?.close();
  page = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const pill = (): string => page!.root.querySelector(".pf-pill")?.textContent ?? "";
async function fill(): Promise<void> {
  await until(() => pill().includes("Undo"), () => page!.click(".pf-pill-primary"));
}
async function undo(): Promise<void> {
  await until(() => !pill().includes("Undo"), () => page!.click(".pf-pill-secondary"));
  await wait(60);
}

const press = (id: string, key: string): void => void at(id).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, composed: true }));
// By keyboard, because happy-dom shows clicks inside a closed shadow root to the page.
async function pick(id: string, value: string): Promise<void> {
  at(id).blur();
  at(id).focus();
  const rows = await until(() => {
    const all = [...page!.root.querySelectorAll(".pf-picker-item")].map(shownText);
    return all.length > 0 && all;
  });
  for (let i = 0; i <= rows.findIndex((row) => row.includes(value)); i += 1) press(id, "ArrowDown");
  press(id, "Enter");
  await wait(20);
}

const FORM =
  input("first", "First name") + input("mail", "Email") + input("tel", "Phone", 'type="tel"') +
  list("auth", "Are you legally authorized to work in the United States?", "Yes", "No") +
  yesNo("visa", "Will you need visa sponsorship?") + input("cv", "Resume", 'type="file"');
const filledForm = (): unknown[] => [valueOf("first"), valueOf("mail"), valueOf("tel"), at<HTMLSelectElement>("auth").value, picked("visa"), at("cv").files?.[0]?.name ?? ""];

describe("Undo", () => {
  it("05: puts every kind of field back, also one changed in the picker after Fill", async () => {
    page = await openPage(`<form>${FORM}</form>`, withEverything());
    const before = filledForm();
    await fill();
    expect(filledForm()).toEqual(["Alex", "alex.rivera@example.com", "+1 (510) 555-0134", "Yes", "No", "systems.pdf"]);

    await pick("mail", "arivera@example.org");
    expect(valueOf("mail")).toBe("arivera@example.org");
    await undo();
    expect(filledForm()).toEqual(before);
  });

  it("05: puts back what was typed before a pick", async () => {
    page = await openPage(`<form>${FORM}</form>`, withEverything());
    at("mail").value = "typed@example.net";
    await pick("mail", "arivera@example.org");
    expect(valueOf("mail")).toBe("arivera@example.org");
    at("mail").dispatchEvent(new Event("pointerover", { bubbles: true }));
    page.click(".pf-field-undo");
    expect(valueOf("mail")).toBe("typed@example.net");
  });

  it("05: goes back past two picks in a row, but keeps a pick from before Fill", async () => {
    page = await openPage(`<form>${FORM}</form>`, withEverything());
    await fill();
    await pick("mail", "arivera@example.org");
    await pick("mail", "alex@example.net");
    await undo();
    expect([valueOf("first"), valueOf("mail"), valueOf("tel")]).toEqual(["", "", ""]);

    await pick("mail", "arivera@example.org");
    await fill();
    await undo();
    expect([valueOf("first"), valueOf("mail"), valueOf("tel")]).toEqual(["", "arivera@example.org", ""]);
  });

  it("06: keeps every answer corrected by hand after Fill", async () => {
    page = await openPage(`<form>${FORM}</form>`, withEverything());
    await fill();
    at("mail").value = "corrected@example.net";
    at<HTMLSelectElement>("auth").value = "No";
    document.querySelector<HTMLInputElement>('input[name="visa"][value="Yes"]')!.click();
    const mine = new DataTransfer();
    mine.items.add(new File(["mine"], "my-own.pdf", { type: "application/pdf" }));
    at("cv").files = mine.files;
    await undo();
    expect(filledForm()).toEqual(["", "corrected@example.net", "", "No", "Yes", "my-own.pdf"]);
  });
});
