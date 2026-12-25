// Qualtrics: "Expected Graduation (month and year)" wants both, not the bare month number.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { actuatePlan, compileFillPlan, extractFormGraph, vaultFromLegacyPerson } from "../src/index";

const vault = vaultFromLegacyPerson({
  name: { given: "Alex", family: "Rivera" },
  emails: [],
  phones: [],
  addresses: [],
  links: [],
  custom: [{ label: "School", value: "UC Berkeley" }, { label: "Graduation date", value: "May 2027" }],
});

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 32));
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("graduation date boxes", () => {
  it.each(["Expected Graduation (month and year)", "Graduation month/year", "Expected graduation (Month & Year)"])("%s gets month and year", async (label) => {
    document.body.innerHTML = `<form><label for="g">${label}</label><input id="g" type="text"></form>`;
    await actuatePlan(compileFillPlan(extractFormGraph(document), vault, "example.com"), { vault });
    expect((document.getElementById("g") as HTMLInputElement).value).toBe("May 2027");
  });

  it("picks the month and year from one dropdown", async () => {
    const pick = async (options: readonly string[]): Promise<string> => {
      document.body.innerHTML = `<form><label for="g">What is your expected graduation month and year?*</label><select id="g"><option value="">Select...</option>${options.map((o) => `<option>${o}</option>`).join("")}</select></form>`;
      await actuatePlan(compileFillPlan(extractFormGraph(document), vault, "example.com"), { vault });
      return (document.getElementById("g") as HTMLSelectElement).value;
    };
    expect(await pick(["December 2026", "May/June 2027", "December 2027", "May/June 2028", "December 2028", "January 2029 or later"])).toBe("May/June 2027");
    expect(await pick(["2026", "2027", "2028"])).toBe("2027");
    expect(await pick(["April", "May", "June"])).toBe("May");
    document.body.innerHTML = `<form>${["month", "year"].map((n) => `<label for="${n}">Graduation month and year</label><input id="${n}" role="combobox" aria-haspopup="listbox">`).join("")}</form>`;
    expect(compileFillPlan(extractFormGraph(document), vault, "example.com").slots.map((s) => s.slot.kind)).toEqual(["education.endMonth", "education.endYear"]);
    expect(await pick(["May 2026", "December 2026", "May 2028"])).toBe("");
  });

  it("still splits month and year boxes", async () => {
    document.body.innerHTML = `<form><label for="m">Graduation month</label><input id="m" type="text"><label for="y">Graduation year</label><input id="y" type="text"></form>`;
    await actuatePlan(compileFillPlan(extractFormGraph(document), vault, "example.com"), { vault });
    expect([(document.getElementById("m") as HTMLInputElement).value, (document.getElementById("y") as HTMLInputElement).value]).toEqual(["5", "2027"]);
  });

  it("reads a UK form's qualification end date", async () => {
    const label = "Please enter your qualification end date, or predicted end date.";
    document.body.innerHTML = `<form><label for="m">${label} - Month</label><select id="m"><option value="">Month</option><option>May</option><option>June</option></select><label for="y">${label} - Year</label><select id="y"><option value="">Year</option><option>2027</option></select></form>`;
    await actuatePlan(compileFillPlan(extractFormGraph(document), vault, "example.com"), { vault });
    expect([...document.querySelectorAll("select")].map((s) => s.value)).toEqual(["May", "2027"]);
  });

  it.each(["Highest Degree Obtained", "What is the highest level of education you completed and when?", "Highest degree earned"])(
    "does not claim an unfinished degree for %j",
    async (label) => {
      document.body.innerHTML = `<form><fieldset><legend>${label}</legend><label><input type="radio" name="d" value="hs"> High School</label><label><input type="radio" name="d" value="ba"> Bachelors Degree</label><label><input type="radio" name="d" value="ma"> Masters Degree</label></fieldset></form>`;
      const student = vaultFromLegacyPerson({
        name: { given: "Alex", family: "Rivera" }, emails: [], phones: [], addresses: [], links: [],
        custom: [{ label: "School", value: "UC Berkeley" }, { label: "Degree", value: "Bachelor of Science" }, { label: "Graduation date", value: "May 2027" }],
      });
      await actuatePlan(compileFillPlan(extractFormGraph(document), student, "example.com"), { vault: student });
      expect(document.querySelector<HTMLInputElement>("input[name=d]:checked")).toBeNull();
    },
  );
});

describe("dates that are not the graduation date", () => {
  const box = (id: string, label: string): string => `<label for="${id}">${label}</label><input id="${id}" type="text">`;
  const value = (id: string): string => (document.getElementById(id) as HTMLInputElement).value;
  const worker = structuredClone(vault);
  worker.experience = [
    { id: "x1", company: "Prefill Test Co", title: "Intern", startDate: { year: 2026, month: 5 }, endDate: { year: 2026, month: 8 }, isCurrent: false },
    { id: "x2", company: "Second Test Co", title: "Assistant", startDate: { year: 2025, month: 1 }, isCurrent: true },
  ];
  const fill = async (html: string, host = "example.com"): Promise<void> => {
    document.body.innerHTML = `<form>${html}</form>`;
    await actuatePlan(compileFillPlan(extractFormGraph(document), worker, host), { vault: worker });
  };

  it("fills Greenhouse job rows from the jobs, not from graduation", async () => {
    const months = `<option value="">Select...</option><option>January</option><option>May</option><option>August</option>`;
    const row = (n: number): string =>
      box(`company-name-${n}`, "Company name") + box(`title-${n}`, "Title") + box(`start-date-year-${n}`, "Start date year") + box(`end-date-year-${n}`, "End date year") +
      `<label for="start-date-month-${n}">Start date month</label><select id="start-date-month-${n}">${months}</select><label for="end-date-month-${n}">End date month</label><select id="end-date-month-${n}">${months}</select>`;
    await fill(row(0) + row(1) + row(2) + box("end-year--0", "End date year"), "boards.greenhouse.io");
    const read = (n: number): string[] => ["company-name", "title", "start-date-month", "start-date-year", "end-date-month", "end-date-year"].map((f) => value(`${f}-${n}`));
    expect(read(0)).toEqual(["Prefill Test Co", "Intern", "May", "2026", "August", "2026"]);
    expect(read(1)).toEqual(["Second Test Co", "Assistant", "January", "2025", "", ""]);
    expect(read(2)).toEqual(["", "", "", "", "", ""]);
    expect(value("end-year--0")).toBe("2027");
  });

  it.each(["Do you have month-end close experience?", "Describe your month-end close experience", "Contract end month", "Project completion year"])("leaves %j", async (label) => {
    await fill(box("a1", label));
    expect(value("a1")).toBe("");
  });

  it("still reads End Month under an education heading", async () => {
    await fill(`<h2>Education History</h2>${box("a1", "End Month")}`);
    expect(value("a1")).toBe("5");
  });

  it("picks the year from a graduation date list that mentions school", async () => {
    await fill(`<label for="a1">What is your expected graduation date if you are currently in school? *</label><select id="a1"><option value="">Please select</option><option>2026</option><option>2027</option><option>2028</option></select>`);
    expect(value("a1")).toBe("2027");
  });
});
