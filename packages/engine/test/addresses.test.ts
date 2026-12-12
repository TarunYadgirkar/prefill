// Two saved addresses (home and dorm): every part of a split address form must come from the same one.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { actuatePlan, compileFillPlan, extractFormGraph, vaultFromLegacyPerson } from "../src/index";

const vault = vaultFromLegacyPerson({
  name: { given: "Alex", family: "Rivera" },
  emails: ["alex.rivera@example.com"],
  phones: [],
  addresses: [
    { street: "100 Test Ranch Rd", city: "San Ramon", state: "CA", postalCode: "94582", country: "United States" },
    { street: "2650 Durant Ave", street2: "Room 312", city: "Berkeley", state: "CA", postalCode: "94720", country: "United States" },
  ],
  links: [],
  custom: [],
});

const text = (id: string, label: string): string => `<label for="${id}">${label}</label><input id="${id}" type="text">`;
const value = (id: string): string => (document.getElementById(id) as HTMLInputElement).value;

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 32));
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("two saved addresses", () => {
  it("leaves line 2 empty when the address used for line 1 has none", async () => {
    document.body.innerHTML = `<form>${text("a1", "Address line 1")}${text("a2", "Address line 2")}${text("c", "City")}${text("z", "ZIP code")}</form>`;
    const plan = compileFillPlan(extractFormGraph(document), vault, "example.com");
    await actuatePlan(plan, { vault });
    expect([value("a1"), value("a2"), value("c"), value("z")]).toEqual(["100 Test Ranch Rd", "", "San Ramon", "94582"]);
  });

  it("offers both addresses on the city field", () => {
    document.body.innerHTML = `<form>${text("c", "City")}</form>`;
    const plan = compileFillPlan(extractFormGraph(document), vault, "example.com");
    expect(plan.slots[0]!.alternatives.map((a) => a.value)).toEqual(["San Ramon", "Berkeley"]);
  });

  it("labels each address choice by which address it is, not by its city again", () => {
    document.body.innerHTML = `<form>${text("c", "City")}</form>`;
    const plan = compileFillPlan(extractFormGraph(document), vault, "example.com");
    expect(plan.slots[0]!.alternatives.map((a) => a.provenance)).toEqual(["Vault · Current address", "Vault · Work address"]);
  });

  it("trusts the label over autocomplete=street-address on address line 2 (Smartsheet)", async () => {
    document.body.innerHTML = `<form><label for="a1">Mailing Address 1 *</label><input id="a1" autocomplete="street-address"><label for="a2">Mailing Address 2</label><input id="a2" autocomplete="street-address"></form>`;
    const plan = compileFillPlan(extractFormGraph(document), vault, "example.com");
    await actuatePlan(plan, { vault });
    expect([value("a1"), value("a2")]).toEqual(["100 Test Ranch Rd", ""]);
  });

  it.each(["Region of Origin", "State of birth", "City of birth", "Company headquarters state"])("leaves %j alone", async (label) => {
    document.body.innerHTML = `<form>${text("a", label)}</form>`;
    const plan = compileFillPlan(extractFormGraph(document), vault, "example.com");
    await actuatePlan(plan, { vault });
    expect(value("a")).toBe("");
  });

  it("fills a city-and-country box with both (Tally)", async () => {
    document.body.innerHTML = `<form>${text("a", "Location (City, Country )")}</form>`;
    const plan = compileFillPlan(extractFormGraph(document), vault, "tally.so");
    await actuatePlan(plan, { vault });
    expect(value("a")).toBe("San Ramon, United States");
  });

  it("picks the matching suggestion in an address search box (Teamtailor)", async () => {
    const home = vaultFromLegacyPerson({
      name: { given: "Alex", family: "Rivera" },
      emails: [],
      phones: [],
      addresses: [{ street: "2400 Camino Ramon", city: "San Ramon", state: "CA", postalCode: "94583", country: "United States" }],
      links: [],
      custom: [],
    });
    document.body.innerHTML = `<form><label for="loc">Address</label><input id="loc" role="combobox" aria-autocomplete="list" aria-controls="loc-list" autocomplete="street-address"><div id="loc-list" role="listbox"></div></form>`;
    const input = document.getElementById("loc") as HTMLInputElement;
    input.addEventListener("input", () => {
      const list = document.getElementById("loc-list")!;
      list.innerHTML = [
        "2400 Camino Ramon, San Ramon CA 94583, United States",
        "San Ramon CA 94583, United States",
        "2400 San Ramon Valley Blvd, San Ramon CA 94583-1602, United States",
      ].map((t, i) => `<button type="button" role="option" id="o${i}">${t}</button>`).join("");
      for (const b of list.querySelectorAll("button")) b.addEventListener("click", () => { input.value = b.textContent ?? ""; });
    });
    const plan = compileFillPlan(extractFormGraph(document), home, "career.teamtailor.com");
    await actuatePlan(plan, { vault: home });
    expect(input.value).toBe("2400 Camino Ramon, San Ramon CA 94583, United States");
  });
});
