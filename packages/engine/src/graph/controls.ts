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
// "Choose not to disclose" is an answer.
const PLACEHOLDER_OPT = /^\s*(?:(?:select|choose|pick|please (?:select|choose))\b(?! not\b)|none selected\b|[-–—]+|\.\.\.)|^\s*$/iu;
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

const NOT_TYPED = new Set(["radio", "checkbox", "file"]);

export function isHelperInput(el: Element): boolean {
  if (el.getAttribute("tabindex") !== "-1") return false;
  if (el.getAttribute("aria-hidden") === "true") return true;
  // Spam traps hide a text box's wrapper instead (BambooHR); widgets do the same to native radios and files.
  const isTyped = el.localName === "textarea" || (el.localName === "input" && !NOT_TYPED.has((el as HTMLInputElement).type));
  return isTyped && el.closest("[aria-hidden=true]") !== null;
}

export function isEditableField(el: FieldElement): boolean {
  const control = el as Partial<HTMLInputElement>;
  // A dropdown you can only pick from marks its text box readonly.
  return control.disabled !== true && (control.readOnly !== true || isCombobox(el));
}

function overflowClips(style: CSSStyleDeclaration): boolean {
  return /hidden|clip/u.test(`${style.overflow} ${style.overflowX} ${style.overflowY}`);
}

function clipsSideways(style: CSSStyleDeclaration): boolean {
  return /hidden|clip/u.test(style.overflowX || style.overflow);
}

function isOverflowVisible(style: CSSStyleDeclaration): boolean {
  return /^(?:|visible)$/u.test(style.overflow) && /^(?:|visible)$/u.test(style.overflowX) && /^(?:|visible)$/u.test(style.overflowY);
}

export function isRendered(el: Element): boolean {
  return renders(el, false);
}

// Sites make a native radio, checkbox or select transparent and draw their own in its place.
export function isRenderedOrStyledOver(el: Element): boolean {
  return renders(el, true);
}

function tooSmall(rect: DOMRect): boolean {
  return rect.width < MIN_BOX_SIZE || rect.height < MIN_BOX_SIZE;
}

// react-select shrinks its empty text box to one space, or to nothing when it takes no typing.
// The person sees the box drawn around it.
function drawnBox(el: Element): Element {
  let box = el;
  for (let up = 0; up < 3 && isCombobox(el) && tooSmall(box.getBoundingClientRect()); up += 1) {
    if (!box.parentElement) break;
    box = box.parentElement;
  }
  return box;
}

const NO_COLOR = /^(?:|transparent|rgba\(.*,\s*0\))$/u;

// A text box that is itself out of sight counts only when the page draws a field for it: a border, fill or shadow
// around it alone. Otherwise a page could collect answers in boxes the person never sees.
function hasDrawnField(el: Element): boolean {
  const win = el.ownerDocument.defaultView!;
  for (let box = el.parentElement, up = 0; box !== null && up < 6 && holdsOnly(box, el); box = box.parentElement, up += 1) {
    if (box.matches("form, body") || box.getBoundingClientRect().height > 160) return false;
    const style = win.getComputedStyle(box);
    const isBordered = ["top", "right", "bottom", "left"].some((side) =>
      Number.parseFloat(style.getPropertyValue(`border-${side}-width`)) > 0 &&
      !/^(?:|none|hidden)$/u.test(style.getPropertyValue(`border-${side}-style`)) &&
      !NO_COLOR.test(style.getPropertyValue(`border-${side}-color`)));
    if (isBordered || !NO_COLOR.test(style.backgroundColor) || !/^(?:|none)$/u.test(style.boxShadow)) return true;
  }
  return false;
}

// Text the page shows where a transparent select is ("Select...").
function hasStandIn(el: Element): boolean {
  for (let box = el.parentElement, up = 0; box !== null && up < 3 && holdsOnly(box, el); box = box.parentElement, up += 1) {
    if (box.matches("form, body")) return false;
    const isStandIn = (part: Element): boolean => {
      const label = part.closest("label");
      return !el.contains(part) && (label === null || label.contains(el)) && ownText(part).trim() !== "" && !part.contains(el) && isRendered(part);
    };
    if ([...box.querySelectorAll("*")].some(isStandIn)) return true;
  }
  return false;
}

function renders(el: Element, styledOver: boolean): boolean {
  if (el instanceof HTMLElement && el.hidden) return false;
  if (el.localName === "input" && (el as HTMLInputElement).type === "hidden") return false;
  const doc = el.ownerDocument;
  const win = doc.defaultView;
  const box = drawnBox(el);
  const isFaded = styledOver && Number.parseFloat(win?.getComputedStyle(el).opacity || "1") < MIN_OPACITY;
  if (isCombobox(el) && (box !== el || isFaded) && !hasDrawnField(el)) return false;
  if (el.localName === "select" && isFaded && !hasDrawnField(el) && !hasStandIn(el)) return false;
  const rect = box.getBoundingClientRect();
  if (tooSmall(rect)) return false;
  // Where the box is on screen, or can be scrolled to within its ancestors.
  let { left, right, top, bottom } = rect;
  const skipOwnOpacity = styledOver || box !== el;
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
        if (escapes !== "to-viewport") {
          scrolledX += cur.scrollLeft;
          scrolledY += cur.scrollTop;
        }
        if (escapes === "to-positioned" && (style.position || "static") !== "static") escapes = "none";
        if (escapes === "none" && cur !== doc.body && cur !== doc.documentElement && !isOverflowVisible(style)) {
          const frame = cur.getBoundingClientRect();
          if (overflowClips(style) && tooSmall(frame)) return false;
          // A page may scroll a clipped box up and down by script, but a step beside the one in view is not shown yet.
          const isCut = clipsSideways(style);
          left = isCut ? Math.max(left, frame.left) : frame.left;
          right = isCut ? Math.min(right, frame.right) : frame.right;
          if (left >= right) return false;
          ({ top, bottom } = frame);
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
  // Above or left of where the page starts: no amount of scrolling shows it.
  const rtl = win?.getComputedStyle(doc.documentElement).direction === "rtl";
  if (rect.bottom + scrolledY <= 0 || (!rtl && rect.right + scrolledX <= 0)) return false;
  const width = Math.max(win?.innerWidth ?? 0, doc.documentElement.clientWidth);
  const height = Math.max(win?.innerHeight ?? 0, doc.documentElement.clientHeight);
  if (escapes === "to-viewport") return right > 0 && left < width && bottom > 0 && top < height;
  // Nobody scrolls a page a whole screen to the right to find a question.
  const isPageCut = [doc.documentElement, doc.body].some((page) => win && clipsSideways(win.getComputedStyle(page)));
  return rtl || left < width * (isPageCut ? 1 : 2);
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
  if (isListButton(el)) return true;
  return (
    el.localName !== "input" &&
    el.getAttribute("role")?.toLowerCase() === "combobox" &&
    el.hasAttribute("tabindex") &&
    el.getAttribute("aria-disabled") !== "true" &&
    el.querySelector(FIELD_SELECTOR) === null
  );
}

// The native select some of these buttons keep in step, out of sight.
export function backingSelect(button: Element): HTMLSelectElement | undefined {
  for (let box = button.parentElement, up = 0; box !== null && up < 3; box = box.parentElement, up += 1) {
    const select = box.querySelector<HTMLSelectElement>(":scope > select");
    if (select) return isRendered(select) ? undefined : select;
  }
  return undefined;
}

// BambooHR and Workday open a dropdown from a plain button. Toolbars and language menus do too, but no label names those.
function isListButton(el: Element): el is HTMLButtonElement {
  if (el.localName !== "button" || el.getAttribute("aria-haspopup")?.toLowerCase() !== "listbox") return false;
  const button = el as HTMLButtonElement;
  if (button.disabled || el.getAttribute("aria-disabled") === "true") return false;
  // Clicking this one would send the form.
  if (button.form && button.type === "submit") return false;
  return button.labels.length > 0 || backingSelect(el) !== undefined;
}

function holdsOnly(box: Element, field: Element): boolean {
  return [...box.querySelectorAll(FIELD_SELECTOR)].every((el) => el === field || (el as HTMLInputElement).type === "hidden");
}

function smallestBoxWith(field: Element, selector: string): Element | undefined {
  for (let box = field.parentElement, up = 0; box !== null && up < 6 && holdsOnly(box, field); box = box.parentElement, up += 1) {
    if ([...box.querySelectorAll(selector)].some((el) => el !== field)) return box;
  }
  return undefined;
}

const REACT_SELECT_PART = "[id^=react-select-]";
// Class names from react-select, which Paylocity's own dropdown copies.
const PICKED_VALUE = "[class*=single-value], [class*=singleValue], [class*=multi-value], [class*=multiValue]";

function isPlaceholderText(text: string): boolean {
  return isOptionPlaceholder({ text, value: text });
}

export function isComboboxEmpty(input: HTMLInputElement): boolean {
  if (input.localName !== "input") return isPlaceholderText(cleanText(input.textContent));
  if (input.value.trim() !== "") return false;
  const picked = smallestBoxWith(input, PICKED_VALUE)?.querySelector(PICKED_VALUE);
  if (picked) return isPlaceholderText(cleanText(picked.textContent));
  const widget = smallestBoxWith(input, REACT_SELECT_PART);
  if (!widget || widget.querySelector(`${REACT_SELECT_PART}[id$=-placeholder]`)) return true;
  const shown = [...widget.childNodes].filter((n) => !(n instanceof Element && n.matches(`${REACT_SELECT_PART}, [aria-live]`)));
  return isPlaceholderText(cleanText(shown.map(ownText).join(" ")));
}

export function isEmptyControl(el: FieldElement): boolean {
  if (el.localName === "select") {
    const select = el as HTMLSelectElement;
    const opt = select.options[select.selectedIndex];
    return opt === undefined || isOptionPlaceholder({ text: opt.text, value: opt.value });
  }
  if (isCombobox(el) || isComboTrigger(el)) return isComboboxEmpty(el as HTMLInputElement);
  // "+31" in a phone box is the page's default country, not something the person typed.
  if (el.type === "tel" && /^\+\d{1,4}$/u.test(el.value.trim())) return true;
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
const FORM_BUILDER_STUBS = /(?:single line text|multi(?:ple)?[- ]?lines? text|single choice|multiple choices?|date picker|required to answer)\.?/giu;

export function dropBuilderStubs(text: string): string {
  const stripped = text.replace(FORM_BUILDER_STUBS, " ");
  // Only Microsoft Forms' own labels carry the question number in front ("17Highest Degree").
  return stripped === text ? text : stripped.replace(/^\s*\d{1,3}\.?\s*(?=\p{L})/u, "");
}
const STUB_ARIA_LABEL = /^(?:your answer|answer|enter (?:text|here|your answer)|type here|type your answer here|text ?box)$/iu;

export function labelText(el: FieldElement): string {
  const labels = [...new Set(el.labels ?? [])].map((l) => labelOwnText(l, el)).join(" ");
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

// Zoho ties a label to its box only by id ("crc-label-" + the name of the box, or the id of what wraps it); Kula only by the group both sit in.
export function looseLabel(el: Element): string {
  const root = el.getRootNode() as ParentNode;
  const keys = [el.getAttribute("name") ?? ""];
  for (let box = el.parentElement; box !== null && holdsOnly(box, el); box = box.parentElement) keys.push(box.id);
  for (const key of keys.filter(Boolean)) {
    const byId = [...root.querySelectorAll(`label[id$="${CSS.escape(key)}"]:not([for])`)].find((l) =>
      /label[-_]?$/iu.test(l.id.slice(0, -key.length)),
    );
    if (byId) return ownText(byId);
  }
  const group = el.closest("[role=group]");
  const labels = group && holdsOnly(group, el) ? group.querySelectorAll("label") : [];
  return labels.length === 1 ? ownText(labels[0]!) : "";
}

const NEARBY_STOPS = new Set(["form", "fieldset", "body", "html"]);

function textBefore(node: Element, skip?: (text: string) => boolean): string | undefined {
  for (let sib = node.previousElementSibling; sib !== null; sib = sib.previousElementSibling) {
    if (FIELD_TAGS.has(sib.localName) || sib.querySelector(FIELD_SELECTOR) !== null) return "";
    const text = cleanText(ownText(sib));
    if (text && !skip?.(text)) return text;
  }
  return undefined;
}

export function nearbyText(el: Element, skip?: (text: string) => boolean): string {
  // Text inside a dropdown is its placeholder or its picked value.
  let cur: Element | null = (isCombobox(el) && smallestBoxWith(el, REACT_SELECT_PART)) || el;
  for (let level = 0; cur !== null && level < 4; level += 1) {
    const found = textBefore(cur, skip);
    if (found !== undefined) return found;
    cur = cur.parentElement;
    if (cur !== null && NEARBY_STOPS.has(cur.localName)) return "";
  }
  return "";
}

const UPLOAD_CHROME =
  /\b(?:upload|select|choose|attach|browse|add|drag|drop|and|here|or|an?|the|your|to|from|no|files?|selected|chosen|documents?|only|accepted|supported|formats?|types?|input|max(?:imum)?|size|mb|kb|pdf|docx?|rtf|txt|odt|word|required|optional)\b/giu;

function isUploadChrome(text: string): boolean {
  return !/\p{L}{2}/u.test(text.replace(UPLOAD_CHROME, " "));
}

const DOCUMENT_NAME = /r[eé]sum[eé]|\bcv\b|curriculum|lebenslauf|cover letter|transcript/iu;

// The button that opens a file input often names the document better than the text around it does.
function uploadButtonName(input: Element): string {
  const wrapper = input.closest("[role=button], button");
  let box = wrapper ?? input.parentElement;
  for (let up = 0; box !== null && up < 4 && holdsOnly(box, input); box = box.parentElement, up += 1) {
    const buttons = box === wrapper ? [box] : [...box.querySelectorAll(BUTTONS)];
    const names = buttons.map((b) => cleanText(b.getAttribute("aria-label") || b.textContent)).filter((name) => DOCUMENT_NAME.test(name));
    if (names.length > 0) return names.length === 1 ? names[0]! : "";
  }
  return "";
}

// What a file input is for, past stock wording such as "Choose File", "OR" and "PDF or Word documents only".
export function uploadLabel(input: FieldElement): string {
  const own = labelText(input);
  if (own && !isUploadChrome(own)) return own;
  const group = input.closest("[role=group]");
  const groupName = group && holdsOnly(group, input) ? cleanText(labelledByText(group)) : "";
  return uploadButtonName(input) || groupName || nearbyText(input, isUploadChrome) || own || nearbyText(input);
}

function lastWordsBefore(node: Element): string {
  const rootNode = node.getRootNode();
  const root = rootNode instanceof ShadowRoot ? rootNode : node.ownerDocument.body;
  if (!root) return "";
  const walker = node.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  walker.currentNode = node;
  for (let t = walker.previousNode(); t !== null; t = walker.previousNode()) {
    if (t instanceof Element) {
      // Words before another field name that field, not this group.
      if (t.matches("input:not([type=hidden]), select, textarea")) return "";
      continue;
    }
    if (!/\p{L}{3}/u.test(t.textContent ?? "")) continue;
    const section = t.parentElement?.closest("fieldset, [role=group], select");
    return section && !section.contains(node) ? "" : (t.textContent ?? "");
  }
  return "";
}

// Wufoo titles a row of boxes ("First", "Last") with a label tied to none of them.
function rowTitle(el: Element): string {
  const title = el.closest("li")?.querySelector("label");
  if (!title || title.htmlFor || title.contains(el) || title.querySelector(FIELD_SELECTOR)) return "";
  return (title.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) === 0 ? "" : ownText(title);
}

export const TITLE_BREAK = " › ";

function joinTitles(titles: readonly string[], max?: number): string {
  return cleanText(titles.map((t) => cleanText(t)).filter(Boolean).join(TITLE_BREAK), max);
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
  groupParts.push(rowTitle(el));
  const region = el.parentElement?.closest("[role=region]");
  if (region) {
    groupParts.push(labelledByText(region), region.getAttribute("aria-label") ?? "");
  }
  return joinTitles(groupParts);
}

const RANDOM_ID = /[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}/giu;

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
  return splitNames([el.getAttribute("name") ?? "", el.id].map((name) => name.replace(RANDOM_ID, "")));
}

const HEADINGS = "h1, h2, h3, h4, h5, h6, [role=heading], legend";
const PLAIN_TITLES = "p, div, span, strong, b, td, th";
// Section titles written as ordinary text ("Work History 1", "Emergency Contact(s) Information:").
const SECTION_TITLE =
  /^[\W\d]*(?:(?:(?:professional|personal|business|work|character)\s+)?(?:references?|referees?)|emergency contacts?(?:\(s\))?|next of kin|(?:work|employment|education)\s+history|(?:previous|past|former)\s+employ(?:ers?|ment)|(?:employer|school|reference|referee)\s*#?\s*\d)(?:\s+(?:information|details))?\s*#?\s*\d*\W*$/iu;

function isSectionTitle(el: Element): boolean {
  if (el.childElementCount > 3 || el.textContent.length > 60 || !SECTION_TITLE.test(el.textContent)) return false;
  // Only the innermost element; words in a label or link name that control.
  return (
    el.querySelector(FIELD_SELECTOR) === null &&
    ![...el.children].some((c) => c.matches(PLAIN_TITLES) && SECTION_TITLE.test(c.textContent)) &&
    el.closest(`label, a, button, option, [role=option], [aria-live], nav, ${HEADINGS}`) === null
  );
}

// Plain titles open no element of their own: one covers the rows after it, up to the next row that only holds a short text.
function titleCovers(title: Element, el: Element): boolean {
  let row = title;
  while (row.parentElement && !NEARBY_STOPS.has(row.parentElement.localName) && !row.parentElement.querySelector(FIELD_SELECTOR)) {
    row = row.parentElement;
  }
  for (let sib = row.nextElementSibling; sib !== null; sib = sib.nextElementSibling) {
    if (sib.contains(el)) return true;
    const labelsNext = sib.localName === "label" || FIELD_TAGS.has(sib.nextElementSibling?.localName ?? "");
    if (labelsNext || FIELD_TAGS.has(sib.localName) || sib.querySelector(FIELD_SELECTOR) !== null) continue;
    const text = cleanText(ownText(sib));
    if (text && text.length <= 60 && !text.endsWith(".")) return false;
  }
  return false;
}

export function collectHeadings(root: ParentNode): Element[] {
  return [...root.querySelectorAll(`${HEADINGS}, ${PLAIN_TITLES}`)].filter((el) => el.matches(HEADINGS) || isSectionTitle(el));
}

function headingLevel(heading: Element): number {
  const tag = /^h([1-6])$/u.exec(heading.localName);
  if (tag) return Number(tag[1]);
  return Number(heading.getAttribute("aria-level")) || 2;
}

// A legend that names a part of someone's details, so the section above it says whose.
const PART_LEGEND = /^\W*(?:(?:full|legal|contact|home|mailing|street|phone)\s+)*(?:name|address|phone|number|e-?mail|location|dates?)\W*(?:required|optional)?\W*$/iu;

function sectionAbove(last: Element, before: readonly Element[]): Element | undefined {
  const above = [...before].reverse();
  if (last.localName === "legend") {
    const outer = last.closest("fieldset")?.parentElement?.closest("fieldset");
    if (outer) return above.find((h) => h !== last && h.localName === "legend" && h.closest("fieldset") === outer);
    return PART_LEGEND.test(last.textContent) ? above.find((h) => h.localName !== "legend" && headingLevel(h) > 1) : undefined;
  }
  // Builders like Tally put each question in an h3; the h2 above it names the section ("Emergency Contact").
  const level = headingLevel(last);
  return level >= 3 ? above.find((h) => headingLevel(h) < level && headingLevel(h) > 1) : undefined;
}

// The element a heading names, if the page says so. Outside it the heading no longer applies.
function titledBox(heading: Element): Element | null {
  if (heading.localName === "legend") return heading.closest("fieldset");
  const box = heading.closest("section[aria-labelledby], [role=group][aria-labelledby], [role=region][aria-labelledby]");
  const title = heading.ownerDocument.getElementById(box?.getAttribute("aria-labelledby") ?? "");
  return title && (title.contains(heading) || heading.contains(title)) ? box : null;
}

export function nearestHeading(el: Element, headings: readonly Element[]): string | undefined {
  const before: Element[] = [];
  let title: Element | undefined;
  for (const heading of headings) {
    if ((heading.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) === 0) break;
    if (titledBox(heading)?.contains(el) === false) continue;
    if (heading.matches(HEADINGS)) {
      before.push(heading);
      title = undefined;
    } else if (titleCovers(heading, el)) {
      title = heading;
    }
  }
  const last = before.at(-1);
  const parts = [title, last && sectionAbove(last, before), last];
  return joinTitles(parts.map((part) => part?.textContent ?? ""), 160) || undefined;
}
