// SmartRecruiters' location box: the input sits in one shadow root and its listbox in the
// host's shadow root, and the options are custom elements without role="option".
import { describe, expect, it } from "vitest";
import { driveCombobox } from "../src/actuators/comboboxDriver";
import { chooseOption } from "../src/index";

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
      "San Francisco",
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
    const res = await driveCombobox(input, (options) => chooseOption(options, ["San Ramon, CA", "San Ramon"]).index, "San Ramon");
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
    await driveCombobox(input, (options) => chooseOption(options, ["San Ramon, CA"]).index, "San Ramon");
    expect(input.value).toBe("San Ramon, CA, US");
  });
});

