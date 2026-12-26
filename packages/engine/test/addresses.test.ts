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

describe("where the applicant used to live", () => {
  const lived = (heading: string): string => `<h3>${heading}</h3>${["Street address", "City", "State", "ZIP code"].map((l, i) => text(`${heading[0]}${i}`, l)).join("")}`;

  it.each(["Previous mailing address", "Former home address", "Prior street address"])("leaves %j", async (label) => {
    document.body.innerHTML = `<form>${text("a", label)}</form>`;
    await actuatePlan(compileFillPlan(extractFormGraph(document), vault, "example.com"), { vault });
    expect(value("a")).toBe("");
  });

  it("fills only the current address when a form asks for both", async () => {
    document.body.innerHTML = `<form>${lived("Current address")}${lived("Previous address")}</form>`;
    await actuatePlan(compileFillPlan(extractFormGraph(document), vault, "example.com"), { vault });
    expect(["C0", "C1", "C2", "C3", "P0", "P1", "P2", "P3"].map(value)).toEqual(["100 Test Ranch Rd", "San Ramon", "CA", "94582", "", "", "", ""]);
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

  it.each(["Work History 1", "Employment History", "Education History", "Previous Employer 1", "School 1", "Most recent employment", "Education Item 1", "6. Qualifications Currently Being Studied For", "8. Membership of Professional Bodies"])(
    "leaves the address and phone under %j",
    async (heading) => {
      await fill(`<h2>Personal Information</h2>${block("me")}<h2>${heading}</h2>${block("other")}`);
      expect(values("me")).toEqual(["2400 Durant Ave", "Berkeley", "94704", "+1 (510) 555-0134"]);
      expect(values("other")).toEqual(["", "", "", ""]);
    },
  );

  it("leaves the state that issued a driver's license", async () => {
    await fill(`${text("a1", "City")}${text("a2", "State")}${text("a3", "Drivers License Number *")}${text("a4", "State")}`);
    expect(["a1", "a2", "a3", "a4"].map(value)).toEqual(["Berkeley", "CA", "", ""]);
  });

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

  it.each(["Work Experience Application Form", "Higher Education Account Executive", "Higher Education Sales Manager", "Training Courses Coordinator", "Summer Work Experience Programme", "Employment Background Check Specialist"])(
    "does not take the job title %j for a history section",
    async (title) => {
      await fill(`<h1>${title}</h1>${block("me")}`);
      expect(values("me")).toEqual(["2400 Durant Ave", "Berkeley", "94704", "+1 (510) 555-0134"]);
      await fill(`<h2>${title}</h2><h4>Submit your application</h4>${block("me")}`);
      expect(values("me")).toEqual(["2400 Durant Ave", "Berkeley", "94704", "+1 (510) 555-0134"]);
    },
  );

  it("does not take a title that ends in a field of work for a history section", async () => {
    await fill(`<h2>Account Executive, Higher Education</h2><h4>Submit your application</h4>${block("me")}`);
    expect(values("me")).toEqual(["2400 Durant Ave", "Berkeley", "94704", "+1 (510) 555-0134"]);
    await fill(`<h1>Account Executive, Higher Education</h1>${block("me")}`);
    expect(values("me")).toEqual(["2400 Durant Ave", "Berkeley", "94704", "+1 (510) 555-0134"]);
  });

  it.each(["Work Experience", "Work Experience 2 (optional)", "5. Higher Education", "5. Further and Higher Education", "Most Recent Work Experience", "7. Training Courses"])("still leaves the address under %j", async (heading) => {
    await fill(`<h1>Shift Supervisor</h1><h2>${heading}</h2>${block("other")}`);
    expect(values("other")).toEqual(["", "", "", ""]);
  });

  it.each(["Phone number (by providing your number you agree the company may text you)", "Mobile Phone - so the company can text you about interviews", "Phone number. We never share it outside our company.", "Phone (required for campus recruiting)"])(
    "fills the applicant's phone in %j",
    async (label) => {
      await fill(`<label for="a1">${label}</label><input id="a1" type="tel">`);
      expect(value("a1")).toBe("+1 (510) 555-0134");
    },
  );

  it.each(["Phone (employer)", "Phone - School", "Company - Phone", "Phone number (previous employer)"])("leaves %j", async (label) => {
    await fill(`<label for="a1">${label}</label><input id="a1" type="tel">`);
    expect(value("a1")).toBe("");
  });

  it.each([["City of residence (campus roles)", "Berkeley"], ["Zip code (used to find your nearest office)", "94704"], ["Country (this role is remote)", "United States"], ["Preferred office ZIP", ""]])("gives %j %j", async (label, want) => {
    await fill(text("a1", label));
    expect(value("a1")).toBe(want);
  });

  it.each(["item_1", "school1"])("goes by the label, not by a generated name like %s", async (name) => {
    await fill(["Phone", "City", "Country"].map((l, i) => `<label for="a${String(i)}">${l}</label><input id="a${String(i)}" name="${name}">`).join(""));
    expect(["a0", "a1", "a2"].map(value)).toEqual(["+1 (510) 555-0134", "Berkeley", "United States"]);
    await fill(`<label for="a1">Phone</label><input id="a1" name="company_1_phone">`);
    expect(value("a1")).toBe("");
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

  it("picks the state of the address picked for this company", async () => {
    const two = structuredClone(home);
    two.identity.addresses.push({ ...two.identity.addresses[0]!, id: "nv", street: "500 Testing Blvd", city: "Reno", state: "NV" });
    two.memory.sitePins = [{ host: "jobs.example.com/acme", slotCategory: "address", itemId: "nv", updatedAt: "2026-12-24T00:00:00Z" }];
    document.body.innerHTML = `<form>${text("s", "Street address")}${text("c", "City")}${COUNTRY}<label for="st">State*</label><select id="st"><option value="">Please select</option></select></form>`;
    onCountry(addStates);
    const res = await actuatePlan(compileFillPlan(extractFormGraph(document), two, "jobs.example.com", "jobs.example.com/acme"), { vault: two });
    expect([value("s"), value("c"), value("st")]).toEqual(["500 Testing Blvd", "Reno", "NV"]);
    await res.undo();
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
