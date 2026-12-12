import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { actuatePlan, compileFillPlan, extractFormGraph, vaultFromLegacyPerson } from "../src/index";

const vault = vaultFromLegacyPerson({
  name: { given: "Alex", family: "Rivera" },
  emails: ["alex.rivera@example.com"],
  phones: ["5105550134"],
  addresses: [{ street: "2400 Durant Ave", city: "Berkeley", state: "CA", postalCode: "94704", country: "United States" }],
  links: [],
  custom: [],
});

// Mirrors Airtable's select: a focusable combobox box that, on click, focuses a search box owning a listbox.
function airtableSelect(id: string, label: string, options: string[]): string {
  return `<span id="l-${id}">${label}</span><div id="${id}" role="combobox" tabindex="0" aria-expanded="false" aria-labelledby="l-${id}" data-options="${options.join("|")}"><span></span></div>`;
}

function wireAirtableSelects(): void {
  for (const trigger of document.querySelectorAll<HTMLElement>("[data-options]")) {
    trigger.addEventListener("click", () => {
      document.getElementById(`pop-${trigger.id}`)?.remove();
      const pop = document.createElement("div");
      pop.id = `pop-${trigger.id}`;
      const opts = ["", ...trigger.dataset.options!.split("|")]
        .map((o, i) => `<li id="${trigger.id}-o${i}" role="option">${o}</li>`)
        .join("");
      pop.innerHTML = `<input type="search" role="combobox" aria-controls="${trigger.id}-lb"><ul id="${trigger.id}-lb" role="listbox">${opts}</ul>`;
      document.body.append(pop);
      for (const li of pop.querySelectorAll("li")) {
        li.addEventListener("click", () => {
          trigger.querySelector("span")!.textContent = li.textContent;
          pop.remove();
        });
      }
      pop.querySelector("input")!.focus();
    });
  }
}

async function fill(html: string): Promise<void> {
  document.body.innerHTML = `<form>${html}</form>`;
  wireAirtableSelects();
  const plan = compileFillPlan(extractFormGraph(document), vault, "airtable.com");
  await actuatePlan(plan, { vault });
}

const shown = (id: string): string => document.getElementById(id)!.textContent.trim();
const value = (id: string): string => (document.getElementById(id) as HTMLInputElement).value;

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 32));
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("Airtable-style selects", () => {
  it("picks the state and the ISO-3 country", async () => {
    await fill(airtableSelect("st", "State", ["AK", "AL", "CA", "NY"]) + airtableSelect("co", "Country", ["USA", "CAN", "MEX", "GBR"]));
    expect(shown("st")).toBe("CA");
    expect(shown("co")).toBe("USA");
  });

  it("leaves a select it already has a value for", async () => {
    await fill(airtableSelect("st", "State", ["AK", "CA"]));
    document.querySelector("#st span")!.textContent = "AK";
    const plan = compileFillPlan(extractFormGraph(document), vault, "airtable.com");
    await actuatePlan(plan, { vault });
    expect(shown("st")).toBe("AK");
  });
});

describe("questions that look like profile fields but are not", () => {
  it("leaves an 'If International' follow-up", async () => {
    await fill(`<label for="c">City</label><input id="c" type="text"><label for="i">If International, where are you located?</label><input id="i" type="text">`);
    expect(value("c")).toBe("Berkeley");
    expect(value("i")).toBe("");
  });

  it("still fills an academic discipline", async () => {
    const v = vaultFromLegacyPerson({
      name: { given: "Alex", family: "Rivera" },
      emails: [],
      phones: [],
      addresses: [],
      links: [],
      custom: [{ label: "Major", value: "Computer Science" }],
    });
    document.body.innerHTML = `<form><label for="d">Academic discipline</label><input id="d" type="text"></form>`;
    await actuatePlan(compileFillPlan(extractFormGraph(document), v, "airtable.com"), { vault: v });
    expect(value("d")).toBe("Computer Science");
  });

  it("does not put a major into a work-discipline question", async () => {
    const v = vaultFromLegacyPerson({
      name: { given: "Alex", family: "Rivera" },
      emails: [],
      phones: [],
      addresses: [],
      links: [],
      custom: [{ label: "Major", value: "Computer Science" }],
    });
    expect(v.education[0]?.major).toBe("Computer Science");
    document.body.innerHTML = `<form><label for="d">What discipline within communications does the majority of your work fall into?</label><input id="d" type="text"></form>`;
    await actuatePlan(compileFillPlan(extractFormGraph(document), v, "airtable.com"), { vault: v });
    expect(value("d")).toBe("");
  });
});

describe("work authorization wording", () => {
  it("answers 'Work Authorization in USA'", async () => {
    const v = vaultFromLegacyPerson({
      name: { given: "Alex", family: "Rivera" },
      emails: [],
      phones: [],
      addresses: [],
      links: [],
      custom: [{ label: "Work authorization", value: "Yes" }],
    });
    document.body.innerHTML = `<form><label for="w">Work Authorization in USA</label><select id="w"><option value="">Select</option><option>Yes</option><option>No</option></select></form>`;
    const plan = compileFillPlan(extractFormGraph(document), v, "airtable.com");
    expect(plan.slots[0]?.slot.kind).toBe("workAuth.authorized");
    await actuatePlan(plan, { vault: v });
    expect(value("w")).toBe("Yes");
  });
});

describe("apparel sizes", () => {
  it("does not decline a t-shirt size that mentions gender", () => {
    document.body.innerHTML = `<form><label for="t">What is your t-shirt size? (Adult gender-neutral)</label><select id="t"><option value="">Select</option><option>S</option><option>M</option><option>Prefer not to say</option></select></form>`;
    const plan = compileFillPlan(extractFormGraph(document), vault, "airtable.com");
    expect(plan.slots[0]?.slot.kind).not.toBe("demographic");
  });
});

describe("Airtable-style dropzones", () => {
  it("drops the resume on a dropzone with no file input", async () => {
    const v = vaultFromLegacyPerson({ name: { given: "Alex", family: "Rivera" }, emails: [], phones: [], addresses: [], links: [], custom: [] });
    v.resumes.push({ id: "r1", fileName: "alex.pdf", mimeType: "application/pdf", label: "Resume" } as never);
    document.body.innerHTML = `<form><div><span>Resume</span></div><div><div tabindex="0" role="button" id="z"><span>Drop files here or click to browse</span></div></div></form>`;
    const dropped: string[] = [];
    document.getElementById("z")!.addEventListener("drop", (e) => {
      dropped.push(...[...((e as DragEvent).dataTransfer?.files ?? [])].map((f) => f.name));
    });
    const graph = extractFormGraph(document);
    expect(graph.nodes[0]?.control).toBe("file");
    const plan = compileFillPlan(graph, v, "airtable.com");
    const loadResume = () => Promise.resolve({ fileName: "alex.pdf", mimeType: "application/pdf", bytes: new Uint8Array([37, 80, 68, 70]) });
    await actuatePlan(plan, { vault: v, loadResume });
    expect(dropped).toEqual(["alex.pdf"]);

    const again = compileFillPlan(extractFormGraph(document), v, "airtable.com");
    await actuatePlan(again, { vault: v, loadResume });
    expect(dropped).toEqual(["alex.pdf"]);
  });
});
