// v1 drafts were only ever offered in Prefill's list, never filled.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { choicesForNode, compileFillPlan, createEmptyVault, extractFormGraph, type FactEntry } from "../src/index";

const fact = (id: string, value: string, source: FactEntry["source"]): FactEntry => ({
  id, label: "Why us", value, matchWords: [], source, updatedAt: "2026-12-01T00:00:00Z",
});

function plan(html: string, facts: FactEntry[]) {
  document.body.innerHTML = `<form>${html}</form>`;
  const vault = { ...createEmptyVault("2026-12-01T00:00:00Z"), facts };
  const graph = extractFormGraph(document);
  const host = "jobs.example.com";
  return { slot: compileFillPlan(graph, vault, host).slots[0]!, choices: choicesForNode(graph.nodes[0]!, graph, vault, host) };
}

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 32));
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("drafts", () => {
  it.each([
    `<label for="t">Why us?</label><textarea id="t"></textarea>`,
    `<label for="t">Why us?</label><select id="t"><option value="">Select</option><option>Dear Acme</option></select>`,
    `<label for="t">Why us?</label><input id="t" role="combobox" aria-expanded="false">`,
  ])("are offered but not filled in %s", (html) => {
    const { slot, choices } = plan(html, [fact("d", "Dear Acme", "draft")]);
    expect(slot.action).toBe("need_you");
    expect(slot.chosen).toBeUndefined();
    expect(slot.alternatives.map((c) => c.value)).toEqual(["Dear Acme"]);
    expect(choices.map((c) => c.value)).toEqual(["Dear Acme"]);
  });

  it("don't stop a saved answer from filling", () => {
    const html = `<label for="t">Why us?</label><textarea id="t"></textarea>`;
    const { slot } = plan(html, [fact("d", "Dear Acme", "draft"), fact("a", "Great team", "manual")]);
    expect(slot.action).toBe("fill");
    expect(slot.chosen?.value).toBe("Great team");
  });

  it.each([
    `<label for="t">Why us?</label><textarea id="t"></textarea>`,
    `<label for="t">Why us?</label><select id="t"><option value="">Select</option><option>Maybe</option></select>`,
  ])("stay offered when the saved answer can't be used in %s", (html) => {
    const { slot } = plan(html, [fact("d", "Dear Acme", "draft"), fact("a", "Yes", "manual")]);
    expect(slot.action).toBe("need_you");
    expect(slot.alternatives.map((c) => c.value)).toContain("Dear Acme");
  });
});
