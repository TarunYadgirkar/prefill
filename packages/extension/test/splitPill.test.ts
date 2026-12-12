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
});
