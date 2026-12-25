// SmartRecruiters' location box: the input sits in one shadow root and its listbox in the
// host's shadow root, and the options are custom elements without role="option".
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { driveCombobox } from "../src/actuators/comboboxDriver";
import { actuatePlan, chooseOption, compileFillPlan, extractFormGraph, vaultFromLegacyPerson } from "../src/index";

function mountNestedAutocomplete(): HTMLInputElement {
  document.body.innerHTML = "<x-autocomplete></x-autocomplete>";
  const outer = document.querySelector("x-autocomplete")!.attachShadow({ mode: "open" });
  outer.innerHTML = `<x-input></x-input><div id="menu-1" role="listbox"></div>`;
  const inner = outer.querySelector("x-input")!.attachShadow({ mode: "open" });
  inner.innerHTML = `<input role="combobox" aria-controls="menu-1" aria-label="City">`;
  const input = inner.querySelector("input")!;
  const menu = outer.getElementById("menu-1")!;
  input.addEventListener("input", () => {
    menu.innerHTML = input.value
      ? `<x-option>San Francisco, CA, US</x-option><x-option>San Francisco, Caraga, Philippines</x-option>`
      : "";
    for (const opt of menu.querySelectorAll("x-option")) {
      opt.addEventListener("click", () => {
        input.value = opt.textContent ?? "";
      });
    }
  });
  return input;
}

describe("combobox in nested shadow roots", () => {
  it("finds the listbox in the host's shadow root and picks a custom-element option", async () => {
    const input = mountNestedAutocomplete();
    const res = await driveCombobox(
      input,
      (options) => chooseOption(options, ["San Francisco, California, United States", "San Francisco, CA", "San Francisco"]).index,
      ["San Francisco"],
    );
    expect(res?.shown).toBe("San Francisco, CA, US");
    expect(input.value).toBe("San Francisco, CA, US");
  });

  it("waits for a typed search whose suggestions come back from the network", async () => {
    document.body.innerHTML = `<label for="loc">Location</label><input id="loc" aria-autocomplete="list" aria-controls="loc-list"><ul id="loc-list" role="listbox"></ul>`;
    const input = document.getElementById("loc") as HTMLInputElement;
    input.addEventListener("input", () => {
      setTimeout(() => {
        const list = document.getElementById("loc-list")!;
        list.innerHTML = `<li role="option" id="o1">San Ramon, CA, USA</li><li role="option" id="o2">San Ramón, Costa Rica</li>`;
        list.querySelector("li")!.addEventListener("click", () => {
          input.value = "San Ramon, CA, USA";
        });
      }, 1200);
    });
    const res = await driveCombobox(input, (options) => chooseOption(options, ["San Ramon, CA", "San Ramon"]).index, ["San Ramon"]);
    expect(res?.shown).toBe("San Ramon, CA, USA");
  });

  it("selects an option whose click handler sits on the shadow host (SmartRecruiters)", async () => {
    document.body.innerHTML = "<x-picker></x-picker>";
    const host = document.querySelector("x-picker")!;
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `<input role="combobox" aria-controls="m" aria-label="City"><div id="m" role="listbox"></div>`;
    const input = shadow.querySelector("input")!;
    const menu = shadow.getElementById("m")!;
    input.addEventListener("input", () => {
      menu.innerHTML = input.value ? `<x-option>San Ramon, CA, US</x-option>` : "";
    });
    host.addEventListener("click", (ev) => {
      const opt = ev.composedPath().find((n) => (n as Element).localName === "x-option") as Element | undefined;
      if (opt) input.value = opt.textContent ?? "";
    });
    await driveCombobox(input, (options) => chooseOption(options, ["San Ramon, CA"]).index, ["San Ramon"]);
    expect(input.value).toBe("San Ramon, CA, US");
  });
});

const vault = vaultFromLegacyPerson({
  name: { given: "Alex", family: "Rivera" },
  emails: [],
  phones: [],
  addresses: [{ street: "", city: "Berkeley", state: "CA", postalCode: "", country: "United States" }],
  links: [],
  custom: [{ label: "Work authorization", value: "Yes" }],
});
vault.education = [{ id: "d1", school: "University of California, Berkeley", degreeLevel: "bachelors", degreeName: "Bachelor of Science", major: "Computer Science", isCurrent: true }];

const box = (id = "c"): HTMLInputElement => document.getElementById(id) as HTMLInputElement;
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const combo = (label: string, id = "c"): string => `<div><label for="${id}">${label}</label><input id="${id}" type="text" role="combobox" aria-autocomplete="list" aria-controls="${id}-lb"></div>`;

async function fill(html: string, wire: () => void) {
  document.body.innerHTML = `<form>${html}</form>`;
  wire();
  const plan = compileFillPlan(extractFormGraph(document), vault, "example.com");
  return { plan, res: await actuatePlan(plan, { vault }) };
}

// A listbox that opens on typing or ArrowDown; rows() decides what it holds after a delay.
function wireList(rows: (typed: string) => string[], { id = "c", delay = 0, notice = "", role = "listbox", onPick = (t: string): void => { box(id).value = t; } } = {}): void {
  let turn = 0;
  const close = (): void => {
    turn += 1;
    document.getElementById(`${id}-lb`)?.remove();
  };
  const open = (): void => {
    close();
    const mine = turn;
    const list = document.createElement("div");
    list.id = `${id}-lb`;
    list.setAttribute("role", role);
    list.innerHTML = notice && `<div>${notice}</div>`;
    document.body.append(list);
    setTimeout(() => {
      if (mine !== turn) return;
      const found = rows(box(id).value);
      list.innerHTML = found.length ? "" : "<div>No options</div>";
      for (const t of found) {
        const row = document.createElement("div");
        row.setAttribute("role", "option");
        row.textContent = t;
        row.addEventListener("click", () => {
          close();
          onPick(t);
        });
        list.append(row);
      }
    }, delay);
  };
  box(id).addEventListener("input", open);
  box(id).addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") open();
    if (e.key === "Escape") close();
  });
}
const containing = (all: string[]) => (typed: string): string[] => all.filter((t) => t.toLowerCase().includes(typed.toLowerCase()));

describe("dropdowns on real application sites", () => {
  beforeEach(() => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 32));
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(["Loading...", "No options", "Searching…"])("waits past a %j notice (Ashby)", async (notice) => {
    await fill(combo("Location"), () => wireList(containing(["Berkeley, California, United States"]), { delay: 400, notice }));
    expect(box().value).toBe("Berkeley, California, United States");
  });

  it("gives up early on a list that stays empty", async () => {
    const started = Date.now();
    const { plan, res } = await fill(combo("Location"), () => wireList(() => []));
    expect(Date.now() - started).toBeLessThan(2000);
    expect([box().value, res.missedNodeIds]).toEqual(["", [plan.slots[0]!.node.id]]);
    expect(document.getElementById("c-lb")).toBeNull();
  });

  it("finds a school the list spells with a dash (Greenhouse)", async () => {
    const schools = ["Aalto University", "Berkeley College", "University of California - Berkeley", "University of California - Davis"];
    await fill(combo("School*"), () => wireList((typed) => (typed ? containing(schools)(typed) : schools.slice(0, 1)), { delay: 100 }));
    expect(box().value).toBe("University of California - Berkeley");
  });

  it("waits for a degree list that loads slowly", async () => {
    await fill(combo("Degree*"), () => wireList(containing(["Associate's Degree", "Bachelor's Degree", "Master's Degree"]), { delay: 500 }));
    expect(box().value).toBe("Bachelor's Degree");
  });

  it("reads react-select options that have no roles (Pinpoint)", async () => {
    await fill(`<div><label for="c">State</label><div id="shown">Select...</div><input id="c" type="text" role="combobox" aria-autocomplete="list"></div>`, () => {
      box().addEventListener("keydown", (e) => {
        if (e.key !== "ArrowDown") return;
        box().setAttribute("aria-controls", "react-select-3-listbox");
        document.body.insertAdjacentHTML("beforeend", `<div id="react-select-3-listbox"><div><div id="react-select-3-option-0">Alaska</div><div id="react-select-3-option-8">California</div></div></div>`);
        document.getElementById("react-select-3-option-8")!.addEventListener("click", () => { document.getElementById("shown")!.textContent = "California"; });
      });
    });
    expect(document.getElementById("shown")!.textContent).toBe("California");
  });

  const paylocity = (label: string, shown: string): string =>
    `<div aria-haspopup="listbox" aria-owns="c-list" aria-expanded="false"><div><div class="input-select-input-single-value">${shown}</div><div><input id="c" aria-label="${label}" aria-autocomplete="list" type="text"></div></div></div>`;
  const shownValue = (): string => document.querySelector(".input-select-input-single-value")!.textContent;

  it("finds the list named on a wrapper, with listitem rows (Paylocity)", async () => {
    await fill(paylocity("State", "Select a state"), () => {
      box().addEventListener("input", () => {
        document.getElementById("c-list")?.remove();
        if (!box().value) return;
        document.body.insertAdjacentHTML("beforeend", `<div id="c-list" role="list"><div><div role="listitem">CA</div></div></div>`);
        document.querySelector("[role=listitem]")!.addEventListener("click", () => {
          document.querySelector(".input-select-input-single-value")!.textContent = "CA";
          box().value = "";
        });
      });
    });
    expect(shownValue()).toBe("CA");
  });

  it("does not touch a choice the page made itself", async () => {
    const events: string[] = [];
    const { res } = await fill(paylocity("Country", "United States"), () => {
      for (const type of ["input", "keydown", "focus"]) box().addEventListener(type, () => events.push(type));
    });
    expect([shownValue(), events, res.filledCount]).toEqual(["United States", [], 0]);
  });

  it("does not leave a typed letter in the box (Cognito)", async () => {
    await fill(`${combo("State")}<ul id="c-lb" role="listbox"><li role="option">Alabama</li><li role="option">California</li></ul>`, () => {
      box().addEventListener("keydown", (e) => {
        if (e.key.length === 1) setTimeout(() => { box().value = e.key; }, 60);
      });
      for (const li of document.querySelectorAll("li")) li.addEventListener("click", () => { box().value = li.textContent; });
    });
    await wait(100);
    expect(box().value).toBe("California");
  });

  const menuButton = `<label for="s">State</label><button id="b" type="button" aria-haspopup="listbox" aria-expanded="false" aria-label="State –Select–"><span>–Select–</span></button><select id="s" aria-hidden="true" tabindex="-1" style="display:none"><option value=""></option></select>`;

  it("opens a menu button that ignores scripted clicks with Enter (BambooHR)", async () => {
    await fill(menuButton, () => {
      const b = document.getElementById("b")!;
      let isReady = false;
      b.addEventListener("focus", () => setTimeout(() => { isReady = true; }, 20));
      b.addEventListener("keydown", (e) => {
        if (e.key !== "Enter" || !isReady || document.getElementById("m")) return;
        document.body.insertAdjacentHTML("beforeend", `<div id="m"><input role="combobox" aria-autocomplete="list" aria-controls="lb"><div id="lb" role="listbox"><div role="option">Arkansas</div><div role="option">California</div></div></div>`);
        document.querySelector<HTMLInputElement>("#m input")!.focus();
        for (const o of document.querySelectorAll("#m [role=option]")) o.addEventListener("click", () => { b.querySelector("span")!.textContent = o.textContent; document.getElementById("m")!.remove(); });
      });
    });
    expect(document.getElementById("b")!.textContent).toBe("California");
  });

  it("fills and clears a box again when another field's change puts back the page's older copy (Paylocity)", async () => {
    const { res } = await fill(`<label for="t">City</label><input id="t">${combo("State")}`, () => {
      const city = box("t");
      let saved = "";
      city.addEventListener("input", () => { const typed = city.value; setTimeout(() => { saved = typed; }, 200); });
      wireList(containing(["Alabama", "California"]), { onPick: (t) => { box().value = t; city.value = saved; } });
      box().addEventListener("input", () => { if (box().value === "") city.value = saved; });
    });
    expect([box("t").value, box().value, res.missedNodeIds]).toEqual(["Berkeley", "California", []]);
    await wait(250);
    expect(await res.undo()).toEqual([]);
    expect([box("t").value, box().value]).toEqual(["", ""]);
  });

  it("closes a menu it cannot search", async () => {
    const { res } = await fill(menuButton, () => {
      const b = document.getElementById("b")!;
      b.addEventListener("click", () => b.setAttribute("aria-expanded", "true"));
      b.addEventListener("keydown", (e) => { if (e.key === "Escape") b.setAttribute("aria-expanded", "false"); });
    });
    expect([document.getElementById("b")!.getAttribute("aria-expanded"), res.filledCount, res.missedNodeIds.length]).toEqual(["false", 0, 1]);
  });

  it("reports a pick that does not stick as missed and leaves the box as it was", async () => {
    const { plan, res } = await fill(combo("Country"), () => wireList(containing(["Canada", "United States"]), { onPick: () => { box().value = ""; } }));
    expect([box().value, res.filledCount, res.missedNodeIds]).toEqual(["", 0, [plan.slots[0]!.node.id]]);
    expect(document.getElementById("c-lb")).toBeNull();
  });

  it("picks again when the page drops a pick, and undoes a choice that comes back on blur (Eightfold)", async () => {
    let chosen = "";
    let picks = 0;
    const { res } = await fill(combo("Country"), () => {
      wireList(containing(["Canada", "United States"]), {
        onPick: (t) => {
          picks += 1;
          if (picks > 1) chosen = chosen === t ? "" : t;
          box().value = chosen;
        },
      });
      box().addEventListener("blur", () => setTimeout(() => { box().value = chosen; }));
    });
    expect(box().value).toBe("United States");
    expect(await res.undo()).toEqual([]);
    expect([box().value, chosen]).toEqual(["", ""]);
  });

  // React sections that keep every answer in one object: two changes before a render lose the first.
  it("undoes dropdowns that share one page state, and reports one that cannot be cleared", async () => {
    let rendered: Record<string, string> = {};
    const set = (id: string, to: string): void => {
      const next = { ...rendered, [id]: to };
      setTimeout(() => {
        rendered = next;
        for (const i of ["g", "h", "v"]) document.getElementById(`${i}-shown`)!.textContent = rendered[i] || "Select...";
      });
    };
    const ids = ["g", "h", "v"];
    const { res } = await fill(
      ["Gender", "Are you Hispanic/Latino?", "Veteran Status"].map((l, i) => `<div>${combo(l, ids[i])}<span id="${ids[i]}-shown">Select...</span></div>`).join(""),
      () => {
        for (const id of ids) {
          wireList(containing(["Male", "Decline To Self Identify"]), { id, onPick: (t) => { box(id).value = ""; set(id, t); } });
          if (id !== "v") box(id).addEventListener("keydown", (e) => { if (e.key === "Backspace") set(id, ""); });
        }
      },
    );
    expect(Object.values(rendered)).toEqual(Array(3).fill("Decline To Self Identify"));
    const left = await res.undo();
    expect([rendered.g, rendered.h]).toEqual(["", ""]);
    expect(left.map((f) => f.element.id)).toEqual(["v"]);
  });

  // react-select 5: the choice stands beside an empty text box.
  const select = (id: string, label: string): string =>
    `<div id="${id}-w"><label for="${id}">${label}</label><div><div id="${id}-v"><div class="select__placeholder">Select...</div></div><input id="${id}" type="text" role="combobox" aria-autocomplete="list" aria-controls="${id}-lb"></div></div>`;
  const choose = (id: string, shown: string): void => {
    document.getElementById(`${id}-v`)!.innerHTML = `<div class="${shown ? "select__single-value" : "select__placeholder"}">${shown || "Select..."}</div>`;
  };
  const wireSelect = (id: string, options: string[], shownAs = (t: string): string => t): void => {
    wireList(containing(options), { id, onPick: (t) => { box(id).value = ""; choose(id, shownAs(t)); } });
    box(id).addEventListener("keydown", (e) => { if (e.key === "Backspace") choose(id, ""); });
  };
  const shownIn = (id: string): string => document.getElementById(`${id}-v`)!.textContent;

  it.each([["Canada", (t: string) => t], ["+246", (t: string) => t.replace(/^\D+/u, "")]])("undo keeps %s, chosen by the person after the fill", async (theirs, shownAs) => {
    const { res } = await fill(select("c", "Country"), () => wireSelect("c", ["Canada +1", "United States +1"], shownAs));
    expect([shownIn("c"), res.fields[0]!.isStillFilled()]).toEqual([shownAs("United States +1"), true]);
    choose("c", theirs);
    expect(res.fields[0]!.isStillFilled()).toBe(false);
    expect(await res.undo()).toEqual([]);
    expect(shownIn("c")).toBe(theirs);
  });

  it("undo keeps a longer answer the person chose in a box that holds its value", async () => {
    const { res } = await fill(combo("Country"), () => wireList(containing(["United States"])));
    box().value = "United States Minor Outlying Islands";
    await res.undo();
    expect(box().value).toBe("United States Minor Outlying Islands");
  });

  it("undo still clears a choice whose box gained a hint since", async () => {
    const { res } = await fill(select("c", "Country"), () => wireSelect("c", ["Canada +1", "United States +1"], (t) => t.replace(/^\D+/u, "")));
    document.getElementById("c-w")!.insertAdjacentHTML("beforeend", "<p>We ask this of everyone.</p>");
    expect(await res.undo()).toEqual([]);
    expect(shownIn("c")).toBe("Select...");
  });

  it("keeps a pick that the box shows as a code, picked once", async () => {
    let picks = 0;
    const { res } = await fill(combo("Country"), () => wireList(containing(["Canada", "United States"]), { onPick: (t) => { picks += 1; box().value = t === "United States" ? "US" : "CA"; } }));
    expect([box().value, picks, res.filledCount, res.missedNodeIds]).toEqual(["US", 1, 1, []]);
    await res.undo();
    expect(box().value).toBe("");
  });

  describe("a person who types while a slow dropdown loads", () => {
    const SCHOOL = "University of California, Berkeley";
    const slowSchool = (): void => wireList(containing([SCHOOL]), { id: "s", delay: 900 });
    const trusted = (type: string, el: Element): void => {
      const ev = new Event(type, { bubbles: true, composed: true });
      Object.defineProperty(ev, "isTrusted", { value: true });
      el.dispatchEvent(ev);
    };

    it("keeps the dropdown answer they changed", async () => {
      const filling = fill(combo("City", "c") + combo("School", "s"), () => { wireList(containing(["Berkeley", "Oakland"])); slowSchool(); });
      while (box("c").value !== "Berkeley") await wait(20);
      await wait(100);
      box("c").value = "Oakland";
      await filling;
      expect([box("c").value, box("s").value]).toEqual(["Oakland", SCHOOL]);
    });

    it("keeps a dropdown they answered before Prefill reached it", async () => {
      const filling = fill(combo("School", "s") + combo("City", "c"), () => { wireList(containing(["Berkeley", "Oakland"])); slowSchool(); });
      await wait(200);
      box("c").value = "Oakland";
      await filling;
      expect(box("c").value).toBe("Oakland");
    });

    it("leaves empty a text box they emptied", async () => {
      const filling = fill(`<label for="n">First name</label><input id="n">${combo("School", "s")}`, slowSchool);
      await wait(200);
      expect(box("n").value).toBe("Alex");
      box("n").value = "";
      trusted("input", box("n"));
      await filling;
      expect(box("n").value).toBe("");
    });
  });

  it("does not try every spelling at full length on a dropdown that never answers", async () => {
    const started = Date.now();
    await fill(combo("School"), () => undefined);
    expect(Date.now() - started).toBeLessThan(6500);
  }, 15_000);

  it("gives up on a list that loads for ever after one search", async () => {
    const started = Date.now();
    const { res } = await fill(`${combo("School")}<div id="c-lb" role="listbox"><div>Loading...</div></div>`, () => undefined);
    expect([Date.now() - started < 4000, res.missedNodeIds.length]).toEqual([true, 1]);
  }, 15_000);

  it("spends less on each further dropdown once some never answered", async () => {
    const started = Date.now();
    await fill(["Country", "State", "City", "Major", "Degree", "Gender", "Race", "Veteran status"].map((l, i) => combo(l, `x${String(i)}`)).join(""), () => undefined);
    expect(Date.now() - started).toBeLessThan(17_000);
  }, 40_000);
});
