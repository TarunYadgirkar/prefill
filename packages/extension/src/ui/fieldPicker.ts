import type { CandidateChoice } from "@prefill/engine";
import { visibleArea } from "./viewport";

const PICKER_MAX_HEIGHT = 196;
// One row stays reachable even when a landscape keyboard leaves almost no room.
const PICKER_MIN_HEIGHT = 44;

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

const SITE_NAMES: Record<string, string> = { linkedin: "LinkedIn", github: "GitHub", scholar: "Google Scholar" };

export function sourceTag(choice: CandidateChoice): string {
  if (choice.isPinned) return "Used on this site";
  const tag = choice.provenance.replace(/^Vault\s*·\s*/u, "");
  return SITE_NAMES[tag] ?? tag.charAt(0).toUpperCase() + tag.slice(1);
}

export class FieldPicker {
  static ARM_DELAY_MS = 350;

  constructor(private readonly isTrusted: (ev: Event) => boolean = (ev) => ev.isTrusted) {}

  private container: HTMLElement | null = null;
  private anchor: Element | null = null;
  private avoidNativeBelow = false;
  private placeAbove = false;
  private activeIndex = -1;
  private shownAt = 0;
  private choices: readonly CandidateChoice[] = [];
  private onSelectCb: ((c: CandidateChoice) => void) | null = null;
  private onDismissCb: (() => void) | null = null;

  show(opts: PickerRenderOptions): void {
    // A picker that just appeared under the cursor must not catch a click meant for the page.
    if (this.anchor !== opts.anchor) this.shownAt = Date.now();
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

    // The tag ("School", "Personal") only earns its space when it tells rows apart.
    const showMeta = opts.choices.length > 1 || (opts.totalCount ?? 0) > 1;

    opts.choices.forEach((choice, idx) => {
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = "pf-btn pf-picker-item";
      btn.setAttribute("role", "option");
      btn.setAttribute("data-active", "false");
      btn.setAttribute("aria-selected", "false");

      const val = doc.createElement("span");
      val.className = "pf-picker-val";
      val.dataset.text = choice.value;

      btn.append(val);
      const tag = sourceTag(choice);
      if ((showMeta || choice.isPinned) && tag) {
        const meta = doc.createElement("span");
        meta.className = "pf-picker-meta";
        meta.dataset.text = tag;
        btn.append(meta);
      }
      btn.addEventListener("mousedown", (ev) => {
        // Keep focus on target field while picking.
        ev.preventDefault();
      });
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (!this.isTrusted(ev) || Date.now() - this.shownAt < FieldPicker.ARM_DELAY_MS) return;
        this.pick(idx);
      });
      panel.append(btn);
    });

    opts.root.append(panel);
    this.container = panel;
    this.anchor = opts.anchor;
    this.avoidNativeBelow = opts.avoidNativeBelow === true;
    this.placeAbove = opts.placeAbove === true;
    this.reposition();
  }

  // Moves the open picker back next to its field, e.g. after iOS Safari slides the page for the keyboard.
  reposition(): void {
    if (this.container && this.anchor?.isConnected) this.position(this.anchor, this.avoidNativeBelow, this.placeAbove);
  }

  private position(anchor: Element, avoidNativeBelow: boolean, placeAbove: boolean): void {
    if (!this.container) return;
    const rect = anchor.getBoundingClientRect();
    // On iPhone the keyboard shrinks the visible area while window.innerHeight stays full height.
    const view = visibleArea();
    const vw = view.right;
    const vh = view.bottom;
    const panelWidth = this.container.offsetWidth || 240;
    const capHeight = (room: number): number => {
      const height = Math.max(PICKER_MIN_HEIGHT, Math.min(PICKER_MAX_HEIGHT, room));
      if (this.container) this.container.style.maxHeight = `${String(height)}px`;
      return height;
    };
    capHeight(vh - view.top - 16);
    let measuredHeight = this.container.offsetHeight || 80;

    // On contact/email inputs, macOS iCloud Passwords & Chrome Autofill drop a native
    // OS popup directly below the field. Place to the right when room allows (clearing
    // both the OS popup below and the SplitPill above), otherwise above the field.
    if (avoidNativeBelow && !placeAbove && rect.right + 10 + panelWidth <= vw - 8) {
      const top = Math.max(view.top + 8, Math.min(rect.top, vh - measuredHeight - 8));
      this.container.style.left = `${String(rect.right + 10 + view.fixedX)}px`;
      this.container.style.top = `${String(top + view.fixedY)}px`;
      return;
    }

    const left = Math.max(view.left + 8, Math.min(rect.left, vw - panelWidth - 8));
    this.container.style.left = `${String(left + view.fixedX)}px`;

    const roomAbove = rect.top - 8 - (view.top + 8);
    const roomBelow = vh - 8 - (rect.bottom + 8);
    const fitsAbove = measuredHeight <= roomAbove;
    const fitsBelow = measuredHeight <= roomBelow;
    const shouldGoAbove = (placeAbove || avoidNativeBelow)
      ? fitsAbove
      : (!fitsBelow && roomAbove > roomBelow);
    const room = shouldGoAbove ? roomAbove : roomBelow;
    if (measuredHeight > room) measuredHeight = Math.min(measuredHeight, capHeight(room));

    if (shouldGoAbove) {
      this.container.style.top = `${String(Math.max(view.top + 8, rect.top - measuredHeight - 8) + view.fixedY)}px`;
    } else {
      this.container.style.top = `${String(Math.min(vh - measuredHeight - 8, rect.bottom + 8) + view.fixedY)}px`;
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
    this.avoidNativeBelow = false;
    this.placeAbove = false;
    this.choices = [];
  }
}
