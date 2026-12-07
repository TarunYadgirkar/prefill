export interface SplitPillOptions {
  root: ShadowRoot;
  anchor: Element;
  readyCount: number;
  needYouCount: number;
  filledCount?: number;
  onFill: () => void;
  onReview: () => void;
  onJumpNeedYou: () => void;
  onUndo: () => void;
}

export class SplitPill {
  private el: HTMLElement | null = null;

  show(opts: SplitPillOptions): void {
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
          opts.onJumpNeedYou();
        });
      } else {
        primary.addEventListener("click", (ev) => {
          ev.stopPropagation();
          opts.onReview();
        });
      }
      secondary.textContent = "Undo";
      secondary.setAttribute("aria-label", "Undo filled fields");
      secondary.addEventListener("click", (ev) => {
        ev.stopPropagation();
        opts.onUndo();
      });
    } else {
      primary.textContent = `Fill ${String(opts.readyCount)}`;
      primary.setAttribute("aria-label", `Fill ${String(opts.readyCount)} fields`);
      primary.addEventListener("click", (ev) => {
        ev.stopPropagation();
        opts.onFill();
      });

      secondary.textContent = "Review ▾";
      secondary.setAttribute("aria-label", "Review staged fill plan");
      secondary.addEventListener("click", (ev) => {
        ev.stopPropagation();
        opts.onReview();
      });
    }

    pill.addEventListener("mousedown", (ev) => {
      ev.preventDefault();
    });

    pill.append(primary, secondary);
    opts.root.append(pill);
    this.el = pill;
    this.position(opts.anchor);
  }

  private position(anchor: Element): void {
    if (!this.el) return;
    const rect = anchor.getBoundingClientRect();
    const vw = window.innerWidth;
    const w = this.el.offsetWidth || 156;
    const h = this.el.offsetHeight || 32;
    const left = Math.max(8, Math.min(rect.right - w, vw - w - 8));
    const top = Math.max(8, rect.top - h - 6);
    this.el.style.left = `${String(left)}px`;
    this.el.style.top = `${String(top)}px`;
  }

  hide(): void {
    this.el?.remove();
    this.el = null;
  }
}
