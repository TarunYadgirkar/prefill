import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { vaultFromLegacyPerson, type BridgeResponse } from "@prefill/engine";
import { mountPrefillContent } from "../src/content";

const vault = vaultFromLegacyPerson({
  name: { given: "Alex", family: "Rivera" }, emails: ["alex@example.com"], phones: [], addresses: [], links: [], custom: [],
});
const wait = (ms = 20): Promise<void> => new Promise((r) => setTimeout(r, ms));
const email = (): HTMLInputElement => document.getElementById("em") as HTMLInputElement;
const host = (): HTMLElement => root.host as HTMLElement;
// Not composed: happy-dom would show the page's listeners what is inside the closed root.
const click = (el: HTMLElement): boolean => el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
let root: ShadowRoot;
let cleanup = (): void => undefined;

async function openPicker(): Promise<HTMLElement> {
  email().dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
  await wait();
  return root.querySelector<HTMLElement>(".pf-picker-item")!;
}

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 60, 240, 34));
  const attach = Element.prototype.attachShadow;
  vi.spyOn(Element.prototype, "attachShadow").mockImplementationOnce(function (this: Element, init: ShadowRootInit) {
    root = attach.call(this, init);
    return root;
  });
  document.body.innerHTML = `<form id="f"><label for="em">Email</label><input id="em"></form>`;
  cleanup = mountPrefillContent(document, {
    isTrusted: () => true,
    transport: async (req): Promise<BridgeResponse> =>
      req.type === "getSnapshot" ? { type: "snapshot", vault, intelligenceAvailable: false, applicationCount: 0 } : { type: "mutationOk", vault },
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute("style");
  document.body.innerHTML = "";
});

describe("clicks on the picker", () => {
  it("counts once the picker has been in view for a moment", async () => {
    const item = await openPicker();
    click(item);
    await wait();
    expect(email().value).toBe("");
    await wait(400);
    click(item);
    await wait();
    expect(email().value).toBe("alex@example.com");
  });

  it.each<[string, () => void]>([
    ["fades Prefill's box", () => host().style.setProperty("opacity", "0", "important")],
    ["moves Prefill's box into a hidden one", () => {
      const div = document.createElement("div");
      div.style.opacity = "0";
      document.body.append(div);
      div.append(host());
    }],
    ["fades the whole page", () => document.documentElement.style.setProperty("opacity", "0")],
    ["hides the field", () => document.getElementById("f")!.style.setProperty("opacity", "0")],
    ["draws over the picker", () => {
      const cover = document.createElement("div");
      cover.id = "cover";
      cover.style.cssText = "pointer-events:none;background-color:rgb(255, 255, 255)";
      document.documentElement.append(cover);
    }],
  ])("does nothing when the page %s", async (_what, tamper) => {
    const item = await openPicker();
    await wait(400);
    tamper();
    click(item);
    await wait();
    expect(email().value).toBe("");
    document.getElementById("cover")?.remove();
  });

  const svgFilter = (matrix: string, attributes = ""): string =>
    `<svg style="display:none"><filter id="look" ${attributes}><feColorMatrix type="matrix" values="${matrix}"></feColorMatrix></filter></svg>`;
  const clickWith = async (filter: string, svg = ""): Promise<string> => {
    document.body.insertAdjacentHTML("beforeend", svg);
    document.documentElement.style.filter = filter;
    const item = await openPicker();
    await wait(400);
    click(item);
    await wait();
    return email().value;
  };
  const INVERT = "0.333 -0.667 -0.667 0 1 -0.667 0.333 -0.667 0 1 -0.667 -0.667 0.333 0 1 0 0 0 1 0";

  it.each([
    ["invert(1) hue-rotate(180deg) brightness(0.9) contrast(0.95)", ""],
    ["opacity(1) blur(0px)", ""],
    ['url("#look")', svgFilter(INVERT)],
    ['url("#missing")', ""],
  ])("counts under a dark-mode filter: %s", async (filter, svg) => {
    expect(await clickWith(filter, svg)).toBe("alex@example.com");
  });

  it.each([
    ["brightness(0.05)", ""],
    ["contrast(0)", ""],
    ["opacity(0.1)", ""],
    ["blur(9px)", ""],
    ['url("https://evil.test/x.svg#look")', ""],
    ['url("#look")', svgFilter(INVERT.replace("0 0 0 1 0", "0 0 0 0 0"))],
    ['url("#look")', svgFilter("0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 0 0 0 1 0")],
    ['url("#look")', svgFilter(INVERT, 'width="0"')],
    ['url("#look")', `<svg><filter id="look"><feFlood flood-opacity="0"></feFlood></filter></svg>`],
  ])("does nothing under a filter that hides the page: %s", async (filter, svg) => {
    expect(await clickWith(filter, svg)).toBe("");
  });

  it("does nothing when the page shows the picker again just before the click", async () => {
    const item = await openPicker();
    document.documentElement.style.opacity = "0";
    await wait(400);
    document.documentElement.style.opacity = "";
    click(item);
    await wait();
    expect(email().value).toBe("");
  });

  it("stays closed when the page focuses the field by itself", async () => {
    vi.stubGlobal("navigator", Object.assign(Object.create(navigator) as Navigator, {}));
    Object.defineProperty(navigator, "userActivation", { configurable: true, value: { isActive: false } });
    expect(await openPicker()).toBeNull();
    Object.defineProperty(navigator, "userActivation", { configurable: true, value: { isActive: true } });
    expect(await openPicker()).not.toBeNull();
  });
});
