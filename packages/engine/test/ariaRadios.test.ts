// Google Forms draws multiple-choice questions as role="radio" divs, with no native inputs.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { actuatePlan, captureSubmission, compileFillPlan, extractFormGraph, vaultFromLegacyPerson } from "../src/index";

const vault = vaultFromLegacyPerson({
  name: { given: "Alex", family: "Rivera" },
  emails: ["alex.rivera@example.com"],
  phones: [],
  addresses: [],
  links: [],
  custom: [
    { label: "Work authorization", value: "Yes" },
    { label: "Sponsorship", value: "No" },
  ],
});

function googleQuestion(id: string, question: string, answers: string[]): string {
  const radios = answers
    .map((a) => `<div class="opt"><div role="radio" aria-checked="false" aria-label="${a}" data-value="${a}" tabindex="0"></div><span>${a}</span></div>`)
    .join("");
  return `<div role="listitem"><div role="heading" id="${id}-h">${question} <span>*</span></div><div role="radiogroup" aria-labelledby="${id}-h">${radios}</div></div>`;
}

function makeClickable(): void {
  for (const group of document.querySelectorAll("[role=radiogroup]")) {
    for (const radio of group.querySelectorAll("[role=radio]")) {
      radio.addEventListener("click", () => {
        for (const other of group.querySelectorAll("[role=radio]")) other.setAttribute("aria-checked", "false");
        radio.setAttribute("aria-checked", "true");
      });
    }
  }
}

const checked = (id: string): string =>
  document.querySelector(`[aria-labelledby="${id}-h"] [role=radio][aria-checked=true]`)?.getAttribute("data-value") ?? "";

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 32));
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("ARIA radio groups", () => {
  it("answers work authorization and sponsorship on a Google Form", async () => {
    document.body.innerHTML = `<form>${googleQuestion("q1", "Are you authorized to work in the U.S.?", ["Yes", "No"])}${googleQuestion(
      "q2",
      "Will you now or in the future require visa sponsorship?",
      ["Yes", "No"],
    )}</form>`;
    makeClickable();
    const plan = compileFillPlan(extractFormGraph(document), vault, "docs.google.com");
    const res = await actuatePlan(plan, { vault });
    expect([checked("q1"), checked("q2")]).toEqual(["Yes", "No"]);
    expect(res.filledCount).toBe(2);
    expect(captureSubmission(document, plan, "https://docs.google.com/forms/x", "Form", "id-1")?.answers.map((a) => a.answer)).toEqual(["Yes", "No"]);
  });

  it("leaves a question that is already answered", async () => {
    document.body.innerHTML = `<form>${googleQuestion("q1", "Are you authorized to work in the U.S.?", ["Yes", "No"])}</form>`;
    makeClickable();
    document.querySelectorAll<HTMLElement>("[role=radio]")[1]!.setAttribute("aria-checked", "true");
    const plan = compileFillPlan(extractFormGraph(document), vault, "docs.google.com");
    await actuatePlan(plan, { vault });
    expect(checked("q1")).toBe("No");
  });

  it("counts a click the page ignored as missed", async () => {
    document.body.innerHTML = `<form>${googleQuestion("q1", "Are you authorized to work in the U.S.?", ["Yes", "No"])}</form>`;
    const plan = compileFillPlan(extractFormGraph(document), vault, "docs.google.com");
    const res = await actuatePlan(plan, { vault });
    expect(res.filledCount).toBe(0);
    expect(checked("q1")).toBe("");
  });

  it("picks from a Google Forms dropdown, which only takes a click on its open popup", async () => {
    const opts = ["", "Yes", "No"]
      .map((v, i) => `<div role="option" data-value="${v}" aria-selected="${i === 0}"><span>${v || "Choose"}</span></div>`)
      .join("");
    document.body.innerHTML = `<form><div role="listitem"><div role="heading" id="h3">Are you legally authorized to work in the United States? *</div>
      <div role="listbox" aria-expanded="false" aria-labelledby="h3">${opts}</div><div class="popup"></div></div></form>`;
    const listbox = document.querySelector<HTMLElement>("[role=listbox]")!;
    const popup = document.querySelector<HTMLElement>(".popup")!;
    listbox.addEventListener("click", () => {
      listbox.setAttribute("aria-expanded", "true");
      popup.innerHTML = ["Yes", "No"].map((v) => `<div role="option" data-value="${v}">${v}</div>`).join("");
      for (const o of popup.querySelectorAll<HTMLElement>("[role=option]")) {
        o.addEventListener("click", (ev) => {
          ev.stopPropagation();
          for (const orig of listbox.querySelectorAll("[role=option]")) {
            orig.setAttribute("aria-selected", String(orig.getAttribute("data-value") === o.getAttribute("data-value")));
          }
          listbox.setAttribute("aria-expanded", "false");
          popup.innerHTML = "";
        });
      }
    });
    const plan = compileFillPlan(extractFormGraph(document), vault, "docs.google.com");
    const res = await actuatePlan(plan, { vault });
    expect(listbox.querySelector("[aria-selected=true]")?.getAttribute("data-value")).toBe("Yes");
    expect(res.filledCount).toBe(1);
  });
});

