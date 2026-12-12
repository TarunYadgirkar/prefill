export function isOptionOn(el: Element): boolean {
  return el.getAttribute("aria-pressed") === "true" || el.getAttribute("aria-checked") === "true";
}

// The page owns aria-checked, so a radio that ignores the click stays unchecked and counts as missed.
function pressAriaRadio(radio: HTMLElement): { undo: () => void; shown: string } {
  for (const type of ["pointerdown", "mousedown", "mouseup"]) {
    radio.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 }));
  }
  radio.click();
  return { shown: radio.getAttribute("aria-label") ?? radio.textContent.trim(), undo: () => {} };
}

export function pressButtonGroupOption(
  buttons: readonly HTMLElement[],
  targetIndex: number,
): { undo: () => void; shown: string } | undefined {
  const button = buttons[targetIndex];
  if (!button) return undefined;
  if (button.getAttribute("role") === "radio") return pressAriaRadio(button);
  const prevPressed = buttons.map((b) => b.getAttribute("aria-pressed"));

  for (const type of ["pointerdown", "mousedown", "mouseup"]) {
    button.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 }));
  }
  button.click();

  // In static HTML without React event listeners, reflect aria-pressed deterministically.
  if (button.getAttribute("aria-pressed") !== "true") {
    for (let i = 0; i < buttons.length; i += 1) {
      buttons[i]!.setAttribute("aria-pressed", i === targetIndex ? "true" : "false");
    }
  }

  const shown = button.textContent.trim();
  return {
    shown,
    undo: () => {
      if (button.getAttribute("aria-pressed") === "true") {
        button.click();
      }
      for (let i = 0; i < buttons.length; i += 1) {
        const prev = prevPressed[i];
        if (prev === null || prev === undefined) buttons[i]!.removeAttribute("aria-pressed");
        else buttons[i]!.setAttribute("aria-pressed", prev);
      }
    },
  };
}
