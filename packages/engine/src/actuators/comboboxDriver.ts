import { isDeclineWording } from "../compiler/demographics";
import { isCombobox, isComboboxEmpty, isHelperInput, isLeverLocation, isOptionPlaceholder, type ControlOption } from "../graph/controls";

export function setNativeInputValue(element: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto = element.localName === "textarea" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (setter) setter.call(element, value);
  else element.value = value;
  element.dispatchEvent(new Event("input", { bubbles: true }));
  element.dispatchEvent(new Event("change", { bubbles: true }));
}

function keyUp(input: HTMLElement, key: string): void {
  input.dispatchEvent(new KeyboardEvent("keyup", { key, code: key, bubbles: true, cancelable: true }));
}

function pressKey(input: HTMLElement, key: string): void {
  input.dispatchEvent(new KeyboardEvent("keydown", { key, code: key, bubbles: true, cancelable: true }));
  keyUp(input, key);
}

function clickMouse(element: HTMLElement): void {
  // composed, and click() rather than a dispatched click: web components listen on their shadow host.
  for (const type of ["mousedown", "mouseup"]) {
    element.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, composed: true, button: 0 }));
  }
  element.click();
}

function rootOf(input: HTMLInputElement): Document | ShadowRoot {
  const node = input.getRootNode();
  return node instanceof ShadowRoot ? node : input.ownerDocument;
}

// Web-component autocompletes (SmartRecruiters) keep the listbox in an outer shadow root.
function findList(input: HTMLInputElement, listId: string): HTMLElement | null {
  let root: Document | ShadowRoot = rootOf(input);
  for (;;) {
    const list = root.getElementById(listId);
    if (list || !(root instanceof ShadowRoot)) return list;
    const host = root.host.getRootNode();
    root = host instanceof ShadowRoot ? host : input.ownerDocument;
  }
}

const FIELDS = "input:not([type=hidden]), select, textarea";
const BOX_STOPS = new Set(["form", "fieldset", "body", "html"]);

// The largest wrapper that holds this field and no other.
export function fieldBox(field: Element): Element {
  let box = field;
  for (let up = 0; up < 6; up += 1) {
    const parent = box.parentElement;
    if (!parent || BOX_STOPS.has(parent.localName)) break;
    if ([...parent.querySelectorAll(FIELDS)].some((f) => f !== field && !isHelperInput(f))) break;
    box = parent;
  }
  return box;
}

// Paylocity names the list on a wrapper of the input.
function ownedList(input: HTMLInputElement): HTMLElement | null {
  const named = "[aria-controls], [aria-owns]";
  const outer = input.parentElement?.closest(named);
  const owner = input.matches(named) ? input : outer && fieldBox(input).contains(outer) ? outer : undefined;
  const listId = owner?.getAttribute("aria-controls") ?? owner?.getAttribute("aria-owns");
  return listId ? findList(input, listId) : null;
}

const LOADING_NOTICE = /^(?:loading|searching|fetching|please wait)\b.{0,20}$/iu;
const EMPTY_NOTICE =
  /^(?:no|0) (?:options?|results?|match(?:es|ing)?|items?|data|records?|suggestions?|locations?)\b.{0,60}$|^(?:nothing|not) found\b|^(?:start|keep) typing\b|^type (?:to|at least|more)\b/iu;

function isNotice(el: HTMLElement): boolean {
  const text = el.textContent.trim();
  return LOADING_NOTICE.test(text) || EMPTY_NOTICE.test(text);
}

function rowElements(input: HTMLInputElement): HTMLElement[] {
  const list = ownedList(input);
  if (list) {
    const roled = [...list.querySelectorAll<HTMLElement>("[role=option], [role=gridcell]")];
    if (roled.length > 0) return roled;
    // react-select before v5.8 gives neither its list nor its options a role.
    const unroled = [...list.querySelectorAll<HTMLElement>("[id^=react-select-][id*=-option-]")];
    if (unroled.length > 0) return unroled;
    if (list.getAttribute("role") === "list") return [...list.querySelectorAll<HTMLElement>("[role=listitem]")];
    if (list.getAttribute("role") !== "listbox") return [];
    return [...list.children].filter((el): el is HTMLElement => el instanceof HTMLElement && el.textContent.trim() !== "");
  }
  if (isLeverLocation(input)) return [...input.parentElement!.querySelectorAll<HTMLElement>(".dropdown-location")];
  if (!input.id) return [];
  const prefix = `react-select-${input.id}-option-`;
  return [...rootOf(input).querySelectorAll<HTMLElement>(`[id^="${CSS.escape(prefix)}"]`)];
}

function optionElements(input: HTMLInputElement): HTMLElement[] {
  return rowElements(input).filter((el) => !isNotice(el));
}

function noticeShown(input: HTMLInputElement): "loading" | "empty" | undefined {
  const text = ownedList(input)?.textContent.trim() ?? "";
  return LOADING_NOTICE.test(text) ? "loading" : EMPTY_NOTICE.test(text) ? "empty" : undefined;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const POLL_MS = 30;
const SEARCH_WAIT_MS = 2500;
// For another spelling of a search that got no answer at all, and for a page whose dropdowns keep not answering.
export const RETRY_WAIT_MS = 1000;
const OPEN_WAIT_MS = 600;
// How long a "No options" notice, or a list without the answer, must stand before it is taken as final.
const EMPTY_SETTLE_MS = 700;
const NO_MATCH_SETTLE_MS = 300;
const PICK_SETTLE_MS = 400;

type PickIndex = (options: readonly ControlOption[]) => number;

function matchingElement(elements: readonly HTMLElement[], pickIndex: PickIndex): HTMLElement | undefined {
  const real = elements
    .map((el) => ({ el, option: { text: el.textContent.trim(), value: el.id || el.getAttribute("value") || el.textContent.trim() } }))
    .filter(({ option }) => !isOptionPlaceholder(option) || isDeclineWording(option.text));
  return real[pickIndex(real.map(({ option }) => option))]?.el;
}

async function waitForMatch(input: HTMLInputElement, pickIndex: PickIndex, waitMs: number): Promise<HTMLElement | undefined> {
  const started = Date.now();
  let seen = "";
  let since = started;
  for (;;) {
    const elements = optionElements(input);
    const match = matchingElement(elements, pickIndex);
    if (match) return match;
    const now = Date.now();
    const notice = noticeShown(input);
    const state = notice ?? elements.map((el) => el.textContent).join("\n");
    if (state !== seen) {
      seen = state;
      since = now;
    }
    if (notice === "empty" && now - since >= EMPTY_SETTLE_MS) return undefined;
    if (!notice && elements.length > 0 && now - since >= NO_MATCH_SETTLE_MS) return undefined;
    if (now - started >= (notice === "loading" || elements.length > 0 ? SEARCH_WAIT_MS : waitMs)) return undefined;
    await sleep(POLL_MS);
  }
}

async function openAndPick(input: HTMLInputElement, pickIndex: PickIndex, searchQuery?: string, searchWaitMs = SEARCH_WAIT_MS): Promise<HTMLElement | undefined> {
  if (searchQuery !== undefined) {
    setNativeInputValue(input, searchQuery);
    const lastKey = searchQuery.at(-1) ?? "Unidentified";
    // Lever searches on keydown after a 500 ms debounce; Ashby searches on keyup. Element UI types a
    // letter keydown into the box itself, so nobody else gets one.
    if (isLeverLocation(input)) pressKey(input, lastKey);
    else keyUp(input, lastKey);
    // Typed searches (Ashby, Lever, Rippling and SmartRecruiters locations) wait on a network lookup.
    return waitForMatch(input, pickIndex, searchWaitMs);
  }
  pressKey(input, "ArrowDown");
  const match = await waitForMatch(input, pickIndex, OPEN_WAIT_MS);
  if (match || optionElements(input).length > 0 || input.getAttribute("aria-expanded") !== "false") return match;
  clickMouse(input);
  return waitForMatch(input, pickIndex, OPEN_WAIT_MS);
}

function shownPieces(display: Element, input: HTMLInputElement): string[] {
  const list = ownedList(input);
  const walker = display.ownerDocument.createTreeWalker(display.localName === "input" ? fieldBox(display) : display, NodeFilter.SHOW_TEXT);
  const pieces: string[] = [];
  for (let t = walker.nextNode(); t !== null; t = walker.nextNode()) {
    const text = t.textContent?.trim();
    const parent = t.parentElement;
    if (text && parent && !list?.contains(parent) && !parent.closest("[role=listbox], [role=option], [aria-live]")) pieces.push(text);
  }
  return pieces;
}

function namesPick(shown: string, picked: string): boolean {
  const [a, b] = [shown.toLowerCase(), picked.toLowerCase()];
  return a === b || (a.length > 1 && b.includes(a)) || a.includes(b);
}

// The same choice written longer or shorter: "Berkeley" and "Berkeley, CA", but not "United States Minor Outlying Islands".
function sameChoice(shown: string, picked: string): boolean {
  const [short, long] = [shown.toLowerCase(), picked.toLowerCase()].sort((a, b) => a.length - b.length) as [string, string];
  return short !== "" && long.startsWith(short) && /^\s*(?:$|[,(+–-])/u.test(long.slice(short.length));
}

// react-select and its lookalikes show a choice the page made itself ("United States") beside an empty text box.
export function showsPresetChoice(input: HTMLInputElement): boolean {
  const value = fieldBox(input).querySelector('[class*="singlevalue" i], [class*="single-value" i]')?.textContent.trim() ?? "";
  return value !== "" && !isOptionPlaceholder({ text: value, value });
}

export interface ComboboxFill {
  shown: string;
  // Whether the page still shows the option Prefill picked.
  took: () => boolean;
  undo: () => Promise<void>;
}

interface Watch {
  // Whether the pick landed, in whatever form the widget shows it.
  shows: (picked: string) => boolean;
  hasChanged: () => boolean;
  // Remembers what the widget shows now; the check it returns fails once someone chooses something else.
  remember: (picked: string) => () => boolean;
}

const OPTION_CODE = /^\+?[\p{Lu}\d]{1,4}$/u;

// Widgets show a pick in the text box or as new text beside it.
function watchDisplay(display: HTMLElement, input: HTMLInputElement): Watch {
  const before = shownPieces(display, input);
  const wasEmpty = isComboboxEmpty(display as HTMLInputElement);
  const hasChanged = (): boolean => shownPieces(display, input).join("\n") !== before.join("\n");
  const find = (): HTMLElement | undefined => {
    if (!display.isConnected) {
      const fresh = display.id ? rootOf(input).getElementById?.(display.id) : null;
      if (!fresh) return undefined;
      display = fresh;
    }
    return display;
  };
  const shownValue = (): string => (display.localName === "input" ? (display as HTMLInputElement).value.trim() : "");
  const newPieces = (): string[] => {
    const left = [...before];
    return shownPieces(display, input).filter((piece) => {
      const at = left.indexOf(piece);
      if (at >= 0) left.splice(at, 1);
      return at < 0;
    });
  };
  const isAnswered = (): boolean => display.localName === "input" && !isComboboxEmpty(display as HTMLInputElement);
  const shows = (picked: string): boolean => {
    if (!find()) return true;
    const value = shownValue();
    if (value !== "") return namesPick(value, picked) || (wasEmpty && OPTION_CODE.test(value));
    return (wasEmpty && isAnswered()) || newPieces().some((piece) => namesPick(piece, picked));
  };
  const remember = (picked: string) => {
    const value = shownValue();
    const pieces = newPieces();
    return (): boolean => {
      if (!find()) return true;
      const now = shownValue();
      if (value !== "" || now !== "") return now === value || sameChoice(now, picked);
      if (pieces.length === 0) return isAnswered();
      const shown = shownPieces(display, input);
      return pieces.every((piece) => shown.includes(piece)) || newPieces().some((piece) => sameChoice(piece, picked));
    };
  };
  return { shows, hasChanged, remember };
}

function closeMenu(input: HTMLElement): void {
  pressKey(input, "Escape");
  input.blur();
  // Some menus close only on a press elsewhere.
  if (input.getAttribute("aria-expanded") === "true") {
    input.ownerDocument.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  }
}

const CLEAR_BUTTON = '[aria-label*="clear" i], [title*="clear" i], [class*="clear-indicator" i]';
const RENDER_MS = 60;

async function clearPick(input: HTMLInputElement, picked: string, isShown: () => boolean): Promise<void> {
  if (!isShown()) return;
  input.focus();
  setNativeInputValue(input, "");
  pressKey(input, "Backspace");
  input.blur();
  await sleep(RENDER_MS);
  if (!isShown()) return;
  const clear = fieldBox(input).querySelector<HTMLElement>(CLEAR_BUTTON);
  if (clear) {
    clickMouse(clear);
    await sleep(RENDER_MS);
    if (!isShown()) return closeMenu(input);
  }
  // Eightfold keeps the choice until the chosen option is clicked again.
  input.focus();
  const chosen = await openAndPick(input, (options) => options.findIndex((o) => o.text === picked));
  if (chosen) clickMouse(chosen);
  closeMenu(input);
  await sleep(RENDER_MS);
}

export async function driveCombobox(
  input: HTMLInputElement,
  pickIndex: PickIndex,
  queries: readonly (string | undefined)[],
  { display = input as HTMLElement, searchWaitMs = SEARCH_WAIT_MS } = {},
): Promise<ComboboxFill | undefined> {
  const { shows, hasChanged, remember } = watchDisplay(display, input);
  const queue = [...queries];
  if (!queue.includes(undefined)) queue.push(undefined);
  let lostPick = false;
  input.focus();
  for (let i = 0; i < queue.length; i += 1) {
    if (i > 0 && (queue[i] === undefined || queue[i - 1] === undefined)) {
      setNativeInputValue(input, "");
      closeMenu(input);
      // A pick made right after a clear is dropped (Eightfold).
      await sleep(100);
      input.focus();
    }
    const chosen = await openAndPick(input, pickIndex, queue[i], searchWaitMs);
    if (!chosen) {
      const notice = noticeShown(input);
      if (notice === "loading") break;
      if (queue[i] !== undefined && !notice && optionElements(input).length === 0) searchWaitMs = Math.min(searchWaitMs, RETRY_WAIT_MS);
      continue;
    }
    const shown = chosen.textContent.trim();
    clickMouse(chosen);
    input.blur();
    // Moving on while the menu is still closing makes Eightfold pull the focus back and shut the next one.
    for (let waited = 0; waited < PICK_SETTLE_MS && (!shows(shown) || input.getAttribute("aria-expanded") === "true"); waited += POLL_MS) {
      await sleep(POLL_MS);
    }
    await sleep(POLL_MS);
    if (shows(shown)) {
      const took = remember(shown);
      return { shown, took, undo: () => clearPick(input, shown, took) };
    }
    if (lostPick) {
      await clearPick(input, shown, hasChanged);
      break;
    }
    lostPick = true;
    queue.splice(i + 1, queue.length, undefined, queue[i]);
  }
  if (input.value !== "") setNativeInputValue(input, "");
  closeMenu(input);
  return undefined;
}

// Clicking an Airtable-style trigger focuses a search box that owns the listbox.
function waitForSearchBox(trigger: HTMLElement, timeoutMs = 600): Promise<HTMLInputElement | undefined> {
  const doc = trigger.ownerDocument;
  const found = (): HTMLInputElement | undefined => {
    const active = doc.activeElement;
    return active && active !== trigger && isCombobox(active) ? active : undefined;
  };
  return new Promise((resolve) => {
    const started = Date.now();
    const poll = (): void => {
      const box = found();
      if (box || Date.now() - started >= timeoutMs) resolve(box);
      else setTimeout(poll, 30);
    };
    poll();
  });
}

async function openTrigger(trigger: HTMLElement): Promise<HTMLInputElement | undefined> {
  clickMouse(trigger);
  let box = await waitForSearchBox(trigger);
  if (!box && trigger.getAttribute("aria-expanded") !== "true") {
    // BambooHR's buttons ignore scripted clicks, and keys until they have rendered their focus.
    trigger.focus();
    await sleep(RENDER_MS);
    pressKey(trigger, "Enter");
    box = await waitForSearchBox(trigger);
  }
  if (!box) closeMenu(trigger);
  return box;
}

export async function driveComboTrigger(
  trigger: HTMLElement,
  pickIndex: PickIndex,
  searchQuery?: string,
): Promise<ComboboxFill | undefined> {
  // The list opens full, so pick from it first; search only when the option isn't shown (long lists).
  let res: ComboboxFill | undefined;
  for (const query of searchQuery === undefined ? [undefined] : [undefined, searchQuery]) {
    const box = await openTrigger(trigger);
    if (!box) return undefined;
    res = await driveCombobox(box, pickIndex, [query], { display: trigger });
    if (res) break;
  }
  if (!res) return undefined;
  const { shown, took } = res;
  return {
    shown,
    took,
    undo: async () => {
      if (!took()) return;
      const again = await openTrigger(trigger);
      if (!again) return;
      await waitForMatch(again, () => -1, OPEN_WAIT_MS);
      const none = optionElements(again).find((el) => el.textContent.trim() === "");
      if (none) clickMouse(none);
      else pressKey(again, "Escape");
    },
  };
}
