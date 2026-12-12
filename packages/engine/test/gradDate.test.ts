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

  it("still splits month and year boxes", async () => {
    document.body.innerHTML = `<form><label for="m">Graduation month</label><input id="m" type="text"><label for="y">Graduation year</label><input id="y" type="text"></form>`;
    await actuatePlan(compileFillPlan(extractFormGraph(document), vault, "example.com"), { vault });
    expect([(document.getElementById("m") as HTMLInputElement).value, (document.getElementById("y") as HTMLInputElement).value]).toEqual(["5", "2027"]);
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

