import { isDemographicQuestion } from "../compiler/demographics";
import type { FillPlan } from "../compiler/compileFillPlan";
import { isOptionOn } from "../actuators/buttonGroupDriver";
import { isComboboxEmpty } from "../graph/controls";
import { isSensitiveLabel, isSensitiveValue, isSignInForm } from "../schema/secrets";
import type { SubmittedApplicationPayload, SubmittedFieldAnswer } from "../schema/rpc";

function currentNodeValue(planSlot: FillPlan["slots"][number]): string {
  const { node } = planSlot;
  if (node.control === "file") {
    const file = (node.element as HTMLInputElement).files?.[0];
    return file ? file.name : "";
  }
  if (node.control === "select") {
    const sel = node.element as HTMLSelectElement;
    const opt = sel.selectedOptions[0];
    return opt && opt.value.trim() ? opt.text.trim() : "";
  }
  if (node.control === "radio_group" || node.control === "checkbox_group") {
    const checked = (node.elements as HTMLInputElement[]).filter((i) => i.checked);
    return checked.map((i, idx) => node.options[node.elements.indexOf(i)]?.text || i.value || String(idx)).join(", ");
  }
  if (node.control === "button_group" && node.buttons) {
    const pressed = node.buttons.find(isOptionOn);
    return pressed ? (pressed.getAttribute("aria-label") ?? pressed.textContent).trim() : "";
  }
  if (node.control === "combobox") {
    const input = node.element as HTMLInputElement;
    if (input.localName !== "input") return input.textContent.trim();
    if (input.value.trim()) return input.value.trim();
    if (!isComboboxEmpty(input)) {
      const text = input.parentElement?.parentElement?.textContent?.trim() ?? "";
      if (text && text !== node.label) return text;
    }
    return "";
  }
  return (node.element as HTMLInputElement | HTMLTextAreaElement).value.trim();
}

export function captureSubmission(
  root: ParentNode,
  plan: FillPlan,
  locationHref: string,
  pageTitle: string,
  appId: string,
): SubmittedApplicationPayload | undefined {
  if (isSignInForm(root)) return undefined;

  const url = new URL(locationHref);
  const answers: SubmittedFieldAnswer[] = [];
  let emailUsed: string | undefined;
  let resumeFileName: string | undefined;

  for (const planned of plan.slots) {
    const { node, slot, slotKey } = planned;
    if (node.sensitive || node.owner === "signature") continue;
    const question = node.label || node.placeholder || node.rawName;
    if (!question || isSensitiveLabel(question, true)) continue;

    const value = currentNodeValue(planned);
    if (!value || isSensitiveValue(value)) continue;

    if (slot.kind === "identity.email" && !emailUsed) emailUsed = value;
    if (slot.kind === "resume" && !resumeFileName) resumeFileName = value;
    if (isDemographicQuestion(question)) {
      answers.push({ question, answer: value, slotKey });
      continue;
    }

    answers.push({
      question: question.slice(0, 200),
      answer: value.slice(0, 1500),
      slotKey,
    });
  }

  if (answers.length === 0) return undefined;

  return {
    id: appId,
    submittedAt: new Date().toISOString(),
    host: url.hostname,
    path: url.pathname,
    title: pageTitle.slice(0, 200),
    emailUsed,
    resumeFileName,
    answers,
  };
}
