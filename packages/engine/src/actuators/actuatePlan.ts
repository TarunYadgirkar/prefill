import { pickDeclineOption } from "../compiler/demographics";
import { compileFillPlan, type FillPlan, type PlannedSlot } from "../compiler/compileFillPlan";
import { chooseOption, isOtherAddress, matchDegreeLevelOption, matchMonthOption } from "../compiler/optionMatcher";
import { cleanText, isComboboxEmpty, isEmptyControl, isOptionPlaceholder, labelForName, labelText, nameTexts, nearbyText, type ControlOption, type FieldElement } from "../graph/controls";
import { extractFormGraph, type FormNode } from "../graph/formGraph";
import type { VaultDocument } from "../schema/vault";
import { isOptionOn, pickListboxOption, pressButtonGroupOption } from "./buttonGroupDriver";
import { driveComboTrigger, driveCombobox, fieldBox, RETRY_WAIT_MS, setNativeInputValue, showsPresetChoice } from "./comboboxDriver";
import { attachFileToInput, DROPPED_MARK, type ResumeBlob } from "./fileDriver";
import { fillText, isBareDialCode, restoreText, writeText } from "./textDriver";

export interface ActuateOptions {
  vault: VaultDocument;
  overrides?: ReadonlyMap<string, string>;
  resumeOverrides?: ReadonlyMap<string, string>;
  loadResume?: (resumeId: string) => Promise<ResumeBlob | undefined>;
  highlightColor?: string;
}

export interface FilledField {
  nodeId: string;
  label: string;
  element: Element;
  // False once the user or the page changed the value Prefill put there.
  isStillFilled: () => boolean;
  undo: () => Promise<void>;
}

export interface ActuationResult {
  filledCount: number;
  appliedValues: Map<string, string>;
  missedNodeIds: string[];
  fields: FilledField[];
  // Text and selects are undone before this returns unless there are radios; dropdown menus need a render each.
  // Resolves to the fields the page would not let Prefill clear.
  undo: () => Promise<FilledField[]>;
}

const DEFAULT_TINT = "rgb(255 221 51)";

function applyTint(el: HTMLElement, color: string): () => void {
  const prev = el.style.getPropertyValue("background-color");
  const prio = el.style.getPropertyPriority("background-color");
  // Mixed into the box's own colour: a see-through tint would let a dark page show behind dark text.
  const own = el.ownerDocument.defaultView?.getComputedStyle(el).backgroundColor || "transparent";
  el.style.setProperty("background-color", `color-mix(in srgb, ${color} 24%, ${own})`, "important");
  let cleared = false;
  const clear = (): void => {
    if (cleared) return;
    cleared = true;
    el.style.setProperty("background-color", prev, prio);
    el.removeEventListener("input", onUserEdit, true);
  };
  const onUserEdit = (ev: Event): void => {
    if (ev.isTrusted) clear();
  };
  el.addEventListener("input", onUserEdit, true);
  return clear;
}

function setSelectIndex(select: HTMLSelectElement, index: number): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "selectedIndex")?.set;
  if (setter) setter.call(select, index);
  else select.selectedIndex = index;
  select.dispatchEvent(new Event("input", { bubbles: true }));
  select.dispatchEvent(new Event("change", { bubbles: true }));
}

function clickRadioExclusive(target: HTMLInputElement, all: readonly HTMLInputElement[]): void {
  target.click();
  if (target.checked) return;
  for (const other of all) {
    if (other !== target && other.checked) {
      other.checked = false;
      other.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }
  target.checked = true;
  target.dispatchEvent(new Event("input", { bubbles: true }));
  target.dispatchEvent(new Event("change", { bubbles: true }));
}

interface Applied {
  shown: string;
  took: () => boolean;
  undo: () => void | Promise<void>;
  isHandedOver?: boolean;
}

function applyTextSlot(node: FormNode, el: HTMLInputElement | HTMLTextAreaElement, value: string, tint: string): Applied | undefined {
  const filled = fillText(el, value, node.maxLength);
  if (!filled) return undefined;
  const clearTint = applyTint(el, tint);
  return {
    shown: value.trim(),
    took: filled.took,
    undo: () => {
      clearTint();
      filled.undo();
    },
  };
}

function applySelectSlot(select: HTMLSelectElement, opt: ControlOption, tint: string): Applied | undefined {
  const indexOf = (o: ControlOption): number => [...select.options].findIndex((d) => d.text.trim() === o.text && d.value === o.value);
  if (indexOf(opt) < 0) return undefined;
  // A re-rendered select can already show the answer; "before" is then its unanswered state.
  const isChosen = select.selectedIndex === indexOf(opt);
  const before = isChosen ? [...select.options].findIndex((o) => isOptionPlaceholder({ text: o.text, value: o.value })) : select.selectedIndex;
  if (!isChosen) setSelectIndex(select, indexOf(opt));
  const clearTint = applyTint(select, tint);
  const took = (): boolean => select.isConnected && select.selectedIndex >= 0 && select.selectedIndex === indexOf(opt);
  return {
    shown: opt.text,
    took,
    undo: () => {
      clearTint();
      if (took()) setSelectIndex(select, before);
    },
  };
}

function applyRadioOrCheckboxSlot(node: FormNode, optionIndex: number): Applied | undefined {
  const inputs = node.elements as HTMLInputElement[];
  const target = inputs[optionIndex];
  if (!target || !target.isConnected || inputs.some((i) => i.checked)) return undefined;
  clickRadioExclusive(target, inputs);
  const shown = node.options[optionIndex]?.text || target.value;
  return {
    shown,
    took: () => target.isConnected && target.checked,
    undo: async () => {
      if (!target.checked) return;
      // Ashby clears an answer when it is clicked again. This has to come first: once a script has
      // unchecked the radio, the same click selects it.
      target.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (!target.checked) return;
      // Changed behind React's own setter and then clicked, so that React hears of it: it lets go of the answer,
      // or draws it again and Undo can say so.
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "checked")!.set!.call(target, false);
      target.dispatchEvent(new Event("change", { bubbles: true }));
      target.dispatchEvent(new Event("click", { bubbles: true }));
    },
  };
}

function comboboxPicker(planned: PlannedSlot, vault: VaultDocument, overrideValue?: string): (options: readonly ControlOption[]) => number {
  if (planned.action === "decline") {
    return (options) => pickDeclineOption(options);
  }
  if (overrideValue !== undefined) {
    return (options) => {
      const m = chooseOption(options, [overrideValue]);
      return m.index >= 0 && m.fits === 1 ? m.index : -1;
    };
  }
  if (planned.slot.kind === "education.degree" && planned.chosen?.slotCategory !== "fact") {
    const edu = vault.education[planned.slot.index] ?? vault.education[0];
    if (edu) {
      return (options) => {
        const m = matchDegreeLevelOption(options, edu.degreeLevel, edu.degreeName);
        return m.index >= 0 && m.fits === 1 ? m.index : -1;
      };
    }
  }
  if (planned.slot.kind === "education.endMonth" || planned.slot.kind === "education.startMonth") {
    const edu = vault.education[planned.slot.index] ?? vault.education[0];
    const mNum = planned.slot.kind === "education.endMonth" ? edu?.endDate?.month : edu?.startDate?.month;
    if (mNum) {
      return (options) => {
        const m = matchMonthOption(options, mNum);
        return m.index >= 0 && m.fits === 1 ? m.index : -1;
      };
    }
  }
  const texts = planned.matchTexts ?? (planned.chosen ? [planned.chosen.value] : []);
  const pick = (options: readonly ControlOption[]): number => {
    const m = chooseOption(options, texts);
    return m.index >= 0 && m.fits === 1 ? m.index : -1;
  };
  const address = vault.identity.addresses.find((a) => a.id === planned.chosen?.itemId);
  if (address && planned.slot.kind === "identity.address" && (planned.slot.part === "street" || planned.slot.part === "full")) {
    return (options) => {
      const same = options.filter((o) => !isOtherAddress(o.text, address));
      const index = pick(same);
      return index < 0 ? -1 : options.indexOf(same[index]!);
    };
  }
  return pick;
}

// What to type into a dropdown, in order; undefined opens the whole list. Long or network lists are
// searched first; the rest open full, because their wording ("Bachelor's Degree") may differ from the saved answer.
function comboboxQueries(planned: PlannedSlot, answer: string | undefined): (string | undefined)[] {
  if (planned.action === "decline" || answer === undefined) return [undefined];
  const { slot } = planned;
  switch (slot.kind) {
    case "education.school": {
      // Lists write "University of California - Berkeley", and most searches take the comma literally.
      const [name, campus, ...more] = answer.split(/,\s+|\s+[-\u2013]\s+/u);
      if (!name || !campus || more.length > 0) return [answer];
      return [...new Set([answer, `${name} - ${campus}`, `${name}, ${campus}`, campus])];
    }
    case "identity.address":
      return slot.part === "country" || slot.part === "state" ? [undefined, answer] : [answer];
    case "education.major":
    case "experience.company":
    case "experience.title":
      return [answer];
    default:
      return [undefined, answer];
  }
}

export function actuateSingleField(element: FieldElement, value: string, tint = DEFAULT_TINT): Pick<Applied, "took" | "undo"> | undefined {
  if (element.localName === "select") {
    const select = element as HTMLSelectElement;
    const opts = [...select.options].map((o) => ({ text: o.text.trim(), value: o.value }));
    const m = chooseOption(opts, [value]);
    return m.index < 0 ? undefined : applySelectSlot(select, opts[m.index]!, tint);
  }
  const input = element as HTMLInputElement | HTMLTextAreaElement;
  const before = input.value;
  // The person picked this value, so a box that rewrites it keeps its version.
  const written = writeText(input, value);
  if (written === undefined) setNativeInputValue(input, value);
  const after = input.value;
  const clear = applyTint(input, tint);
  const took = (): boolean => input.value !== before && input.value === after;
  return {
    took,
    undo: () => {
      clear();
      if (took()) restoreText(input, before, written?.write ?? setNativeInputValue);
    },
  };
}

interface AppliedField extends Applied {
  nodeId: string;
  element: Element;
  label: string;
  isMenu?: boolean;
  planned?: PlannedSlot;
  isUndone?: boolean;
  // Takes over the element a re-render put in this one's place, filling it again if it came back empty.
  refill?: (fresh: Element) => Applied | undefined;
}

function hasFile(el: HTMLInputElement): boolean {
  return el.localName === "input" ? (el.files?.length ?? 0) > 0 : el.dataset[DROPPED_MARK] === "1";
}

// The page may have rebuilt the form since it was read.
export function currentElement<T extends Element>(el: T): T {
  if (el.isConnected) return el;
  const [attr, key] = el.id ? ["id", el.id] : ["name", el.getAttribute("name")];
  if (!key) return el;
  const found = el.ownerDocument.querySelectorAll<T>(`${el.localName}[${attr}="${CSS.escape(key)}"]`);
  return found.length === 1 ? found[0]! : el;
}

function questionOf(el: FieldElement): string {
  return cleanText(labelText(el) || nearbyText(el) || labelForName(el));
}

function refillReplaced(fields: readonly AppliedField[]): void {
  for (const field of fields) {
    if (field.isUndone || !field.refill || field.element.isConnected) continue;
    const fresh = currentElement(field.element);
    // The next step of a form can reuse an id for another question.
    if (!fresh.isConnected || questionOf(fresh as FieldElement) !== field.label) continue;
    const res = field.refill(fresh);
    if (res) Object.assign(field, res, { element: fresh });
  }
}

const REBUILD_WATCH_MS = 3000;

// Choosing a country makes some pages rebuild the rest of the form a moment later, losing what was in it.
function watchForRebuild(doc: Document, fields: readonly AppliedField[]): () => void {
  const observer = new MutationObserver(() => refillReplaced(fields));
  observer.observe(doc, { childList: true, subtree: true });
  const stop = (): void => observer.disconnect();
  setTimeout(stop, REBUILD_WATCH_MS);
  return stop;
}

// Which fields the person, not a script, has touched since this was called.
function watchEdits(doc: Document | undefined): { has: (field: Element) => boolean; stop: () => void } {
  const touched = new Set<Node>();
  const note = (ev: Event): void => {
    if (ev.isTrusted && ev.composedPath()[0] instanceof Node) touched.add(ev.composedPath()[0] as Node);
  };
  const types = ["input", "keydown", "pointerdown"];
  for (const type of types) doc?.addEventListener(type, note, true);
  return {
    has: (field) => [...touched].some((node) => fieldBox(field).contains(node)),
    stop: () => {
      for (const type of types) doc?.removeEventListener(type, note, true);
    },
  };
}

const STATE_LABEL = /\b(?:state|province)\b/iu;
const LATE_STATE_WAIT_MS = 2000;
const UNDO_SETTLE_MS = 300;
const DIAL_CODE_SHOWN_MS = 500;
const RETRY_SETTLE_MS = 150;
// Time spent on dropdowns that gave no answer, after which each further one gets less.
const MAX_LOST_MS = 5000;

function isWaitingForCountry(el: HTMLSelectElement | HTMLInputElement): boolean {
  if (!STATE_LABEL.test([labelText(el), ...nameTexts(el)].join(" "))) return false;
  if (el.disabled) return true;
  return el.localName === "select" && [...(el as HTMLSelectElement).options].every((o) => isOptionPlaceholder({ text: o.text, value: o.value }));
}

function hasWaitingState(doc: Document): boolean {
  return [...doc.querySelectorAll<HTMLSelectElement | HTMLInputElement>("select, input:disabled")].some(isWaitingForCountry);
}

// State lists that load, or unlock, only once a country is chosen are not in the plan yet.
async function lateStateSlots(doc: Document, plan: FillPlan, vault: VaultDocument, applied: readonly AppliedField[]): Promise<PlannedSlot[]> {
  const deadline = Date.now() + LATE_STATE_WAIT_MS;
  while (hasWaitingState(doc) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const known = new Map(plan.slots.map((s) => [s.node.element, s.node.id]));
  return compileFillPlan(extractFormGraph(doc), vault, plan.host, plan.pickHost)
    .slots.filter(
      (s) =>
        s.slot.kind === "identity.address" && s.slot.part === "state" && s.action === "fill" && s.node.isEmpty &&
        !applied.some((f) => f.element === s.node.element),
    )
    .map((s) => ({ ...s, node: { ...s.node, id: known.get(s.node.element) ?? `late-${s.node.id}` } }));
}

async function applySlot(planned: PlannedSlot, options: ActuateOptions & { searchWaitMs?: number }, tint: string): Promise<AppliedField | "missed" | undefined> {
  const { node } = planned;
  const override = options.overrides?.get(node.id);
  if (planned.action === "sensitive" || planned.action === "leave") return undefined;
  if (planned.action !== "fill" && planned.action !== "decline" && override === undefined) return undefined;
  const element = currentElement(node.element);
  if (!element.isConnected || (!node.isEmpty && !isBareDialCode(element))) return undefined;
  const done = (res: Applied | undefined, more: Partial<AppliedField> = {}): AppliedField | "missed" =>
    res ? { nodeId: node.id, element, label: node.label, ...res, ...more } : "missed";

  if (node.control === "text") {
    const value = override ?? planned.chosen?.value;
    const el = element as HTMLInputElement | HTMLTextAreaElement;
    if (!value || (el.value.trim() !== "" && !isBareDialCode(el))) return undefined;
    const fill = (target: Element): Applied | undefined => applyTextSlot(node, target as HTMLInputElement, value, tint);
    return done(fill(el), { refill: fill });
  }

  if (node.control === "combobox") {
    const input = element as HTMLInputElement;
    const answer = override ?? planned.chosen?.value;
    // Slow lists give the person time to answer this one first.
    if (node.isEmpty && !isComboboxEmpty(input)) return undefined;
    if (input.localName !== "input") return done(await driveComboTrigger(input, comboboxPicker(planned, options.vault, override), planned.action === "decline" ? undefined : answer), { isMenu: true });
    if (showsPresetChoice(input)) return undefined;
    // Beside its own city and ZIP boxes a street box keeps what is typed; a suggestion would add the city to it.
    if (answer && planned.slot.kind === "identity.address" && planned.slot.part === "street") {
      const typed = applyTextSlot(node, input, answer, tint);
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
      return done(typed);
    }
    return done(await driveCombobox(input, comboboxPicker(planned, options.vault, override), comboboxQueries(planned, answer), { searchWaitMs: options.searchWaitMs }), { isMenu: true });
  }

  const index = override !== undefined ? chooseOption(node.options, [override]).index : planned.selectedOptionIndex ?? -1;
  if (index < 0) return undefined;
  // The plan can be older than the page: an answer picked since it was made has to stay.
  if (node.control === "select" && !isEmptyControl(element as FieldElement)) return undefined;
  if (node.buttons && (node.buttons.some(isOptionOn) || (element as HTMLInputElement).checked === true)) return undefined;
  if (node.control === "select") {
    const option = node.options[index]!;
    const fill = (target: Element): Applied | undefined => applySelectSlot(target as HTMLSelectElement, option, tint);
    const refill = (fresh: Element): Applied | undefined => {
      const select = fresh as HTMLSelectElement;
      return isEmptyControl(select) || select.options[select.selectedIndex]?.text.trim() === option.text ? fill(select) : undefined;
    };
    return done(fill(element), { refill });
  }
  if (node.control === "radio_group" || node.control === "checkbox_group") return done(applyRadioOrCheckboxSlot(node, index));
  if (node.control === "button_group" && node.buttons) {
    const button = node.buttons[index]!;
    const res = node.inputType === "aria_listbox" ? await pickListboxOption(button) : await pressButtonGroupOption(node.buttons, index);
    return done(res && { ...res, took: () => isOptionOn(button) });
  }
  return undefined;
}

// Phone boxes wait for the country-code picker beside them, which decides whether they need the +1.
function fillOrder(slot: PlannedSlot): number {
  if (slot.node.control === "combobox") return 1;
  return slot.slot.kind === "identity.phone" ? 2 : 0;
}

export async function actuatePlan(plan: FillPlan, options: ActuateOptions): Promise<ActuationResult> {
  const tint = options.highlightColor ?? DEFAULT_TINT;
  const missedNodeIds: string[] = [];
  const applied: AppliedField[] = [];
  const doc = plan.slots[0]?.node.element.ownerDocument;
  const stateWaits = doc !== undefined && hasWaitingState(doc);

  const edited = watchEdits(doc);
  let lostMs = 0;

  const applyAll = async (slots: readonly PlannedSlot[]): Promise<void> => {
    let dialCode: AppliedField | undefined;
    for (const planned of [...slots].filter((s) => s.node.control !== "file").sort((a, b) => fillOrder(a) - fillOrder(b))) {
      if (dialCode && planned.slot.kind === "identity.phone") {
        // Phenom blanks the picker until its next render.
        for (let waited = 0; waited < DIAL_CODE_SHOWN_MS && !dialCode.took(); waited += 25) await new Promise((resolve) => setTimeout(resolve, 25));
        dialCode = undefined;
      }
      const started = Date.now();
      const res = await applySlot(planned, { ...options, searchWaitMs: lostMs > MAX_LOST_MS ? RETRY_WAIT_MS : undefined }, tint);
      if (res === "missed") {
        missedNodeIds.push(planned.node.id);
        lostMs += Date.now() - started;
      } else if (res) {
        applied.push(res);
        if (planned.node.control === "text" || planned.node.control === "combobox") res.planned = planned;
        if (planned.slot.kind === "identity.phoneCountryCode") dialCode = res;
      }
    }
  };
  await applyAll(plan.slots);

  for (const planned of plan.slots) {
    if (planned.node.control !== "file" || planned.action !== "fill" || !options.loadResume) continue;
    const input = planned.node.element as HTMLInputElement;
    if (!planned.node.isEmpty || hasFile(input)) continue;
    const resumeId = options.resumeOverrides?.get(planned.node.id) ?? planned.chosen?.resumeId;
    if (!resumeId) continue;
    const blob = await options.loadResume(resumeId);
    if (!blob) {
      missedNodeIds.push(planned.node.id);
      continue;
    }
    if (hasFile(input)) continue;
    const res = attachFileToInput(input, blob);
    if (res) {
      applied.push({ nodeId: planned.node.id, element: planned.node.element, label: planned.node.label, ...res });
    }
  }

  const isFilled = (part: string): boolean =>
    plan.slots.some((s) => s.slot.kind === "identity.address" && s.slot.part === part && applied.some((f) => f.nodeId === s.node.id));
  if (doc && stateWaits && isFilled("country") && !isFilled("state")) {
    await applyAll(await lateStateSlots(doc, plan, options.vault, applied));
  }

  // Wait one microtask/tick for controlled inputs to reflect or reject changes.
  await new Promise((resolve) => setTimeout(resolve, 0));
  refillReplaced(applied);
  edited.stop();

  // A choice in one field can make the page redraw the others from an older copy of the form (Paylocity).
  // An answer the person changed or emptied meanwhile is theirs.
  const dropped = applied.filter((entry) => entry.planned && !entry.took() && isEmptyControl(currentElement(entry.element) as FieldElement) && !edited.has(entry.element));
  for (const entry of dropped) {
    await entry.undo();
    const again = await applySlot(entry.planned!, options, tint);
    if (again && again !== "missed") Object.assign(entry, again);
  }
  if (dropped.length > 0) await new Promise((resolve) => setTimeout(resolve, RETRY_SETTLE_MS));

  const appliedValues = new Map<string, string>();
  const kept: AppliedField[] = [];

  for (const entry of applied) {
    if (entry.took() || entry.isHandedOver) {
      kept.push(entry);
      appliedValues.set(entry.nodeId, entry.shown);
    } else {
      await entry.undo();
      missedNodeIds.push(entry.nodeId);
    }
  }

  const stopWatching = doc && isFilled("country") ? watchForRebuild(doc, kept) : undefined;

  const fields = kept.map((entry): FilledField => ({
    nodeId: entry.nodeId,
    label: entry.label,
    get element() {
      return entry.element;
    },
    isStillFilled: () => entry.took(),
    undo: async () => {
      entry.isUndone = true;
      await entry.undo();
    },
  }));

  return {
    filledCount: kept.length,
    appliedValues,
    missedNodeIds: missedNodeIds.filter((id) => !appliedValues.has(id)),
    fields,
    undo: async () => {
      stopWatching?.();
      const left = kept.map((entry, i) => ({ entry, field: fields[i]! })).filter(({ entry }) => !entry.isUndone);
      const isRadio = (entry: AppliedField): boolean => (entry.element as HTMLInputElement).type === "radio";
      // A page that holds a radio answer itself draws it again once something else in the form changes, so these go first.
      const radios = left.filter(({ entry }) => isRadio(entry));
      if (radios.length > 0) await Promise.all(radios.map(({ field }) => field.undo()));
      for (const { entry, field } of left) if (!entry.isMenu && !isRadio(entry)) void field.undo();
      // Dropdowns that share one page state overwrite each other's change unless each gets its own render.
      for (const { entry, field } of left) if (entry.isMenu) await field.undo();
      // Pages that keep a radio answer in their own state put it back on the next render.
      await new Promise((resolve) => setTimeout(resolve, UNDO_SETTLE_MS));
      // Clearing a dropdown can bring a text box back the same way choosing one can drop it.
      for (const { entry, field } of left) if (entry.planned && !entry.isMenu && field.isStillFilled()) await field.undo();
      return left.map(({ field }) => field).filter((field) => field.isStillFilled());
    },
  };
}
