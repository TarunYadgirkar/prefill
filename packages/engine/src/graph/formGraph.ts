import { isSensitiveAutocomplete, isSensitiveLabel, isSignInForm } from "../schema/secrets";
import {
  cleanText,
  collectFieldElements,
  dropBuilderStubs,
  collectHeadings,
  groupContext,
  isCombobox,
  isComboTrigger,
  isEditableField,
  isEmptyControl,
  isHelperInput,
  isOptionPlaceholder,
  isRendered,
  isRenderedOrStyledOver,
  labelForName,
  labelText,
  nameTexts,
  nearbyText,
  nearestHeading,
  offersUpload,
  type ControlKind,
  type ControlOption,
  type FieldElement,
} from "./controls";
import { DROPPED_MARK } from "../actuators/fileDriver";
import { detectEntityOwner, isConditionalFollowUp, type EntityOwner } from "./entityContext";

export interface FormNode {
  id: string;
  control: ControlKind;
  element: FieldElement;
  elements: FieldElement[];
  buttons?: HTMLElement[];
  label: string;
  placeholder: string;
  names: string[];
  rawName: string;
  rawId: string;
  autocomplete: string | null;
  inputType: string;
  heading?: string;
  groupContext: string;
  combinedText: string;
  options: ControlOption[];
  owner: EntityOwner;
  conditional: boolean;
  sensitive: boolean;
  isEmpty: boolean;
  isPhoneBox: boolean;
  maxLength: number;
}

export interface FormGraph {
  root: ParentNode;
  signIn: boolean;
  nodes: FormNode[];
}

const TEXT_TYPES = new Set(["text", "email", "tel", "url", "number"]);

function isButtonInput(el: FieldElement): boolean {
  return el.localName === "input" && ((el as HTMLInputElement).type === "radio" || (el as HTMLInputElement).type === "checkbox");
}

function asInputElement(el: FieldElement): HTMLInputElement | undefined {
  return el.localName === "input" ? (el as HTMLInputElement) : undefined;
}

function groupBox(inputs: readonly HTMLInputElement[]): HTMLElement | null {
  let container = inputs[0]?.parentElement ?? null;
  while (container !== null && !inputs.every((i) => container?.contains(i) === true)) {
    container = container.parentElement;
  }
  return container;
}

function groupQuestionLabel(inputs: readonly HTMLInputElement[]): string {
  const first = inputs[0];
  if (!first) return "";
  const byName = labelForName(first);
  if (byName.trim()) return cleanText(byName);

  const fieldset = first.closest("fieldset");
  if (fieldset) {
    const legend = fieldset.querySelector("legend")?.textContent ?? "";
    if (legend.trim()) return cleanText(legend);
    const titleLabel = [...fieldset.children].find((c) => c.localName === "label")?.textContent ?? "";
    if (titleLabel.trim()) return cleanText(titleLabel);
  }
  const ariaGroup = first.closest("[role=radiogroup], [role=group]");
  if (ariaGroup) {
    const ariaLabel = ariaGroup.getAttribute("aria-label") ?? "";
    if (ariaLabel.trim()) return cleanText(ariaLabel);
    const ids = (ariaGroup.getAttribute("aria-labelledby") ?? "").split(/\s+/u).filter(Boolean);
    const resolved = ids.map((id) => first.ownerDocument.getElementById(id)?.textContent ?? "").join(" ");
    if (resolved.trim()) return cleanText(resolved);
  }
  const box = groupBox(inputs);
  return box ? nearbyText(box) : "";
}

function groupKey(input: HTMLInputElement, forms: Map<HTMLFormElement | null, number>): string | Element | undefined {
  if (input.name) {
    if (!forms.has(input.form)) forms.set(input.form, forms.size);
    return `${String(forms.get(input.form))}:${input.type}:${input.name}`;
  }
  return input.parentElement?.closest("[role=radiogroup], [role=group], fieldset") ?? undefined;
}

function extractButtonGroups(
  scope: ParentNode,
  headings: readonly Element[],
  claimedInputs: Set<FieldElement>,
  startIndex: number,
): FormNode[] {
  const rows = new Set<Element>();
  for (const btn of scope.querySelectorAll("button[aria-pressed]")) {
    if (btn.parentElement) rows.add(btn.parentElement);
  }
  const nodes: FormNode[] = [];
  for (const row of rows) {
    const buttons = [...row.children].filter(
      (c): c is HTMLButtonElement => c.localName === "button" && c.hasAttribute("aria-pressed"),
    );
    const field = row.querySelector<HTMLInputElement>(":scope > input[type=checkbox]");
    if (!field || buttons.length < 2 || !buttons.some(isRendered)) continue;
    if (buttons.some((b) => b.disabled)) continue;
    claimedInputs.add(field);
    const pressed = buttons.some((b) => b.getAttribute("aria-pressed") === "true");
    const label = cleanText(labelForName(field) || nearbyText(row));
    const names = nameTexts(field);
    const ctx = groupContext(row);
    const heading = nearestHeading(row, headings);
    const combinedText = cleanText([label, ...names].join(" "));
    const options = buttons.map((b) => ({
      text: b.textContent.trim(),
      value: b.getAttribute("data-option") ?? b.textContent.trim(),
    }));
    nodes.push({
      id: `node-${startIndex + nodes.length}`,
      control: "button_group",
      element: field,
      elements: [field],
      buttons,
      label,
      placeholder: "",
      names,
      rawName: field.getAttribute("name") ?? "",
      rawId: field.id,
      autocomplete: null,
      inputType: "button_group",
      heading,
      groupContext: ctx,
      combinedText,
      options,
      owner: detectEntityOwner([label, ctx, combinedText], heading),
      conditional: isConditionalFollowUp(combinedText),
      sensitive: isSensitiveLabel(combinedText) || isSensitiveLabel(ctx),
      isEmpty: !pressed && !field.checked,
      isPhoneBox: false,
      maxLength: Number.POSITIVE_INFINITY,
    });
  }
  return nodes;
}

function ariaGroupLabel(group: Element): string {
  const ariaLabel = group.getAttribute("aria-label") ?? "";
  if (ariaLabel.trim()) return cleanText(ariaLabel);
  const ids = (group.getAttribute("aria-labelledby") ?? "").split(/\s+/u).filter(Boolean);
  const resolved = ids.map((id) => group.ownerDocument.getElementById(id)?.textContent ?? "").join(" ");
  if (resolved.trim()) return cleanText(resolved);
  const heading = group.closest("[role=listitem]")?.querySelector("[role=heading]")?.textContent ?? "";
  return cleanText(heading || nearbyText(group));
}

// Google Forms and other custom widgets: role="radio" elements with no native radio inside.
function extractAriaRadioGroups(scope: ParentNode, headings: readonly Element[], startIndex: number): FormNode[] {
  const nodes: FormNode[] = [];
  for (const group of scope.querySelectorAll("[role=radiogroup]")) {
    if (group.querySelector("input[type=radio]")) continue;
    const radios = [...group.querySelectorAll<HTMLElement>("[role=radio]")];
    if (radios.length < 2 || !radios.some(isRendered)) continue;
    if (radios.some((r) => r.getAttribute("aria-disabled") === "true")) continue;
    const label = ariaGroupLabel(group);
    const ctx = groupContext(group);
    const options = radios.map((r) => {
      const text = cleanText(r.getAttribute("aria-label") || r.textContent || r.getAttribute("data-value") || "");
      return { text, value: r.getAttribute("data-value") ?? text };
    });
    const combinedText = cleanText(label);
    nodes.push({
      id: `node-${startIndex + nodes.length}`,
      control: "button_group",
      element: radios[0] as unknown as FieldElement,
      elements: [],
      buttons: radios,
      label,
      placeholder: "",
      names: [],
      rawName: "",
      rawId: group.id,
      autocomplete: null,
      inputType: "aria_radio",
      heading: nearestHeading(group, headings),
      groupContext: ctx,
      combinedText,
      options,
      owner: detectEntityOwner([label, ctx, combinedText]),
      conditional: isConditionalFollowUp(combinedText),
      sensitive: isSensitiveLabel(combinedText) || isSensitiveLabel(ctx),
      isEmpty: !radios.some((r) => r.getAttribute("aria-checked") === "true"),
      isPhoneBox: false,
      maxLength: Number.POSITIVE_INFINITY,
    });
  }
  return nodes;
}

// Google Forms dropdowns: a standalone role="listbox" (no input controls it) whose options carry data-value.
function extractAriaListboxes(scope: ParentNode, headings: readonly Element[], startIndex: number): FormNode[] {
  const nodes: FormNode[] = [];
  for (const listbox of scope.querySelectorAll<HTMLElement>("[role=listbox][aria-expanded]")) {
    if (listbox.id && scope.querySelector(`[aria-controls="${CSS.escape(listbox.id)}"]`)) continue;
    if (!isRendered(listbox) || listbox.getAttribute("aria-disabled") === "true") continue;
    const all = [...listbox.querySelectorAll<HTMLElement>("[role=option]")];
    const choices = all.filter((o) => (o.getAttribute("data-value") ?? "").trim() !== "");
    if (choices.length < 2) continue;
    const label = ariaGroupLabel(listbox);
    const ctx = groupContext(listbox);
    const combinedText = cleanText(label);
    nodes.push({
      id: `node-${startIndex + nodes.length}`,
      control: "button_group",
      element: listbox as unknown as FieldElement,
      elements: [],
      buttons: choices,
      label,
      placeholder: "",
      names: [],
      rawName: "",
      rawId: listbox.id,
      autocomplete: null,
      inputType: "aria_listbox",
      heading: nearestHeading(listbox, headings),
      groupContext: ctx,
      combinedText,
      options: choices.map((o) => ({ text: cleanText(o.textContent || ""), value: o.getAttribute("data-value") ?? "" })),
      owner: detectEntityOwner([label, ctx, combinedText]),
      conditional: isConditionalFollowUp(combinedText),
      sensitive: isSensitiveLabel(combinedText) || isSensitiveLabel(ctx),
      isEmpty: !choices.some((o) => o.getAttribute("aria-selected") === "true"),
      isPhoneBox: false,
      maxLength: Number.POSITIVE_INFINITY,
    });
  }
  return nodes;
}

export function extractFormGraph(root: ParentNode, limit = 300): FormGraph {
  const signIn = isSignInForm(root);
  const allElements = collectFieldElements(root, limit);
  const headings = collectHeadings(root);
  const claimed = new Set<FieldElement>();
  const nodes: FormNode[] = [];

  const buttonGroupNodes = extractButtonGroups(root, headings, claimed, 0);
  nodes.push(...buttonGroupNodes);
  nodes.push(...extractAriaRadioGroups(root, headings, nodes.length));
  nodes.push(...extractAriaListboxes(root, headings, nodes.length));

  // Group radio and checkbox sets before walking scalar controls.
  const buttonBuckets = new Map<string | Element, HTMLInputElement[]>();
  const forms = new Map<HTMLFormElement | null, number>();
  for (const el of allElements) {
    if (claimed.has(el) || !isButtonInput(el)) continue;
    const input = el as HTMLInputElement;
    const key = groupKey(input, forms);
    if (key !== undefined) {
      const list = buttonBuckets.get(key) ?? [];
      list.push(input);
      buttonBuckets.set(key, list);
    }
  }

  for (const inputs of buttonBuckets.values()) {
    const first = inputs[0];
    if (!first || inputs.length < 2) continue;
    if (inputs.some((i) => !isEditableField(i))) continue;
    if (!inputs.some((i) => isRenderedOrStyledOver(i) || [...(i.labels ?? [])].some(isRendered))) continue;
    for (const i of inputs) claimed.add(i);

    const isRadio = first.type === "radio";
    const label = cleanText(dropBuilderStubs(groupQuestionLabel(inputs)));
    const names = nameTexts(first);
    const ctx = groupContext(first);
    const heading = nearestHeading(first, headings);
    const combinedText = cleanText([label, ...names].join(" "));
    const options = inputs.map((i) => ({
      text: labelText(i) || i.value,
      value: i.value,
    }));

    nodes.push({
      id: `node-${nodes.length}`,
      control: isRadio ? "radio_group" : "checkbox_group",
      element: first,
      elements: inputs,
      label,
      placeholder: "",
      names,
      rawName: first.getAttribute("name") ?? "",
      rawId: first.id,
      autocomplete: null,
      inputType: first.type,
      heading,
      groupContext: ctx,
      combinedText,
      options,
      owner: detectEntityOwner([label, ctx, combinedText], heading),
      conditional: isConditionalFollowUp(combinedText),
      sensitive: isSensitiveLabel(combinedText) || isSensitiveLabel(ctx),
      isEmpty: !inputs.some((i) => i.checked),
      isPhoneBox: false,
      maxLength: Number.POSITIVE_INFINITY,
    });
  }

  for (const el of allElements) {
    if (claimed.has(el)) continue;
    if (isButtonInput(el)) continue;
    if (!isEditableField(el) || isHelperInput(el)) continue;
    const inputEl = asInputElement(el);
    if (inputEl?.type === "hidden") continue;

    const inputType = inputEl ? inputEl.type.toLowerCase() : el.localName;
    if (inputEl && inputType !== "file" && inputType !== "password" && !TEXT_TYPES.has(inputType)) {
      continue;
    }

    // File inputs in modern ATS (Greenhouse/Ashby) are often visually hidden behind a Dropzone button.
    // A combobox showing its picked value makes its text box transparent (react-select).
    const drawnByPage = el.localName === "select" || (isCombobox(el) && !isEmptyControl(el));
    if (inputType === "file" ? !offersUpload(el) : !(drawnByPage ? isRenderedOrStyledOver(el) : isRendered(el))) continue;

    let control: ControlKind;
    if (inputType === "file") {
      control = "file";
    } else if (el.localName === "select") {
      control = "select";
    } else if (isCombobox(el) && inputType !== "tel") {
      control = "combobox";
    } else {
      control = "text";
    }

    const ac = el.getAttribute("autocomplete");
    const label = cleanText(labelText(el) || nearbyText(el) || labelForName(el));
    const placeholder = cleanText(el.getAttribute("placeholder") ?? "");
    const names = nameTexts(el);
    const ctx = groupContext(el);
    const heading = nearestHeading(el, headings);
    const combinedText = cleanText([label, placeholder, ...names].join(" "));
    const options: ControlOption[] =
      control === "select"
        ? [...(el as HTMLSelectElement).options]
            .map((o) => ({ text: o.text.trim(), value: o.value }))
            .filter((o) => !isOptionPlaceholder(o))
        : [];
    const maxLenRaw = Number.parseInt(el.getAttribute("maxlength") ?? "", 10);
    const maxLength = Number.isNaN(maxLenRaw) || maxLenRaw <= 0 ? Number.POSITIVE_INFINITY : maxLenRaw;

    const sensitive =
      inputType === "password" ||
      isSensitiveAutocomplete(ac) ||
      isSensitiveLabel(combinedText, true) ||
      isSensitiveLabel(ctx, true);

    nodes.push({
      id: `node-${nodes.length}`,
      control,
      element: el,
      elements: [el],
      label,
      placeholder,
      names,
      rawName: el.getAttribute("name") ?? "",
      rawId: el.id,
      autocomplete: ac,
      inputType,
      heading,
      groupContext: ctx,
      combinedText,
      options,
      owner: detectEntityOwner([label, ctx, combinedText], heading),
      conditional: isConditionalFollowUp(combinedText),
      sensitive,
      isEmpty: inputType === "file" ? (inputEl?.files?.length ?? 0) === 0 : isEmptyControl(el),
      isPhoneBox: inputType === "tel",
      maxLength,
    });
  }

  nodes.push(...extractComboTriggers(root, headings, nodes.length));
  nodes.push(...extractDropzones(root, headings, nodes.length));

  // A sign-in form only gets its email field; the password stays with the password manager.
  return { root, signIn, nodes: signIn ? nodes.filter(isAccountEmail) : nodes };
}

function extractComboTriggers(root: ParentNode, headings: readonly Element[], startIndex: number): FormNode[] {
  const nodes: FormNode[] = [];
  for (const trigger of root.querySelectorAll("[role=combobox]")) {
    if (!isComboTrigger(trigger) || !isRendered(trigger)) continue;
    const el = trigger as unknown as FieldElement;
    const label = cleanText(labelText(el) || nearbyText(el));
    const ctx = groupContext(el);
    nodes.push({
      id: `node-${startIndex + nodes.length}`,
      control: "combobox",
      element: el,
      elements: [el],
      label,
      placeholder: "",
      names: [],
      rawName: "",
      rawId: trigger.id,
      autocomplete: null,
      inputType: "combo_trigger",
      heading: nearestHeading(el, headings),
      groupContext: ctx,
      combinedText: label,
      options: [],
      owner: detectEntityOwner([label, ctx, label], nearestHeading(el, headings)),
      conditional: isConditionalFollowUp(label),
      sensitive: isSensitiveLabel(label, true) || isSensitiveLabel(ctx, true),
      isEmpty: trigger.textContent.trim() === "",
      isPhoneBox: false,
      maxLength: Number.POSITIVE_INFINITY,
    });
  }
  return nodes;
}

// The text of the smallest wrapper that holds more than the zone itself: its question.
function enclosingText(zone: Element): string {
  const own = zone.textContent;
  for (let cur = zone.parentElement, depth = 0; cur && depth < 6; cur = cur.parentElement, depth++) {
    const extra = cleanText(cur.textContent.replace(own, " ").replace(/\*/gu, " "));
    if (extra) return extra.length <= 120 ? extra : "";
  }
  return "";
}

const DROPZONE_TEXT = /\bdrop (?:files?|your (?:resume|cv|file))\b|\bclick to (?:browse|upload)\b/iu;

function extractDropzones(root: ParentNode, headings: readonly Element[], startIndex: number): FormNode[] {
  const nodes: FormNode[] = [];
  for (const zone of root.querySelectorAll<HTMLElement>("[role=button]")) {
    if (!DROPZONE_TEXT.test(zone.textContent) || zone.textContent.length > 80 || !isRendered(zone)) continue;
    if (zone.parentElement?.querySelector("input[type=file]")) continue;
    const el = zone as unknown as FieldElement;
    const label = cleanText(labelText(el) || nearbyText(el) || enclosingText(zone));
    const ctx = groupContext(el);
    const heading = nearestHeading(el, headings);
    nodes.push({
      id: `node-${startIndex + nodes.length}`,
      control: "file",
      element: el,
      elements: [el],
      label,
      placeholder: "",
      names: [],
      rawName: "",
      rawId: zone.id,
      autocomplete: null,
      inputType: "file",
      heading,
      groupContext: ctx,
      combinedText: label,
      options: [],
      owner: detectEntityOwner([label, ctx], heading),
      conditional: isConditionalFollowUp(label),
      sensitive: false,
      isEmpty: zone.dataset[DROPPED_MARK] !== "1",
      isPhoneBox: false,
      maxLength: Number.POSITIVE_INFINITY,
    });
  }
  return nodes;
}

function isAccountEmail(node: FormNode): boolean {
  if (node.control !== "text" || node.inputType === "password") return false;
  const ac = node.element.getAttribute("autocomplete")?.toLowerCase().split(/\s+/u) ?? [];
  return node.inputType === "email" || ac.includes("email") || /\be-?mail\b/iu.test(node.label);
}
