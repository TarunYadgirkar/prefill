// Lever's location box: results load 500 ms after a keydown, and only a picked row fills the
// hidden selectedLocation input Lever submits.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { actuatePlan, compileFillPlan, extractFormGraph, vaultFromLegacyPerson } from "../src/index";

const vault = vaultFromLegacyPerson({
  name: { given: "Alex", family: "Rivera" },
  emails: ["alex.rivera@example.com"],
  phones: [],
  addresses: [{ street: "", city: "Berkeley", state: "CA", postalCode: "", country: "United States" }],
  links: [],
  custom: [],
});

const LEVER_FORM = `<form><ul>
<li class="application-question resume"><label><div class="application-label">Resume/CV <span class="required">✱</span></div>
<div class="application-field"><a href="#" class="postings-btn visible-resume-upload"><span class="default-label">ATTACH RESUME/CV</span>
<input class="application-file-input invisible-resume-upload" id="resume-upload-input" name="resume" tabindex="-1" type="file"></a>
<span class="resume-upload-failure" style="display:none"><div class="resume-upload-label">Couldn't auto-read resume.</div></span></div></label></li>
<li class="application-question"><label><div class="application-label">Current location <span class="required">✱</span></div>
<div class="application-field"><input class="location-input" id="location-input" type="text" maxlength="100" name="location" required>
<input id="selected-location" type="hidden" name="selectedLocation">
<div class="dropdown-container" style="display:none"><div class="dropdown-results"></div>
<div class="dropdown-no-results">No location found. Try entering a different location</div></div></div></label></li>
</ul></form>`;

const RESULTS = ["Berkeley, California, United States", "Berkeley, Missouri, United States"];

function mountLever(): { input: HTMLInputElement; selected: HTMLInputElement } {
  document.body.innerHTML = LEVER_FORM;
  const input = document.getElementById("location-input") as HTMLInputElement;
  const selected = document.getElementById("selected-location") as HTMLInputElement;
  const results = document.querySelector(".dropdown-results")!;
  let timer: ReturnType<typeof setTimeout> | undefined;
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "Enter") return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      results.innerHTML = "";
      if (!input.value) return;
      RESULTS.forEach((name, i) => {
        results.insertAdjacentHTML("beforeend", `<div class="dropdown-location" id="location-${String(i)}">${name}</div>`);
      });
    }, 500);
  });
  document.addEventListener("mousedown", (e) => {
    const row = (e.target as Element).closest(".dropdown-location");
    if (!row) return;
    input.value = row.textContent ?? "";
    selected.value = JSON.stringify({ name: row.textContent });
    results.innerHTML = "";
  });
  return { input, selected };
}

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 32));
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("Lever application form", () => {
  it("reads labels without the button, menu and error text inside them", () => {
    mountLever();
    const labels = extractFormGraph(document).nodes.map((n) => [n.rawName, n.label]);
    expect(labels).toEqual([
      ["resume", "Resume/CV ✱"],
      ["location", "Current location ✱"],
    ]);
  });

  it("picks the location from Lever's dropdown so selectedLocation is set", async () => {
    const { input, selected } = mountLever();
    const plan = compileFillPlan(extractFormGraph(document), vault, "jobs.lever.co");
    expect(plan.slots.find((s) => s.node.rawName === "location")?.node.control).toBe("combobox");
    const res = await actuatePlan(plan, { vault });
    expect(input.value).toBe("Berkeley, California, United States");
    expect(JSON.parse(selected.value)).toEqual({ name: "Berkeley, California, United States" });
    expect([...res.appliedValues.values()]).toContain("Berkeley, California, United States");
  });
});
