import { isSensitiveAutocomplete, isSensitiveLabel, isSignInForm } from "../schema/secrets";
import {
  backingSelect,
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
  looseLabel,
  nameTexts,
  nearbyText,
  nearestHeading,
  offersUpload,
  ownText,
  uploadLabel,
  type ControlKind,
  type ControlOption,
  type FieldElement,
} from "./controls";
import { DROPPED_MARK } from "../actuators/fileDriver";
import {
  detectEntityOwner,
  isBareContactDetail,
  isConditionalFollowUp,
  namesSomeonesContact,
  type EntityOwner,
} from "./entityContext";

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
const FIELDS = "input:not([type=hidden]), select, textarea";
const GROUPS = "[role=radiogroup], [role=group], fieldset";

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

function isOptionLabel(node: Node, inputs: readonly HTMLInputElement[]): boolean {
  return node instanceof HTMLLabelElement && inputs.some((i) => node.contains(i) || (i.id !== "" && node.htmlFor === i.id));
}

function holdsOption(node: Node, inputs: readonly HTMLInputElement[]): boolean {
  if (inputs.some((i) => node.contains(i)) || isOptionLabel(node, inputs)) return true;
  return node instanceof Element && [...node.querySelectorAll("label")].some((l) => isOptionLabel(l, inputs));
}

// The words of a box that also holds the options, without the options.
function textAroundOptions(box: Element, inputs: readonly HTMLInputElement[]): string {
  const words = (node: Node): string => {
    if (!holdsOption(node, inputs)) return ownText(node);
    return isOptionLabel(node, inputs) ? "" : [...node.childNodes].map(words).join(" ");
  };
  return cleanText([...box.childNodes].map(words).join(" "));
}

const STOCK_GROUP_NAME = /^\W*(?:options?|answers?|choices?|(?:radio|check ?box)(?:es)?(?: ?(?:group|buttons?))?)\W*$/iu;

function groupName(group: Element, inputs: readonly HTMLInputElement[]): string {
  if (group.localName === "fieldset") {
    const legend = cleanText(group.querySelector("legend")?.textContent ?? "");
    if (legend) return legend;
    const title = [...group.children].find((c) => c.localName === "label" && !isOptionLabel(c, inputs));
    if (title?.textContent.trim()) return cleanText(title.textContent);
  }
  const ariaLabel = cleanText(group.getAttribute("aria-label") ?? "");
  if (ariaLabel) return ariaLabel;
  const ids = (group.getAttribute("aria-labelledby") ?? "").split(/\s+/u).filter(Boolean);
  return cleanText(ids.map((id) => group.ownerDocument.getElementById(id)?.textContent ?? "").join(" "));
}

function holdsOtherChoices(group: Element, inputs: readonly HTMLInputElement[]): boolean {
  return [...group.querySelectorAll<HTMLInputElement>("input[type=radio], input[type=checkbox]")].some((i) => !inputs.includes(i));
}

function hasOwnLabel(input: HTMLInputElement): boolean {
  return labelText(input) !== "";
}

// The question written at the top of the box that holds the options (X's careers site).
function questionInBox(box: Element, inputs: readonly HTMLInputElement[]): string {
  const first = inputs[0]!;
  // Without option labels, words before the first option may be its answer.
  if (!hasOwnLabel(first)) return "";
  let lead = "";
  for (const node of box.childNodes) {
    if (holdsOption(node, inputs)) break;
    lead += ` ${ownText(node)}`;
  }
  return cleanText(lead);
}

function groupQuestionLabel(inputs: readonly HTMLInputElement[]): string {
  const first = inputs[0];
  if (!first) return "";
  const byName = first.name ? first.ownerDocument.querySelector(`label[for="${CSS.escape(first.name)}"]`) : null;
  // Paylocity's label wraps the options along with the question.
  if (byName && (!isOptionLabel(byName, inputs) || inputs.every((i) => byName.contains(i)))) {
    const question = textAroundOptions(byName, inputs);
    if (question) return question;
  }

  const box = groupBox(inputs);
  let sectionName = "";
  for (let group = first.closest(GROUPS); group !== null; group = group.parentElement?.closest(GROUPS) ?? null) {
    const name = groupName(group, inputs);
    if (!name || STOCK_GROUP_NAME.test(name)) continue;
    if (!holdsOtherChoices(group, inputs)) return name;
    // It wraps several questions, so it names their section ("3. Questions"), not this one.
    sectionName = name;
    break;
  }
  if (!box) return sectionName;
  const inside = questionInBox(box, inputs);
  if (inside && !isOptionPlaceholder({ text: inside, value: inside })) return inside;
  return nearbyText(box) || inside || sectionName;
}

function optionText(input: HTMLInputElement): string {
  return labelText(input) || input.value;
}

function isYesNo(inputs: readonly HTMLInputElement[]): boolean {
  return inputs.length === 2 && inputs.map((i) => optionText(i).trim().toLowerCase()).sort().join() === "no,yes";
}

// JazzHR builds a Yes/No question from two checkboxes with a name each.
function yesNoBox(input: HTMLInputElement): Element | undefined {
  for (let box = input.parentElement, up = 0; box !== null && up < 4; box = box.parentElement, up += 1) {
    const boxes = [...box.querySelectorAll<HTMLInputElement>("input[type=checkbox], input[type=radio]")];
    if (boxes.length > 1) return isYesNo(boxes) && boxes[0]!.name !== boxes[1]!.name ? box : undefined;
  }
  return undefined;
}

function groupKey(input: HTMLInputElement, forms: Map<HTMLFormElement | null, number>): string | Element | undefined {
  const group = input.parentElement?.closest(GROUPS) ?? undefined;
  if (input.type === "checkbox") {
    // Ashby names each checkbox after its own answer, so the name says nothing about the question.
    if (group && input.name && input.name.trim() === labelText(input)) return group;
    const pair = yesNoBox(input);
    if (pair) return pair;
  }
  if (input.name) {
    if (!forms.has(input.form)) forms.set(input.form, forms.size);
    return `${String(forms.get(input.form))}:${input.type}:${input.name}`;
  }
  return group;
}

// JazzHR writes each answer as bare text after its radio.
function textAfter(input: HTMLInputElement): string {
  const parts: string[] = [];
  for (let node = input.nextSibling; node !== null; node = node.nextSibling) {
    if (node instanceof Element && (node.localName === "br" || node.matches(FIELDS) || node.querySelector(FIELDS))) break;
    parts.push(ownText(node));
  }
  return cleanText(parts.join(" "));
}

function optionTexts(inputs: readonly HTMLInputElement[]): string[] {
  const parent = inputs[0]!.parentElement!;
  // Text before the first option means the answers come before their boxes.
  const before = [...parent.childNodes].slice(0, [...parent.childNodes].indexOf(inputs[0]!));
  const isBare = !inputs.some(hasOwnLabel) && !before.some((node) => ownText(node).trim());
  return inputs.map((i) => (isBare && textAfter(i)) || optionText(i));
}

// "Employment eligibility verification" and "after the expiration of any work authorization" are not card or code fields.
const WORK_QUESTION = /\bwork\b|\bemploy/iu;
const WORK_PAPERS = /\bverification\b(?!\W*code)|\bexpir(?:es?|ed|y|ation)\b(?!\W*date)/giu;

function isSensitiveChoice(text: string): boolean {
  return isSensitiveLabel(WORK_QUESTION.test(text) ? text.replace(WORK_PAPERS, " ") : text);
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

function isSiteSearch(el: HTMLInputElement): boolean {
  return el.type === "search" && el.closest("[role=search], header, nav") !== null;
}

// Sites put these tokens on ordinary boxes to stop browser autofill (Paycom, Eightfold). They guard passwords and
// codes, so one is dropped only when the box's whole label names something else.
const EMAIL_LABEL = /^\W*(?:(?:confirm|re-?enter|verify|your|personal)\s+)*e-?mail(?:\s+address)?\W*(?:required)?\W*$/iu;
const PLAIN_DETAIL =
  /^\W*(?:(?:legal|current|home|mailing|permanent|your)\s+)*(?:(?:first|last|middle|full|given|family|preferred)\s+name|(?:street\s+)?address(?:\s+line\s*[12])?|city|state|country|zip(?:\W+postal)?(?:\s+code)?|postal\s+code|(?:mobile\s+|cell\s+)?phone(?:\s+number)?|linkedin(?:\s+(?:profile|url))*|(?:personal\s+)?website|company(?:\s+name)?|job\s+title)\W*(?:required)?\W*$/iu;

function isMisusedToken(el: FieldElement, label: string): boolean {
  const token = el.getAttribute("autocomplete")?.toLowerCase().trim().split(/\s+/u).at(-1);
  if (el.localName !== "textarea" && !["text", "email", "tel", "url"].includes(el.type)) return false;
  if (token === "new-password") return EMAIL_LABEL.test(label);
  if (token !== "one-time-code") return false;
  // Phenom marks its essay boxes this way too.
  if (el.localName === "textarea") return !/\bcode\b/iu.test(label);
  const { maxLength } = el as HTMLInputElement;
  return (maxLength < 0 || maxLength >= 10) && PLAIN_DETAIL.test(label);
}

// HubSpot keeps the "state" property's name and token when its author relabels the box "Professional body".
function isReusedForAnotherQuestion(el: FieldElement, label: string): boolean {
  const token = el.getAttribute("autocomplete")?.toLowerCase().trim() ?? "";
  return /^(?:address-level1|country(?:-name)?)$/u.test(token) && /\b(?:number|body|membership)\b/iu.test(label) &&
    !nameTexts(el).some((name) => isSensitiveLabel(name, true));
}

// "Emergency Contact" [ ] "Phone" [ ]: the bare second box asks about the first one's person.
function continuesSomeonesContact(previous: FormNode | undefined, label: string, el: FieldElement, nodes: readonly FormNode[]): boolean {
  if (previous?.owner !== "other_person" || !isBareContactDetail(label)) return false;
  if (!namesSomeonesContact(previous.label) && !isBareContactDetail(previous.label)) return false;
  if (nodes.some((n) => n.owner === "self" && n.control === "text" && n.label === label)) return true;
  let row = previous.element.parentElement;
  while (row !== null && !row.contains(el)) row = row.parentElement;
  return row !== null && !row.matches("form, body, fieldset") && row.querySelectorAll(FIELDS).length <= 3;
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

    const isSingleChoice = first.type === "radio" || isYesNo(inputs);
    const label = cleanText(dropBuilderStubs(groupQuestionLabel(inputs)));
    const names = inputs.every((i) => i.name === first.name) ? nameTexts(first) : [];
    const ctx = groupContext(first);
    const heading = nearestHeading(first, headings);
    const combinedText = cleanText([label, ...names].join(" "));
    const texts = optionTexts(inputs);
    const options = inputs.map((i, at) => ({
      text: texts[at]!,
      value: i.value,
    }));

    nodes.push({
      id: `node-${nodes.length}`,
      control: isSingleChoice ? "radio_group" : "checkbox_group",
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
      sensitive: isSensitiveChoice(combinedText) || isSensitiveChoice(ctx),
      isEmpty: !inputs.some((i) => i.checked),
      isPhoneBox: false,
      maxLength: Number.POSITIVE_INFINITY,
    });
  }

  let previous: FormNode | undefined;
  for (const el of allElements) {
    if (claimed.has(el)) continue;
    if (isButtonInput(el)) continue;
    if (!isEditableField(el) || isHelperInput(el)) continue;
    const inputEl = asInputElement(el);
    if (inputEl?.type === "hidden") continue;

    const inputType = inputEl ? inputEl.type.toLowerCase() : el.localName;
    const isTyped = TEXT_TYPES.has(inputType) || inputType === "password" || (isCombobox(el) && !isSiteSearch(el));
    if (inputEl && inputType !== "file" && !isTyped) continue;

    // File inputs in modern ATS (Greenhouse/Ashby) are often visually hidden behind a Dropzone button.
    // A combobox makes its text box transparent while it shows a picked value (react-select) or takes no typing (Ant).
    const drawnByPage = el.localName === "select" || (isCombobox(el) && (el.readOnly || !isEmptyControl(el)));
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

    const label = cleanText(
      inputType === "file" ? uploadLabel(el) : labelText(el) || looseLabel(el) || nearbyText(el) || labelForName(el),
    );
    const placeholder = cleanText(el.getAttribute("placeholder") ?? "");
    const isReused = isReusedForAnotherQuestion(el, label);
    const names = isReused ? [] : nameTexts(el);
    const ac = isReused || isMisusedToken(el, label || placeholder) ? null : el.getAttribute("autocomplete");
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

    // A box that names your CV is yours, whatever the page says around it ("CV, reference letter or transcript").
    const isOwnCv = inputType === "file" && /r[eé]sum[eé]|\bcv\b|lebenslauf|curriculum vitae/iu.test(combinedText);
    const owner = isOwnCv ? detectEntityOwner([label, combinedText]) : detectEntityOwner([label, ctx, combinedText], heading);

    const sensitive =
      inputType === "password" ||
      isSensitiveAutocomplete(ac) ||
      isSensitiveLabel(combinedText, true) ||
      (!isOwnCv && isSensitiveLabel(ctx, true));

    const node: FormNode = {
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
      owner: owner === "self" && continuesSomeonesContact(previous, label, el, nodes) ? "other_person" : owner,
      conditional: isConditionalFollowUp(combinedText),
      sensitive,
      isEmpty: inputType === "file" ? (inputEl?.files?.length ?? 0) === 0 : isEmptyControl(el),
      isPhoneBox: inputType === "tel",
      maxLength,
    };
    nodes.push(node);
    previous = node;
  }

  nodes.push(...extractComboTriggers(root, headings, nodes.length));
  nodes.push(...extractDropzones(root, headings, nodes.length));

  // A sign-in form only gets its email field; the password stays with the password manager.
  return { root, signIn, nodes: signIn ? nodes.filter(isAccountEmail) : nodes };
}

function triggerLabel(trigger: Element, select: HTMLSelectElement | undefined): string {
  const el = trigger as unknown as FieldElement;
  if (trigger.localName !== "button") return labelText(el);
  const labels = [...(select?.labels ?? []), ...(el.labels ?? [])].map(ownText).join(" ");
  // A button's own name also reads out the value it shows ("State -Select-").
  return labels.trim() ? labels : labelText(el).replace(cleanText(trigger.textContent), " ");
}

function extractComboTriggers(root: ParentNode, headings: readonly Element[], startIndex: number): FormNode[] {
  const nodes: FormNode[] = [];
  for (const trigger of root.querySelectorAll("[role=combobox], button[aria-haspopup=listbox]")) {
    if (!isComboTrigger(trigger) || !isRendered(trigger)) continue;
    const el = trigger as unknown as FieldElement;
    const select = backingSelect(trigger);
    const label = cleanText(triggerLabel(trigger, select) || nearbyText(el));
    const names = select ? nameTexts(select) : [];
    const combinedText = cleanText([label, ...names].join(" "));
    const ctx = groupContext(el);
    nodes.push({
      id: `node-${startIndex + nodes.length}`,
      control: "combobox",
      element: el,
      elements: [el],
      label,
      placeholder: "",
      names,
      rawName: select?.name ?? "",
      rawId: trigger.id,
      autocomplete: null,
      inputType: "combo_trigger",
      heading: nearestHeading(el, headings),
      groupContext: ctx,
      combinedText,
      options: [],
      owner: detectEntityOwner([label, ctx, combinedText], nearestHeading(el, headings)),
      conditional: isConditionalFollowUp(combinedText),
      sensitive: isSensitiveLabel(combinedText, true) || isSensitiveLabel(ctx, true),
      isEmpty: isEmptyControl(el),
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
