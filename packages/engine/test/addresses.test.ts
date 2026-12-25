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

describe("places that are not the applicant's home", () => {
  const home = vaultFromLegacyPerson({
    name: { given: "Alex", family: "Rivera" },
    emails: [],
    phones: ["+1 (510) 555-0134"],
    addresses: [{ street: "2400 Durant Ave", street2: "Apt 5", city: "Berkeley", state: "CA", postalCode: "94704", country: "United States" }],
    links: [],
    custom: [{ label: "School", value: "University of California, Berkeley" }],
  });
  const FULL = "2400 Durant Ave, Apt 5, Berkeley, CA, 94704";
  const area = (id: string, label: string): string => `<label for="${id}">${label}</label><textarea id="${id}"></textarea>`;

  async function fill(html: string): Promise<void> {
    document.body.innerHTML = `<form>${html}</form>`;
    await actuatePlan(compileFillPlan(extractFormGraph(document), home, "example.com"), { vault: home });
  }

  it.each([
    "Location of interest",
    "Desired Work Location*",
    "Country of interest",
    "In what state is the college or university you currently attend located?",
    "High School Location (City & State) *",
    "School address",
    "Employer phone",
    "Facility / Address / Telephone #",
    "Credentials/ Licenses: State(s)",
    "If you are a licensed driver, what state is your license issued from?",
    "Do you have any pending state licenses? If yes, please list them below",
    "Geburtsort / Land *",
    "Lieu de naissance (ville)",
  ])("leaves %j, with the bare name of an address part as its id", async (label) => {
    for (const id of ["a1", "state"]) {
      await fill(text(id, label));
      expect(value(id)).toBe("");
    }
  });

  it.each([["Location of interest", "location"], ["Location of grant activities", "a1"], ["Desired Work Location*", "location"], ["Country of citizenship", "country"], ["Estado Civil", "a1"], ["Why Jane Street?", "a1"]])(
    "leaves %j when its id is %s",
    async (label, id) => {
      await fill(text(id, label));
      expect(value(id)).toBe("");
    },
  );

  it("keeps the address out of an essay about Jane Street", async () => {
    await fill(area("a1", "Why you're interested in Jane Street How you heard about us If you have a job now, why you're looking for a new one"));
    expect(value("a1")).toBe("");
  });

  it("still fills a long prompt that asks for the address", async () => {
    await fill(area("a1", "Please enter your full mailing address including the street, the city, the state and the ZIP code"));
    expect(value("a1")).toBe(FULL);
  });

  const block = (id: string): string => text(`${id}-street`, "Address line 1") + text(`${id}-city`, "City") + text(`${id}-zip`, "Zip Code") + text(`${id}-phone`, "Phone");
  const values = (id: string): string[] => ["street", "city", "zip", "phone"].map((part) => value(`${id}-${part}`));

  it.each(["Work History 1", "Employment History", "Education History", "Previous Employer 1", "School 1", "Most recent employment"])(
    "leaves the address and phone under %j",
    async (heading) => {
      await fill(`<h2>Personal Information</h2>${block("me")}<h2>${heading}</h2>${block("other")}`);
      expect(values("me")).toEqual(["2400 Durant Ave", "Berkeley", "94704", "+1 (510) 555-0134"]);
      expect(values("other")).toEqual(["", "", "", ""]);
    },
  );

  it("knows a company address by its id when the section title is plain text (Paylocity)", async () => {
    await fill(`${text("public-site-address-city", "City")}<div>Work History 1</div>${text("public-candidate-work-history-address-0-city", "City")}`);
    expect([value("public-site-address-city"), value("public-candidate-work-history-address-0-city")]).toEqual(["Berkeley", ""]);
  });

  it("leaves countries and a school of other education, training and membership sections", async () => {
    await fill(
      `<fieldset><legend>4. Pre-University Education & Qualification</legend>${text("a1", "Name of School / College:")}${text("a2", "Country:")}</fieldset>` +
      `<fieldset><legend>7. Training Courses</legend>${text("a3", "Country:")}</fieldset><fieldset><legend>8. Professional Membership</legend>${text("a4", "Country:")}</fieldset>`,
    );
    expect(["a1", "a2", "a3", "a4"].map(value)).toEqual(["", "", "", ""]);
  });

  it.each(["Personal Training Coach", "Employment Application", "Education"])("still fills the home address under %j", async (heading) => {
    await fill(`<h1>${heading}</h1>${block("me")}`);
    expect(values("me")).toEqual(["2400 Durant Ave", "Berkeley", "94704", "+1 (510) 555-0134"]);
  });

  it("fills the street when only the title of the whole address says Location (JazzHR)", async () => {
    const part = (id: string, placeholder: string): string => `<input type="text" id="${id}" name="resumator-${id}-value" placeholder="${placeholder}">`;
    await fill(`<div><div>Location</div><div>${part("address", "Address")}${part("city", "City")}${part("state", "State")}${part("postal", "Postal")}</div></div>`);
    expect(["address", "city", "state", "postal"].map(value)).toEqual(["2400 Durant Ave", "Berkeley", "CA", "94704"]);
  });

  it.each(["Postal Address *", "Adresse postale complète *", "Dirección postal", "Mailing Address *"])("gives one %s box the whole address", async (label) => {
    await fill(text("a1", label));
    expect(value("a1")).toBe(FULL);
  });

  it("gives a mailing address box the whole address beside Greenhouse's own location box, but not beside a city box", async () => {
    await fill(text("a1", "Mailing Address *") + text("a2", "Location (City) *"));
    expect(value("a1")).toBe(FULL);
    await fill(text("a1", "Mailing Address *") + text("a2", "City"));
    expect(value("a1")).toBe("2400 Durant Ave");
  });

  it("does not repeat the street in a house number box", async () => {
    await fill(`<label for="a1">Straße*</label><input id="a1" name="street"><label for="a2">Hausnummer*</label><input id="a2" name="streetNumber">`);
    expect([value("a1").startsWith("2400 Durant Ave"), value("a2")]).toEqual([true, ""]);
    await fill(text("a1", "Straße und Hausnummer (street)") + text("a2", "City"));
    expect(value("a1")).toBe("2400 Durant Ave");
  });

  it.each([
    ["Postal / Zip Code", "94704"],
    ["Postal", "94704"],
    ["What state do you live in?", "CA"],
    ["Estado / Provincia", "CA"],
    ["Location", "Berkeley"],
    ["Street number and name", FULL],
  ])("still fills %s", async (label, want) => {
    await fill(text("a1", label));
    expect(value("a1")).toBe(want);
  });
});
