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
});
