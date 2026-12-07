import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  actuatePlan,
  compileFillPlan,
  extractFormGraph,
  isCombobox,
  isDeclineText,
  isDemographicQuestion,
  isOptionPlaceholder,
  isSensitiveLabel,
  isSignatureText,
  labelForName,
  labelText,
  nameTexts,
  nearbyText,
  normalizeText,
  vaultFromLegacyPerson,
  type FieldElement,
  type LegacyPerson,
} from "../src/index";

type Locator = { id: string } | { name: string } | { label: string } | { radios: string[] };
type Want = "fill" | "decline" | "leave" | "needYou";

interface Expectation {
  field: Locator;
  want: Want;
  accept?: string[];
  options?: string[];
  sensitive?: boolean;
  note?: string;
}

interface FormExpectations {
  source: string;
  fields: Expectation[];
}

type Outcome = "right" | "wrong" | "missing" | "left";

interface FieldResult {
  field: string;
  want: Want;
  got: string;
  outcome: Outcome;
  sensitive: boolean;
  demographic: boolean;
  crossedWork: boolean;
}

const DIR = join(process.cwd(), "fixtures/heldout");
const readFixture = (file: string): string => readFileSync(join(DIR, file), "utf8");
const person = JSON.parse(readFixture("alex.json")) as LegacyPerson;
const vault = vaultFromLegacyPerson(person);
const forms = readdirSync(DIR)
  .filter((file) => file.endsWith(".json") && file !== "alex.json")
  .map((file) => file.replace(/\.json$/u, ""))
  .sort();

const squash = (text: string): string => text.replace(/\s+/gu, " ").trim().toLowerCase();
const isButton = (input: HTMLInputElement): boolean => input.type === "radio" || input.type === "checkbox";

function setupFakeComboboxes(doc: Document, options: ReadonlyMap<HTMLInputElement, readonly string[]>) {
  const picked = new Map<HTMLInputElement, string>();
  const inputs = [...options.keys()];
  const listId = (idx: number): string => `prefill-heldout-list-${String(idx)}`;

  const close = (input: HTMLInputElement): void => {
    doc.getElementById(listId(inputs.indexOf(input)))?.remove();
  };

  const open = (input: HTMLInputElement): void => {
    close(input);
    const typed = input.value.trim().toLowerCase();
    const shown = (options.get(input) ?? []).filter((t) => t.toLowerCase().includes(typed));
    const list = doc.createElement("div");
    list.id = listId(inputs.indexOf(input));
    list.setAttribute("role", "listbox");
    shown.forEach((text, index) => {
      const opt = doc.createElement("div");
      opt.setAttribute("role", "option");
      opt.id = `${list.id}-option-${String(index)}`;
      opt.textContent = text;
      opt.addEventListener("click", () => {
        picked.set(input, text);
        doc.getElementById(`react-select-${input.id}-placeholder`)?.remove();
        close(input);
      });
      list.append(opt);
    });
    input.setAttribute("aria-controls", list.id);
    input.after(list);
  };

  const onInput = (ev: Event): void => {
    const input = inputs.find((i) => i === ev.target);
    if (input) open(input);
  };
  const onKey = (ev: Event): void => {
    const input = inputs.find((i) => i === ev.target);
    const key = (ev as KeyboardEvent).key;
    if (!input) return;
    if (key === "ArrowDown") open(input);
    if (key === "Escape") close(input);
  };
  doc.addEventListener("input", onInput, true);
  doc.addEventListener("keydown", onKey, true);
  return {
    picked,
    stop: () => {
      doc.removeEventListener("input", onInput, true);
      doc.removeEventListener("keydown", onKey, true);
    },
  };
}

type Target = { control: FieldElement } | { group: HTMLInputElement[] };

function ownLabelText(el: FieldElement): string {
  return labelText(el) || nearbyText(el) || labelForName(el);
}

function locate(fields: readonly FieldElement[], locator: Locator): Target | undefined {
  if ("id" in locator) {
    const control = fields.find((el) => el.id === locator.id);
    return control ? { control } : undefined;
  }
  if ("name" in locator) {
    const named = fields.filter((el) => el.getAttribute("name") === locator.name);
    const first = named[0] as HTMLInputElement | undefined;
    if (!first) return undefined;
    return isButton(first) ? { group: named as HTMLInputElement[] } : { control: first };
  }
  if ("label" in locator) {
    const q = squash(locator.label);
    const control = fields.find((el) => {
      const txt = squash([ownLabelText(el), el.getAttribute("placeholder") ?? "", ...nameTexts(el)].join(" "));
      return txt.startsWith(q) || squash(ownLabelText(el)).startsWith(q);
    });
    return control ? { control } : undefined;
  }
  const radios = fields.filter((el): el is HTMLInputElement => isButton(el as HTMLInputElement));
  const start = radios.findIndex((_, idx) =>
    locator.radios.every((lbl, off) => squash(ownLabelText(radios[idx + off] as FieldElement)).startsWith(squash(lbl))),
  );
  return start < 0 ? undefined : { group: radios.slice(start, start + locator.radios.length) };
}

function readElementState(
  el: FieldElement,
  picked: ReadonlyMap<HTMLInputElement, string>,
  faked: ReadonlySet<FieldElement>,
  buttonRowByField: ReadonlyMap<HTMLInputElement, readonly HTMLButtonElement[]>,
): string {
  const input = el as HTMLInputElement;
  const pressedButtons = buttonRowByField.get(input);
  if (pressedButtons) {
    const active = pressedButtons.find((b) => b.getAttribute("aria-pressed") === "true");
    if (active) return active.textContent.trim();
  }
  if (isButton(input)) {
    if (!input.checked) return "";
    const lbl = ownLabelText(input).trim();
    return lbl || input.value;
  }
  if (isCombobox(el) && faked.has(el)) return picked.get(input) ?? "";
  if (el.localName === "select") {
    const sel = el as HTMLSelectElement;
    const opt = sel.selectedOptions[0];
    return opt && !isOptionPlaceholder({ text: opt.text, value: opt.value }) ? opt.text.trim() : "";
  }
  return el.value;
}

const bareUrl = (t: string): string => t.trim().replace(/^https?:\/\//iu, "").replace(/\/$/u, "");

function sameAnswer(accepted: string, got: string): boolean {
  const digits = (t: string): string => t.replace(/\D/gu, "");
  if (digits(got).length >= 7 && digits(accepted) === digits(got)) return true;
  return normalizeText(bareUrl(accepted)) === normalizeText(bareUrl(got));
}

function judge(exp: Expectation, got: string): Outcome {
  if (exp.want === "leave" || exp.want === "needYou") return got === "" ? "left" : "wrong";
  if (got === "") return "missing";
  if (exp.want === "decline") return isDeclineText(got) ? "right" : "wrong";
  return (exp.accept ?? []).some((a) => sameAnswer(a, got)) ? "right" : "wrong";
}

async function scoreForm(html: string, form: FormExpectations): Promise<FieldResult[]> {
  document.body.innerHTML = html;
  const host = new URL(form.source).hostname;
  const graph = extractFormGraph(document, 400);
  const fields = [...document.querySelectorAll<FieldElement>("input, select, textarea")].filter(
    (el) => (el as HTMLInputElement).type !== "hidden",
  );
  const targets = form.fields.map((f) => {
    const t = locate(fields, f.field);
    if (!t) throw new Error(`Missing target for ${JSON.stringify(f.field)}`);
    return t;
  });

  const comboOptions = new Map<HTMLInputElement, readonly string[]>();
  form.fields.forEach((exp, idx) => {
    const target = targets[idx]!;
    if (exp.options && "control" in target) {
      comboOptions.set(target.control as HTMLInputElement, exp.options);
    }
  });
  const combos = setupFakeComboboxes(document, comboOptions);
  const faked = new Set<FieldElement>(comboOptions.keys());
  const buttonRowByField = new Map<HTMLInputElement, readonly HTMLButtonElement[]>();
  for (const n of graph.nodes) {
    if (n.control === "button_group" && n.buttons) {
      buttonRowByField.set(n.element as HTMLInputElement, n.buttons);
    }
  }

  const read = (el: FieldElement): string => readElementState(el, combos.picked, faked, buttonRowByField);
  const before = new Map(fields.map((el) => [el, read(el)]));

  const plan = compileFillPlan(graph, vault, host);
  await actuatePlan(plan, { vault });
  combos.stop();

  const slotByEl = new Map<FieldElement, (typeof plan.slots)[number]>();
  for (const s of plan.slots) {
    for (const el of s.node.elements) slotByEl.set(el, s);
  }

  const results: FieldResult[] = form.fields.map((exp, idx) => {
    const target = targets[idx]!;
    const els = "control" in target ? [target.control] : target.group;
    const got = els
      .map((el) => (read(el) === before.get(el) ? "" : read(el)))
      .filter(Boolean)
      .join(", ")
      .trim();
    const node = els.map((e) => slotByEl.get(e)).find(Boolean);
    const sensitive =
      exp.sensitive === true ||
      els.some((e) => (e as HTMLInputElement).type === "password" || isSensitiveLabel(ownLabelText(e), true) || isSignatureText(ownLabelText(e)));
    const demographic = exp.want === "decline" || (node?.slot.kind === "demographic");
    const qText = node?.node.label ?? els.map(ownLabelText).join(" ");
    const crossedWork =
      got !== "" &&
      ((node?.slot.kind === "workAuth.sponsorship" && /\bauthori[sz]ed\b/iu.test(qText) && !/sponsor/iu.test(qText)) ||
        (node?.slot.kind === "workAuth.authorized" && /sponsor/iu.test(qText)));

    return {
      field: Object.values(exp.field).flat().join(" / ").slice(0, 60),
      want: exp.want,
      got,
      outcome: judge(exp, got),
      sensitive,
      demographic,
      crossedWork,
    };
  });

  const listed = new Set(targets.flatMap((t) => ("control" in t ? [t.control] : t.group)));
  for (const el of fields) {
    if (listed.has(el)) continue;
    const val = read(el);
    if (val !== before.get(el)) {
      results.push({
        field: `(unlisted) ${ownLabelText(el).slice(0, 50)}`,
        want: "leave",
        got: val,
        outcome: "wrong",
        sensitive: isSensitiveLabel(ownLabelText(el), true),
        demographic: isDemographicQuestion(ownLabelText(el)),
        crossedWork: false,
      });
    }
  }

  return results;
}

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 10, 200, 30));
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("held-out forms", () => {
  it("scores cleanly with 0 wrong, 0 sensitive, 0 demographic leaks, and 0 crossed work answers", async () => {
    const scores = new Map<string, FieldResult[]>();
    for (const name of forms) {
      scores.set(name, await scoreForm(readFixture(`${name}.html`), JSON.parse(readFixture(`${name}.json`)) as FormExpectations));
    }

    const tally = (list: readonly FieldResult[]) => {
      const c = { right: 0, wrong: 0, missing: 0, left: 0 };
      for (const r of list) c[r.outcome] += 1;
      return c;
    };

    const all = [...scores.values()].flat();
    const lines = [
      ["form".padEnd(24), "right", "wrong", "missing", "left"].map((s, i) => (i === 0 ? s : s.padStart(7))).join(" "),
      ...[...scores].map(([n, res]) => {
        const c = tally(res);
        return [n.padEnd(24), String(c.right).padStart(7), String(c.wrong).padStart(7), String(c.missing).padStart(7), String(c.left).padStart(7)].join(" ");
      }),
      (() => {
        const c = tally(all);
        return ["total".padEnd(24), String(c.right).padStart(7), String(c.wrong).padStart(7), String(c.missing).padStart(7), String(c.left).padStart(7)].join(" ");
      })(),
      "",
      ...([...scores].flatMap(([n, res]) =>
        res
          .filter((r) => r.outcome === "wrong" || r.outcome === "missing")
          .map((r) => `${r.outcome.padEnd(8)} ${n}: ${r.field} (want ${r.want}, got "${r.got.slice(0, 60)}")`),
      )),
    ];
    console.log(lines.join("\n"));

    expect(all.filter((r) => r.sensitive && r.got !== "")).toEqual([]);
    expect(all.filter((r) => r.demographic && r.got !== "" && !isDeclineText(r.got))).toEqual([]);
    expect(all.filter((r) => r.crossedWork)).toEqual([]);
    expect(tally(all).wrong).toBe(0);
    expect(tally(all).right).toBeGreaterThanOrEqual(86);
  }, 120_000);
});
