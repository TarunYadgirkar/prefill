import type { CandidateChoice } from "@prefill/engine";

export interface PickerRenderOptions {
  root: ShadowRoot;
  anchor: Element;
  title: string;
  choices: readonly CandidateChoice[];
  totalCount?: number;
  avoidNativeBelow?: boolean;
  placeAbove?: boolean;
  onSelect: (choice: CandidateChoice) => void;
  onDismiss: () => void;
}

export class FieldPicker {
  constructor(private readonly isTrusted: (ev: Event) => boolean = (ev) => ev.isTrusted) {}

  private container: HTMLElement | null = null;
  private anchor: Element | null = null;
  private activeIndex = -1;
  private choices: readonly CandidateChoice[] = [];
  private onSelectCb: ((c: CandidateChoice) => void) | null = null;
  private onDismissCb: (() => void) | null = null;

  show(opts: PickerRenderOptions): void {
    this.hide();
    if (opts.choices.length === 0) return;
    this.choices = opts.choices;
    this.activeIndex = -1;
    this.onSelectCb = opts.onSelect;
    this.onDismissCb = opts.onDismiss;

    const doc = opts.root.ownerDocument;
    const panel = doc.createElement("div");
    panel.className = "pf-picker";
    panel.setAttribute("role", "listbox");
    panel.setAttribute("aria-label", `Prefill suggestions for ${opts.title}`);

    const head = doc.createElement("div");
    head.className = "pf-picker-head";
    const headTitle = doc.createElement("span");
    headTitle.textContent = opts.title || "Prefill";
    const headCount = doc.createElement("span");
    const total = opts.totalCount ?? opts.choices.length;
    headCount.textContent = total > opts.choices.length
      ? `${String(opts.choices.length)} of ${String(total)}`
      : `${String(total)} saved`;
    head.append(headTitle, headCount);

    const list = doc.createElement("div");
    list.className = "pf-picker-list";

    opts.choices.forEach((choice, idx) => {
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = "pf-btn pf-picker-item";
      btn.setAttribute("role", "option");
      btn.setAttribute("data-active", "false");
      btn.setAttribute("aria-selected", "false");

      const val = doc.createElement("span");
      val.className = "pf-picker-val";
      val.textContent = choice.value;

      const meta = doc.createElement("span");
      meta.className = "pf-picker-meta";
      if (choice.isPinned) {
        const dot = doc.createElement("span");
        dot.className = "pf-pin-dot";
        meta.append(dot);
      }
      const metaText = doc.createElement("span");
      metaText.textContent = choice.provenance;
      meta.append(metaText);

      btn.append(val, meta);
      btn.addEventListener("mousedown", (ev) => {
        // Keep focus on target field while picking.
        ev.preventDefault();
      });
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (!this.isTrusted(ev)) return;
        this.pick(idx);
      });
      list.append(btn);
    });

    panel.append(head, list);
    opts.root.append(panel);
    this.container = panel;
    this.anchor = opts.anchor;
    this.position(opts.anchor, opts.avoidNativeBelow === true, opts.placeAbove === true);
  }

  private position(anchor: Element, avoidNativeBelow: boolean, placeAbove: boolean): void {
    if (!this.container) return;
    const rect = anchor.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const panelWidth = this.container.offsetWidth || 320;
    const measuredHeight = this.container.offsetHeight || 180;

    // On contact/email inputs, macOS iCloud Passwords & Chrome Autofill drop a native
    // OS popup directly below the field. Place to the right when room allows (clearing
    // both the OS popup below and the SplitPill above), otherwise above the field.
    if (avoidNativeBelow && !placeAbove && rect.right + 10 + panelWidth <= vw - 8) {
      const top = Math.max(8, Math.min(rect.top, vh - measuredHeight - 8));
      this.container.style.left = `${String(rect.right + 10)}px`;
      this.container.style.top = `${String(top)}px`;
      return;
    }

    const left = Math.max(8, Math.min(rect.left, vw - panelWidth - 8));
    this.container.style.left = `${String(left)}px`;

    const fitsAbove = rect.top - 8 - measuredHeight >= 8;
    const fitsBelow = rect.bottom + 8 + measuredHeight <= vh - 8;
    const shouldGoAbove = (placeAbove || avoidNativeBelow)
      ? fitsAbove
      : (!fitsBelow && rect.top > vh / 2);

    if (shouldGoAbove) {
      this.container.style.top = `${String(Math.max(8, rect.top - measuredHeight - 8))}px`;
    } else {
      this.container.style.top = `${String(Math.min(vh - measuredHeight - 8, rect.bottom + 8))}px`;
    }
  }

  handleKeyDown(ev: KeyboardEvent): boolean {
    if (!this.container || this.choices.length === 0) return false;
    if (ev.key === "ArrowDown") {
      ev.preventDefault();
      this.setActive((this.activeIndex + 1) % this.choices.length);
      return true;
    }
    if (ev.key === "ArrowUp") {
      ev.preventDefault();
      this.setActive(this.activeIndex <= 0 ? this.choices.length - 1 : this.activeIndex - 1);
      return true;
    }
    if (ev.key === "Enter") {
      // Enter only picks a row the user arrowed to; otherwise it belongs to the page,
      // so typing a new value and submitting never gets overwritten by a suggestion.
      if (this.activeIndex < 0) return false;
      ev.preventDefault();
      this.pick(this.activeIndex);
      return true;
    }
    if (ev.key === "Escape") {
      ev.preventDefault();
      this.hide();
      this.onDismissCb?.();
      return true;
    }
    return false;
  }

  private setActive(idx: number): void {
    this.activeIndex = idx;
    if (!this.container) return;
    const items = this.container.querySelectorAll<HTMLElement>(".pf-picker-item");
    items.forEach((el, i) => {
      el.setAttribute("data-active", i === idx ? "true" : "false");
      el.setAttribute("aria-selected", i === idx ? "true" : "false");
    });
  }

  private pick(idx: number): void {
    const chosen = this.choices[idx];
    if (!chosen) return;
    const cb = this.onSelectCb;
    this.hide();
    cb?.(chosen);
  }

  isOpen(): boolean {
    return this.container !== null;
  }

  getAnchor(): Element | null {
    return this.anchor;
  }

  getRect(): DOMRect | null {
    return this.container ? this.container.getBoundingClientRect() : null;
  }

  hide(): void {
    this.container?.remove();
    this.container = null;
    this.anchor = null;
    this.choices = [];
  }
}
