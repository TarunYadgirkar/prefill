import { afterEach, describe, expect, it, vi } from "vitest";
import { SplitPill } from "../src/ui/splitPill";

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("pill placement", () => {
  it("moves above the field when a button sits right beside it (newsletter Subscribe)", () => {
    document.body.innerHTML = `<form><input id="email"><button id="sub">Subscribe</button></form>`;
    const input = document.getElementById("email")!;
    const button = document.getElementById("sub")!;
    vi.spyOn(input, "getBoundingClientRect").mockReturnValue(new DOMRect(200, 300, 300, 40));
    Object.defineProperty(window, "innerWidth", { value: 1280, configurable: true });
    Object.defineProperty(window, "innerHeight", { value: 900, configurable: true });
    // The Subscribe button occupies the strip right of the field.
    Object.defineProperty(document, "elementsFromPoint", {
      configurable: true,
      value: (x: number, y: number): Element[] => (x >= 500 && x <= 640 && y >= 300 && y <= 340 ? [button, document.body] : [document.body]),
    });
    const host = document.createElement("div");
    document.body.append(host);
    const root = host.attachShadow({ mode: "open" });
    new SplitPill().show({ root, anchor: input, mode: "fill", count: 1, onFill: () => {}, onReview: () => {}, onUndo: () => {} });
    const pill = root.querySelector<HTMLElement>(".pf-pill")!;
    expect(parseFloat(pill.style.top)).toBeLessThan(300);
    Reflect.deleteProperty(document, "elementsFromPoint");
  });

  it.each([
    ["radio buttons", '<label><input type="radio" name="visa" id="yes"> Yes</label><label><input type="radio" name="visa" id="other"> No</label>', "other"],
    ["options drawn by their labels", '<input type="radio" name="visa" id="yes"><label for="yes">Yes</label><input type="radio" name="visa" id="no"><label for="no"><span id="other">No</span></label>', "other"],
    ["options with a role", '<span role="radio" id="yes"></span> Yes <span role="radio" id="other"></span> No', "other"],
  ])("leaves the next option of a choice free (%s)", (_name, html, id) => {
    document.body.innerHTML = html;
    const [yes, other] = [document.getElementById("yes")!, document.getElementById(id)!];
    const topWithOptionsAt = (y: number): number => {
      vi.spyOn(yes, "getBoundingClientRect").mockReturnValue(new DOMRect(45, y, 13, 13));
      Object.defineProperty(document, "elementsFromPoint", {
        configurable: true,
        value: (x: number, at: number): Element[] => (x >= 88 && x <= 101 && at >= y && at <= y + 13 ? [other, document.body] : [document.body]),
      });
      const root = document.body.appendChild(document.createElement("div")).attachShadow({ mode: "open" });
      new SplitPill().show({ root, anchor: yes, mode: "done", count: 6, onFill: () => {}, onReview: () => {}, onUndo: () => {} });
      return parseFloat(root.querySelector<HTMLElement>(".pf-pill")!.style.top);
    };
    expect(topWithOptionsAt(158)).toBeLessThan(158 - 24);
    // At the top of the screen there is only room below.
    expect(topWithOptionsAt(10)).toBeGreaterThan(10 + 13);
    Reflect.deleteProperty(document, "elementsFromPoint");
  });

  it.each([
    ["around it", '<label id="text"><input type="radio" id="own"> Female</label>', new DOMRect(45, 156, 80, 18)],
    ["after it", '<input type="radio" id="own"><label for="own" id="text">Female</label>', new DOMRect(62, 156, 63, 18)],
    ["before it", '<label for="own" id="text">Female</label><input type="radio" id="own">', new DOMRect(5, 156, 36, 18)],
  ])("goes beside an option and its text (%s)", (_name, html, text) => {
    document.body.innerHTML = html;
    const own = document.getElementById("own")!;
    vi.spyOn(own, "getBoundingClientRect").mockReturnValue(new DOMRect(45, 158, 13, 13));
    vi.spyOn(document.getElementById("text")!, "getBoundingClientRect").mockReturnValue(text);
    const root = document.body.appendChild(document.createElement("div")).attachShadow({ mode: "open" });
    new SplitPill().show({ root, anchor: own, mode: "fill", count: 6, onFill: () => {}, onReview: () => {} });
    const pill = root.querySelector<HTMLElement>(".pf-pill")!;
    expect(parseFloat(pill.style.left)).toBe(Math.max(58, text.right) + 8);
    expect(parseFloat(pill.style.top)).toBe(165 - 12);
  });
});
