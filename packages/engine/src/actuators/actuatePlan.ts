import { pickDeclineOption } from "../compiler/demographics";
import type { FillPlan, PlannedSlot } from "../compiler/compileFillPlan";
import { chooseOption, matchDegreeLevelOption, matchMonthOption } from "../compiler/optionMatcher";
import type { ControlOption, FieldElement } from "../graph/controls";
import type { FormNode } from "../graph/formGraph";
import type { VaultDocument } from "../schema/vault";
import { isOptionOn, pickListboxOption, pressButtonGroupOption } from "./buttonGroupDriver";
import { driveComboTrigger, driveCombobox, setNativeInputValue } from "./comboboxDriver";
import { attachFileToInput, type ResumeBlob } from "./fileDriver";

export interface ActuateOptions {
  vault: VaultDocument;
  overrides?: ReadonlyMap<string, string>;
  resumeOverrides?: ReadonlyMap<string, string>;
  loadResume?: (resumeId: string) => Promise<ResumeBlob | undefined>;
  highlightColor?: string;
}

export interface FilledField {
  nodeId: string;
  element: Element;
  // False once the user or the page changed the value Prefill put there.
  isStillFilled: () => boolean;
  undo: () => void;
}

export interface ActuationResult {
  filledCount: number;
  appliedValues: Map<string, string>;
  missedNodeIds: string[];
  fields: FilledField[];
  undo: () => void;
}

const DEFAULT_TINT = "rgb(255 221 51 / 0.24)";
const PHONE_LIKE = /^[\d\s()+.-]{7,}$/u;

function valuesMatch(shown: string, expected: string): boolean {
  if (PHONE_LIKE.test(shown.trim()) && PHONE_LIKE.test(expected.trim())) {
    const a = shown.replace(/\D/gu, "");
    const b = expected.replace(/\D/gu, "");
    // Masked boxes prepend a country code ("+1 415-555-0142"); the national number must still match.
    const [long, short] = a.length >= b.length ? [a, b] : [b, a];
    return long.endsWith(short) && long.length - short.length <= 3 && short.length >= 7;
  }
  return shown.trim().replace(/\s+/gu, " ").toLowerCase() === expected.trim().replace(/\s+/gu, " ").toLowerCase();
}

function applyTint(el: HTMLElement, color: string): () => void {
  const prev = el.style.getPropertyValue("background-color");
  const prio = el.style.getPropertyPriority("background-color");
  el.style.setProperty("background-color", color, "important");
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

function applyTextSlot(node: FormNode, value: string, tint: string): { undo: () => void; took: () => boolean; shown: string } | undefined {
  const el = node.element as HTMLInputElement | HTMLTextAreaElement;
  if (!el.isConnected || el.value.trim() !== "") return undefined;
  setNativeInputValue(el, value);
  if (!valuesMatch(el.value, value)) {
    setNativeInputValue(el, "");
    return undefined;
  }
  const clearTint = applyTint(el, tint);
  return {
    shown: value.trim(),
    took: () => valuesMatch(el.value, value),
    undo: () => {
      clearTint();
      if (valuesMatch(el.value, value)) setNativeInputValue(el, "");
    },
  };
}

function applySelectSlot(node: FormNode, optionIndex: number, tint: string): { undo: () => void; took: () => boolean; shown: string } | undefined {
  const select = node.element as HTMLSelectElement;
  const opt = node.options[optionIndex];
  if (!opt || !select.isConnected) return undefined;
  const domIdx = [...select.options].findIndex((o) => o.text.trim() === opt.text && o.value === opt.value);
  if (domIdx < 0) return undefined;
  const before = select.selectedIndex;
  setSelectIndex(select, domIdx);
  const clearTint = applyTint(select, tint);
  return {
    shown: opt.text,
    took: () => select.selectedIndex === domIdx,
    undo: () => {
      clearTint();
      if (select.selectedIndex === domIdx) setSelectIndex(select, before);
    },
  };
}

function applyRadioOrCheckboxSlot(node: FormNode, optionIndex: number): { undo: () => void; took: () => boolean; shown: string } | undefined {
  const inputs = node.elements as HTMLInputElement[];
  const target = inputs[optionIndex];
  if (!target || !target.isConnected || inputs.some((i) => i.checked)) return undefined;
  clickRadioExclusive(target, inputs);
  const shown = node.options[optionIndex]?.text || target.value;
  return {
    shown,
    took: () => target.checked,
    undo: () => {
      if (target.checked) {
        target.checked = false;
        target.dispatchEvent(new Event("change", { bubbles: true }));
      }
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
  if (planned.slot.kind === "education.degree") {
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
  return (options) => {
    const m = chooseOption(options, texts);
    return m.index >= 0 && m.fits === 1 ? m.index : -1;
  };
}

export function actuateSingleField(element: FieldElement, value: string, tint = DEFAULT_TINT): (() => void) | undefined {
  if (element.localName === "select") {
    const select = element as HTMLSelectElement;
    const opts = [...select.options].map((o) => ({ text: o.text.trim(), value: o.value }));
    const m = chooseOption(opts, [value]);
    if (m.index < 0) return undefined;
    const before = select.selectedIndex;
    setSelectIndex(select, m.index);
    const clear = applyTint(select, tint);
    return () => {
      clear();
      if (select.selectedIndex === m.index) setSelectIndex(select, before);
    };
  }
  const input = element as HTMLInputElement | HTMLTextAreaElement;
  const before = input.value;
  setNativeInputValue(input, value);
  const clear = applyTint(input, tint);
  return () => {
    clear();
    if (input.value === value) setNativeInputValue(input, before);
  };
}

export async function actuatePlan(plan: FillPlan, options: ActuateOptions): Promise<ActuationResult> {
  const tint = options.highlightColor ?? DEFAULT_TINT;
  const missedNodeIds: string[] = [];
  const applied: Array<{ nodeId: string; element: Element; undo: () => void; took: () => boolean; shown: string }> = [];

  for (const planned of plan.slots) {
    const override = options.overrides?.get(planned.node.id);
    if (planned.action === "sensitive" || planned.action === "leave") continue;
    if (planned.action !== "fill" && planned.action !== "decline" && override === undefined) continue;
    if (!planned.node.isEmpty) continue;

    if (planned.node.control === "text") {
      const val = override ?? planned.chosen?.value;
      if (!val) continue;
      const res = applyTextSlot(planned.node, val, tint);
      if (res) applied.push({ nodeId: planned.node.id, element: planned.node.element, ...res });
      continue;
    }

    if (planned.node.control === "select") {
      const idx =
        override !== undefined
          ? chooseOption(planned.node.options, [override]).index
          : planned.selectedOptionIndex ?? -1;
      if (idx < 0) continue;
      const res = applySelectSlot(planned.node, idx, tint);
      if (res) applied.push({ nodeId: planned.node.id, element: planned.node.element, ...res });
      continue;
    }

    if (planned.node.control === "radio_group" || planned.node.control === "checkbox_group") {
      const idx =
        override !== undefined
          ? chooseOption(planned.node.options, [override]).index
          : planned.selectedOptionIndex ?? -1;
      if (idx < 0) continue;
      const res = applyRadioOrCheckboxSlot(planned.node, idx);
      if (res) applied.push({ nodeId: planned.node.id, element: planned.node.element, ...res });
      continue;
    }

    if (planned.node.control === "button_group" && planned.node.buttons) {
      const idx =
        override !== undefined
          ? chooseOption(planned.node.options, [override]).index
          : planned.selectedOptionIndex ?? -1;
      if (idx < 0) continue;
      const res =
        planned.node.inputType === "aria_listbox"
          ? await pickListboxOption(planned.node.buttons[idx]!)
          : pressButtonGroupOption(planned.node.buttons, idx);
      if (res) {
        const chosenBtn = planned.node.buttons[idx]!;
        applied.push({
          nodeId: planned.node.id,
          element: planned.node.element,
          ...res,
          took: () => isOptionOn(chosenBtn) || (planned.node.element as HTMLInputElement).checked === true,
        });
      }
    }
  }

  for (const planned of plan.slots) {
    const override = options.overrides?.get(planned.node.id);
    if (planned.node.control !== "combobox") continue;
    if (planned.action === "sensitive" || planned.action === "leave") continue;
    if (planned.action !== "fill" && planned.action !== "decline" && override === undefined) continue;
    if (!planned.node.isEmpty) continue;
    const input = planned.node.element as HTMLInputElement;
    const search = planned.action === "decline" ? undefined : (override ?? planned.chosen?.value);
    const picker = comboboxPicker(planned, options.vault, override);
    const res = input.localName === "input"
      ? await driveCombobox(input, picker, search)
      : await driveComboTrigger(input, picker, search);
    if (res) {
      applied.push({ nodeId: planned.node.id, element: planned.node.element, ...res, took: () => true });
    }
  }

  for (const planned of plan.slots) {
    if (planned.node.control !== "file" || planned.action !== "fill" || !options.loadResume) continue;
    if (!planned.node.isEmpty) continue;
    const resumeId = options.resumeOverrides?.get(planned.node.id) ?? planned.chosen?.resumeId;
    if (!resumeId) continue;
    const blob = await options.loadResume(resumeId);
    if (!blob) {
      missedNodeIds.push(planned.node.id);
      continue;
    }
    const input = planned.node.element as HTMLInputElement;
    const res = attachFileToInput(input, blob);
    if (res) {
      applied.push({ nodeId: planned.node.id, element: planned.node.element, ...res, took: () => input.localName !== "input" || (input.files?.length ?? 0) > 0 });
    }
  }

  // Wait one microtask/tick for controlled inputs to reflect or reject changes.
  await new Promise((resolve) => setTimeout(resolve, 0));

  const appliedValues = new Map<string, string>();
  const kept: typeof applied = [];

  for (const entry of applied) {
    if (entry.took()) {
      kept.push(entry);
      appliedValues.set(entry.nodeId, entry.shown);
    } else {
      entry.undo();
      missedNodeIds.push(entry.nodeId);
    }
  }

  const undone = new Set<string>();
  const fields: FilledField[] = kept.map((entry) => ({
    nodeId: entry.nodeId,
    element: entry.element,
    isStillFilled: () => !undone.has(entry.nodeId) && entry.took(),
    undo: () => {
      undone.add(entry.nodeId);
      entry.undo();
    },
  }));

  return {
    filledCount: kept.length,
    appliedValues,
    missedNodeIds,
    fields,
    undo: () => {
      for (const field of fields) if (!undone.has(field.nodeId)) field.undo();
    },
  };
}
