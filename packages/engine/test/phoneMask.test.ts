// Tally's phone box rewrites "(415) 555-0142" to "+1 415-555-0142" as you type; that is a fill, not a rejection.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { actuatePlan, compileFillPlan, extractFormGraph, fitPhoneForNode, vaultFromLegacyPerson } from "../src/index";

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

const setRaw = (i: HTMLInputElement, v: string): void => Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(i, v);
const digitsOf = (v: string): string => v.replace(/\D/gu, "");
const box = (id: string): HTMLInputElement => document.getElementById(id) as HTMLInputElement;

async function fillPhone(html: string, wire?: () => void, phone = "+1 (510) 555-0134") {
  document.body.innerHTML = `<form>${html}</form>`;
  wire?.();
  const person = structuredClone(vault);
  person.identity.phones[0]!.value = phone;
  const plan = compileFillPlan(extractFormGraph(document), person, "example.com");
  return { plan, res: await actuatePlan(plan, { vault: person }) };
}

describe("phone boxes and the country code beside them", () => {
  it("writes the national number beside a code picker that shows +1 (SuccessFactors)", async () => {
    await fillPhone(`<label for="c">Country/Region Code:*</label><select id="c"><option value="">- Select -</option><option value="AR">Argentina (+54)</option><option value="US">United States (+1)</option></select><label for="p">Phone Number:*</label><input id="p" type="text" maxlength="99">`, () => {
      (document.getElementById("c") as HTMLSelectElement).value = "US";
    });
    expect(box("p").value).toBe("(510) 555-0134");
  });

  it("waits for the page to show the code it was just given (Phenom)", async () => {
    await fillPhone(
      `<label for="c">Phone Country Code *</label><select id="c"><option value="">Please select</option><option value="GB">United Kingdom (+44)</option><option value="US">United States of America (+1)</option></select><label for="p">Phone Number *</label><input id="p" type="text">`,
      () => {
        const code = document.getElementById("c") as HTMLSelectElement;
        code.addEventListener("change", () => {
          const chosen = code.value;
          if (chosen === "") return;
          code.value = "";
          setTimeout(() => { code.value = chosen; }, 100);
        });
      },
    );
    expect([(document.getElementById("c") as HTMLSelectElement).value, box("p").value]).toEqual(["US", "(510) 555-0134"]);
  });

  it("does not put the number in a box for the code texted to it", async () => {
    await fillPhone(`<label for="p">Enter the code sent to your phone</label><input id="p" type="text">`);
    expect(box("p").value).toBe("");
  });

  it.each(["+1 (510) 555-0134", "5105550134"])("lets the page split %s when its code picker is empty (Dayforce)", async (phone) => {
    await fillPhone(
      `<label for="p">Mobile Phone Number</label><div><div><input type="search" role="combobox" aria-label="Country dialing code" id="c" value=""></div><input autocomplete="tel-national" maxlength="30" id="p" type="text"></div>`,
      () => {
        box("p").addEventListener("blur", () => {
          if (!box("p").value.startsWith("+1")) return;
          box("c").value = "+1";
          setRaw(box("p"), digitsOf(box("p").value).slice(1));
        });
      },
      phone,
    );
    expect([box("c").value, box("p").value]).toEqual(["+1", "5105550134"]);
  });

  it("keeps the national number in a lone tel-national box", async () => {
    await fillPhone(`<label for="p">Phone</label><input id="p" autocomplete="tel-national">`);
    expect(box("p").value).toBe("(510) 555-0134");
  });

  it.each(["+1", "+31"])("replaces a preset calling code %s and puts it back on undo", async (code) => {
    const { res } = await fillPhone(`<label for="p">Phone number *</label><input id="p" type="tel" autocomplete="tel" value="${code}">`);
    expect(box("p").value).toBe("+1 (510) 555-0134");
    void res.undo();
    expect(box("p").value).toBe(code);
  });

  it("leaves a number the person typed", async () => {
    await fillPhone(`<label for="p">Phone</label><input id="p" type="tel" value="+1 415 555 0000">`);
    expect(box("p").value).toBe("+1 415 555 0000");
  });
});

describe("phone masks", () => {
  const usMask = (): void => {
    box("p").addEventListener("input", () => {
      const d = digitsOf(box("p").value).slice(0, 10);
      setRaw(box("p"), `(${d.slice(0, 3)}${d.length > 3 ? `) ${d.slice(3, 6)}-${d.slice(6)}` : ""}`);
    });
  };

  it.each(['placeholder="Phone Number" data-mask="(999) 999-9999"', 'placeholder="Add phone number" maxlength="150"'])("fills a US mask that cuts off the +1: %s", async (attrs) => {
    await fillPhone(`<label for="p">Phone</label><input id="p" type="tel" ${attrs}>`, usMask);
    expect(box("p").value).toBe("(510) 555-0134");
  });

  it("does not pass a US number off as a UK one", async () => {
    const ukMask = (): void => {
      box("p").addEventListener("input", () => {
        const d = digitsOf(box("p").value).slice(0, 11);
        setRaw(box("p"), d.length > 5 ? `${d.slice(0, 5)} ${d.slice(5)}` : d);
      });
    };
    for (const placeholder of ["00000 000000", ""]) {
      const { res } = await fillPhone(`<label for="p">Mobile Tel *</label><input id="p" type="tel" placeholder="${placeholder}">`, ukMask);
      expect([box("p").value, res.filledCount]).toEqual(["", 0]);
    }
  });

  // Jotform's mask answers the first clear with "(3_) ____-____" and empties on the second.
  const leftoverMask = (format: (d: string) => string) => (): void => {
    let had = false;
    box("p").addEventListener("input", () => {
      if (box("p").value === "") {
        if (had) setRaw(box("p"), "(3_) ____-____");
        had = false;
        return;
      }
      setRaw(box("p"), format(digitsOf(box("p").value)));
      had = true;
    });
  };

  it("empties a box whose mask rejected the number and reports it missed", async () => {
    const { plan, res } = await fillPhone(`<label for="p">Phone</label><input id="p" type="tel">`, leftoverMask((d) => `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6, 10)}`));
    expect(box("p").value).toBe("");
    expect(res.missedNodeIds).toEqual([plan.slots[0]!.node.id]);
  });

  it("undo empties a masked box", async () => {
    const { res } = await fillPhone(`<label for="p">Phone</label><input id="p" type="tel" autocomplete="tel-national">`, leftoverMask((d) => `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`));
    expect(res.filledCount).toBe(1);
    void res.undo();
    expect(box("p").value).toBe("");
  });

  it("splits the number over boxes of 3, 3 and 4 digits (Wufoo)", async () => {
    await fillPhone(`<ul><li><label>Cell Phone Number</label><span><input id="p1" name="phone1" type="tel" maxlength="3"></span>-<span><input id="p2" name="phone2" type="tel" maxlength="3"></span>-<span><input id="p3" name="phone3" type="tel" maxlength="4"></span></li></ul>`);
    expect([box("p1").value, box("p2").value, box("p3").value]).toEqual(["510", "555", "0134"]);
  });

  it.each(["(___) ___-____", "___-___-____", "(000) 000-0000 x0000"])("reads the placeholder %j as a US number", async (placeholder) => {
    await fillPhone(`<label for="p">Phone</label><input id="p" type="tel" placeholder="${placeholder}">`);
    expect(box("p").value).toBe("(510) 555-0134");
  });

  it("does not put the phone in fax boxes", async () => {
    const part = (n: number, max: number): string => `<input id="p${String(n)}" type="tel" maxlength="${String(max)}">`;
    await fillPhone(`<div><label>Fax number</label>${part(1, 3)}${part(2, 3)}${part(3, 4)}</div>`);
    expect([box("p1").value, box("p2").value, box("p3").value]).toEqual(["", "", ""]);
    await fillPhone(`<label for="p">Fax *</label><input id="p" type="tel"><label for="p2">Phone / Fax</label><input id="p2" type="tel">`);
    expect([box("p").value, box("p2").value]).toEqual(["", "+1 (510) 555-0134"]);
  });

  it("fits area-code and local boxes that belong together", () => {
    document.body.innerHTML = `<form><input id="a" autocomplete="section-1 tel-area-code"><input id="b" autocomplete="section-1 tel-local"></form>`;
    const fit = (id: string) => fitPhoneForNode("+1 (510) 555-0134", { element: box(id), autocomplete: box(id).getAttribute("autocomplete"), placeholder: "", maxLength: Infinity });
    expect([fit("a"), fit("b")]).toEqual(["510", "555-0134"]);
  });
});
