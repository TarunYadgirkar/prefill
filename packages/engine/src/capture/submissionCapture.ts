import { isDemographicQuestion } from "../compiler/demographics";
import type { FillPlan } from "../compiler/compileFillPlan";
import { isOptionOn } from "../actuators/buttonGroupDriver";
import { isComboboxEmpty, isRendered, isRenderedOrStyledOver, labelText } from "../graph/controls";
import type { FormNode } from "../graph/formGraph";
import { detectAtsPlatform, isApplicantSystem } from "../adapters/atsFrames";
import { isSensitiveLabel, isSensitiveValue, isSignInForm } from "../schema/secrets";
import type { SubmittedApplicationPayload, SubmittedFieldAnswer } from "../schema/rpc";

function isStillShown(node: FormNode): boolean {
  const controls: Element[] = [...node.elements, ...(node.buttons ?? [])];
  return controls.some((el) => el.isConnected && [el, ...((el as HTMLInputElement).labels ?? [])].some(isRenderedOrStyledOver));
}

// The plan can still hold a follow-up question that the page has taken away since. With no question left at all,
// they belong to a step that is over. A site may put the file's name in place of its upload box.
function stillAsked(slots: FillPlan["slots"]): FillPlan["slots"] {
  const shown = slots.filter((s) => s.node.control === "file" || isStillShown(s.node));
  return shown.some((s) => s.node.control !== "file") ? shown : slots;
}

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

const STEP_SEGMENT =
  /^(?:(?:step|page|section|stage|part)s?[-_]?\d{0,2}|(?:(?:my|your|personal|basic|contact|additional|work|job|voluntary)[-_]?)?(?:apply|application|start|info|information|personal|details|contact|experience|education|resume|cv|documents?|uploads?|questions?|questionnaire|disclosures?|self[-_]?identif(?:y|ication)|eeoc?|demographics|review|summary|submit|confirm(?:ation)?))$/iu;
const STEP_WORD = /^(?:step|page|section|stage|part)s?$/iu;
const STEP_PARAM = /^(?:current)?[-_]?(?:step|page|section|stage|tab)(?:[-_]?(?:num|number|no|name|index))?$/iu;
const TRACKING_PARAM = /^(?:utm_.*|gclid|fbclid|msclkid|_gl|gh_src|lever-.*|source|src|referrer|lang|locale)$/iu;

function withoutSteps(path: string): string {
  const parts = path.split("/").filter(Boolean);
  while (parts.length > 1) {
    const last = parts.at(-1)!;
    if (/^\d{1,2}$/u.test(last) && STEP_WORD.test(parts.at(-2)!)) parts.splice(-2);
    else if (STEP_SEGMENT.test(last)) parts.pop();
    else break;
  }
  return `/${parts.join("/")}`;
}

// The same for every step of one application, different for two jobs on one page. When unsure it differs:
// a job listed twice is better than one job overwriting another.
export function applicationKey(href: string): string {
  const url = new URL(href);
  const params = [...url.searchParams]
    .filter(([name, value]) => !TRACKING_PARAM.test(name) && !(STEP_PARAM.test(name) && (/^\d{0,2}$/u.test(value) || STEP_SEGMENT.test(value))))
    .map(([name, value]) => `${name}=${value}`)
    .sort();
  const route = /^#!?\//u.test(url.hash) ? `#${withoutSteps(url.hash.replace(/^#!?/u, ""))}` : "";
  return `${withoutSteps(url.pathname)}?${params.join("&")}${route}`;
}

const CHECKOUT_SEGMENT = /^(?:checkouts?|cart|basket|payments?|billing)$/iu;
const CHECKOUT_TITLE = /^\W*(?:secure )?checkout\s*(?:$|[-–—|:])/iu;
const JOB_SEGMENT = /^(?:jobs?|careers?|vacanc(?:y|ies)|positions?|openings?)$/iu;
const RESUME_NAME = /resum|résum|(?:^|[^a-z])cv(?:$|[^a-z])/iu;

function hasResumeUpload(root: ParentNode): boolean {
  return [...root.querySelectorAll<HTMLInputElement>("input[type=file]")].some((el) => RESUME_NAME.test(`${el.id} ${el.name} ${labelText(el)}`));
}

// Checkout and Payments are also company and team names.
function isJobPage(root: ParentNode, url: URL): boolean {
  return isApplicantSystem(url.hostname, detectAtsPlatform(url.hostname, root)) ||
    url.pathname.split("/").some((part) => JOB_SEGMENT.test(part)) ||
    hasResumeUpload(root);
}

// Accounts and payments are never job applications, even when Prefill filled the name and address on them.
export function isAccountOrCheckout(root: ParentNode, locationHref: string, pageTitle: string): boolean {
  if (isSignInForm(root)) return true;
  // Some employers make an account and take the application in one form. The password itself is never saved.
  if ([...root.querySelectorAll("input[type=password]")].some(isRendered) && !hasResumeUpload(root)) return true;
  if (root.querySelector("input[autocomplete*='cc-']") !== null) return true;
  const url = new URL(locationHref);
  if (isJobPage(root, url)) return false;
  return url.pathname.split("/").some((part) => CHECKOUT_SEGMENT.test(part)) || CHECKOUT_TITLE.test(pageTitle);
}

const SEARCH_BOX = /^q$|\bsearch\b|^(?:query|keywords?)$/iu;

export function isSearchBox(node: FormNode): boolean {
  return node.control === "text" && [node.label, node.placeholder, ...node.names].some((text) => SEARCH_BOX.test(text));
}

export function isSearchForm(root: ParentNode, plan: FillPlan): boolean {
  return root instanceof Element &&
    (root.matches("[role=search]") || root.querySelector("input[type=search]") !== null || plan.slots.some((s) => isSearchBox(s.node)));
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

  for (const planned of stillAsked(plan.slots)) {
    const { node, slot, slotKey } = planned;
    if (node.sensitive || node.owner === "signature") continue;
    if (slot.kind === "ignore" && isSearchBox(node)) continue;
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
