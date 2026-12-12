import { isCombobox, isComboboxEmpty, isLeverLocation, isOptionPlaceholder, type ControlOption } from "../graph/controls";

export function setNativeInputValue(element: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto = element.localName === "textarea" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (setter) setter.call(element, value);
  else element.value = value;
  element.dispatchEvent(new Event("input", { bubbles: true }));
  element.dispatchEvent(new Event("change", { bubbles: true }));
}

function keyUp(input: HTMLInputElement, key: string): void {
  input.dispatchEvent(new KeyboardEvent("keyup", { key, code: key, bubbles: true, cancelable: true }));
}

function pressKey(input: HTMLInputElement, key: string): void {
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

function optionElements(input: HTMLInputElement): HTMLElement[] {
  const finder = rootOf(input);
  const listId = input.getAttribute("aria-controls") ?? input.getAttribute("aria-owns");
  const list = listId ? findList(input, listId) : null;
  if (list) {
    const roled = [...list.querySelectorAll<HTMLElement>("[role=option], [role=gridcell]")];
    if (roled.length > 0 || list.getAttribute("role") !== "listbox") return roled;
    return [...list.children].filter((el): el is HTMLElement => el instanceof HTMLElement && el.textContent.trim() !== "");
  }
  if (isLeverLocation(input)) return [...input.parentElement!.querySelectorAll<HTMLElement>(".dropdown-location")];
  if (!input.id) return [];
  const prefix = `react-select-${input.id}-option-`;
  return [...finder.querySelectorAll<HTMLElement>(`[id^="${CSS.escape(prefix)}"]`)];
}

function waitForOptions(input: HTMLInputElement, timeoutMs = 450): Promise<HTMLElement[]> {
  const immediate = optionElements(input);
  if (immediate.length > 0) return Promise.resolve(immediate);

  return new Promise((resolve) => {
    const finder = rootOf(input);
    const targetNode: Node = finder instanceof ShadowRoot ? finder : finder.body ?? finder;
    let settled = false;
    const finish = (opts: HTMLElement[]): void => {
      if (settled) return;
      settled = true;
      observer.disconnect();
      clearTimeout(timer);
      resolve(opts);
    };
    const observer = new MutationObserver(() => {
      const opts = optionElements(input);
      if (opts.some((el) => !isOptionPlaceholder({ text: el.textContent.trim(), value: el.id }))) finish(opts);
    });
    observer.observe(targetNode, { childList: true, subtree: true, attributes: true });
    const listId = input.getAttribute("aria-controls") ?? input.getAttribute("aria-owns");
    const list = listId ? findList(input, listId) : null;
    if (list && !targetNode.contains(list)) observer.observe(list, { childList: true, subtree: true });
    const timer = setTimeout(() => {
      finish(optionElements(input));
    }, timeoutMs);
  });
}

async function openAndPick(
  input: HTMLInputElement,
  pickIndex: (options: readonly ControlOption[]) => number,
  searchQuery?: string,
): Promise<HTMLElement | undefined> {
  if (searchQuery === undefined) {
    pressKey(input, "ArrowDown");
  } else {
    setNativeInputValue(input, searchQuery);
    // Lever searches on keydown after a 500 ms debounce; Ashby searches on keyup.
    pressKey(input, searchQuery.at(-1) ?? "Unidentified");
  }
  // Typed searches (Ashby, Lever, Rippling and SmartRecruiters locations) wait on a network lookup.
  const elements = await waitForOptions(input, searchQuery === undefined ? 450 : 2500);
  if (elements.length === 0) return undefined;
  const options: ControlOption[] = elements
    .map((el) => ({ text: el.textContent.trim(), value: el.id || el.getAttribute("value") || el.textContent.trim() }))
    .filter((o) => !isOptionPlaceholder(o));
  const idx = pickIndex(options);
  if (idx < 0 || idx >= options.length) return undefined;
  const chosenText = options[idx]!.text;
  return elements.find((el) => el.textContent.trim() === chosenText) ?? elements[idx];
}

export async function driveCombobox(
  input: HTMLInputElement,
  pickIndex: (options: readonly ControlOption[]) => number,
  searchQuery?: string,
): Promise<{ undo: () => void; shown: string } | undefined> {
  input.focus();
  let chosen = await openAndPick(input, pickIndex, searchQuery);
  if (!chosen && searchQuery !== undefined) {
    setNativeInputValue(input, "");
    pressKey(input, "Escape");
    chosen = await openAndPick(input, pickIndex, undefined);
  }
  if (!chosen) {
    if (searchQuery !== undefined) setNativeInputValue(input, "");
    pressKey(input, "Escape");
    input.blur();
    return undefined;
  }

  const pickedText = chosen.textContent.trim();
  clickMouse(chosen);
  input.blur();

  return {
    shown: pickedText,
    undo: () => {
      if (isComboboxEmpty(input)) return;
      input.focus();
      setNativeInputValue(input, "");
      pressKey(input, "Backspace");
      input.blur();
    },
  };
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

export async function driveComboTrigger(
  trigger: HTMLElement,
  pickIndex: (options: readonly ControlOption[]) => number,
  searchQuery?: string,
): Promise<{ undo: () => void; shown: string } | undefined> {
  // The list opens full, so pick from it first; search only when the option isn't shown (long lists).
  let res: { undo: () => void; shown: string } | undefined;
  for (const query of searchQuery === undefined ? [undefined] : [undefined, searchQuery]) {
    clickMouse(trigger);
    const box = await waitForSearchBox(trigger);
    if (!box) return undefined;
    res = await driveCombobox(box, pickIndex, query);
    if (res) break;
  }
  if (!res) return undefined;
  return {
    shown: res.shown,
    undo: () => {
      void (async () => {
        if (isComboboxEmpty(trigger as HTMLInputElement)) return;
        clickMouse(trigger);
        const again = await waitForSearchBox(trigger);
        if (!again) return;
        const none = (await waitForOptions(again)).find((el) => el.textContent.trim() === "");
        if (none) clickMouse(none);
        else pressKey(again, "Escape");
      })();
    },
  };
}
