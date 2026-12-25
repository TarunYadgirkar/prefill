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
