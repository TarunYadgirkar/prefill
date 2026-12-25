// An import that found only one of the two work answers keeps it as a fact, since a work entry needs both.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { choicesForNode, compileFillPlan, createEmptyVault, extractFormGraph, type FactEntry } from "../src/index";

const AUTHORIZED = "Are you legally authorized to work in the United States?";
const SPONSOR = "Will you now or in the future require visa sponsorship?";
const YES_NO = `<option value="">Select</option><option>Yes</option><option>No</option>`;

function plan(question: string, label: string, value: string, source: FactEntry["source"] = "imported") {
  document.body.innerHTML = `<form><label for="t">${question}</label><select id="t">${YES_NO}</select></form>`;
  const fact: FactEntry = { id: "f", label, value, matchWords: [], source, updatedAt: "2026-12-01T00:00:00Z" };
  const vault = { ...createEmptyVault("2026-12-01T00:00:00Z"), facts: [fact] };
  const graph = extractFormGraph(document);
  const host = "jobs.example.com";
  return { vault, graph, slot: compileFillPlan(graph, vault, host).slots[0]!, choices: choicesForNode(graph.nodes[0]!, graph, vault, host) };
}

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 32));
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("a work answer saved without its other half", () => {
  it.each([
    [AUTHORIZED, "Work authorization (US)", "Yes", "Yes"],
    [AUTHORIZED, "Work authorization", "false", "No"],
    [AUTHORIZED.replace("the United States", "India"), "Work authorization (India)", "Yes", "Yes"],
    [SPONSOR, "Sponsorship (US)", "No", "No"],
    [SPONSOR, "Sponsorship (US)", "true", "Yes"],
  ])("fills %s from %s = %s", (question, label, value, expected) => {
    const { slot } = plan(question, label, value);
    expect(slot.action).toBe("fill");
    expect(slot.chosen?.value).toBe(expected);
  });

  it.each([
    [AUTHORIZED, "Work authorization (US)", "US citizen"],
    [SPONSOR, "Sponsorship (US)", "Will need H-1B"],
  ])("offers but never fills %s from the unclear %s = %s", (question, label, value) => {
    const { slot, choices } = plan(question, label, value);
    expect(slot.action).toBe("need_you");
    expect(slot.chosen).toBeUndefined();
    expect(slot.alternatives.map((c) => c.value)).toEqual([value]);
    expect(choices.map((c) => c.value)).toEqual([value]);
  });

  it.each([
    [AUTHORIZED, "Sponsorship (US)", "Yes"],
    [SPONSOR, "Work authorization (US)", "Yes"],
    [AUTHORIZED, "Work authorization (Canada)", "Yes"],
    [AUTHORIZED, "Work authorization (Summer 2027)", "Yes"],
    [SPONSOR, "Sponsorship experience", "Yes"],
  ])("never answers %s from %s", (question, label, value) => {
    const { slot } = plan(question, label, value);
    expect(slot.action).toBe("need_you");
    expect(slot.alternatives).toEqual([]);
  });

  it("doesn't fill a draft", () => {
    expect(plan(AUTHORIZED, "Work authorization (US)", "Yes", "draft").slot.action).toBe("need_you");
  });

  it("gives way to the full work entry", () => {
    const { vault, graph } = plan(AUTHORIZED, "Work authorization (US)", "Yes");
    vault.workAuth = { US: { authorized: false, requiresSponsorshipNow: true, requiresSponsorshipFuture: true } };
    expect(compileFillPlan(graph, vault, "jobs.example.com").slots[0]!.chosen?.value).toBe("No");
  });
});
