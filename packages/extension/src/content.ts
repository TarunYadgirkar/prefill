import {
  actuatePlan,
  actuateSingleField,
  attachFileToInput,
  captureSubmission,
  choicesForNode,
  collectFieldElements,
  compileFillPlan,
  extractFormGraph,
  isAllowedFrameUrl,
  isFieldElement,
  isSensitiveValue,
  type ActuationResult,
  type BridgeRequest,
  type CandidateChoice,
  type FieldElement,
  type FilledField,
  type FillPlan,
  type FormGraph,
  type FormNode,
  type ResumeBlob,
  type VaultDocument,
} from "@prefill/engine";
import { base64ToBytes, bytesToBase64, createPageTransport, type BridgeTransport } from "./bridge/transport";
import { GestureGate } from "./gesture";
import { FieldPicker } from "./ui/fieldPicker";
import { FieldUndoChip } from "./ui/fieldUndo";
import { createClosedSurface, type ClosedShadowSurface } from "./ui/shadowHost";
import { SplitPill } from "./ui/splitPill";
import { StageDrawer, type StageCommitPayload, type StageDrawerOptions } from "./ui/stageDrawer";

export interface ContentControllerOptions {
  transport?: BridgeTransport;
  isTrusted?: (ev: Event) => boolean;
}

const SCAN_DELAY_MS = 350;
const DONE_VISIBLE_MS = 5000;
const TEXTUAL_FIELDS =
  "input:not([type=hidden]):not([type=search]):not([type=password]):not([type=submit]):not([type=button]):not([type=checkbox]):not([type=radio]):not([type=file]),textarea,select";

interface PickerSession {
  el: FieldElement;
  node: FormNode;
  choices: CandidateChoice[];
  avoidNativeBelow: boolean;
  placeAbove: boolean;
  dismissed: boolean;
}

export function matchesTyped(value: string, typed: string): boolean {
  const q = typed.trim().toLowerCase();
  if (!q) return true;
  const v = value.toLowerCase();
  if (v.startsWith(q)) return true;
  const qDigits = q.replace(/\D/gu, "");
  if (qDigits.length >= 2 && qDigits.length === q.replace(/[\s()+.-]/gu, "").length) {
    return v.replace(/\D/gu, "").includes(qDigits);
  }
  return v.split(/[^\p{L}\p{N}]+/u).some((word) => word.startsWith(q));
}

const APPLY_BUTTON_RE = /^(?:submit|apply|send|continue|next|save and continue|submit application)\b/iu;

export function mountPrefillContent(doc: Document, opts: ContentControllerOptions = {}): () => void {
  if (!isAllowedFrameUrl(doc.location?.href ?? window.location.href, window.top === window)) {
    return () => undefined;
  }

  const transport = opts.transport ?? createPageTransport();
  const isTrusted = opts.isTrusted ?? ((ev: Event) => ev.isTrusted);
  const gate = new GestureGate(isTrusted);
  const surface: ClosedShadowSurface = createClosedSurface(doc);
  const picker = new FieldPicker(isTrusted);
  const pill = new SplitPill(isTrusted);
  const drawer = new StageDrawer();
  const undoChip = new FieldUndoChip(isTrusted);
  // Fields the user undid stay out of later Fill runs on this page; they can still pick a value themselves.
  const reverted = new WeakSet<Element>();

  let cachedVault: VaultDocument | null = null;
  let intelligenceAvailable = false;
  const askedQuestionKeys = new Set<string>();
  let cacheTime = 0;
  let lastGraph: FormGraph | null = null;
  let lastPlan: FillPlan | null = null;
  let lastActuation: ActuationResult | null = null;
  let activeField: FieldElement | null = null;
  let doneUntil = 0;
  let doneTimer: ReturnType<typeof setTimeout> | undefined;
  let session: PickerSession | null = null;
  let pillAnchor: Element | null = null;
  let scanTimer: ReturnType<typeof setTimeout> | undefined;
  let scannedFields: Element[] = [];
  let dismissedHref = "";
  let filling = false;
  let ignoreScrollUntil = 0;
  let pickerShownAt = 0;
  let committing = false;
  // Next/Continue on a multi-step form records too, so every step of one page updates one application.
  const submissionIds = new Map<string, string>();

  const pageHref = (): string => doc.location?.href ?? window.location.href;

  function deepActiveElement(): Element | null {
    let el: Element | null = doc.activeElement;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    return el;
  }

  function isUsable(el: Element): boolean {
    if (!(el instanceof HTMLElement) || !el.isConnected) return false;
    if ((el as HTMLInputElement).disabled || (el as HTMLInputElement).readOnly) return false;
    // Multi-step forms keep other steps in the DOM, faded or hidden.
    const visible = (el as Element & { checkVisibility?: (o: object) => boolean }).checkVisibility?.({
      opacityProperty: true,
      visibilityProperty: true,
      checkOpacity: true,
      checkVisibilityCSS: true,
    });
    if (visible === false) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight;
  }

  const hostName = (): string => {
    try {
      return new URL(doc.location?.href ?? window.location.href).hostname;
    } catch {
      return "";
    }
  };

  async function getVault(force = false): Promise<VaultDocument | null> {
    if (!force && cachedVault && Date.now() - cacheTime < 5000) return cachedVault;
    const reply = await transport({ type: "getSnapshot", host: hostName() });
    if (reply.type !== "snapshot") return cachedVault;
    cachedVault = reply.vault;
    intelligenceAvailable = reply.intelligenceAvailable;
    cacheTime = Date.now();
    return cachedVault;
  }

  function resolveUnmappedInBackground(plan: FillPlan, vault: VaultDocument): void {
    if (!intelligenceAvailable) return;
    const pending = plan.slots
      .filter((s) => s.action === "need_you" && s.node.label)
      .map((s) => ({
        key: s.node.label.toLowerCase().trim(),
        label: s.node.label,
        heading: s.node.heading,
        options: s.node.options.slice(0, 8).map((o) => o.text),
      }))
      .filter((q) => !askedQuestionKeys.has(q.key) && vault.memory.modelBindings[q.key] === undefined)
      .slice(0, 8);
    if (pending.length === 0) return;
    for (const q of pending) askedQuestionKeys.add(q.key);
    void transport({ type: "resolveQuestions", host: hostName(), questions: pending }).then((reply) => {
      if (reply.type === "resolvedQuestions" && cachedVault) {
        cachedVault = {
          ...cachedVault,
          memory: {
            ...cachedVault.memory,
            modelBindings: { ...cachedVault.memory.modelBindings, ...reply.bindings },
          },
        };
      }
    });
  }

  async function loadResume(resumeId: string): Promise<ResumeBlob | undefined> {
    const reply = await transport({ type: "getResumeData", resumeId });
    if (reply.type !== "resumeData") return undefined;
    return {
      fileName: reply.fileName,
      mimeType: reply.mimeType,
      bytes: base64ToBytes(reply.base64),
    };
  }

  async function sendMutation(request: Extract<BridgeRequest, { type: "recordMutation" }>): Promise<void> {
    const reply = await transport(request);
    if (reply.type === "mutationOk") {
      cachedVault = reply.vault;
      cacheTime = Date.now();
    }
  }

  function currentScope(anchor?: Element | null): ParentNode {
    if (anchor instanceof HTMLElement && anchor.isConnected) return anchor.closest("form") ?? doc;
    return doc;
  }

  async function refreshPlan(anchor?: Element | null, forceVault = false): Promise<FillPlan | null> {
    const vault = await getVault(forceVault);
    if (!vault) return null;
    const scope = currentScope(anchor);
    const graph = extractFormGraph(scope);
    const plan = withoutReverted(compileFillPlan(graph, vault, hostName()));
    lastGraph = graph;
    lastPlan = plan;
    resolveUnmappedInBackground(plan, vault);
    return plan;
  }

  function withoutReverted(plan: FillPlan): FillPlan {
    const slots = plan.slots.map((s) =>
      reverted.has(s.node.element) && (s.action === "fill" || s.action === "decline")
        ? { ...s, action: "need_you" as const, chosen: undefined, reason: "You undid this fill" }
        : s,
    );
    return {
      ...plan,
      slots,
      readyCount: slots.filter((s) => s.action === "fill" || s.action === "decline").length,
      declineCount: slots.filter((s) => s.action === "decline").length,
      needYouCount: slots.filter((s) => s.action === "need_you").length,
    };
  }

  function filledFieldAt(el: Element): FilledField | undefined {
    return lastActuation?.fields.find((f) => (f.element === el || f.element.contains(el)) && f.isStillFilled());
  }

  function showUndoFor(el: Element): void {
    const field = filledFieldAt(el);
    if (!field || !isUsable(field.element)) {
      if (undoChip.getAnchor() !== deepActiveElement()) undoChip.hide();
      return;
    }
    surface.ensureMounted();
    undoChip.show(surface.root, field.element, () => undoField(field));
  }

  function undoField(field: FilledField): void {
    field.undo();
    reverted.add(field.element);
    picker.hide();
    const anchor = planAnchor();
    void refreshPlan(anchor).then((plan) => {
      if (!plan) return;
      if (anchor?.isConnected && pill.getAnchor()) renderPill(anchor, plan);
      if (drawer.isOpen()) drawer.update(drawerOptions(plan, (lastActuation?.filledCount ?? 0) > 0));
    });
  }

  function isMuted(vault: VaultDocument): boolean {
    const h = hostName().toLowerCase();
    return vault.policies.mutedHosts.some((m) => h === m || h.endsWith(`.${m}`));
  }

  async function pickSingleChoice(node: FormNode, choice: CandidateChoice): Promise<void> {
    if (!gate.canWriteTo(node.element)) return;
    if (node.control === "file" && choice.resumeId) {
      const blob = await loadResume(choice.resumeId);
      if (blob) attachFileToInput(node.element as HTMLInputElement, blob);
    } else {
      actuateSingleField(node.element, choice.value);
    }
    if (choice.itemId && cachedVault && !isMuted(cachedVault)) {
      void sendMutation({
        type: "recordMutation",
        mutation: {
          kind: "pinSiteItem",
          host: hostName(),
          slotCategory: choice.slotCategory,
          itemId: choice.itemId,
        },
      });
    }
  }

  function planAnchor(): Element | null {
    return [pillAnchor, activeField].find((el) => el && isUsable(el)) ?? activeField ?? pillAnchor;
  }

  async function commitPlan(payload?: StageCommitPayload): Promise<void> {
    if (committing) return;
    committing = true;
    try {
      await commitPlanOnce(payload);
    } finally {
      committing = false;
    }
  }

  async function commitPlanOnce(payload?: StageCommitPayload): Promise<void> {
    const vault = await getVault();
    if (!vault || !lastPlan) return;

    // Actuators focus fields as they go; those focus events must not move the pill or open pickers.
    filling = true;
    picker.hide();
    if (session) session.dismissed = true;
    // Clicking a choice or focusing a combobox scrolls some pages (Google Forms); keep the user's view.
    const view = { left: window.scrollX, top: window.scrollY };
    try {
      lastActuation = await actuatePlan(lastPlan, {
        vault,
        overrides: payload?.overrides,
        resumeOverrides: payload?.resumeOverrides,
        loadResume,
      });
    } finally {
      filling = false;
      if (window.scrollX !== view.left || window.scrollY !== view.top) window.scrollTo({ ...view, behavior: "instant" });
      // The scroll events from filling and from putting the view back must not hide the "Filled · Undo" receipt.
      ignoreScrollUntil = Date.now() + 300;
    }

    if (payload && !isMuted(vault)) {
      for (const ans of payload.saveToVault) {
        if (!ans.saveToVault || !ans.value.trim() || isSensitiveValue(ans.value)) continue;
        await sendMutation({
          type: "recordMutation",
          mutation: {
            kind: "upsertFact",
            label: factLabel(ans.question),
            value: ans.value.trim(),
            source: "application",
          },
        });
      }
    }

    // "Filled N · Undo" is a receipt, not a fixture: show it briefly, then get out of the way.
    clearTimeout(doneTimer);
    doneUntil = Date.now() + DONE_VISIBLE_MS;
    doneTimer = setTimeout(() => {
      if (drawer.isOpen()) return;
      pill.hide();
      scheduleScan(true);
    }, DONE_VISIBLE_MS);

    const anchor = planAnchor();
    const updatedPlan = await refreshPlan(anchor);
    if (updatedPlan) {
      if (anchor?.isConnected) renderPill(anchor, updatedPlan);
      if (drawer.isOpen()) {
        drawer.update(drawerOptions(updatedPlan, (lastActuation?.filledCount ?? 0) > 0));
      }
    }
  }

  function undoPlan(): void {
    undoChip.hide();
    lastActuation?.undo();
    lastActuation = null;
    doneUntil = 0;
    clearTimeout(doneTimer);
    const anchor = planAnchor();
    void refreshPlan(anchor).then((plan) => {
      if (!plan) return;
      if (anchor?.isConnected) renderPill(anchor, plan);
      if (drawer.isOpen()) {
        drawer.update(drawerOptions(plan, false));
      }
    });
  }

  function drawerOptions(plan: FillPlan, isCommitted: boolean): StageDrawerOptions {
    return {
      root: surface.root,
      plan,
      formTitle: doc.title || hostName(),
      isCommitted,
      committedCount: lastActuation?.filledCount,
      onCommit: (p) => void commitPlan(p),
      onUndo: () => undoPlan(),
      onClose: () => undefined,
      onResumePick: (resumeId) => void useResume(resumeId),
      onAddResume: (file) => void addResume(file),
    };
  }

  // Pinning the resume for this site is what makes its graduation date fill the form.
  async function useResume(resumeId: string): Promise<void> {
    await sendMutation({
      type: "recordMutation",
      mutation: { kind: "pinSiteItem", host: hostName(), slotCategory: "resume", itemId: resumeId },
    });
    const plan = await refreshPlan(planAnchor());
    if (plan && drawer.isOpen()) drawer.update(drawerOptions(plan, (lastActuation?.filledCount ?? 0) > 0));
  }

  async function addResume(file: File): Promise<void> {
    if (file.size > 5 * 1024 * 1024) return;
    const before = new Set(cachedVault?.resumes.map((r) => r.id));
    await sendMutation({
      type: "recordMutation",
      mutation: { kind: "addResume", fileName: file.name, base64: bytesToBase64(new Uint8Array(await file.arrayBuffer())) },
    });
    const added = cachedVault?.resumes.find((r) => !before.has(r.id));
    if (added) await useResume(added.id);
  }

  function openStageDrawer(plan: FillPlan): void {
    picker.hide();
    pill.hide();
    drawer.open(drawerOptions(plan, (lastActuation?.filledCount ?? 0) > 0));
  }

  const isReadySlot = (s: FillPlan["slots"][number]): boolean =>
    (s.action === "fill" || s.action === "decline") && s.node.isEmpty;

  function renderPill(requested: Element, plan: FillPlan): void {
    // Pages focus hidden or off-screen inputs; never hang the pill off one of those.
    const anchor = [requested, pillAnchor, activeField].find((el) => el && isUsable(el));
    const filled = lastActuation?.filledCount ?? 0;
    const done = filled > 0 && Date.now() < doneUntil;
    const ready = plan.slots.filter(isReadySlot);
    // Offer a fill only while at least one of its fields is actually on screen.
    if (!anchor || (!done && !ready.some((s) => isUsable(s.node.element)))) {
      pill.hide();
      return;
    }
    pillAnchor = anchor;
    pill.show({
      root: surface.root,
      anchor,
      avoidRect: picker.getRect(),
      mode: done ? "done" : "fill",
      count: done ? filled : ready.length,
      onFill: () => {
        gate.unlockForElement(anchor);
        void commitPlan();
      },
      onReview: () => {
        gate.unlockForElement(anchor);
        openStageDrawer(plan);
      },
      onUndo: () => undoPlan(),
      onHide: () => hideForPage(),
    });
  }

  // The pill's × and Escape both put Prefill away until the page changes; focusing a field still offers its picker.
  function hideForPage(): void {
    if (session) session.dismissed = true;
    dismissedHref = pageHref();
    picker.hide();
    pill.hide();
  }

  function renderPicker(s: PickerSession, fromTyping: boolean): void {
    const typed = s.el instanceof HTMLTextAreaElement || (s.el instanceof HTMLInputElement && s.el.type !== "file")
      ? s.el.value.trim()
      : "";
    let shown = s.choices.filter((c) => matchesTyped(c.value, typed));
    const exact = shown.length === 1 && shown[0]!.value.trim().toLowerCase() === typed.toLowerCase();
    if (fromTyping) {
      if (shown.length === 0 || exact) {
        picker.hide();
        return;
      }
    } else {
      // A value that differs only in case ("TARUN YADGIRKAR") still gets the saved spelling offered.
      if (exact && s.choices.length === 1 && shown[0]!.value.trim() === typed) {
        picker.hide();
        return;
      }
      // A field that already holds some other value still gets every alternative.
      if (shown.length === 0 || exact) shown = s.choices;
    }
    pickerShownAt = Date.now();
    picker.show({
      root: surface.root,
      anchor: s.el,
      title: s.node.label || s.choices[0]?.displayLabel || "Prefill",
      choices: shown,
      totalCount: s.choices.length,
      avoidNativeBelow: s.avoidNativeBelow,
      placeAbove: s.placeAbove,
      onSelect: (choice) => {
        s.dismissed = true;
        gate.unlockForElement(s.el);
        void pickSingleChoice(s.node, choice);
      },
      onDismiss: () => {
        s.dismissed = true;
      },
    });
  }

  async function handleFieldFocus(el: FieldElement): Promise<void> {
    surface.ensureMounted();
    activeField = el;
    session = null;
    const plan = await refreshPlan(el);
    if (activeField !== el) return;
    const vault = cachedVault;
    if (!plan || !vault || !lastGraph) return;

    const node = lastGraph.nodes.find((n) => n.element === el || n.elements.includes(el));
    if (node && !node.sensitive && node.owner === "self" && node.control !== "combobox" && node.control !== "button_group") {
      const choices = choicesForNode(node, lastGraph, vault, hostName());
      const slot = plan.slots.find((s) => s.node.id === node.id);
      const isContact = slot?.slot.kind.startsWith("identity.") ?? false;
      const isTouch = typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)")?.matches;
      if (choices.length > 0 && (node.control === "text" || node.control === "file")) {
        session = {
          el,
          node,
          choices,
          avoidNativeBelow: isContact && !isTouch,
          // On a phone the keyboard sits under the field and the OS draws no popup there, so start below.
          placeAbove: false,
          dismissed: false,
        };
        renderPicker(session, false);
      } else {
        picker.hide();
      }
    } else {
      picker.hide();
    }

    // One ready field that already has its picker open does not need a pill as well.
    if (Date.now() < doneUntil || plan.slots.filter(isReadySlot).length >= 2 || !picker.isOpen()) {
      renderPill(el, plan);
    } else {
      pill.hide();
    }
  }

  function scheduleScan(force = false): void {
    if (force) scannedFields = [];
    clearTimeout(scanTimer);
    scanTimer = setTimeout(() => void scanPage(), SCAN_DELAY_MS);
  }

  // Offers the Fill pill on a page nobody has clicked into yet, and clears UI whose field is gone.
  async function scanPage(): Promise<void> {
    surface.ensureMounted();
    if (activeField && !activeField.isConnected) {
      activeField = null;
      session = null;
    }
    if (picker.getAnchor()?.isConnected === false) picker.hide();
    if (pill.getAnchor()?.isConnected === false) pill.hide();
    if (drawer.isOpen() || picker.isOpen() || pill.getAnchor() || dismissedHref === pageHref()) return;

    const focusOwnsUi = (): boolean => activeField !== null && deepActiveElement() === activeField;
    if (focusOwnsUi()) {
      if (!isUsable(activeField!)) return;
      if (session && !session.dismissed) renderPicker(session, false);
      if (lastPlan && (lastPlan.slots.filter(isReadySlot).length >= 2 || !picker.isOpen())) renderPill(activeField!, lastPlan);
      return;
    }

    // Web-component forms (SmartRecruiters) keep every field in a shadow root.
    const fields = collectFieldElements(doc).filter((el) => el.matches(TEXTUAL_FIELDS) && isUsable(el));
    if (fields.length === 0) return;
    if (fields.length === scannedFields.length && fields.every((f, i) => f === scannedFields[i])) return;
    scannedFields = fields;

    const vault = await getVault();
    if (!vault || isMuted(vault)) return;
    // Only anchor to a field that is fully on screen with room for the pill above it,
    // so the pill never floats over an unrelated question near the viewport edge.
    const hasRoom = (el: Element): boolean => {
      const r = el.getBoundingClientRect();
      return r.top >= 48 && r.bottom <= window.innerHeight;
    };
    const ready = compileFillPlan(extractFormGraph(doc), vault, hostName()).slots
      .filter((s) => isReadySlot(s) && isUsable(s.node.element) && hasRoom(s.node.element));
    // File inputs are often 1px or restyled after upload, so they make a poor anchor.
    const first = ready.find((s) => s.node.control !== "file") ?? ready[0];
    if (!first) return;
    const plan = await refreshPlan(first.node.element);
    if (!plan || !plan.slots.some(isReadySlot)) return;
    if (drawer.isOpen() || picker.isOpen() || pill.getAnchor() || focusOwnsUi()) return;
    renderPill(first.node.element, plan);
  }

  function submissionId(): string {
    const key = doc.location?.pathname ?? window.location.pathname;
    let id = submissionIds.get(key);
    if (!id) {
      id = crypto.randomUUID();
      submissionIds.set(key, id);
    }
    return id;
  }

  function recordSubmissionFromRoot(scope: ParentNode): void {
    if (!cachedVault || isMuted(cachedVault)) return;
    const plan = lastPlan ?? (lastGraph ? compileFillPlan(lastGraph, cachedVault, hostName()) : null);
    if (!plan) return;
    const payload = captureSubmission(
      scope,
      plan,
      doc.location?.href ?? window.location.href,
      doc.title || hostName(),
      submissionId(),
    );
    if (!payload) return;
    void sendMutation({
      type: "recordMutation",
      mutation: { kind: "recordSubmission", application: payload },
    });

    // Queue newly typed emails, phones, and profile links into Inbox for one-tap approval.
    const vault = cachedVault;
    for (const s of plan.slots) {
      if (s.node.sensitive || s.node.owner !== "self" || s.node.control !== "text") continue;
      const raw = (s.node.element as HTMLInputElement | HTMLTextAreaElement).value.trim();
      if (!raw || isSensitiveValue(raw)) continue;
      if (s.slot.kind === "identity.email" && raw.includes("@")) {
        const exists = vault.identity.emails.some((e) => e.value.toLowerCase() === raw.toLowerCase());
        if (!exists) {
          void sendMutation({
            type: "recordMutation",
            mutation: { kind: "queueInboxItem", itemKind: "email", label: "Email", value: raw, sourceHost: hostName() },
          });
        }
      } else if (s.slot.kind === "identity.phone") {
        const digits = raw.replace(/\D/gu, "");
        const exists = vault.identity.phones.some((p) => p.value.replace(/\D/gu, "") === digits);
        if (digits.length >= 7 && !exists) {
          void sendMutation({
            type: "recordMutation",
            mutation: { kind: "queueInboxItem", itemKind: "phone", label: "Phone", value: raw, sourceHost: hostName() },
          });
        }
      } else if (s.slot.kind === "link" && /^https?:\/\//iu.test(raw)) {
        const exists = vault.links.some((l) => l.url.toLowerCase() === raw.toLowerCase());
        if (!exists) {
          void sendMutation({
            type: "recordMutation",
            mutation: { kind: "queueInboxItem", itemKind: "link", label: s.slot.types[0] ?? "Link", value: raw, sourceHost: hostName() },
          });
        }
      }
    }
  }

  const onPointerDown = (ev: Event): void => {
    const origin = ev.composedPath()[0] ?? ev.target;
    if (origin instanceof Node && surface.host.contains(origin)) return;
    gate.recordInteraction(ev, origin);
  };

  const onFocusIn = (ev: Event): void => {
    const origin = ev.composedPath()[0] ?? ev.target;
    if (!isFieldElement(origin) || filling) return;
    gate.recordInteraction(ev, origin);
    showUndoFor(origin);
    void handleFieldFocus(origin);
  };

  const onPointerOver = (ev: Event): void => {
    const origin = ev.composedPath()[0] ?? ev.target;
    if (filling || !isTrusted(ev) || !(origin instanceof Element) || surface.host.contains(origin)) return;
    if (lastActuation?.fields.length) showUndoFor(origin);
  };

  const onClick = (ev: Event): void => {
    const origin = ev.composedPath()[0] ?? ev.target;
    if (origin instanceof Node && surface.host.contains(origin)) return;
    gate.recordInteraction(ev, origin);
    if (isFieldElement(origin)) {
      void handleFieldFocus(origin);
      return;
    }
    picker.hide();
    if (origin instanceof HTMLButtonElement || (origin instanceof HTMLElement && origin.closest("button"))) {
      const btn = origin instanceof HTMLButtonElement ? origin : origin.closest("button");
      const text = btn?.textContent?.trim() ?? "";
      if (btn && APPLY_BUTTON_RE.test(text) && !(btn.type === "submit" && btn.form !== null)) {
        recordSubmissionFromRoot(btn.closest("form") ?? doc);
      }
    }
  };

  const onKeyDown = (ev: KeyboardEvent): void => {
    // Page-dispatched keys must never drive the picker into writing vault values.
    if (!isTrusted(ev)) return;
    if (ev.key === "Tab") {
      gate.recordInteraction(ev);
    }
    if (ev.key === "Escape" && (picker.isOpen() || pill.getAnchor())) hideForPage();
    if (picker.isOpen() && (ev.composedPath()[0] ?? ev.target) === picker.getAnchor()) {
      if (ev.key === "Tab") picker.hide();
      else picker.handleKeyDown(ev);
    }
  };

  const onInput = (ev: Event): void => {
    if (isTrusted(ev) && (ev.composedPath()[0] ?? ev.target) === undoChip.getAnchor()) undoChip.hide();
    if (!session || session.dismissed || (ev.composedPath()[0] ?? ev.target) !== session.el || !isTrusted(ev)) return;
    renderPicker(session, true);
  };

  const onFocusOut = (ev: Event): void => {
    const origin = ev.composedPath()[0] ?? ev.target;
    if (origin === picker.getAnchor()) picker.hide();
    if (origin === undoChip.getAnchor()) undoChip.hide();
    if (origin === activeField) scheduleScan(true);
  };

  const onSubmit = (ev: Event): void => {
    const form = ev.target instanceof HTMLFormElement ? ev.target : doc;
    recordSubmissionFromRoot(form);
  };

  const onScroll = (ev: Event): void => {
    // Scrolling inside our own picker list arrives retargeted to the shadow host.
    if (ev.target === surface.host || !isTrusted(ev) || filling || Date.now() < ignoreScrollUntil) return;
    // iOS scrolls the focused field into view as the keyboard opens; keep the picker on the field then.
    if (picker.isOpen() && Date.now() - pickerShownAt < 1000) {
      picker.reposition();
      pill.reposition(picker.getRect());
      undoChip.position();
      return;
    }
    if (picker.isOpen()) picker.hide();
    pill.hide();
    undoChip.position();
    scheduleScan(true);
  };

  // Multi-step forms often reveal the next step with CSS alone, so watch visibility attributes too.
  const observer = new MutationObserver((records) => scheduleScan(records.some((r) => r.type === "attributes")));
  observer.observe(doc.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["style", "class", "hidden", "aria-hidden"],
  });
  doc.addEventListener("transitionend", () => scheduleScan(true), true);
  scheduleScan();

  doc.addEventListener("pointerdown", onPointerDown, true);
  doc.addEventListener("focusin", onFocusIn, true);
  doc.addEventListener("pointerover", onPointerOver, true);
  doc.addEventListener("click", onClick, true);
  doc.addEventListener("keydown", onKeyDown, true);
  doc.addEventListener("input", onInput, true);
  doc.addEventListener("focusout", onFocusOut, true);
  doc.addEventListener("submit", onSubmit, true);
  window.addEventListener("scroll", onScroll, true);
  window.addEventListener("resize", onScroll);
  // The iPhone keyboard resizes and pans only the visual viewport; follow it instead of closing.
  const onViewportChange = (): void => {
    picker.reposition();
    pill.reposition(picker.getRect());
  };
  window.visualViewport?.addEventListener("resize", onViewportChange);
  window.visualViewport?.addEventListener("scroll", onViewportChange);

  const runtime = (globalThis as { chrome?: typeof chrome; browser?: typeof chrome }).browser?.runtime
    ?? globalThis.chrome?.runtime;
  const onRuntimeMessage = (
    msg: { channel?: string; action?: string },
    _sender: unknown,
    sendResponse: (res: unknown) => void,
  ): boolean | void => {
    if (msg?.channel !== "prefill_popup") return;
    if (msg.action === "getPageStatus") {
      void refreshPlan(activeField, true)
        .then(async (plan) => {
          // Every frame answers and the popup keeps the first reply, so an empty subframe waits its turn.
          if (window !== window.top && (plan?.readyCount ?? 0) + (plan?.needYouCount ?? 0) === 0) {
            await new Promise((resolve) => setTimeout(resolve, 400));
          }
          sendResponse({
            host: hostName(),
            readyCount: plan?.readyCount ?? 0,
            needYouCount: plan?.needYouCount ?? 0,
            filledCount: lastActuation?.filledCount ?? 0,
            muted: cachedVault ? isMuted(cachedVault) : false,
            vaultCount: cachedVault
              ? cachedVault.identity.emails.length +
                cachedVault.identity.phones.length +
                cachedVault.links.length +
                cachedVault.facts.length +
                cachedVault.resumes.length
              : 0,
          });
        })
        .catch(() => sendResponse({ ok: false }));
      return true;
    }
    if (msg.action === "triggerFill") {
      void refreshPlan(activeField)
        .then(async (plan) => {
          if (!plan) return sendResponse({ ok: false });
          await commitPlan();
          sendResponse({ ok: true, filledCount: lastActuation?.filledCount ?? 0 });
        })
        .catch(() => sendResponse({ ok: false }));
      return true;
    }
    if (msg.action === "openReview") {
      void refreshPlan(activeField)
        .then((plan) => {
          if (!plan) return sendResponse({ ok: false });
          openStageDrawer(plan);
          sendResponse({ ok: true });
        })
        .catch(() => sendResponse({ ok: false }));
      return true;
    }
    if (msg.action === "toggleMute") {
      void getVault(true)
        .then(async (vault) => {
          if (!vault) return sendResponse({ ok: false });
          await sendMutation({
            type: "recordMutation",
            mutation: { kind: "setHostMuted", host: hostName(), muted: !isMuted(vault) },
          });
          sendResponse({ ok: true, muted: cachedVault ? isMuted(cachedVault) : false });
        })
        .catch(() => sendResponse({ ok: false }));
      return true;
    }
  };

  if (runtime?.onMessage) {
    runtime.onMessage.addListener(onRuntimeMessage as Parameters<typeof runtime.onMessage.addListener>[0]);
  }

  return () => {
    doc.removeEventListener("pointerdown", onPointerDown, true);
    doc.removeEventListener("focusin", onFocusIn, true);
    doc.removeEventListener("pointerover", onPointerOver, true);
    doc.removeEventListener("click", onClick, true);
    clearTimeout(scanTimer);
    clearTimeout(doneTimer);
    observer.disconnect();
    doc.removeEventListener("keydown", onKeyDown, true);
    doc.removeEventListener("input", onInput, true);
    doc.removeEventListener("focusout", onFocusOut, true);
    window.removeEventListener("resize", onScroll);
    window.visualViewport?.removeEventListener("resize", onViewportChange);
    window.visualViewport?.removeEventListener("scroll", onViewportChange);
    doc.removeEventListener("submit", onSubmit, true);
    window.removeEventListener("scroll", onScroll, true);
    if (runtime?.onMessage) {
      runtime.onMessage.removeListener(onRuntimeMessage as Parameters<typeof runtime.onMessage.removeListener>[0]);
    }
    surface.destroy();
  };
}

if (typeof document !== "undefined" && !(globalThis as { __PREFILL_NO_AUTOBOOT__?: boolean }).__PREFILL_NO_AUTOBOOT__) {
  mountPrefillContent(document);
}

// Facts match when every label word is on the page, so cut long questions at a word boundary.
export function factLabel(question: string): string {
  const q = question.trim();
  if (q.length <= 60) return q;
  const cut = q.lastIndexOf(" ", 60);
  return cut > 0 ? q.slice(0, cut) : q.slice(0, 60);
}
