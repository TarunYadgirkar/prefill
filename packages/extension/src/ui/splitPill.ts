export interface SplitPillOptions {
  root: ShadowRoot;
  anchor: Element;
  avoidRect?: DOMRect | null;
  readyCount: number;
  needYouCount: number;
  filledCount?: number;
  onFill: () => void;
  onReview: () => void;
  onJumpNeedYou: () => void;
  onUndo: () => void;
}

export class SplitPill {
  constructor(private readonly isTrusted: (ev: Event) => boolean = (ev) => ev.isTrusted) {}

  private el: HTMLElement | null = null;
  private shownAt = 0;
  private armedFor: Element | null = null;

  // A pill that just appeared under the cursor must not catch a click meant for the page.
  private accepts(ev: Event): boolean {
    return this.isTrusted(ev) && Date.now() - this.shownAt >= SplitPill.ARM_DELAY_MS;
  }

  static ARM_DELAY_MS = 350;
  private anchor: Element | null = null;

  getAnchor(): Element | null {
    return this.anchor;
  }

  show(opts: SplitPillOptions): void {
    // Re-rendering on the same field (scroll settle, plan refresh) must not re-arm the delay.
    if (this.armedFor !== opts.anchor) {
      this.armedFor = opts.anchor;
      this.shownAt = Date.now();
    }
    this.hide();
    if (opts.readyCount === 0 && !opts.filledCount) return;

    const doc = opts.root.ownerDocument;
    const pill = doc.createElement("div");
    pill.className = "pf-pill";
    pill.setAttribute("role", "group");
    pill.setAttribute("aria-label", "Prefill form actions");

    const primary = doc.createElement("button");
    primary.type = "button";
    primary.className = "pf-btn pf-pill-primary";

    const secondary = doc.createElement("button");
    secondary.type = "button";
    secondary.className = "pf-btn pf-pill-secondary";

    const isDone = (opts.filledCount ?? 0) > 0;
    primary.setAttribute("data-done", isDone ? "true" : "false");

    if (isDone) {
      const label = doc.createElement("span");
      label.textContent = `Filled ${String(opts.filledCount)}`;
      primary.append(label);
      if (opts.needYouCount > 0) {
        const badge = doc.createElement("span");
        badge.className = "pf-pill-badge";
        badge.textContent = `· ${String(opts.needYouCount)} need you`;
        primary.append(badge);
        primary.setAttribute("aria-label", `Filled ${String(opts.filledCount)} fields. Jump to ${String(opts.needYouCount)} remaining fields`);
        primary.addEventListener("click", (ev) => {
          ev.stopPropagation();
          if (this.accepts(ev)) opts.onJumpNeedYou();
        });
      } else {
        primary.addEventListener("click", (ev) => {
          ev.stopPropagation();
          if (this.accepts(ev)) opts.onReview();
        });
      }
      secondary.textContent = "Undo";
      secondary.setAttribute("aria-label", "Undo filled fields");
      secondary.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (this.accepts(ev)) opts.onUndo();
      });
    } else {
      primary.textContent = `Fill ${String(opts.readyCount)}`;
      primary.setAttribute("aria-label", `Fill ${String(opts.readyCount)} fields`);
      primary.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (this.accepts(ev)) opts.onFill();
      });

      secondary.textContent = "Review ▾";
      secondary.setAttribute("aria-label", "Review staged fill plan");
      secondary.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (this.accepts(ev)) opts.onReview();
      });
    }

    pill.addEventListener("mousedown", (ev) => {
      ev.preventDefault();
    });

    pill.append(primary, secondary);
    opts.root.append(pill);
    this.el = pill;
    this.anchor = opts.anchor;
    this.position(opts.anchor, opts.avoidRect ?? null);
  }

  private position(anchor: Element, avoidRect: DOMRect | null): void {
    if (!this.el) return;
    const rect = anchor.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const w = this.el.offsetWidth || 156;
    const h = this.el.offsetHeight || 32;
    const left = Math.max(8, Math.min(rect.right - w, vw - w - 8));
    let top = rect.top - h - 6;

    // Never overlap an open FieldPicker: if they collide, place the pill cleanly
    // below the input (or above the picker if below doesn't fit).
    if (avoidRect) {
      const horizOverlap = left < avoidRect.right + 4 && left + w > avoidRect.left - 4;
      const vertOverlap = top < avoidRect.bottom + 4 && top + h > avoidRect.top - 4;
      if (horizOverlap && vertOverlap) {
        const belowTop = rect.bottom + 8;
        const abovePickerTop = avoidRect.top - h - 6;
        if (abovePickerTop >= 12) {
          top = abovePickerTop;
        } else if (belowTop + h <= vh - 8) {
          top = belowTop;
        }
      }
    }

    top = Math.max(12, Math.min(vh - h - 8, top));
    this.el.style.left = `${String(left)}px`;
    this.el.style.top = `${String(top)}px`;
  }

  hide(): void {
    this.el?.remove();
    this.el = null;
    this.anchor = null;
  }
}
