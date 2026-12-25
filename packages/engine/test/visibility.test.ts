import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { extractFormGraph } from "../src/index";

const box = (over: Record<string, DOMRect> = {}) =>
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const key = this.closest("[data-box]")?.getAttribute("data-box") ?? "";
    return over[key] ?? new DOMRect(10, 60, 240, 34);
  });

const ids = (): string[] => extractFormGraph(document).nodes.map((n) => n.element.id);

beforeEach(() => {
  box();
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("fields the user cannot see", () => {
  it("skips transparent, nearly transparent and off-page fields", () => {
    box({ left: new DOMRect(-9999, 60, 240, 34), above: new DOMRect(10, -3000, 240, 34) });
    document.body.innerHTML = `<form>
      <label>Email <input id="email"></label>
      <div style="opacity:0"><label>School <input id="faded"></label></div>
      <div style="opacity:0.2"><div style="opacity:0.2"><label>City <input id="faint"></label></div></div>
      <label>Phone <input id="self" style="opacity:0"></label>
      <div data-box="left"><label>Street <input id="left"></label></div>
      <div data-box="above"><label>Website <input id="above"></label></div>
    </form>`;
    expect(ids()).toEqual(["email"]);
  });

  it("skips fields in a collapsed box, but not ones positioned outside it", () => {
    box({ flat: new DOMRect(10, 60, 240, 0), field: new DOMRect(10, 60, 240, 34) });
    document.body.innerHTML = `<form>
      <div data-box="flat" style="overflow:hidden;height:0"><div data-box="field"><label>Phone <input id="shut"></label></div></div>
      <div data-box="flat" style="overflow:hidden;height:0"><div data-box="field" style="position:absolute"><label>Email <input id="out"></label></div></div>
    </form>`;
    expect(ids()).toEqual(["out"]);
  });

  it("keeps fields that are only scrolled away, in the page or in a scrolling box", () => {
    box({ up: new DOMRect(10, -500, 240, 34) });
    document.body.innerHTML = `<form><div id="box" style="overflow:auto"><div data-box="up"><label>Email <input id="email"></label></div></div></form>`;
    document.getElementById("box")!.scrollTop = 800;
    expect(ids()).toEqual(["email"]);
  });

  it("skips fields that no scrolling brings on screen", () => {
    box({ far: new DOMRect(9000, 60, 240, 34), panel: new DOMRect(10, 60, 600, 400), beside: new DOMRect(700, 60, 240, 34), up: new DOMRect(10, -500, 240, 34), down: new DOMRect(10, 3000, 240, 34) });
    document.documentElement.scrollTop = 5000;
    document.body.innerHTML = `<form>
      <label>Email <input id="email"></label>
      <div data-box="far"><label>School <input id="far"></label></div>
      <div data-box="panel" style="overflow:hidden"><div data-box="beside"><label>City <input id="clipped"></label></div></div>
      <div data-box="up" style="position:fixed"><label>Phone <input id="over"></label></div>
      <div data-box="down" style="position:fixed"><label>Street <input id="under"></label></div>
    </form>`;
    expect(ids()).toEqual(["email"]);
    document.documentElement.scrollTop = 0;
  });

  it("keeps fields to the side or below in a box that scrolls, also in a dialog", () => {
    box({ panel: new DOMRect(10, 60, 600, 400), beside: new DOMRect(1900, 60, 240, 34), down: new DOMRect(10, 3000, 240, 34), wide: new DOMRect(1300, 60, 240, 34) });
    document.body.innerHTML = `<form>
      <div data-box="panel" style="overflow-x:auto"><div data-box="beside"><label>City <input id="slide"></label></div></div>
      <div data-box="panel" style="position:fixed"><div data-box="panel" style="overflow:auto"><div data-box="down"><label>Phone <input id="dialog"></label></div></div></div>
      <div data-box="panel" style="overflow:hidden"><div data-box="beside" style="position:fixed;left:10px"><label data-box="panel">Street <input id="pinned"></label></div></div>
      <div data-box="wide"><label>School <input id="wide"></label></div>
    </form>`;
    expect(ids()).toEqual(["slide", "dialog", "pinned", "wide"]);
    document.body.style.overflowX = "hidden";
    expect(ids()).toEqual(["slide", "dialog", "pinned"]);
    document.body.removeAttribute("style");
  });

  it("skips a transparent select the page draws nothing for", () => {
    const states = `<option value="">Select</option><option value="CA">California</option>`;
    document.body.innerHTML = `<form>
      <label>Email <input id="email"></label>
      <div><label for="bare">State</label><select id="bare" style="opacity:0">${states}</select><i style="opacity:0">Select</i></div>
      <div style="border:1px solid rgb(180, 180, 180)"><select id="framed" aria-label="Country" style="opacity:0">${states}</select></div>
      <div><div><select id="behind" aria-label="Degree" style="opacity:0">${states}</select></div><span>Select</span></div>
    </form>`;
    expect(ids()).toEqual(["email", "framed", "behind"]);
  });

  it("keeps styled radios, checkboxes and selects whose native control is transparent", () => {
    document.body.innerHTML = `<form>
      <fieldset><legend>Are you authorized to work?</legend>
        <label><input id="y" type="radio" name="auth" value="yes" style="opacity:0">Yes</label>
        <label><input id="n" type="radio" name="auth" value="no" style="opacity:0">No</label></fieldset>
      <fieldset><legend>Skills</legend>
        <span><input id="a" type="checkbox" name="skill" value="a" style="opacity:0"></span>
        <span><input id="b" type="checkbox" name="skill" value="b" style="opacity:0"></span></fieldset>
      <label for="st">State</label><div><select id="st" style="opacity:0"><option value="">Select</option><option value="CA">California</option></select><span>Select</span></div>
    </form>`;
    expect(ids()).toEqual(["y", "a", "st"]);
  });

  it("keeps a hidden file input only when something visible offers the upload", () => {
    document.body.innerHTML = `
      <form><div><span>Resume/CV</span><div><button type="button">Attach</button><input id="ok" type="file" name="resume" style="display:none"></div></div></form>
      <form><label>Email <input id="email"></label><button>Subscribe</button><input id="trap" type="file" name="resume" style="display:none" aria-label="Resume"></form>
      <form><label>Name <input id="nm"></label><div style="opacity:0"><label>Resume <input id="faded" type="file" name="resume"></label></div></form>`;
    expect(ids()).toEqual(["ok", "email", "nm"]);
  });

  it.each([
    ["an input button", `<input type="button" value="Upload resume">`],
    ["an icon button", `<button type="button" aria-label="Upload resume"><svg></svg></button>`],
    ["other words", `<button type="button">Choose PDF</button>`],
    ["another language", `<button type="button">Dodaj życiorys</button>`],
    ["its own label", `</div><div><label for="cv">Dodaj życiorys</label>`],
  ])("keeps a hidden file input offered by %s", (_what, offer) => {
    document.body.innerHTML = `<form><div><input id="cv" type="file" name="resume" aria-label="Resume" style="display:none">${offer}</div></form>`;
    expect(ids()).toEqual(["cv"]);
  });

  it.each([
    ["a transparent button", `<div><input id="cv" type="file" name="resume" style="display:none"><button type="button" aria-label="Upload resume" style="opacity:0">Upload</button></div>`],
    ["a submit button", `<div><input id="cv" type="file" name="resume" style="display:none"><button>Subscribe</button></div>`],
    ["a button shared with other fields", `<div><label>Email <input id="email"></label><input id="cv" type="file" name="resume" style="display:none"><button type="button">Next</button></div>`],
  ])("still skips a hidden file input next to %s", (_what, html) => {
    document.body.innerHTML = `<form>${html}</form>`;
    expect(ids()).not.toContain("cv");
  });
});

describe("dropdowns whose own text box is hard to see", () => {
  const narrow = { text: new DOMRect(10, 60, 3.48, 20), gone: new DOMRect(10, 60, 0, 0) };
  const select = (id: string, label: string, size: string, attrs = "") =>
    `<label id="${id}-l" for="${id}">${label}</label><div class="select__control" style="border:1px solid rgb(180, 180, 180)"><div class="select__input-container">
      <span data-box="${size}"><input id="${id}" role="combobox" aria-autocomplete="list" aria-labelledby="${id}-l" ${attrs}></span></div></div>`;

  it("finds a react-select whose empty text box is one space wide (Greenhouse)", () => {
    box(narrow);
    document.body.innerHTML = `<form>${select("country", "Country*", "text")}${select("gender", "Gender", "gone", `aria-readonly="true" style="opacity:0"`)}</form>`;
    expect(ids()).toEqual(["country", "gender"]);
  });

  it("still skips one in a hidden box, and a tiny ordinary text box", () => {
    box({ ...narrow, off: new DOMRect(-9999, 60, 240, 34) });
    document.body.innerHTML = `<form><div style="display:none">${select("shut", "Country", "text")}</div><div style="opacity:0">${select("faded", "State", "text")}</div>
      <label>School <span data-box="text"><input id="tiny"></span></label></form>`;
    expect(ids()).toEqual([]);
  });

  it("finds a dropdown you can only pick from, but not a readonly text box (Dayforce)", () => {
    document.body.innerHTML = `<form><label for="how">Preferred Contact Method</label><div style="border:1px solid rgb(180, 180, 180)"><input id="how" type="search" role="combobox" aria-haspopup="listbox" readonly style="opacity:0"></div>
      <label for="code">Requisition</label><input id="code" readonly value="R-12"></form>`;
    expect(ids()).toEqual(["how"]);
  });

  it("leaves out one the page draws nothing for", () => {
    box({ dot: new DOMRect(10, 60, 1, 1) });
    document.body.innerHTML = `<form><label for="first">First name</label><input id="first">
      <div><input id="dot" data-box="dot" role="combobox" aria-autocomplete="list" aria-label="Street address" style="opacity:0"></div>
      <div style="border:0 solid rgb(0, 0, 0);background-color:rgba(0, 0, 0, 0)"><input id="clear" role="combobox" aria-label="City" readonly style="opacity:0"></div></form>`;
    expect(ids()).toEqual(["first"]);
  });
});

describe("spam traps inside a hidden wrapper", () => {
  it("skips a text box the keyboard cannot reach (BambooHR), but keeps Paycom's real ones", () => {
    document.body.innerHTML = `<form><div aria-hidden="true"><label for="trap">Please leave this field blank</label><input id="trap" tabindex="-1"></div>
      <div aria-hidden="true"><label for="first">Legal First Name</label><input id="first" tabindex="0"></div></form>`;
    expect(ids()).toEqual(["first"]);
  });

  it("keeps the native radios a widget hides", () => {
    document.body.innerHTML = `<form><fieldset><legend>Can you travel?</legend><div aria-hidden="true">
      <label><input tabindex="-1" type="radio" name="t" value="y"> Yes</label><label><input tabindex="-1" type="radio" name="t" value="n"> No</label></div></fieldset></form>`;
    expect(extractFormGraph(document).nodes.map((n) => n.control)).toEqual(["radio_group"]);
  });
});
