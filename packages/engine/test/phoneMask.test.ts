// Tally's phone box rewrites "(415) 555-0142" to "+1 415-555-0142" as you type; that is a fill, not a rejection.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { actuatePlan, compileFillPlan, extractFormGraph, vaultFromLegacyPerson } from "../src/index";

const vault = vaultFromLegacyPerson({
  name: { given: "Alex", family: "Rivera" },
  emails: [],
  phones: ["(415) 555-0142"],
  addresses: [],
  links: [],
  custom: [],
});

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 32));
});
afterEach(() => {
  vi.restoreAllMocks();
});

function maskedPhone(prefix: string): HTMLInputElement {
  document.body.innerHTML = `<form><label for="p">Phone Number</label><input id="p" type="tel"></form>`;
  const input = document.getElementById("p") as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  input.addEventListener("input", () => {
    const digits = input.value.replace(/\D/gu, "").replace(/^1(?=\d{10}$)/u, "");
    setter.call(input, digits ? `${prefix}${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}` : "+");
  });
  return input;
}

describe("phone boxes that add a country code", () => {
  it("keeps the number when the box adds +1", async () => {
    const input = maskedPhone("+1 ");
    const res = await actuatePlan(compileFillPlan(extractFormGraph(document), vault, "tally.so"), { vault });
    expect(input.value).toBe("+1 415-555-0142");
    expect(res.filledCount).toBe(1);
  });

  it("still rejects a box that changes the number", async () => {
    const input = maskedPhone("+44 ");
    document.body.querySelector("form")!.insertAdjacentHTML("beforeend", "");
    input.addEventListener("input", () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "+44 7700 900123");
    });
    const res = await actuatePlan(compileFillPlan(extractFormGraph(document), vault, "tally.so"), { vault });
    expect(res.filledCount).toBe(0);
  });
});

describe("phone boxes that start with a country code", () => {
  const isEmpty = (type: string, shown: string): boolean => {
    document.body.innerHTML = `<form><label for="p">Phone</label><input id="p" type="${type}" value="${shown}"></form>`;
    return extractFormGraph(document).nodes[0]!.isEmpty;
  };

  it("counts a bare code as empty, but not a number or another box's text", () => {
    expect([isEmpty("tel", "+1"), isEmpty("tel", "+31 "), isEmpty("tel", "+1 510"), isEmpty("text", "+1")]).toEqual([true, true, false, false]);
  });
});
