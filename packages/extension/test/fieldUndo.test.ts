import { afterEach, expect, it, vi } from "vitest";
import { FieldUndoChip } from "../src/ui/fieldUndo";

afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(window, "visualViewport");
  document.body.innerHTML = "";
});

it("on iOS 26 Safari, draws the undo chip inside its field even though fixed boxes start above the screen", () => {
  // Keyboard up: rects are relative to the visible part, fixed boxes to a layout viewport 310px higher.
  Object.defineProperty(window, "visualViewport", {
    configurable: true,
    value: Object.assign(new EventTarget(), { offsetLeft: 0, offsetTop: 310, pageLeft: 0, pageTop: 0, width: 402, height: 404 }),
  });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(16, 178, 370, 46));
  const field = document.createElement("input");
  const host = document.createElement("div");
  document.body.append(field, host);
  const root = host.attachShadow({ mode: "open" });
  new FieldUndoChip().show(root, field, () => {});
  // Centred in the field: 178 + (46 - 20) / 2, then shifted into the layout viewport.
  expect(root.querySelector<HTMLElement>(".pf-field-undo")!.style.top).toBe(`${String(191 + 310)}px`);
});
