import { phoneForms, usDigits } from "../compiler/formatters";
import { isHelperInput, labelText, nameTexts, ownText, type FieldElement } from "../graph/controls";
import { fieldBox, setNativeInputValue } from "./comboboxDriver";

type TextElement = HTMLInputElement | HTMLTextAreaElement;

const PHONE_LIKE = /^[\d\s()+.-]{7,}$/u;
const BARE_DIAL_CODE = /^\+\d{1,4}$/u;
const DIAL_CODE_LABEL =
  /\b(?:country|region)\b(?!.{0,12}\b(?:postal|zip)\b).{0,12}\bcode\b|\b(?:dial(?:l?ing)?|calling|phone|isd) code\b|\bselect country\b/iu;
const US_SHAPE = /^\D*(?:1\D*)?\d{3}\D*\d{3}\D*\d{4}\D*$/u;
const SHOWS_US_CODE = /\+1(?!\d)|\bunited states\b/iu;

export function valuesMatch(shown: string, expected: string): boolean {
  if (PHONE_LIKE.test(shown.trim()) && PHONE_LIKE.test(expected.trim())) {
    const us = usDigits(expected);
    // A US number the box adds +1 to is still right; one it regroups as another country's ("15105 550134") is not.
    if (us !== undefined) return US_SHAPE.test(shown) && shown.replace(/\D/gu, "").endsWith(us);
    const a = shown.replace(/\D/gu, "");
    const b = expected.replace(/\D/gu, "");
    const [long, short] = a.length >= b.length ? [a, b] : [b, a];
    return long.endsWith(short) && long.length - short.length <= 3 && short.length >= 7;
  }
  return shown.trim().replace(/\s+/gu, " ").toLowerCase() === expected.trim().replace(/\s+/gu, " ").toLowerCase();
}

// "+31" in a phone box is the page's default country, not something the person typed.
export function isBareDialCode(el: Element): boolean {
  return el.localName === "input" && (el as HTMLInputElement).type === "tel" && BARE_DIAL_CODE.test((el as HTMLInputElement).value.trim());
}

function writeFocused(el: TextElement, value: string): void {
  const active = el.ownerDocument.activeElement;
  el.focus({ preventScroll: true });
  setNativeInputValue(el, value);
  el.blur();
  if (active instanceof HTMLElement && active !== el && active !== el.ownerDocument.body) active.focus({ preventScroll: true });
}

export function restoreText(el: TextElement, before: string, write: typeof setNativeInputValue): void {
  write(el, before);
  // Input masks answer the first clear with a leftover template ("(3_) ____-____"); a second one empties the box.
  if (el.value !== before) write(el, before);
  // Gravity Forms' mask tidies its leftover on blur, and ADP takes an edit only with focus.
  if (el.value !== before) writeFocused(el, before);
}

// The country-code control just before a phone box: whether it shows +1, or undefined when there is none.
function dialCodeBesideIsUs(phone: TextElement): boolean | undefined {
  const root = phone.form ?? (phone.getRootNode() as ParentNode);
  const controls = [...root.querySelectorAll<HTMLElement>("input:not([type=hidden]), select, button, [role=combobox]")].filter(
    (el) => el === phone || !isHelperInput(el),
  );
  const at = controls.indexOf(phone);
  for (const control of controls.slice(Math.max(0, at - 3), at).reverse()) {
    const names = [labelText(control as unknown as FieldElement), ...nameTexts(control as unknown as FieldElement)].join(" ");
    if (DIAL_CODE_LABEL.test(names)) {
      const select = control.localName === "select" ? (control as HTMLSelectElement) : undefined;
      if (select) return SHOWS_US_CODE.test(select.options[select.selectedIndex]?.text ?? "");
      return SHOWS_US_CODE.test(`${(control as HTMLInputElement).value ?? ""} ${ownText(control.localName === "input" ? fieldBox(control) : control)}`);
    }
    if (control.localName !== "button") return undefined;
  }
  return undefined;
}

// Writes the value the way the box accepts it; returns what was written and how.
export function writeText(
  el: TextElement,
  value: string,
  maxLength = Number.POSITIVE_INFINITY,
): { text: string; write: typeof setNativeInputValue } | undefined {
  const besideUs = el.localName === "input" && PHONE_LIKE.test(value) ? dialCodeBesideIsUs(el) : undefined;
  const prefersFull = besideUs === false || isBareDialCode(el);
  const forms = phoneForms(value, besideUs === true ? "national" : prefersFull ? "full" : "as_given").filter((f) => f.length <= maxLength);
  // A page that splits "+1 510..." into its own code picker does so on blur (Dayforce); some boxes
  // keep an edit only while they have focus (ADP). Focusing opens menus elsewhere, so it is the last resort.
  for (const write of besideUs === false ? [writeFocused] : [setNativeInputValue, writeFocused]) {
    for (const text of forms) {
      write(el, text);
      if (valuesMatch(el.value, text)) return { text, write };
    }
  }
  return undefined;
}

export function fillText(el: TextElement, value: string, maxLength?: number): { took: () => boolean; undo: () => void } | undefined {
  const before = isBareDialCode(el) ? el.value : "";
  const kept = valuesMatch(el.value, value) ? { text: el.value, write: writeFocused } : undefined;
  if (!kept && el.value.trim() !== before) return undefined;
  const written = kept ?? writeText(el, value, maxLength);
  if (written === undefined) {
    restoreText(el, before, setNativeInputValue);
    return undefined;
  }
  return {
    took: () => el.isConnected && valuesMatch(el.value, written.text),
    undo: () => {
      if (valuesMatch(el.value, written.text)) restoreText(el, before, written.write);
    },
  };
}
