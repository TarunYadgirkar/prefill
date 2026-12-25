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

const home = vaultFromLegacyPerson({
  name: { given: "Alex", family: "Rivera" },
  emails: [],
  phones: ["+1 (510) 555-0134"],
  addresses: [{ street: "2400 Durant Ave", city: "Berkeley", state: "CA", postalCode: "94704", country: "United States" }],
  links: [],
  custom: [],
});
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function fillHome(html: string, wire: () => void = () => {}) {
  document.body.innerHTML = `<form>${html}</form>`;
  wire();
  const plan = compileFillPlan(extractFormGraph(document), home, "example.com");
  return { plan, res: await actuatePlan(plan, { vault: home }) };
}

const COUNTRY = `<label for="co">Country*</label><select id="co"><option value="">Select Country</option><option value="US">United States</option></select>`;
const onCountry = (then: () => void): void => document.getElementById("co")!.addEventListener("change", () => setTimeout(then, 300));

describe("pages that react to the country", () => {
  const addStates = (): void => document.getElementById("st")!.insertAdjacentHTML("beforeend", `<option value="CA">California</option><option value="NV">Nevada</option>`);

  it("picks the state once its options have loaded, and undoes it", async () => {
    const { plan, res } = await fillHome(`${COUNTRY}<label for="st">State*</label><select id="st"><option value="">Please select</option></select>`, () => onCountry(addStates));
    expect([value("co"), value("st")]).toEqual(["US", "CA"]);
    expect([res.filledCount, res.missedNodeIds]).toEqual([2, []]);
    expect(res.appliedValues.get(plan.slots[1]!.node.id)).toBe("California");
    await res.undo();
    expect(value("st")).toBe("");
  });

  it("picks a state that unlocks after the country", async () => {
    await fillHome(`${COUNTRY}<label for="st">State*</label><select id="st" disabled><option value="">Please select</option></select>`, () =>
      onCountry(() => {
        addStates();
        (document.getElementById("st") as HTMLSelectElement).disabled = false;
      }));
    expect(value("st")).toBe("CA");
  });

  it("does not wait on a page whose state list was there from the start", async () => {
    const started = Date.now();
    await fillHome(`${COUNTRY}<label for="st">State*</label><select id="st"><option value="">Select</option><option>CA</option></select>`);
    expect(value("st")).toBe("CA");
    expect(Date.now() - started).toBeLessThan(500);
  });

  const rebuild = (keep: string) => (): void => {
    onCountry(() => {
      const wrap = document.getElementById("w")!;
      const html = wrap.innerHTML;
      wrap.innerHTML = keep || html;
    });
  };

  it("fills a phone box again when the page rebuilds it", async () => {
    const { res } = await fillHome(`${COUNTRY}<div id="w">${text("p", "Phone number*")}</div>`, rebuild(""));
    await wait(400);
    expect(value("p")).toBe("+1 (510) 555-0134");
    expect(res.fields.find((f) => f.element.id === "p")?.isStillFilled()).toBe(true);
    await res.undo();
    expect(value("p")).toBe("");
  });

  it("does not fill a different question that reuses the id, and stops claiming the old one", async () => {
    const { res } = await fillHome(`${COUNTRY}<div id="w">${text("p", "Phone number*")}</div>`, rebuild(text("p", "Why do you want to work here?")));
    await wait(400);
    expect(value("p")).toBe("");
    expect(res.fields[1]!.isStillFilled()).toBe(false);
  });
});

describe("address suggestions", () => {
  const search = (option: string) => fillHome(
    `<label for="loc">Address</label><input id="loc" role="combobox" aria-autocomplete="list" aria-controls="lb" autocomplete="street-address"><ul id="lb" role="listbox"><li role="option">${option}</li></ul>`,
    () => document.querySelector("li")!.addEventListener("click", () => {
      (document.getElementById("loc") as HTMLInputElement).value = option;
    }),
  );

  it.each(["2400 Durant Ave, Berkeley CA 94720-2276, United States", "2100 Durant Ave, Berkeley CA 94704, United States"])("leaves the box for the person rather than pick %s", async (option) => {
    const { plan, res } = await search(option);
    expect(value("loc")).toBe("");
    expect(res.missedNodeIds).toEqual([plan.slots[0]!.node.id]);
  });

  it.each(["2400 Durant Ave, Berkeley, CA, USA", "2400 Durant Ave, Berkeley CA 94704-1234, United States"])("picks %s", async (option) => {
    await search(option);
    expect(value("loc")).toBe(option);
  });

  it("keeps the typed street beside separate city and ZIP boxes", async () => {
    await fillHome(`<label for="a1">Street</label><input id="a1" role="combobox" aria-autocomplete="list" aria-controls="lb" autocomplete="address-line1"><ul id="lb" role="listbox"><li role="option">2400 Durant Ave, Berkeley, CA 94704</li></ul>${text("c", "City")}${text("z", "ZIP code")}`);
    expect([value("a1"), value("c"), value("z")]).toEqual(["2400 Durant Ave", "Berkeley", "94704"]);
  });
});

it("finds the United States in a German country list", async () => {
  await fillHome(`<label for="country">Land*</label><select id="country" name="country"><option value="">Bitte wählen</option><option value="1">Österreich</option><option value="157">Mikronesien - Föderierte Staaten von</option><option value="265">Vereinigte Staaten</option></select>`);
  expect(value("country")).toBe("265");
});
