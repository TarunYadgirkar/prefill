import {
  actuatePlan,
  actuateSingleField,
  applicationKey,
  attachFileToInput,
  captureSubmission,
  choicesForNode,
  collectFieldElements,
  compileFillPlan,
  currentElement,
  extractFormGraph,
  factLabel,
  isAccountOrCheckout,
  isAllowedFrameUrl,
  isApplicantSystem,
  isFieldElement,
  isRendered,
  isSearchBox,
  isSearchForm,
  isSensitiveValue,
  jobLines,
  pickScope,
  shadowRoots,
  type ActuationResult,
  type BridgeRequest,
  type CandidateChoice,
  type FieldElement,
  type FilledField,
  type FillPlan,
  type FormGraph,
  type FormNode,
  type PlannedSlot,
  type ResumeBlob,
  type SubmittedApplicationPayload,
  type VaultDocument,
} from "@prefill/engine";
import {
  base64ToBytes,
  bytesToBase64,
  createPageTransport,
  syncApplicationIds,
  withTimeLimit,
  type ApplicationId,
  type ApplicationIds,
  type BridgeTransport,
} from "./bridge/transport";
import { isFrameVisible } from "./frameVisible";
import { GestureGate } from "./gesture";
import { ClickGuard, hostOf } from "./ui/clickGuard";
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
const SCAN_LATEST_MS = 1000;
// Some sites change their address first and show the next job a moment later.
const NEXT_JOB_SHOWS_MS = 60_000;
// Others load the next job first.
const MOVE_AFTER_CLICK_MS = 10_000;
const DONE_VISIBLE_MS = 5000;
const NOTE_VISIBLE_MS = 15_000;
const NO_RESUME_NOTE = "Resume not attached";
const CHECK_RESUME_NOTE = "Check that your resume uploaded";
// Many sites upload a file as soon as it is chosen, and nothing can call it back.
const SENT_FILE_NOTE = "The site may already have your resume";
// Base64 of one part stays well under Chrome's 1 MB limit for a native reply.
const RESUME_PART_BYTES = 480_000;
// A site may check a form or run a captcha between the click and its submit event.
const SUBMIT_AFTER_CLICK_MS = 10_000;
const SAME_LOAD_MS = 1000;
const ANSWER_WITHIN_S = 10;
const TEXTUAL_FIELDS =
  "input:not([type=hidden]):not([type=search]):not([type=password]):not([type=submit]):not([type=button]):not([type=checkbox]):not([type=radio]):not([type=file]),textarea,select";
const CHOICE_OPTION = "[type=radio],[type=checkbox],[role=radio],[role=checkbox]";

interface PagePlan extends FillPlan {
  scope: ParentNode;
}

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

const STEP_BUTTON_RE = /^(?:next|continue|proceed|save (?:and|&) continue)\b/iu;
const APPLY_BUTTON_RE = /^(?:submit|apply|send|finish|complete)\b/iu;

function buttonText(button: Element | null | undefined): string {
  return (button?.localName === "input" ? (button as HTMLInputElement).value : button?.textContent ?? "").trim();
}

function hasFormButton(root: ParentNode): boolean {
  return [...root.querySelectorAll("button, input[type=submit], input[type=button], [role=button]")]
    .some((b) => (STEP_BUTTON_RE.test(buttonText(b)) || APPLY_BUTTON_RE.test(buttonText(b))) && isRendered(b)) ||
    shadowRoots(root).some(hasFormButton);
}

function mergeSteps(earlier: SubmittedApplicationPayload, later: SubmittedApplicationPayload): SubmittedApplicationPayload {
  const asked = new Set(later.answers.map((a) => a.question));
  return {
    ...later,
    emailUsed: later.emailUsed ?? earlier.emailUsed,
    resumeFileName: later.resumeFileName ?? earlier.resumeFileName,
    answers: [...earlier.answers.filter((a) => !asked.has(a.question)), ...later.answers],
  };
}

// Whether el is inside scope, looking out through shadow roots.
function isWithin(el: Node, scope: Node): boolean {
  for (let cur: Node | null = el; cur; cur = cur.parentNode ?? hostOf(cur)) {
    if (cur === scope) return true;
  }
  return false;
}

// What can tell one job's address from another's: the path, and each value after it ("?id=1").
function addressParts(href: string): Map<string, string> {
  const { pathname, hash, searchParams } = new URL(href);
  const values = [...searchParams.keys()].map((name): [string, string] => [name, searchParams.getAll(name).join()]);
  return new Map([...values, ["", pathname + hash]]);
}

export function mountPrefillContent(doc: Document, opts: ContentControllerOptions = {}): () => void {
  if (!isAllowedFrameUrl(doc.location?.href ?? window.location.href, window.top === window)) {
    return () => undefined;
  }

  const transport = withTimeLimit(opts.transport ?? createPageTransport());
  const isTrusted = opts.isTrusted ?? ((ev: Event) => ev.isTrusted);
  const gate = new GestureGate(isTrusted);
  const surface: ClosedShadowSurface = createClosedSurface(doc);
  const clickGuard = new ClickGuard(surface.host, surface.root, () => leaveIfCutOff() ? [] :
    [picker.getRect(), pill.getRect(), drawer.getRect()].filter((rect) => rect !== null));
  const isMeantClick = (ev: Event): boolean => {
    const field = picker.getAnchor();
    return isTrusted(ev) && clickGuard.allowsClick(ev.currentTarget) && (!field || (field as HTMLInputElement).type === "file" || isRendered(field));
  };
  const picker: FieldPicker = new FieldPicker(isMeantClick);
  const pill: SplitPill = new SplitPill(isMeantClick);
  const drawer = new StageDrawer();
  const undoChip = new FieldUndoChip(isTrusted);
  // Fields the user undid stay out of later Fill runs on this page; they can still pick a value themselves.
  let reverted = new WeakSet<Element>();

  let cachedVault: VaultDocument | null = null;
  let intelligenceAvailable = false;
  const askedQuestionKeys = new Set<string>();
  let cacheTime = 0;
  let lastGraph: FormGraph | null = null;
  let lastPlan: PagePlan | null = null;
  // What the popup counted.
  let popupPlan: PagePlan | null = null;
  let lastActuation: ActuationResult | null = null;
  // Values the person picked from the suggestions, and the fill whose value each one replaced: undoing that fill takes it back too.
  let picks: Array<FilledField & { over: ActuationResult | null }> = [];
  let activeField: FieldElement | null = null;
  let doneUntil = 0;
  let doneTimer: ReturnType<typeof setTimeout> | undefined;
  let chipTimer: ReturnType<typeof setTimeout> | undefined;
  let session: PickerSession | null = null;
  let pillAnchor: Element | null = null;
  let scanTimer: ReturnType<typeof setTimeout> | undefined;
  let scanWantedAt = 0;
  let scannedFields: Element[] = [];
  let dismissedHref = "";
  let filling = false;
  let ignoreScrollUntil = 0;
  let pickerShownAt = 0;
  let committing = false;
  // Something the user has to finish by hand, shown on the pill after a fill or an undo.
  let doneNote: string | undefined;
  let lastClickAt = 0;
  // Forms whose own submit button was clicked; a captcha can hold back the submit event for minutes.
  const submitClicked = new WeakSet<Node>();
  const filledFields: Element[] = [];
  let filledKey = "";
  let applicationIds: ApplicationIds = {};
  let renewing: Promise<void> | undefined;
  // Answers from Next/Continue steps wait here until the application is really submitted.
  let heldSteps: { application: SubmittedApplicationPayload; key: string; at: number } | null = null;
  // Lets the popup address one frame of the page.
  const frameToken = crypto.randomUUID();

  const pageHref = (): string => doc.location?.href ?? window.location.href;
  // Without an in-page link like #benefits, which stays on the same job; #/jobs/b does not.
  const addressOf = (href: string): string => href.replace(/#(?![!/]).*$/u, "");
  const pageAddress = (): string => addressOf(pageHref());
  let plannedAddress = pageAddress();
  let plannedJob = { parts: addressParts(plannedAddress), lines: [] as string[], boxes: [] as Element[] };
  // When the address last changed, and when the page still showed the planned job after that.
  let movedAt = 0;
  let sameAt = 0;
  // When somebody last followed a link or went Back. A site changes its own address without that.
  let followedAt = 0;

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
    // Nothing is saved without the vault, so pages that never need it don't wake the background script.
    renewing ??= renewApplicationIds();
    if (!force && cachedVault && Date.now() - cacheTime < 5000) return cachedVault;
    const reply = await transport({ type: "getSnapshot", host: hostName() });
    // So long after the click, nobody expects a fill any more.
    if (reply.type === "error" && reply.code === "no_answer") return null;
    if (reply.type !== "snapshot") return cachedVault;
    cachedVault = reply.vault;
    intelligenceAvailable = reply.intelligenceAvailable;
    cacheTime = Date.now();
    return cachedVault;
  }

  function resolveUnmappedInBackground(plan: FillPlan, vault: VaultDocument): void {
    if (!intelligenceAvailable || isMuted(vault)) return;
    if (plan.readyCount === 0 && filledFields.length === 0) return;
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
    let bytes = new Uint8Array();
    for (;;) {
      const reply = await transport({ type: "getResumeData", resumeId, offset: bytes.length, length: RESUME_PART_BYTES });
      if (reply.type !== "resumeData") return undefined;
      const part = base64ToBytes(reply.base64);
      const joined = new Uint8Array(bytes.length + part.length);
      joined.set(bytes);
      joined.set(part, bytes.length);
      bytes = joined;
      if (reply.total === undefined || bytes.length >= reply.total) {
        return { fileName: reply.fileName, mimeType: reply.mimeType, bytes };
      }
      if (part.length === 0) return undefined;
    }
  }

  async function sendMutation(request: Extract<BridgeRequest, { type: "recordMutation" }>): Promise<boolean> {
    const reply = await transport(request);
    if (reply.type !== "mutationOk") return false;
    cachedVault = reply.vault;
    cacheTime = Date.now();
    return true;
  }

  function currentScope(anchor?: Element | null): ParentNode {
    if (anchor instanceof HTMLElement && anchor.isConnected) return anchor.closest("form") ?? doc;
    return doc;
  }

  function rememberJob(plan: FillPlan): void {
    const boxes = plan.slots.filter((s) => !isSearchBox(s.node)).map((s) => s.node.element);
    plannedJob = { parts: addressParts(plannedAddress), lines: jobLines(doc, boxes), boxes };
    movedAt = 0;
  }

  // A site can drop a tracking part from its address or add a draft's number. The next job has another path or value,
  // other headings or boxes of its own. Often only some of that shows, even with the list of jobs in between.
  function isPlannedJob(): boolean {
    const parts = addressParts(plannedAddress);
    const isOther = [...parts].some(([name, value]) => (plannedJob.parts.get(name) ?? value) !== value);
    plannedJob.parts = new Map([...plannedJob.parts, ...parts]);
    // A site can take the resume box away after an upload.
    if (isOther || plannedJob.boxes.some((el) => !el.isConnected && !isFileBox(el))) return false;
    if (sameAt - movedAt > NEXT_JOB_SHOWS_MS) return true;
    // In order, because a list beside the job names the other jobs too.
    let found = 0;
    for (const line of jobLines(doc, plannedJob.boxes)) if (line === plannedJob.lines[found]) found += 1;
    if (found === 0 || found < plannedJob.lines.length) return false;
    sameAt = Date.now();
    return true;
  }

  // A single-page site moves on to another job without loading a page. Nothing planned for the last one may reach it.
  function leftOldPage(): boolean {
    let isChosen = false;
    if (plannedAddress !== pageAddress()) {
      plannedAddress = pageAddress();
      movedAt = Date.now();
      isChosen = movedAt - followedAt < MOVE_AFTER_CLICK_MS;
      followedAt = 0;
    }
    const looksSame = movedAt === 0 || isPlannedJob();
    if (looksSame && !isChosen) return false;
    if (!looksSame) movedAt = 0;
    scannedFields = [];
    lastGraph = null;
    lastPlan = null;
    session = null;
    drawer.close();
    picker.hide();
    // Saving a draft can change the address too; Undo stays while something Prefill filled is still there.
    if (lastActuation?.fields.some((f) => f.element.isConnected && f.isStillFilled())) return true;
    lastActuation = null;
    picks = [];
    doneNote = undefined;
    doneUntil = 0;
    reverted = new WeakSet();
    pill.hide();
    undoChip.hide();
    return true;
  }

  async function refreshPlan(anchor?: Element | null, forceVault = false): Promise<PagePlan | null> {
    const vault = await getVault(forceVault);
    if (!vault) return null;
    leftOldPage();
    const scope = currentScope(anchor);
    const graph = extractFormGraph(scope);
    const plan = { ...withoutReverted(compileFillPlan(graph, vault, hostName(), pickScope(pageHref()))), scope };
    lastGraph = graph;
    lastPlan = plan;
    if (!drawer.isOpen() && Date.now() - movedAt > NEXT_JOB_SHOWS_MS) rememberJob(plan);
    resolveUnmappedInBackground(plan, vault);
    return plan;
  }

  const isFileBox = (el: Element): el is HTMLInputElement => (el as HTMLInputElement).type === "file";

  // Many pages upload the file and empty the box, which must not get the same file twice.
  const hasHadFile = (el: Element): boolean => isFileBox(el) && [...picks, ...(lastActuation?.fields ?? [])].some((f) => f.element === el);

  function withoutReverted(plan: FillPlan): FillPlan {
    const slots = plan.slots.map((s) => {
      if (s.action !== "fill" && s.action !== "decline") return s;
      if (reverted.has(s.node.element)) return { ...s, action: "need_you" as const, chosen: undefined, reason: "You undid this one" };
      return hasHadFile(s.node.element) ? { ...s, action: "leave" as const } : s;
    });
    return {
      ...plan,
      slots,
      readyCount: slots.filter((s) => s.action === "fill" || s.action === "decline").length,
      declineCount: slots.filter((s) => s.action === "decline").length,
      needYouCount: slots.filter((s) => s.action === "need_you").length,
    };
  }

  function filledFieldAt(el: Element): FilledField | undefined {
    return [...picks, ...(lastActuation?.fields ?? [])].find((f) => (f.element === el || f.element.contains(el)) && f.isStillFilled());
  }

  function showUndoFor(el: Element): void {
    const field = filledFieldAt(el);
    // A choice stands for its first option, and the chip would take the click that is meant for that option.
    if (!field || !isUsable(field.element) || field.element.matches(CHOICE_OPTION)) {
      if (undoChip.getAnchor() !== deepActiveElement()) undoChip.hide();
      return;
    }
    surface.ensureMounted();
    undoChip.show(surface.root, field.element, () => void undoField(field));
  }

  // Undoing a dropdown opens its menu; until every field is done, Fill must not run and our UI must not follow the focus.
  async function whileUndoing<T>(undo: () => Promise<T>): Promise<T | undefined> {
    if (committing) return undefined;
    committing = true;
    filling = true;
    picker.hide();
    try {
      return await undo();
    } finally {
      committing = false;
      filling = false;
    }
  }

  async function undoField(field: FilledField): Promise<void> {
    const hadFile = isFileBox(field.element);
    const left = await whileUndoing(async () => {
      reverted.add(field.element);
      await field.undo();
      picks = picks.filter((p) => p !== field);
      return field.isStillFilled() ? [field] : [];
    });
    if (!left) return;
    const note = undoNote(left, hadFile);
    if (note) showNote(note);
    const anchor = planAnchor();
    const plan = await refreshPlan(anchor);
    if (!plan) return;
    if (anchor?.isConnected && (pill.getAnchor() || note)) renderPill(anchor, plan);
    if (drawer.isOpen()) drawer.update(drawerOptions(plan, (lastActuation?.filledCount ?? 0) > 0));
  }

  function undoNote(left: readonly FilledField[], hadFile: boolean): string {
    const what = left.length === 1 ? factLabel(left[0]!.label).slice(0, 40) || "1 field" : `${String(left.length)} fields`;
    return [left.length > 0 && `Couldn't clear ${what}`, hadFile && SENT_FILE_NOTE].filter(Boolean).join(" · ");
  }

  function showNote(note: string | undefined): void {
    doneNote = note;
    // The pill is a receipt, not a fixture: show it briefly, then get out of the way.
    clearTimeout(doneTimer);
    const visibleFor = note ? NOTE_VISIBLE_MS : DONE_VISIBLE_MS;
    doneUntil = Date.now() + visibleFor;
    doneTimer = setTimeout(() => {
      if (drawer.isOpen()) return;
      pill.hide();
      scheduleScan(true);
    }, visibleFor);
  }

  async function tell(note?: string): Promise<void> {
    showNote(note);
    const anchor = planAnchor();
    const plan = await refreshPlan(anchor);
    if (plan && anchor?.isConnected) renderPill(anchor, plan);
  }

  function mutingHosts(vault: VaultDocument): string[] {
    const h = hostName().toLowerCase();
    return vault.policies.mutedHosts.filter((m) => h === m || h.endsWith(`.${m}`));
  }

  function isMuted(vault: VaultDocument): boolean {
    return mutingHosts(vault).length > 0;
  }

  async function pickSingleChoice(node: FormNode, choice: CandidateChoice): Promise<void> {
    if (!gate.canWriteTo(node.element) || !(await isFrameVisible())) return;
    const blob = node.control === "file" && choice.resumeId ? await loadResume(choice.resumeId) : undefined;
    if (node.control === "file" && !blob) return tell(NO_RESUME_NOTE);
    const earlier = filledFieldAt(node.element);
    const earlierPick = picks.find((p) => p === earlier);
    const placed = blob ? attachFileToInput(node.element as HTMLInputElement, blob) : actuateSingleField(node.element, choice.value);
    if (placed) {
      picks = picks.filter((p) => p !== earlierPick);
      picks.push({
        nodeId: node.id,
        label: node.label,
        element: node.element,
        over: earlierPick ? earlierPick.over : earlier ? lastActuation : null,
        isStillFilled: placed.took,
        undo: async () => {
          await placed.undo();
          await earlier?.undo();
        },
      });
    }
    rememberFilled(node.element);
    if (blob && doneNote) await tell();
    if (choice.itemId && cachedVault && !isMuted(cachedVault)) {
      void sendMutation({
        type: "recordMutation",
        mutation: {
          kind: "pinSiteItem",
          host: pickScope(pageHref()),
          slotCategory: choice.slotCategory,
          itemId: choice.itemId,
        },
      });
    }
  }

  function planAnchor(): Element | null {
    return [pillAnchor, activeField].find((el) => el && isUsable(el)) ?? activeField ?? pillAnchor;
  }

  // An error message in the label ("Why us? This field is required") does not change the question.
  const asksTheSame = (before: PlannedSlot, now: PlannedSlot): boolean =>
    now.slotKey === before.slotKey ||
    (now.slot.kind === "fact" && before.slot.kind === "fact" && before.node.label !== "" && now.node.label.startsWith(before.node.label));

  // The page can add boxes between the offer and the click, or make one ask something else ("…in the United States?"
  // after another country is chosen). Only the boxes on offer that still ask the same are filled: as Review showed
  // them, or for Fill with the answers the app holds now.
  function stillOffered(shown: PagePlan, vault: VaultDocument, isReviewed: boolean): FillPlan {
    const scope = shown.scope.isConnected ? shown.scope : doc;
    const plan = withoutReverted(compileFillPlan(extractFormGraph(scope), vault, hostName(), pickScope(pageHref())));
    const asked = new Map(plan.slots.map((s) => [s.node.element, s]));
    const slots = shown.slots.flatMap((s) => {
      const now = asked.get(currentElement(s.node.element));
      if (!now || !asksTheSame(s, now)) return [];
      if (isReviewed) return [s];
      return isReadySlot(s) && isReadySlot(now) ? [now] : [];
    });
    return { ...plan, slots };
  }

  async function commitPlan(shown: PagePlan, payload?: StageCommitPayload): Promise<void> {
    if (committing) return;
    committing = true;
    try {
      await commitPlanOnce(shown, payload);
    } finally {
      committing = false;
    }
  }

  async function commitPlanOnce(shown: PagePlan, payload?: StageCommitPayload): Promise<void> {
    if (!(await isFrameVisible())) return;
    const vault = await getVault();
    // Fill works its answers out again for the page as it is now; those given in Review belong to the job it showed.
    if (leftOldPage() && payload) return scheduleScan(true);
    if (!vault) return;
    const plan = stillOffered(shown, vault, payload !== undefined);

    // Actuators focus fields as they go; those focus events must not move the pill or open pickers.
    filling = true;
    picker.hide();
    if (session) session.dismissed = true;
    // Clicking a choice or focusing a combobox scrolls some pages (Google Forms); keep the user's view.
    const view = { left: window.scrollX, top: window.scrollY };
    try {
      lastActuation = await actuatePlan(plan, {
        vault,
        overrides: payload?.overrides,
        resumeOverrides: payload?.resumeOverrides,
        loadResume,
      });
      rememberFilled(...lastActuation.fields.map((f) => f.element));
    } finally {
      filling = false;
      if (window.scrollX !== view.left || window.scrollY !== view.top) window.scrollTo({ ...view, behavior: "instant" });
      // The scroll events from filling and from putting the view back must not hide the "Filled · Undo" receipt.
      ignoreScrollUntil = Date.now() + 300;
    }

    let allSaved = true;
    if (payload && !isMuted(vault)) {
      for (const ans of payload.saveToVault) {
        if (!ans.saveToVault || !ans.value.trim() || isSensitiveValue(ans.value)) continue;
        const isSaved = await sendMutation({
          type: "recordMutation",
          mutation: {
            kind: "upsertFact",
            label: factLabel(ans.question),
            value: ans.value.trim(),
            source: "application",
          },
        });
        allSaved &&= isSaved;
      }
    }

    const missed = new Set(lastActuation.missedNodeIds);
    const resumeMissed = plan.slots.some((s) => s.node.control === "file" && missed.has(s.node.id));
    const isTaken = lastActuation.fields.some((f) => isFileBox(f.element) && f.element.files?.length === 0);
    showNote([resumeMissed && NO_RESUME_NOTE, isTaken && CHECK_RESUME_NOTE, !allSaved && "Answers not saved"].filter(Boolean).join(" · ") || undefined);

    const anchor = planAnchor();
    const updatedPlan = await refreshPlan(anchor);
    if (updatedPlan) {
      if (anchor?.isConnected) renderPill(anchor, updatedPlan);
      if (drawer.isOpen()) {
        drawer.update(drawerOptions(updatedPlan, (lastActuation?.filledCount ?? 0) > 0));
      }
    }
  }

  async function undoPlan(): Promise<void> {
    undoChip.hide();
    const replaced = picks.filter((p) => lastActuation && p.over === lastActuation);
    const hadFile = [...replaced, ...(lastActuation?.fields ?? [])].some((f) => isFileBox(f.element));
    const left = await whileUndoing(async () => {
      for (const pick of replaced) await pick.undo();
      return [...replaced.filter((p) => p.isStillFilled()), ...((await lastActuation?.undo()) ?? [])];
    });
    if (!left) return;
    picks = picks.filter((p) => !replaced.includes(p));
    lastActuation = null;
    const note = undoNote(left, hadFile);
    if (note) {
      showNote(note);
    } else {
      doneNote = undefined;
      doneUntil = 0;
      clearTimeout(doneTimer);
    }
    const anchor = planAnchor();
    const plan = await refreshPlan(anchor);
    if (!plan) return;
    if (anchor?.isConnected) renderPill(anchor, plan);
    if (drawer.isOpen()) drawer.update(drawerOptions(plan, false));
  }

  function drawerOptions(plan: PagePlan, isCommitted: boolean): StageDrawerOptions {
    return {
      root: surface.root,
      plan,
      isCommitted,
      committedCount: lastActuation?.filledCount,
      onCommit: (p) => {
        if (clickGuard.allowsClick(surface.root.querySelector(".pf-commit-btn"))) void commitPlan(plan, p);
      },
      onUndo: () => void undoPlan(),
      onClose: () => undefined,
      onResumePick: (resumeId) => void useResume(resumeId),
      onAddResume: (file) => void addResume(file),
    };
  }

  // Pinning the resume for this site is what makes its graduation date fill the form.
  async function useResume(resumeId: string): Promise<void> {
    await sendMutation({
      type: "recordMutation",
      mutation: { kind: "pinSiteItem", host: pickScope(pageHref()), slotCategory: "resume", itemId: resumeId },
    });
    const plan = await refreshPlan(planAnchor());
    if (plan && drawer.isOpen()) drawer.update(drawerOptions(plan, (lastActuation?.filledCount ?? 0) > 0));
  }

  async function addResume(file: File): Promise<void> {
    if (file.size > 5 * 1024 * 1024) return tell("Resume must be a PDF under 5 MB");
    const before = new Set(cachedVault?.resumes.map((r) => r.id));
    const isAdded = await sendMutation({
      type: "recordMutation",
      mutation: { kind: "addResume", fileName: file.name, base64: bytesToBase64(new Uint8Array(await file.arrayBuffer())) },
    });
    if (!isAdded) return tell("Resume not added");
    const added = cachedVault?.resumes.find((r) => !before.has(r.id));
    if (added) await useResume(added.id);
  }

  function openStageDrawer(plan: PagePlan): void {
    picker.hide();
    pill.hide();
    // What is typed in Review belongs to the job it was opened on.
    rememberJob(plan);
    drawer.open(drawerOptions(plan, (lastActuation?.filledCount ?? 0) > 0));
    clickGuard.watch();
  }

  const isReadySlot = (s: FillPlan["slots"][number]): boolean =>
    (s.action === "fill" || s.action === "decline") && s.node.isEmpty;

  function renderPill(requested: Element, plan: PagePlan): void {
    // Pages focus hidden or off-screen inputs; never hang the pill off one of those.
    const anchor = [requested, pillAnchor, activeField].find((el) => el && isUsable(el));
    const filled = lastActuation?.filledCount ?? 0;
    const ready = plan.slots.filter(isReadySlot);
    const note = Date.now() < doneUntil ? doneNote : undefined;
    // After an Undo the next Fill does not have to wait for this note to go.
    const done = filled > 0 ? Date.now() < doneUntil : note !== undefined && (note !== SENT_FILE_NOTE || ready.length === 0);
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
      note,
      onFill: () => {
        gate.unlockForElement(anchor);
        void commitPlan(plan);
      },
      onReview: () => {
        gate.unlockForElement(anchor);
        void refreshPlan(anchor).then((fresh) => fresh && openStageDrawer(fresh));
      },
      onUndo: filled > 0 ? () => void undoPlan() : undefined,
      onHide: () => hideForPage(),
    });
    clickGuard.watch();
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
    clickGuard.watch();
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
      const choices = choicesForNode(node, lastGraph, vault, hostName(), pickScope(pageHref()));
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
    // A page that never stops moving must not put the scan off forever.
    scanWantedAt ||= Date.now();
    const latest = Math.max(0, scanWantedAt + SCAN_LATEST_MS - Date.now());
    scanTimer = setTimeout(() => {
      scanWantedAt = 0;
      void scanPage();
    }, Math.min(SCAN_DELAY_MS, latest));
  }

  // Offers the Fill pill on a page nobody has clicked into yet, and clears UI whose field is gone.
  async function scanPage(): Promise<void> {
    surface.ensureMounted();
    leftOldPage();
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
    const ready = compileFillPlan(extractFormGraph(doc), vault, hostName(), pickScope(pageHref())).slots
      .filter((s) => isReadySlot(s) && isUsable(s.node.element) && hasRoom(s.node.element));
    // Groups of choices come first in the plan, and beside one the pill can lie on an answer.
    // File inputs are often 1px or restyled after upload, so they make a poor anchor.
    const first = ready.find((s) => s.node.element.matches(TEXTUAL_FIELDS)) ?? ready.find((s) => s.node.control !== "file") ?? ready[0];
    if (!first) return;
    const plan = await refreshPlan(first.node.element);
    if (!plan || !plan.slots.some(isReadySlot)) return;
    if (drawer.isOpen() || picker.isOpen() || pill.getAnchor() || focusOwnsUi()) return;
    renderPill(first.node.element, plan);
  }

  // Many sites use one address and title for every job. A new page keeps an id only when the same
  // application led to it, and after a submit only when the page came straight back.
  async function renewApplicationIds(): Promise<void> {
    const from = doc.referrer.startsWith(`${window.location.origin}/`) ? applicationKey(doc.referrer) : "";
    const entries = Object.entries(await syncApplicationIds());
    if (entries.length === 0) return;
    const renewed = Object.fromEntries(entries.flatMap(([key, known]): Array<[string, ApplicationId]> => {
      if (known.submittedAt !== undefined) {
        return key === from && Date.now() - known.submittedAt < SUBMIT_AFTER_CLICK_MS ? [[key, known]] : [];
      }
      return [[key, key === from ? known : { ...known, id: crypto.randomUUID() }]];
    }));
    // A submit can come before the answer does.
    applicationIds = { ...renewed, ...applicationIds };
    void syncApplicationIds(applicationIds, true);
  }

  function applicationIdFor(key: string, title: string, submitted: boolean): string {
    const known = applicationIds[key];
    // The same address with a new title after a submit is the next job, not another try.
    const isSame = known !== undefined && !(known.submittedAt !== undefined && known.title !== title);
    const id = isSame ? known.id : crypto.randomUUID();
    applicationIds[key] = { id, title, submittedAt: submitted ? Date.now() : undefined };
    void syncApplicationIds({ [key]: applicationIds[key] });
    return id;
  }

  function rememberFilled(...fields: Element[]): void {
    if (fields.length === 0) return;
    filledFields.push(...fields);
    filledKey = applicationKey(pageHref());
  }

  // Prefill filled something in this form, or in one the page has since re-rendered.
  function filledByPrefill(scope: ParentNode, key: string): boolean {
    return filledFields.some((el) => isWithin(el, scope)) || (filledKey === key && !filledFields.some((el) => el.isConnected));
  }

  // Step names applicationKey does not know (other languages) still belong together within one page load.
  function continuesHeldSteps(title: string, key: string): boolean {
    if (!heldSteps) return false;
    const numbers = (text: string): string => text.replace(/\D+/gu, " ");
    return heldSteps.key === key ||
      (heldSteps.application.title === title && numbers(heldSteps.key) === numbers(key));
  }

  function sendApplication(application: SubmittedApplicationPayload): void {
    void sendMutation({
      type: "recordMutation",
      mutation: { kind: "recordSubmission", application },
    });
  }

  function recordSubmissionFromRoot(scope: ParentNode, isStep: boolean): void {
    if (!cachedVault || isMuted(cachedVault)) return;
    const href = pageHref();
    const title = doc.title || hostName();
    if (isAccountOrCheckout(scope, href, title)) return;
    // The last plan may belong to another form on the page.
    const plan = lastPlan && lastGraph?.root === scope
      ? lastPlan
      : compileFillPlan(extractFormGraph(scope), cachedVault, hostName());
    const key = applicationKey(href);
    const known = applicationIds[key];
    const underWay = known !== undefined && known.submittedAt === undefined;
    const earlier = heldSteps && continuesHeldSteps(title, key) ? heldSteps.application : null;
    if (!underWay && !earlier && !filledByPrefill(scope, key) && !isApplicantSystem(hostName(), plan.platform)) return;
    const captured = captureSubmission(scope, plan, href, title, "");
    // The last page is often a review with nothing left to answer.
    if (!captured && (isStep || !earlier || isSearchForm(scope, plan))) return;
    const id = applicationIdFor(key, title, !isStep);
    const application = captured
      ? { ...(earlier ? mergeSteps(earlier, captured) : captured), id }
      : { ...earlier!, id, submittedAt: new Date().toISOString() };
    if (isStep) {
      heldSteps = { application, key, at: Date.now() };
    } else {
      heldSteps = null;
      lastClickAt = 0;
      // A form still on the page is known by its fields; any other form here is not this application.
      filledKey = "";
      sendApplication(application);
    }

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
    // A tap moves the focus before its click, which a chip drawn under the finger would take.
    clearTimeout(chipTimer);
    chipTimer = setTimeout(() => showUndoFor(deepActiveElement() ?? origin));
    // A page can focus a field by itself; only a person's own click or key opens the picker.
    // iPhone's keyboard arrows move focus without counting as one, so on touch screens an earlier tap is enough.
    const activation = navigator.userActivation as UserActivation | undefined;
    if (activation && !(window.matchMedia?.("(pointer: coarse)")?.matches ? activation.hasBeenActive : activation.isActive)) {
      void getVault();
      return;
    }
    void handleFieldFocus(origin);
  };

  const onPointerOver = (ev: Event): void => {
    const origin = ev.composedPath()[0] ?? ev.target;
    // A finger is over a field only while it taps or scrolls.
    if ((ev as PointerEvent).pointerType === "touch") return;
    if (filling || !isTrusted(ev) || !(origin instanceof Element) || surface.host.contains(origin)) return;
    if (picks.length || lastActuation?.fields.length) showUndoFor(origin);
  };

  const onClick = (ev: Event): void => {
    const origin = ev.composedPath()[0] ?? ev.target;
    if (origin instanceof Node && surface.host.contains(origin)) return;
    // CSS alone can show the next step after a click (:checked, :target), and nothing in the page changes.
    scheduleScan();
    gate.recordInteraction(ev, origin);
    if (isTrusted(ev)) {
      lastClickAt = Date.now();
      const isLeaving = (n: EventTarget): boolean => n instanceof HTMLAnchorElement && /^http/iu.test(n.href) && addressOf(n.href) !== pageAddress();
      if (ev.composedPath().some(isLeaving)) followedAt = lastClickAt;
      const button = origin instanceof Element ? origin.closest<HTMLButtonElement | HTMLInputElement>("button, input") : null;
      if (button?.form && /^(?:submit|image)$/u.test(button.type)) submitClicked.add(button.form);
    }
    if (isFieldElement(origin)) {
      if (isTrusted(ev)) void handleFieldFocus(origin);
      return;
    }
    picker.hide();
    if (origin instanceof HTMLButtonElement || (origin instanceof HTMLElement && origin.closest("button"))) {
      const btn = origin instanceof HTMLButtonElement ? origin : origin.closest("button");
      const text = btn?.textContent?.trim() ?? "";
      const isStep = STEP_BUTTON_RE.test(text);
      if (btn && isTrusted(ev) && (isStep || APPLY_BUTTON_RE.test(text)) && !(btn.type === "submit" && btn.form !== null)) {
        recordSubmissionFromRoot(btn.closest("form") ?? doc, isStep);
      }
    }
  };

  const onKeyDown = (ev: KeyboardEvent): void => {
    // Page-dispatched keys must never drive the picker into writing vault values.
    if (!isTrusted(ev)) return;
    if (ev.key === "Tab") {
      gate.recordInteraction(ev);
    }
    if (ev.key === "Enter" || ev.key === " ") lastClickAt = Date.now();
    if (ev.key === "Escape" && (picker.isOpen() || pill.getAnchor())) hideForPage();
    if (picker.isOpen() && (ev.composedPath()[0] ?? ev.target) === picker.getAnchor()) {
      if (ev.key === "Tab") picker.hide();
      else if (ev.key !== "Enter" || isMeantClick(ev)) picker.handleKeyDown(ev);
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
    // requestSubmit() makes a trusted submit event with nobody at the keyboard, so a recent click or Enter is needed too.
    if (!isTrusted(ev)) return;
    const form = ev.target instanceof HTMLFormElement ? ev.target : doc;
    if (!submitClicked.delete(form) && Date.now() - lastClickAt > SUBMIT_AFTER_CLICK_MS) return;
    recordSubmissionFromRoot(form, STEP_BUTTON_RE.test(buttonText((ev as SubmitEvent).submitter)));
  };

  // A step that loads the next page takes its answers with it, so save them now under the application's id.
  const onPageHide = (): void => {
    if (heldSteps) {
      const { application, key, at } = heldSteps;
      // A page left with nothing to fill in and no button to go on is a thank-you page, not an abandoned step.
      const isRecent = Date.now() - at < SUBMIT_AFTER_CLICK_MS;
      const isFinished = !isRecent && !hasFormButton(doc) && extractFormGraph(doc).nodes.every(isSearchBox);
      if (isFinished) applicationIdFor(key, application.title, true);
      if (isRecent || isFinished) sendApplication(application);
    }
    heldSteps = null;
  };

  const onPopState = (ev: Event): void => {
    if (!isTrusted(ev) || plannedAddress === pageAddress()) return;
    followedAt = Date.now();
    leftOldPage();
    scheduleScan(true);
  };

  // The browser's Back button can bring this page back as it was, while later pages went on with the application.
  const onPageShow = (ev: PageTransitionEvent): void => {
    if (!ev.persisted) return;
    applicationIds = {};
    void syncApplicationIds().then((saved) => (applicationIds = { ...saved, ...applicationIds }));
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
  // A spinner moves all the time, so only a change around a field is worth a new plan for the same fields.
  const holdsField = (target: EventTarget | null): boolean =>
    target instanceof Element && (isFieldElement(target) || collectFieldElements(target, 1).length > 0);
  const observer = new MutationObserver((records) =>
    scheduleScan(records.some((r) => r.type === "attributes" && holdsField(r.target))));
  observer.observe(doc.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["style", "class", "hidden", "aria-hidden"],
  });
  const onTransitionEnd = (ev: Event): void => scheduleScan(holdsField(ev.target));
  doc.addEventListener("transitionend", onTransitionEnd, true);
  scheduleScan();

  doc.addEventListener("pointerdown", onPointerDown, true);
  doc.addEventListener("focusin", onFocusIn, true);
  doc.addEventListener("pointerover", onPointerOver, true);
  doc.addEventListener("click", onClick, true);
  doc.addEventListener("keydown", onKeyDown, true);
  doc.addEventListener("input", onInput, true);
  doc.addEventListener("focusout", onFocusOut, true);
  doc.addEventListener("submit", onSubmit, true);
  window.addEventListener("pagehide", onPageHide);
  window.addEventListener("pageshow", onPageShow);
  window.addEventListener("popstate", onPopState);
  window.addEventListener("scroll", onScroll, true);
  window.addEventListener("resize", onScroll);
  // The iPhone keyboard resizes and pans only the visual viewport; follow it instead of closing.
  const onViewportChange = (): void => {
    picker.reposition();
    pill.reposition(picker.getRect());
    undoChip.position();
  };
  window.visualViewport?.addEventListener("resize", onViewportChange);
  window.visualViewport?.addEventListener("scroll", onViewportChange);

  const runtime = (globalThis as { chrome?: typeof chrome; browser?: typeof chrome }).browser?.runtime
    ?? globalThis.chrome?.runtime;
  const extensionId = runtime?.id;
  // An update of the extension cuts off the copy already in the page, which could then only half work.
  const leaveIfCutOff = (): boolean => {
    const isCutOff = extensionId !== undefined && runtime?.id === undefined;
    if (isCutOff) unmount();
    return isCutOff;
  };
  const NOTICED_AT = ["visibilitychange", "pointerover", "focusin"];
  for (const type of NOTICED_AT) doc.addEventListener(type, leaveIfCutOff, true);

  const onRuntimeMessage = (
    msg: { channel?: string; action?: string; frame?: string; muted?: boolean },
    _sender: unknown,
    sendResponse: (res: unknown) => void,
  ): boolean | void => {
    if (msg?.channel !== "prefill_popup") return;
    if (msg.action === "getPageStatus") {
      void refreshPlan(activeField, true)
        .then(async (plan) => {
          popupPlan = plan;
          if (!(await isFrameVisible())) return;
          const status = {
            frame: frameToken,
            isTop: window === window.top,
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
          };
          sendResponse(status);
          // sendResponse reaches the popup only from the first frame to answer; it compares them all.
          void runtime?.sendMessage({ channel: "prefill_status", status }).catch(() => undefined);
        })
        .catch(() => sendResponse({ ok: false }));
      return true;
    }
    const isForThisFrame = msg.frame === undefined || msg.frame === frameToken;
    if (msg.action === "triggerFill" && isForThisFrame) {
      void Promise.resolve(popupPlan ?? refreshPlan(activeField))
        .then(async (plan) => {
          if (!plan) return sendResponse({ ok: false });
          await commitPlan(plan);
          sendResponse({ ok: true, filledCount: lastActuation?.filledCount ?? 0 });
        })
        .catch(() => sendResponse({ ok: false }));
      return true;
    }
    if (msg.action === "openReview" && isForThisFrame) {
      void refreshPlan(activeField)
        .then((plan) => {
          if (!plan) return sendResponse({ ok: false });
          openStageDrawer(plan);
          sendResponse({ ok: true });
        })
        .catch(() => sendResponse({ ok: false }));
      return true;
    }
    const muted = msg.muted;
    // The page's own site and the form's site can differ; the switch sets both.
    if (msg.action === "setMuted" && typeof muted === "boolean" && (isForThisFrame || window === window.top)) {
      void getVault(true)
        .then(async (vault) => {
          if (!vault) return sendResponse({ ok: false });
          // Unmuting also removes the parent domain that muted this one.
          const hosts = muted ? [hostName()] : mutingHosts(vault);
          for (const host of hosts) {
            await sendMutation({ type: "recordMutation", mutation: { kind: "setHostMuted", host, muted } });
          }
          sendResponse({ ok: true, muted: cachedVault ? isMuted(cachedVault) : false });
        })
        .catch(() => sendResponse({ ok: false }));
      return true;
    }
  };

  if (runtime?.onMessage) {
    runtime.onMessage.addListener(onRuntimeMessage as Parameters<typeof runtime.onMessage.addListener>[0]);
  }

  const unmount = (): void => {
    for (const type of NOTICED_AT) doc.removeEventListener(type, leaveIfCutOff, true);
    doc.removeEventListener("pointerdown", onPointerDown, true);
    doc.removeEventListener("focusin", onFocusIn, true);
    doc.removeEventListener("pointerover", onPointerOver, true);
    doc.removeEventListener("click", onClick, true);
    clearTimeout(scanTimer);
    clearTimeout(doneTimer);
    clearTimeout(chipTimer);
    observer.disconnect();
    doc.removeEventListener("transitionend", onTransitionEnd, true);
    doc.removeEventListener("keydown", onKeyDown, true);
    doc.removeEventListener("input", onInput, true);
    doc.removeEventListener("focusout", onFocusOut, true);
    window.removeEventListener("resize", onScroll);
    window.visualViewport?.removeEventListener("resize", onViewportChange);
    window.visualViewport?.removeEventListener("scroll", onViewportChange);
    doc.removeEventListener("submit", onSubmit, true);
    window.removeEventListener("pagehide", onPageHide);
    clickGuard.stop();
    window.removeEventListener("pageshow", onPageShow);
    window.removeEventListener("popstate", onPopState);
    window.removeEventListener("scroll", onScroll, true);
    if (runtime?.onMessage) {
      runtime.onMessage.removeListener(onRuntimeMessage as Parameters<typeof runtime.onMessage.removeListener>[0]);
    }
    surface.destroy();
  };
  return unmount;
}

interface RunningCopy {
  startedAt: number;
  leave: () => void;
}

async function leaveUnlessAnswered(copy: RunningCopy): Promise<void> {
  let isAnswered = false;
  void syncApplicationIds().then(() => (isAnswered = true));
  // Counted in steps: while Safari is in the background, the page's clock can stand still.
  for (let seconds = 0; seconds < ANSWER_WITHIN_S && !isAnswered; seconds += 1) await new Promise((r) => setTimeout(r, 1000));
  if (!isAnswered) copy.leave();
}

// Safari runs this file again on an open page: right away for each permission that covers the site, and later when the
// extension is allowed, switched on or updated. One copy is enough. After an update Safari answers no copy on that page,
// so the first one leaves.
if (typeof document !== "undefined" && !(globalThis as { __PREFILL_NO_AUTOBOOT__?: boolean }).__PREFILL_NO_AUTOBOOT__) {
  const world = globalThis as { __PREFILL_COPY__?: RunningCopy };
  // An element of the page with that id would show up under the name, too.
  const running = Object.hasOwn(world, "__PREFILL_COPY__") ? world.__PREFILL_COPY__ : undefined;
  if (!running) world.__PREFILL_COPY__ = { startedAt: Date.now(), leave: mountPrefillContent(document) };
  else if (Date.now() - running.startedAt > SAME_LOAD_MS) void leaveUnlessAnswered(running);
}
