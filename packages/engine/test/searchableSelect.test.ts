// Searchable selects (Rippling, Pebble) label their input "Search"; that is the widget, not a site search box.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { compileFillPlan, extractFormGraph, vaultFromLegacyPerson } from "../src/index";

const vault = vaultFromLegacyPerson({
  name: { given: "Alex", family: "Rivera" },
  emails: [],
  phones: [],
  addresses: [],
  links: [],
  custom: [{ label: "Pronouns", value: "they/them" }],
});

const slotOf = (html: string): string => {
  document.body.innerHTML = `<form>${html}</form>`;
  return compileFillPlan(extractFormGraph(document), vault, "example.com").slots[0]!.slot.kind;
};

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 32));
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("searchable selects", () => {
  it("reads the question behind a Search placeholder", () => {
    expect(
      slotOf(
        `<label id="l1">Pronouns</label><input role="combobox" aria-haspopup="listbox" aria-label="Search" aria-labelledby="l1" placeholder="Search">`,
      ),
    ).toBe("identity.pronouns");
  });

  it("still leaves a real search box", () => {
    expect(slotOf(`<label for="s">Search jobs</label><input id="s" role="combobox" aria-haspopup="listbox">`)).toBe("ignore");
    expect(slotOf(`<label for="s">Search</label><input id="s" type="text">`)).toBe("ignore");
    expect(slotOf(`<input role="combobox" aria-haspopup="listbox" aria-label="Search" placeholder="Search">`)).toBe("ignore");
  });

  it("leaves a page's theme switcher alone (Vercel)", () => {
    expect(
      slotOf(`<fieldset><legend>Select a display theme:</legend><label><input type="radio" name="t" value="system"> system</label><label><input type="radio" name="t" value="light"> light</label><label><input type="radio" name="t" value="dark"> dark</label></fieldset>`),
    ).toBe("ignore");
  });

  it("reads a country picker whose label carries widget instructions (Cloudflare)", () => {
    expect(
      slotOf(`<label for="c">Choose an option or search here Select Your Country...*</label><input id="c" role="combobox" aria-haspopup="listbox">`),
    ).toBe("identity.address");
  });

  it.each(["Ask Isa a question", "Ask Scout a question", "Ask me anything", "Type your message..."])("leaves the chat box %j alone", (label) => {
    expect(slotOf(`<label for="t">${label}</label><textarea id="t"></textarea>`)).toBe("ignore");
  });
});

const nodes = (html: string) => {
  document.body.innerHTML = `<form>${html}</form>`;
  return extractFormGraph(document).nodes;
};

describe("dropdowns opened by a plain button (BambooHR)", () => {
  const button = (shown: string): string =>
    `<label for="s">State</label><div><div><button type="button" aria-haspopup="listbox" aria-label="State ${shown}"><div>${shown}</div></button></div>
      <select id="s" name="state.value" style="display:none" tabindex="-1" aria-hidden="true"><option value=""></option></select></div>`;

  it("reads the label and whether something is picked", () => {
    const [empty] = nodes(button("–Select–"));
    expect([empty!.control, empty!.label, empty!.isEmpty]).toEqual(["combobox", "State", true]);
    expect(nodes(button("California"))[0]!.isEmpty).toBe(false);
  });

  it("leaves a menu button that no label names", () => {
    expect(nodes(`<button type="button" aria-haspopup="listbox">English</button><label for="n">Name</label><input id="n">`).map((n) => n.label)).toEqual(["Name"]);
    // A click on this one would send the form.
    expect(nodes(`<label for="b">Country</label><button id="b" aria-haspopup="listbox">Select</button>`)).toEqual([]);
  });
});

describe("a box of type search", () => {
  it("is a question when it is a dropdown (Dayforce), and a site search when it is not", () => {
    const combo = `<label for="c">Country</label><input id="c" type="search" role="combobox" aria-haspopup="listbox">`;
    expect(nodes(`${combo}<label for="s">Search jobs</label><input id="s" type="search">`).map((n) => n.label)).toEqual(["Country"]);
  });
});

describe("whether a dropdown already has an answer", () => {
  const pinpoint = (inner: string): string =>
    `<div><label>Country</label><div><span id="react-select-2-live-region"></span><div>${inner}<div><input role="combobox" aria-haspopup="true"></div></div></div></div>`;
  const paylocity = (shown: string): string =>
    `<label for="co"><span>Country</span><div><div class="input-select-input-single-value">${shown}</div><div><input id="co" aria-autocomplete="list"></div></div></label>`;

  it.each([
    ["a picked value (Pinpoint)", pinpoint("<div>United States</div>"), false],
    ["a placeholder (Pinpoint)", pinpoint(`<div id="react-select-2-placeholder">Pick a country</div>`), true],
    ["a picked value (Paylocity)", paylocity("United States"), false],
    ["a placeholder (Paylocity)", paylocity("Select a state"), true],
    [
      "a placeholder (Lever)",
      `<div>What university did you attend?</div><span role="combobox" aria-haspopup="true" tabindex="0"><span>Select a university or college</span></span>`,
      true,
    ],
  ])("reads %s", (_, html, isEmpty) => {
    expect(nodes(html)[0]!.isEmpty).toBe(isEmpty);
  });

  it("does not name the question after the picked value", () => {
    expect(nodes(pinpoint("<div>United States</div>"))[0]!.label).toBe("Country");
  });
});

describe("a school list that says what to pick when yours is missing", () => {
  it("is still the school question", () => {
    const vaultWithSchool = structuredClone(vault);
    vaultWithSchool.education = [{ id: "d1", school: "University of California, Berkeley", degreeLevel: "bachelors", degreeName: "Bachelor of Science", major: "Computer Science", isCurrent: true }];
    const kind = (label: string): string => {
      document.body.innerHTML = `<form><label for="u">${label}</label><input id="u" role="combobox" aria-haspopup="listbox"></form>`;
      return compileFillPlan(extractFormGraph(document), vaultWithSchool, "example.com").slots[0]!.slot.kind;
    };
    expect(kind("Which university did you attend? If your university is not listed, select 'Other'.")).toBe("education.school");
    expect(kind(`Which university did you last attend? Please select "Other (School Not Listed)" if your school is not listed.`)).toBe("education.school");
    expect(kind("If your school is not listed, enter it here")).toBe("ignore");
    expect(kind("Enter the name of your school if it is not listed")).toBe("ignore");
  });
});
