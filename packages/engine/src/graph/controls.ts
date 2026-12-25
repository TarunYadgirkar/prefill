export type FieldElement = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

export type ControlKind =
  | "text"
  | "select"
  | "combobox"
  | "radio_group"
  | "checkbox_group"
  | "button_group"
  | "file";

export interface ControlOption {
  text: string;
  value: string;
}

const FIELD_TAGS = new Set(["input", "select", "textarea"]);
const FIELD_SELECTOR = "input, select, textarea";
const SKIPPED_TEXT_TAGS = new Set(["select", "option", "script", "style", "textarea", "input"]);
const HIDDEN_CHARS = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/gu;
const PLACEHOLDER_OPT = /^\s*(?:(?:select|choose|pick|please (?:select|choose)|none selected)\b|-+|\.\.\.)|^\s*$/iu;
const SENTENCE_END = /[.!?:]\s/gu;
const MIN_BOX_SIZE = 4;
const MIN_OPACITY = 0.1;

export function isFieldElement(node: unknown): node is FieldElement {
  return (
    typeof node === "object" &&
    node !== null &&
    "localName" in node &&
    FIELD_TAGS.has(String((node as Element).localName))
  );
}

export function cleanText(raw: string, max = 320): string {
  const squashed = raw
    .replace(HIDDEN_CHARS, " ")
    .replace(/\p{Cs}/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  if (squashed.length <= max) return squashed;
  const qMark = squashed.lastIndexOf("?");
  if (qMark > 0) {
    const start = [...squashed.slice(0, qMark).matchAll(SENTENCE_END)].at(-1);
    const tail = squashed.slice(start ? start.index + start[0].length : 0);
    if (tail.length < squashed.length) return tail.slice(0, max);
  }
  return squashed.slice(0, max);
}

export function isOptionPlaceholder(option: ControlOption): boolean {
  return option.value.trim() === "" || PLACEHOLDER_OPT.test(option.text);
}

export function ownText(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? "";
  if (node instanceof Element && SKIPPED_TEXT_TAGS.has(node.localName)) return "";
  return [...node.childNodes].map(ownText).join(" ");
}

export function shadowRoots(root: ParentNode): ShadowRoot[] {
  const out: ShadowRoot[] = [];
  for (const el of root.querySelectorAll("*")) {
    if (el.shadowRoot !== null) out.push(el.shadowRoot);
  }
  return out;
}

export function collectFieldElements(root: ParentNode, limit = 400): FieldElement[] {
  const own = [...root.querySelectorAll(FIELD_SELECTOR)].filter(isFieldElement).slice(0, limit);
  const out = [...own];
  for (const shadow of shadowRoots(root)) {
    if (out.length >= limit) break;
    out.push(...collectFieldElements(shadow, limit - out.length));
  }
  return out;
}

export function isHelperInput(el: Element): boolean {
  return el.getAttribute("aria-hidden") === "true" && el.getAttribute("tabindex") === "-1";
}

export function isEditableField(el: FieldElement): boolean {
  const control = el as Partial<HTMLInputElement>;
  return control.disabled !== true && control.readOnly !== true;
}

function overflowClips(style: CSSStyleDeclaration): boolean {
  return /hidden|clip/u.test(`${style.overflow} ${style.overflowX} ${style.overflowY}`);
}

export function isRendered(el: Element): boolean {
  return renders(el, false);
}

// Sites make a native radio, checkbox or select transparent and draw their own in its place.
export function isRenderedOrStyledOver(el: Element): boolean {
  return renders(el, true);
}

function renders(el: Element, skipOwnOpacity: boolean): boolean {
  if (el instanceof HTMLElement && el.hidden) return false;
  if (el.localName === "input" && (el as HTMLInputElement).type === "hidden") return false;
  const doc = el.ownerDocument;
  const win = doc.defaultView;
  let opacity = 1;
  let scrolledX = 0;
  let scrolledY = 0;
  // An absolute or fixed box is not clipped by ancestors below its containing block.
  let escapes: "none" | "to-positioned" | "to-viewport" = "none";
  let cur: Element | null = el;
  while (cur !== null) {
    if (cur instanceof HTMLElement && cur.hidden) return false;
    const style = win?.getComputedStyle(cur);
    if (style) {
      if (style.display === "none" || style.visibility === "hidden") return false;
      const own = Number.parseFloat(style.opacity);
      if (!Number.isNaN(own) && !(cur === el && skipOwnOpacity)) opacity *= own;
      if (cur !== el) {
        scrolledX += cur.scrollLeft;
        scrolledY += cur.scrollTop;
        if (escapes === "to-positioned" && (style.position || "static") !== "static") escapes = "none";
        if (escapes === "none" && cur !== doc.body && cur !== doc.documentElement && overflowClips(style)) {
          const clip = cur.getBoundingClientRect();
          if (clip.width < MIN_BOX_SIZE || clip.height < MIN_BOX_SIZE) return false;
        }
      }
      if (style.position === "fixed") escapes = "to-viewport";
      else if (style.position === "absolute" && escapes === "none") escapes = "to-positioned";
    }
    const root: Node = cur.getRootNode();
    cur = cur.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
  }
  if (opacity < MIN_OPACITY) return false;
  const style = win?.getComputedStyle(el);
  if (style) {
    const clipPath = style.getPropertyValue("clip-path");
    const clip = style.getPropertyValue("clip");
    if ((clipPath && clipPath !== "none") || /^rect/u.test(clip)) return false;
  }
  const rect = el.getBoundingClientRect();
  if (rect.width < MIN_BOX_SIZE || rect.height < MIN_BOX_SIZE) return false;
  // Above or left of where the page starts: no amount of scrolling shows it.
  const rtl = win?.getComputedStyle(doc.documentElement).direction === "rtl";
  return rect.bottom + scrolledY > 0 && (rtl || rect.right + scrolledX > 0);
}

const UPLOAD_WORDS =
  /resum|résum|\bcv\b|curr[ií]cul|lebenslauf|upload|attach|browse|drag|drop|\bfiles?\b|datei|hochladen|anhang|anhäng|fichier|joindre|télécharg|parcourir|archivo|adjunt|subir|arquivo|anex|bestand|allega|ファイル|履歴書|文件|简历|파일|이력서/iu;

const BUTTONS = "button, input[type=button], input[type=submit], [role=button]";

function buttonNames(button: Element): string {
  return ["value", "aria-label", "title"].map((name) => button.getAttribute(name) ?? "").join(" ");
}

// Greenhouse, Lever and Ashby hide the file input behind their own button or drop area.
export function offersUpload(input: Element): boolean {
  if (isRendered(input)) return true;
  if ([...((input as HTMLInputElement).labels ?? [])].some(isRendered)) return true;
  let box = input.parentElement;
  for (let level = 0; box !== null && level < 6; level += 1) {
    const walker = input.ownerDocument.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    for (let t = walker.nextNode(); t !== null; t = walker.nextNode()) {
      if (UPLOAD_WORDS.test(t.textContent ?? "") && t.parentElement && isRendered(t.parentElement)) return true;
    }
    const buttons = [...box.querySelectorAll(BUTTONS)];
    if (buttons.some((b) => UPLOAD_WORDS.test(buttonNames(b)) && isRendered(b))) return true;
    if (NEARBY_STOPS.has(box.localName)) return false;
    // A plain button that shares a small box with only this input opens it, whatever its wording or language.
    const isAlone = [...box.querySelectorAll(FIELD_SELECTOR)].every((el) => el === input || el.matches(BUTTONS));
    if (level < 2 && isAlone && buttons.some((b) => (b as HTMLButtonElement).type !== "submit" && isRendered(b))) return true;
    box = box.parentElement;
  }
  return false;
}

// Lever's location box has no ARIA; its results are .dropdown-location rows beside it.
export function isLeverLocation(el: Element): boolean {
  return el.localName === "input" && el.classList.contains("location-input") && el.parentElement?.querySelector(".dropdown-results") != null;
}

export function isCombobox(el: Element): el is HTMLInputElement {
  if (el.localName !== "input") return false;
  const ac = el.getAttribute("aria-autocomplete")?.toLowerCase();
  return (
    isLeverLocation(el) ||
    el.getAttribute("role")?.toLowerCase() === "combobox" ||
    ac === "list" ||
    ac === "both" ||
    el.getAttribute("aria-haspopup")?.toLowerCase() === "listbox"
  );
}

// Airtable-style select: a focusable role="combobox" box (no input inside) that opens a search field and listbox.
export function isComboTrigger(el: Element): boolean {
  return (
    el.localName !== "input" &&
    el.getAttribute("role")?.toLowerCase() === "combobox" &&
    el.hasAttribute("tabindex") &&
    el.getAttribute("aria-disabled") !== "true" &&
    el.querySelector(FIELD_SELECTOR) === null
  );
}

export function isComboboxEmpty(input: HTMLInputElement): boolean {
  if (input.localName !== "input") return input.textContent.trim() === "";
  if (input.value.trim() !== "") return false;
  if (!input.id) return true;
  const root = input.getRootNode();
  const finder = root instanceof ShadowRoot ? root : input.ownerDocument;
  const prefix = `react-select-${input.id}-`;
  const parts = finder.querySelector(`[id^="${CSS.escape(prefix)}"]`);
  return parts === null || finder.getElementById(`${prefix}placeholder`) !== null;
}

export function isEmptyControl(el: FieldElement): boolean {
  if (el.localName === "select") {
    const select = el as HTMLSelectElement;
    const opt = select.selectedOptions[0];
    return opt === undefined || isOptionPlaceholder({ text: opt.text, value: opt.value });
  }
  if (isCombobox(el) || isComboTrigger(el)) return isComboboxEmpty(el as HTMLInputElement);
  return el.value.trim() === "";
}

function labelledByText(el: Element): string {
  const ids = (el.getAttribute("aria-labelledby") ?? "").split(/\s+/u).filter(Boolean);
  if (ids.length === 0) return "";
  const root = el.getRootNode();
  if (!("getElementById" in root)) return "";
  const finder = root as Document | ShadowRoot;
  return ids.map((id) => {
    const found = finder.getElementById(id);
    return found ? ownText(found) : "";
  }).join(" ");
}

export function labelForName(el: Element): string {
  const name = el.getAttribute("name") ?? "";
  if (!name) return "";
  return el.ownerDocument.querySelector(`label[for="${CSS.escape(name)}"]`)?.textContent ?? "";
}

function wordsNorm(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

// A label wrapping its field's box also wraps the box's buttons, menus and error text (Lever).
function labelOwnText(label: HTMLLabelElement, el: Element): string {
  const box = [...label.children].find((c) => c !== el && c.contains(el));
  if (!box) return ownText(label);
  const outside = [...label.childNodes].filter((n) => n !== box).map(ownText).join(" ");
  return outside.trim() ? outside : ownText(label);
}

// Microsoft Forms reads each question's type aloud ("Single line text.", "Single choice.").
const FORM_BUILDER_STUBS = /(?:single line text|multiple lines? text|single choice|multiple choices?|date picker|required to answer)\.?/giu;

export function dropBuilderStubs(text: string): string {
  const stripped = text.replace(FORM_BUILDER_STUBS, " ");
  // Only Microsoft Forms' own labels carry the question number in front ("17Highest Degree").
  return stripped === text ? text : stripped.replace(/^\s*\d{1,3}\.?\s*(?=\p{L})/u, "");
}
const STUB_ARIA_LABEL = /^(?:your answer|answer|enter (?:text|here|your answer)|type here|type your answer here|text ?box)$/iu;

export function labelText(el: FieldElement): string {
  const labels = [...(el.labels ?? [])].map((l) => labelOwnText(l, el)).join(" ");
  const named = [labels, labelledByText(el)];
  const aria = el.getAttribute("aria-label") ?? "";
  // Google Forms marks every answer box aria-label="Your answer"; next to a real label it says nothing.
  const parts = named.some((p) => p.trim()) && STUB_ARIA_LABEL.test(aria.trim()) ? named : [...named, aria];
  const kept: string[] = [];
  for (const part of parts) {
    const norm = wordsNorm(part);
    if (!norm) continue;
    if (kept.some((existing) => ` ${wordsNorm(existing)} `.includes(` ${norm} `))) continue;
    kept.push(part);
  }
  return cleanText(dropBuilderStubs(kept.join(" ")));
}

const NEARBY_STOPS = new Set(["form", "fieldset", "body", "html"]);

function textBefore(node: Element): string | undefined {
  for (let sib = node.previousElementSibling; sib !== null; sib = sib.previousElementSibling) {
    if (FIELD_TAGS.has(sib.localName) || sib.querySelector(FIELD_SELECTOR) !== null) return "";
    const text = cleanText(ownText(sib));
    if (text) return text;
  }
  return undefined;
}

export function nearbyText(el: Element): string {
  let cur: Element | null = el;
  for (let level = 0; cur !== null && level < 4; level += 1) {
    const found = textBefore(cur);
    if (found !== undefined) return found;
    cur = cur.parentElement;
    if (cur !== null && NEARBY_STOPS.has(cur.localName)) return "";
  }
  return "";
}

function lastWordsBefore(node: Element): string {
  const rootNode = node.getRootNode();
  const root = rootNode instanceof ShadowRoot ? rootNode : node.ownerDocument.body;
  if (!root) return "";
  const walker = node.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  walker.currentNode = node;
  for (let t = walker.previousNode(); t !== null; t = walker.previousNode()) {
    if (/\p{L}{3}/u.test(t.textContent ?? "")) return t.textContent ?? "";
  }
  return "";
}

export function groupContext(el: Element): string {
  const group = el.parentElement?.closest("[role=group], fieldset");
  const groupParts: string[] = [];
  if (group) {
    if (group.localName === "fieldset") {
      groupParts.push(group.querySelector("legend")?.textContent ?? "");
    }
    groupParts.push(labelledByText(group), group.getAttribute("aria-label") ?? "", lastWordsBefore(group));
  }
  const region = el.parentElement?.closest("[role=region]");
  if (region) {
    groupParts.push(labelledByText(region), region.getAttribute("aria-label") ?? "");
  }
  return cleanText(groupParts.join(" "));
}

export function splitNames(raw: readonly string[]): string[] {
  const out = new Set<string>();
  for (const item of raw) {
    if (!item) continue;
    out.add(item);
    const split = item
      .replace(/([a-z])([A-Z])/gu, "$1 $2")
      .replace(/([A-Za-z])(\d)/gu, "$1 $2")
      .replace(/[_\-[\].]+/gu, " ")
      .toLowerCase()
      .trim();
    if (split) out.add(split);
  }
  return [...out];
}

export function nameTexts(el: FieldElement): string[] {
  return splitNames([el.getAttribute("name") ?? "", el.id].filter(Boolean));
}

export function collectHeadings(root: ParentNode): Element[] {
  return [...root.querySelectorAll("h1, h2, h3, h4, h5, h6, [role=heading], legend")];
}

function headingLevel(heading: Element): number {
  const tag = /^h([1-6])$/u.exec(heading.localName);
  if (tag) return Number(tag[1]);
  return Number(heading.getAttribute("aria-level")) || 2;
}

export function nearestHeading(el: Element, headings: readonly Element[]): string | undefined {
  const before: Element[] = [];
  for (const heading of headings) {
    if ((heading.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) === 0) break;
    before.push(heading);
  }
  const last = before.at(-1);
  if (!last) return undefined;
  // Builders like Tally put each question in an h3; the h2 above it names the section ("Emergency Contact").
  const level = headingLevel(last);
  const section = level >= 3 ? [...before].reverse().find((h) => headingLevel(h) < level && headingLevel(h) > 1) : undefined;
  const text = cleanText([section?.textContent ?? "", last.textContent ?? ""].join(" "), 160);
  return text || undefined;
}
