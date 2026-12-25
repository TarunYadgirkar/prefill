import { FieldPicker } from "./fieldPicker";
import { visibleArea } from "./viewport";

// A small "Undo" chip on a field Prefill filled, shown while the user points at or is in that field.
export class FieldUndoChip {
  private el: HTMLElement | null = null;
  private anchor: Element | null = null;
  private shownAt = 0;

  constructor(private readonly isTrusted: (ev: Event) => boolean = (ev) => ev.isTrusted) {}

  getAnchor(): Element | null {
    return this.anchor;
  }

  show(root: ShadowRoot, anchor: Element, onUndo: () => void): void {
    if (this.anchor === anchor && this.el) {
      this.position();
      return;
    }
    this.hide();
    const doc = root.ownerDocument;
    const chip = doc.createElement("button");
    chip.type = "button";
    chip.className = "pf-btn pf-field-undo";
    chip.textContent = "↺ Undo";
    chip.title = "Clear what Prefill filled here";
    chip.setAttribute("aria-label", "Undo Prefill in this field");
    // Keep focus in the page's field.
    chip.addEventListener("mousedown", (ev) => ev.preventDefault());
    chip.addEventListener("click", (ev) => {
      ev.stopPropagation();
      // The second tap of a double tap is meant for the field.
      if (!this.isTrusted(ev) || Date.now() - this.shownAt < FieldPicker.ARM_DELAY_MS) return;
      this.hide();
      onUndo();
    });
    root.append(chip);
    this.el = chip;
    this.anchor = anchor;
    this.shownAt = Date.now();
    this.position();
  }

  // Inside the field's right end, like a clear button, so it never covers the next field or the pill.
  position(): void {
    if (!this.el || !this.anchor) return;
    const rect = this.anchor.getBoundingClientRect();
    const view = visibleArea();
    const w = this.el.offsetWidth || 58;
    const h = this.el.offsetHeight || 20;
    const top = rect.height > 2 * h + 8 ? rect.top + 4 : rect.top + (rect.height - h) / 2;
    // On a small box it would take every click, also those meant for the box.
    this.el.style.display = rect.width < 2 * w ? "none" : "";
    this.el.style.left = `${String(Math.max(4, rect.right - w - 4) + view.fixedX)}px`;
    this.el.style.top = `${String(Math.max(4, top) + view.fixedY)}px`;
  }

  hide(): void {
    this.el?.remove();
    this.el = null;
    this.anchor = null;
  }
}
