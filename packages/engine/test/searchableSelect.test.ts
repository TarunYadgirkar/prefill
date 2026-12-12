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

