import { visibleArea } from "./viewport";

export interface SplitPillOptions {
  root: ShadowRoot;
  anchor: Element;
  avoidRect?: DOMRect | null;
  mode: "fill" | "done";
  count: number;
  note?: string;
  onFill: () => void;
  onReview: () => void;
  onUndo?: () => void;
  onHide?: () => void;
}

const DRAG_THRESHOLD_PX = 4;

// People click the text of an option too, so it counts as part of it.
function rectWithText(anchor: Element): DOMRect {
  const own = anchor.getBoundingClientRect();
  const labels = anchor.matches("[type=radio], [type=checkbox]") ? [...((anchor as HTMLInputElement).labels ?? [])] : [];
  return labels.map((label) => label.getBoundingClientRect()).filter((r) => r.width > 0).reduce((all, r) => {
    const [left, top] = [Math.min(all.left, r.left), Math.min(all.top, r.top)];
    return new DOMRect(left, top, Math.max(all.right, r.right) - left, Math.max(all.bottom, r.bottom) - top);
  }, own);
}

export class SplitPill {
  static ARM_DELAY_MS = 350;

  private el: HTMLElement | null = null;
  private anchor: Element | null = null;
  private shownAt = 0;
  private armedFor: Element | null = null;
  private armedMode: string | null = null;
  // Where the user dragged the pill to; once set it stays there instead of following fields.
  private pinned: { left: number; top: number } | null = null;
  private dragged = false;

  constructor(private readonly isTrusted: (ev: Event) => boolean = (ev) => ev.isTrusted) {}

  getAnchor(): Element | null {
    return this.anchor;
  }

  // A pill that just appeared under the cursor must not catch a click meant for the page.
  private accepts(ev: Event): boolean {
    if (this.dragged) return false;
    return this.isTrusted(ev) && Date.now() - this.shownAt >= SplitPill.ARM_DELAY_MS;
  }

  show(opts: SplitPillOptions): void {
    // Re-rendering a visible pill in place must not re-arm the delay; a pill that reappears
    // or swaps Fill for Undo under the cursor must.
    if (!this.el || this.armedFor !== opts.anchor || this.armedMode !== opts.mode) {
      this.armedFor = opts.anchor;
      this.armedMode = opts.mode;
      this.shownAt = Date.now();
    }
    this.hide();
    if (opts.count <= 0 && !opts.note) return;

    const doc = opts.root.ownerDocument;
    const pill = doc.createElement("div");
    pill.className = "pf-pill";
    pill.setAttribute("role", "group");
    pill.setAttribute("aria-label", "Prefill");
    pill.title = "Drag to move";

    const primary = doc.createElement("button");
    primary.type = "button";
    primary.className = "pf-btn pf-pill-primary";
    const secondary = doc.createElement("button");
    secondary.type = "button";
    secondary.className = "pf-btn pf-pill-secondary";

    const on = (btn: HTMLElement, fn: () => void): void => {
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (this.accepts(ev)) fn();
      });
    };

    if (opts.mode === "done") {
      primary.setAttribute("data-done", "true");
      const filled = opts.count > 0 ? `Filled ${String(opts.count)}` : "";
      primary.textContent = [filled, opts.note].filter(Boolean).join(" · ");
      if (opts.onUndo) {
        secondary.textContent = "Undo";
        secondary.setAttribute("aria-label", "Undo filled fields");
        on(secondary, opts.onUndo);
      }
    } else {
      primary.textContent = `Fill ${String(opts.count)}`;
      primary.setAttribute("aria-label", `Fill ${String(opts.count)} field${opts.count === 1 ? "" : "s"}`);
      if (opts.note) {
        const note = doc.createElement("span");
        note.className = "pf-pill-note";
        note.textContent = opts.note;
        pill.append(note);
      }
      on(primary, opts.onFill);
      secondary.textContent = "Review";
      secondary.setAttribute("aria-label", "Review before filling");
      on(secondary, opts.onReview);
    }

    pill.addEventListener("mousedown", (ev) => {
      // Keep focus in the page's field.
      ev.preventDefault();
    });
    this.enableDrag(pill);

    pill.append(primary);
    if (secondary.textContent) pill.append(secondary);
    if (opts.onHide) {
      const close = doc.createElement("button");
      close.type = "button";
      close.className = "pf-btn pf-pill-close";
      close.textContent = "×";
      close.title = "Hide on this page";
      close.setAttribute("aria-label", "Hide Prefill on this page");
      on(close, opts.onHide);
      pill.append(close);
    }
    opts.root.append(pill);
    this.el = pill;
    this.anchor = opts.anchor;
    this.position(opts.anchor, opts.avoidRect ?? null);
  }

  private enableDrag(pill: HTMLElement): void {
    let start: { x: number; y: number; left: number; top: number } | null = null;
    // Track on the window: a fast drag leaves the small pill before the next move event.
    const view = pill.ownerDocument.defaultView ?? window;
    const move = (ev: PointerEvent): void => {
      if (!start) return;
      if (!this.isTrusted(ev) || ev.buttons === 0) {
        end();
        return;
      }
      const dx = ev.clientX - start.x;
      const dy = ev.clientY - start.y;
      if (!this.dragged && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
      this.dragged = true;
      pill.setAttribute("data-dragging", "true");
      this.pinned = this.clamp(start.left + dx, start.top + dy, pill);
      this.place(this.pinned);
    };
    const end = (): void => {
      if (!start) return;
      start = null;
      view.removeEventListener("pointermove", move, true);
      view.removeEventListener("pointerup", end, true);
      view.removeEventListener("pointercancel", end, true);
      pill.removeAttribute("data-dragging");
      // The click that follows a drag release must not press a button.
      if (this.dragged) setTimeout(() => (this.dragged = false), 0);
    };
    pill.addEventListener("pointerdown", (ev) => {
      if (!this.isTrusted(ev) || ev.button !== 0) return;
      end();
      const r = pill.getBoundingClientRect();
      start = { x: ev.clientX, y: ev.clientY, left: r.left, top: r.top };
      this.dragged = false;
      view.addEventListener("pointermove", move, true);
      view.addEventListener("pointerup", end, true);
      view.addEventListener("pointercancel", end, true);
    });
  }

  // Follows the field after iOS Safari slides the page for the keyboard.
  reposition(avoidRect: DOMRect | null): void {
    if (this.el && this.anchor?.isConnected) this.position(this.anchor, avoidRect);
  }

  // Positions are worked out in getBoundingClientRect coordinates; see visibleArea.
  private place(at: { left: number; top: number }): void {
    if (!this.el) return;
    const view = visibleArea();
    this.el.style.left = `${String(at.left + view.fixedX)}px`;
    this.el.style.top = `${String(at.top + view.fixedY)}px`;
  }

  private clamp(left: number, top: number, el: HTMLElement): { left: number; top: number } {
    const w = el.offsetWidth || 110;
    const h = el.offsetHeight || 24;
    const view = visibleArea();
    return {
      left: Math.max(view.left + 4, Math.min(view.right - w - 4, left)),
      top: Math.max(view.top + 4, Math.min(view.bottom - h - 4, top)),
    };
  }

  private position(anchor: Element, avoidRect: DOMRect | null): void {
    if (!this.el) return;
    if (this.pinned) {
      this.place(this.clamp(this.pinned.left, this.pinned.top, this.el));
      return;
    }
    const rect = rectWithText(anchor);
    const view = visibleArea();
    const w = this.el.offsetWidth || 110;
    const h = this.el.offsetHeight || 24;

    // Beside the field first so it never sits on the answer; then above it, then below.
    const left = Math.max(view.left + 4, rect.right - w);
    const spots = [
      { left: rect.right + 8, top: rect.top + (rect.height - h) / 2 },
      { left, top: rect.top - h - 6 },
      { left, top: rect.bottom + 6 },
    ];
    const host = (this.el.getRootNode() as ShadowRoot).host;
    // Beside the field is often where the page's own button sits (a newsletter's Subscribe).
    const doc = anchor.ownerDocument;
    const isOtherControl = (el: Element): boolean => {
      if (el === host || el === anchor || el.contains(anchor)) return false;
      if (el.closest("button, a[href], input, select, textarea, [role=button], [role=radio], [role=checkbox]")) return true;
      const labelled = el.closest("label")?.control;
      return labelled !== anchor && labelled?.matches("[type=radio], [type=checkbox]") === true;
    };
    // A radio button is only about 13 pixels wide.
    const across = Array.from({ length: Math.ceil((w - 8) / 12) + 1 }, (_, i) => Math.min(4 + i * 12, w - 4));
    const coversControl = (s: { left: number; top: number }): boolean =>
      typeof doc.elementsFromPoint === "function" && across.some((x) => doc.elementsFromPoint(s.left + x, s.top + h / 2).some(isOtherControl));
    const fits = (s: { left: number; top: number }): boolean => {
      if (s.left < view.left + 4 || s.left + w > view.right - 4 || s.top < view.top + 4 || s.top + h > view.bottom - 4) return false;
      if (coversControl(s)) return false;
      if (!avoidRect) return true;
      return !(
        s.left < avoidRect.right + 4 && s.left + w > avoidRect.left - 4 &&
        s.top < avoidRect.bottom + 4 && s.top + h > avoidRect.top - 4
      );
    };
    const spot = spots.find(fits) ?? spots[1]!;
    this.place(this.clamp(spot.left, spot.top, this.el));
  }

  getRect(): DOMRect | null {
    return this.el ? this.el.getBoundingClientRect() : null;
  }

  hide(): void {
    this.el?.remove();
    this.el = null;
    this.anchor = null;
  }
}
