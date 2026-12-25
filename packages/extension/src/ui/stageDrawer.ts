import { isConfirmation, type CandidateChoice, type FillPlan, type PlannedSlot } from "@prefill/engine";
import { sourceTag } from "./fieldPicker";
import { visibleArea } from "./viewport";

export interface NeedYouAnswer {
  nodeId: string;
  question: string;
  value: string;
  saveToVault: boolean;
}

export interface StageCommitPayload {
  overrides: Map<string, string>;
  resumeOverrides: Map<string, string>;
  saveToVault: NeedYouAnswer[];
}

export interface StageDrawerOptions {
  root: ShadowRoot;
  plan: FillPlan;
  isCommitted: boolean;
  committedCount?: number;
  onCommit: (payload: StageCommitPayload) => void;
  onUndo: () => void;
  onClose: () => void;
  onResumePick?: (resumeId: string) => void;
  onAddResume?: (file: File) => void;
}

// Below this the title and the button leave no useful room for the rows between them.
const TIGHT_HEIGHT = 240;
// macOS takes two clicks up to this far apart for a double click.
const DOUBLE_CLICK_MS = 500;

interface ReadyRow {
  slot: PlannedSlot;
  value: () => string | undefined;
  show: (choice: CandidateChoice) => void;
}

const PLATFORM_NAMES: Partial<Record<FillPlan["platform"], string>> = {
  greenhouse: "Greenhouse",
  ashby: "Ashby",
  lever: "Lever",
  workable: "Workable",
  tally: "Tally",
  airtable: "Airtable",
  luma: "Luma",
  icims: "iCIMS",
  workday: "Workday",
};

function siteName(plan: FillPlan): string {
  return PLATFORM_NAMES[plan.platform] ?? plan.host.replace(/^www\./u, "");
}

function fieldCount(n: number): string {
  return `${String(n)} field${n === 1 ? "" : "s"}`;
}

export class StageDrawer {
  private el: HTMLElement | null = null;
  private readyRows: ReadyRow[] = [];
  private roomHeight = 0;
  // Kept by field: node ids are positions, and a form that gains a question renumbers them.
  private overrides = new Map<Element, string>();
  private resumeOverrides = new Map<Element, string>();
  private choiceCursor = new Map<Element, number>();
  private saveFlags = new Map<Element, boolean>();
  private lastOpts: StageDrawerOptions | null = null;
  // When Fill turned into Undo, or back.
  private turnedAt = 0;

  open(opts: StageDrawerOptions): void {
    this.overrides.clear();
    this.resumeOverrides.clear();
    this.choiceCursor.clear();
    this.saveFlags.clear();
    this.lastOpts = opts;
    this.render(opts);
    window.visualViewport?.addEventListener("resize", this.fitToPhone);
    window.visualViewport?.addEventListener("scroll", this.fitToPhone);
  }

  update(opts: StageDrawerOptions): void {
    if (!this.el) return;
    if (opts.isCommitted !== this.lastOpts?.isCommitted) this.turnedAt = Date.now();
    this.lastOpts = opts;
    this.render(opts);
  }

  isOpen(): boolean {
    return this.el !== null;
  }

  getRect(): DOMRect | null {
    return this.el ? this.el.getBoundingClientRect() : null;
  }

  close(): void {
    this.el?.remove();
    this.el = null;
    window.visualViewport?.removeEventListener("resize", this.fitToPhone);
    window.visualViewport?.removeEventListener("scroll", this.fitToPhone);
  }

  // The iPhone keyboard and page zoom change only the visual viewport, which CSS cannot see, so the
  // Commit button would sit under the keyboard.
  private fitToPhone = (): void => {
    if (!this.el) return;
    const view = visibleArea();
    const height = view.bottom - view.top;
    const narrow = view.right - view.left <= 640;
    this.el.toggleAttribute("data-tight", height < TIGHT_HEIGHT);
    if (!narrow && height > 500) {
      this.el.removeAttribute("style");
      return;
    }
    const width = narrow ? view.right - view.left - 16 : 392;
    const style = this.el.style;
    style.left = `${String(view.right + view.fixedX - 8 - width)}px`;
    style.right = "auto";
    style.width = `${String(width)}px`;
    style.maxHeight = `min(76vh, ${String(height - 16)}px)`;
    style.bottom = "auto";
    style.top = `${String(view.bottom + view.fixedY - 8 - this.el.offsetHeight)}px`;
    if (this.roomHeight !== height) (this.el.getRootNode() as ShadowRoot).activeElement?.scrollIntoView({ block: "nearest" });
    this.roomHeight = height;
  };

  private render(opts: StageDrawerOptions): void {
    this.el?.remove();
    this.readyRows = [];
    const doc = opts.root.ownerDocument;
    const drawer = doc.createElement("aside");
    drawer.className = "pf-drawer";
    drawer.setAttribute("role", "dialog");
    drawer.setAttribute("aria-label", "Review before filling");

    const needSlots = opts.plan.slots.filter((s) => s.action === "need_you" && s.node.isEmpty);
    const fillSlots = opts.plan.slots.filter((s) => s.action === "fill");
    const declineSlots = opts.plan.slots.filter((s) => s.action === "decline");

    // Header
    const head = doc.createElement("div");
    head.className = "pf-drawer-head";
    const titleWrap = doc.createElement("div");
    const title = doc.createElement("div");
    title.className = "pf-title";
    const totalReady = fillSlots.length + declineSlots.length;
    title.textContent = opts.isCommitted
      ? `Filled ${fieldCount(opts.committedCount ?? totalReady)}`
      : "Fill this application";
    const site = doc.createElement("div");
    site.className = "pf-site";
    site.textContent = siteName(opts.plan);
    titleWrap.append(title, site);

    const closeBtn = doc.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "pf-btn pf-close";
    closeBtn.setAttribute("aria-label", "Close");
    closeBtn.textContent = "✕";
    closeBtn.addEventListener("click", () => {
      this.close();
      opts.onClose();
    });
    head.append(titleWrap, closeBtn);

    // Body
    const body = doc.createElement("div");
    body.className = "pf-drawer-body";

    if (needSlots.length > 0 && !opts.isCommitted) {
      for (const slot of needSlots) {
        body.append(this.buildNeedYouRow(doc, slot));
      }
    }

    if (fillSlots.length > 0 || declineSlots.length > 0) {
      for (const slot of fillSlots) {
        body.append(this.buildReadyRow(doc, slot));
      }

      if (declineSlots.length > 0) {
        const demoRow = doc.createElement("div");
        demoRow.className = "pf-ledger-row";
        const info = doc.createElement("div");
        const lbl = doc.createElement("div");
        lbl.className = "pf-row-label";
        lbl.textContent = `Self-identification (${String(declineSlots.length)})`;
        const val = doc.createElement("div");
        val.className = "pf-row-value";
        // A question without a decline option gets "No", so say what each answer will be, shortest first to stay visible.
        const answers = new Set(declineSlots.map((s) => s.chosen?.value ?? ""));
        val.dataset.text = [...answers].sort((a, b) => a.length - b.length).join(" · ");
        info.append(lbl, val);
        demoRow.append(info);
        body.append(demoRow);
      }
    }

    // Footer
    const foot = doc.createElement("div");
    foot.className = "pf-drawer-foot";
    // Undo takes the place of Fill, so the second click of a double click would land on it.
    foot.addEventListener("click", (ev) => {
      if (Date.now() - this.turnedAt < DOUBLE_CLICK_MS) ev.stopPropagation();
    }, true);

    if (opts.isCommitted) {
      const undoBtn = doc.createElement("button");
      undoBtn.type = "button";
      undoBtn.className = "pf-btn pf-commit-btn";
      undoBtn.textContent = "Undo filled fields";
      undoBtn.addEventListener("click", () => opts.onUndo());
      foot.append(undoBtn);
    } else {
      const commitCount = totalReady + needSlots.filter((s) => (this.overrides.get(s.node.element)?.trim() ?? "") !== "").length;
      const commitBtn = doc.createElement("button");
      commitBtn.type = "button";
      commitBtn.className = "pf-btn pf-commit-btn";
      commitBtn.textContent = `Fill ${fieldCount(commitCount)}`;
      commitBtn.addEventListener("click", () => {
        const saveToVault: NeedYouAnswer[] = [];
        for (const slot of needSlots) {
          const val = this.overrides.get(slot.node.element)?.trim() ?? "";
          if (!val) continue;
          saveToVault.push({
            nodeId: slot.node.id,
            question: slot.node.label || slot.node.placeholder || slot.node.rawName,
            value: val,
            saveToVault: this.saveFlags.get(slot.node.element) ?? true,
          });
        }
        const byNodeId = (answers: Map<Element, string>): Map<string, string> =>
          new Map(opts.plan.slots.flatMap(({ node }) => (answers.has(node.element) ? [[node.id, answers.get(node.element)!]] : [])));
        opts.onCommit({
          overrides: byNodeId(this.overrides),
          resumeOverrides: byNodeId(this.resumeOverrides),
          saveToVault,
        });
      });
      foot.append(commitBtn);
    }

    drawer.append(head, body, foot);
    opts.root.append(drawer);
    this.el = drawer;
    this.fitToPhone();
  }

  private buildNeedYouRow(doc: Document, slot: PlannedSlot): HTMLElement {
    const row = doc.createElement("div");
    row.className = "pf-row";

    const label = doc.createElement("label");
    label.className = "pf-row-label";
    label.textContent = slot.node.label || slot.node.placeholder || slot.node.rawName || "Question";

    if (slot.slot.kind === "resume") {
      row.append(label, this.buildAddResume(doc));
      return row;
    }

    if (slot.node.options.length > 0 && slot.node.control !== "text") {
      const select = doc.createElement("select");
      select.className = "pf-input";
      select.setAttribute("aria-label", label.textContent);
      const emptyOpt = doc.createElement("option");
      emptyOpt.value = "";
      emptyOpt.textContent = slot.reason || "Choose an answer";
      select.append(emptyOpt);
      for (const opt of slot.node.options) {
        const o = doc.createElement("option");
        o.value = opt.text || opt.value;
        o.textContent = opt.text || opt.value;
        if (this.overrides.get(slot.node.element) === o.value) o.selected = true;
        select.append(o);
      }
      select.addEventListener("change", () => {
        this.overrides.set(slot.node.element, select.value);
        if (this.lastOpts) this.updateCommitLabel(this.lastOpts);
      });
      row.append(label, select);
    } else {
      const input = doc.createElement("input");
      input.type = "text";
      input.className = "pf-input";
      input.placeholder = slot.reason || "Type your answer";
      input.value = this.overrides.get(slot.node.element) ?? "";
      input.setAttribute("aria-label", label.textContent);
      input.addEventListener("input", () => {
        this.overrides.set(slot.node.element, input.value);
        if (this.lastOpts) this.updateCommitLabel(this.lastOpts);
      });
      row.append(label, input);
    }

    const saveWrap = doc.createElement("label");
    saveWrap.className = "pf-save-toggle";
    const check = doc.createElement("input");
    check.type = "checkbox";
    const defaultSave = !slot.node.label.toLowerCase().includes("why");
    check.checked = this.saveFlags.get(slot.node.element) ?? defaultSave;
    this.saveFlags.set(slot.node.element, check.checked);
    check.addEventListener("change", () => {
      this.saveFlags.set(slot.node.element, check.checked);
    });
    const saveTxt = doc.createElement("span");
    saveTxt.textContent = "Save this answer";
    saveWrap.append(check, saveTxt);
    row.append(saveWrap);

    return row;
  }

  private buildReadyRow(doc: Document, slot: PlannedSlot): HTMLElement {
    const row = doc.createElement("div");
    row.className = "pf-ledger-row";

    const candidates: CandidateChoice[] = slot.alternatives.length > 0 ? slot.alternatives : (slot.chosen ? [slot.chosen] : []);
    const activeIdx = this.choiceCursor.get(slot.node.element) ?? 0;
    const activeChoice = candidates[activeIdx] ?? slot.chosen;

    const info = doc.createElement("div");
    info.style.minWidth = "0";
    const lbl = doc.createElement("div");
    lbl.className = "pf-row-label";
    lbl.dataset.text = slot.node.label || slot.chosen?.displayLabel || slot.slotKey;

    const val = doc.createElement("div");
    val.className = "pf-row-value";
    const value = (): string | undefined => this.overrides.get(slot.node.element) ?? activeChoice?.value;
    val.dataset.text = value() ?? "";

    const meta = doc.createElement("div");
    meta.className = "pf-row-meta";
    meta.dataset.text = activeChoice ? sourceTag(activeChoice) : "";

    info.append(lbl, val);
    if (candidates.length > 1) info.append(meta);
    row.append(info);

    if (candidates.length > 1) {
      const swap = doc.createElement("button");
      swap.type = "button";
      swap.className = "pf-btn pf-swap-btn";
      swap.setAttribute("aria-label", `Show the next saved option for ${lbl.dataset.text}`);
      swap.textContent = `⇄ ${String(activeIdx + 1)}/${String(candidates.length)}`;
      swap.addEventListener("click", () => {
        const current = this.choiceCursor.get(slot.node.element) ?? 0;
        const nextIdx = (current + 1) % candidates.length;
        const nextChoice = candidates[nextIdx]!;
        if (nextChoice.resumeId) {
          this.resumeOverrides.set(slot.node.element, nextChoice.resumeId);
          if (this.lastOpts?.onResumePick) {
            // The plan comes back with this resume first and its graduation date applied.
            this.choiceCursor.delete(slot.node.element);
            this.resumeOverrides.delete(slot.node.element);
            this.lastOpts.onResumePick(nextChoice.resumeId);
            return;
          }
        }
        // An email and the box that confirms it have to match.
        const before = value();
        for (const other of this.readyRows) {
          if (other.slot === slot || ((isConfirmation(other.slot) || isConfirmation(slot)) && other.value() === before)) other.show(nextChoice);
        }
      });
      row.append(swap);
      this.readyRows.push({
        slot,
        value,
        show: (choice) => {
          const idx = candidates.includes(choice) ? candidates.indexOf(choice) : candidates.findIndex((c) => c.value === choice.value);
          if (idx < 0) return;
          this.choiceCursor.set(slot.node.element, idx);
          if (!choice.resumeId) this.overrides.set(slot.node.element, choice.value);
          val.dataset.text = choice.value;
          meta.dataset.text = sourceTag(choice);
          swap.textContent = `⇄ ${String(idx + 1)}/${String(candidates.length)}`;
        },
      });
    }
    if (slot.slot.kind === "resume") row.append(this.buildAddResume(doc));

    return row;
  }

  private buildAddResume(doc: Document): HTMLElement {
    const wrap = doc.createElement("label");
    wrap.className = "pf-btn pf-add-resume";
    wrap.textContent = "Add resume…";
    const input = doc.createElement("input");
    input.type = "file";
    input.accept = "application/pdf,.pdf";
    input.hidden = true;
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      if (file) this.lastOpts?.onAddResume?.(file);
    });
    wrap.append(input);
    return wrap;
  }

  private updateCommitLabel(opts: StageDrawerOptions): void {
    const btn = this.el?.querySelector<HTMLButtonElement>(".pf-commit-btn");
    if (!btn || opts.isCommitted) return;
    const base = opts.plan.readyCount;
    const extra = opts.plan.slots.filter(
      (s) => s.action === "need_you" && (this.overrides.get(s.node.element)?.trim() ?? "") !== "",
    ).length;
    btn.textContent = `Fill ${fieldCount(base + extra)}`;
  }
}
