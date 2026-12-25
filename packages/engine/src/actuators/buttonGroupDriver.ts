export function isOptionOn(el: Element): boolean {
  return (
    el.getAttribute("aria-pressed") === "true" ||
    el.getAttribute("aria-checked") === "true" ||
    (el.getAttribute("role") === "option" && el.getAttribute("aria-selected") === "true")
  );
}

function press(el: HTMLElement): void {
  for (const type of ["mousedown", "mouseup"]) {
    el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, composed: true, button: 0 }));
  }
  el.click();
}

// A Google Forms dropdown: the first press on an option opens the list, which re-renders its
// options, and a press on the fresh option picks it. Other dropdowns open a popup copy instead.
export async function pickListboxOption(option: HTMLElement): Promise<{ undo: () => void; shown: string } | undefined> {
  const listbox = option.closest<HTMLElement>("[role=listbox]");
  if (!listbox) return undefined;
  const value = option.getAttribute("data-value") ?? "";
  const shown = option.textContent.trim();
  press(option);
  if (isOptionOn(option)) return { shown, undo: () => {} };
  const fresh = (): HTMLElement | undefined =>
    [...listbox.ownerDocument.querySelectorAll<HTMLElement>("[role=option]")].find(
      (o) => o !== option && o.getAttribute("data-value") === value && o.getClientRects().length > 0,
    );
  let target = fresh();
  for (let waited = 0; !target && waited < 600; waited += 50) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    target = fresh();
  }
  press(target ?? option);
  for (let waited = 0; !isOptionOn(option) && waited < 600; waited += 50) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return { shown, undo: () => {} };
}

// The page owns aria-checked, so a radio that ignores the click stays unchecked and counts as missed.
function pressAriaRadio(radio: HTMLElement): { undo: () => void; shown: string } {
  press(radio);
  return { shown: radio.getAttribute("aria-label") ?? radio.textContent.trim(), undo: () => {} };
}

export async function pressButtonGroupOption(
  buttons: readonly HTMLElement[],
  targetIndex: number,
): Promise<{ undo: () => void; shown: string } | undefined> {
  const button = buttons[targetIndex];
  if (!button) return undefined;
  if (button.getAttribute("role") === "radio") return pressAriaRadio(button);
  const prevPressed = buttons.map((b) => b.getAttribute("aria-pressed"));

  for (const type of ["pointerdown", "mousedown", "mouseup"]) {
    button.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 }));
  }
  button.click();
  // React redraws only once the click has returned.
  await new Promise((resolve) => setTimeout(resolve, 0));

  // In static HTML without React event listeners, reflect aria-pressed deterministically.
  const isStatic = !isOptionOn(button);
  if (isStatic) {
    for (let i = 0; i < buttons.length; i += 1) {
      buttons[i]!.setAttribute("aria-pressed", i === targetIndex ? "true" : "false");
    }
  }

  const shown = button.textContent.trim();
  return {
    shown,
    undo: () => {
      if (!isOptionOn(button)) return;
      button.click();
      if (!isStatic) return;
      for (let i = 0; i < buttons.length; i += 1) {
        const prev = prevPressed[i];
        if (prev === null || prev === undefined) buttons[i]!.removeAttribute("aria-pressed");
        else buttons[i]!.setAttribute("aria-pressed", prev);
      }
    },
  };
}
