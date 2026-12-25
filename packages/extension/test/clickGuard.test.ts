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

  // happy-dom knows neither pseudo-elements nor some newer properties.
  const pageLooks = (looks: object, pseudo?: string): void => pageLooksAt(document.documentElement, looks, pseudo);
  const pageLooksAt = (target: Element, looks: object, pseudo?: string): void => {
    const real = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((el, which) => {
      const style = real(el);
      if (el !== target || (which ?? undefined) !== pseudo) return style;
      return new Proxy(style, { get: (at, name) => (name in looks ? looks[name as keyof object] : Reflect.get(at, name, at)) as unknown });
    });
  };
  const addAfterHost = (css: string, html = ""): HTMLElement => {
    const box = document.createElement("div");
    box.id = "cover";
    box.style.cssText = css;
    box.innerHTML = html;
    document.documentElement.append(box);
    return box;
  };
  const COVER = `<div style="pointer-events:none;background-color:rgb(255, 255, 255)"></div>`;
  const drawn = { content: '""', position: "fixed", zIndex: "2147483647", pointerEvents: "none", backgroundColor: "rgb(255, 255, 255)", width: "900px", height: "700px" };
  const clickAfter = async (change: () => void, settle = 0): Promise<string> => {
    const item = await openPicker();
    await wait(400);
    change();
    await wait(settle);
    click(item);
    await wait();
    document.querySelectorAll("#cover").forEach((el) => el.remove());
    return email().value;
  };

  it.each<[string, () => void]>([
    ["an open shadow root", () => (addAfterHost("").attachShadow({ mode: "open" }).innerHTML = COVER)],
    ["a shadow root in a shadow root", () => {
      const outer = addAfterHost("").attachShadow({ mode: "open" });
      outer.innerHTML = "<p><b></b></p>";
      outer.querySelector("b")!.attachShadow({ mode: "open" }).innerHTML = COVER;
    }],
    ["a closed shadow root", () => {
      const box = addAfterHost("");
      const closed = box.attachShadow({ mode: "closed" });
      closed.innerHTML = COVER;
      vi.stubGlobal("chrome", { dom: { openOrClosedShadowRoot: (el: Element) => (el === box ? closed : null) } });
    }],
    ["a box marked hidden but shown", () => addAfterHost("display:block;pointer-events:none;background-color:rgb(0, 0, 0)").setAttribute("hidden", "")],
    ["a popover in the page's own shadow root", () => {
      const box = document.createElement("div");
      document.body.append(box);
      box.attachShadow({ mode: "open" }).innerHTML = COVER;
      const shadow = box.shadowRoot!;
      const query = shadow.querySelectorAll.bind(shadow) as (selector: string) => NodeListOf<Element>;
      vi.spyOn(shadow, "querySelectorAll").mockImplementation((selector: string) => query(selector.includes(":popover-open") ? "div" : selector));
    }],
    ["a blacked-out backdrop", () => pageLooksAt(addAfterHost("pointer-events:none"), { backdropFilter: "brightness(0)" })],
    ["a box in display: contents", () => addAfterHost("display:contents;position:relative;z-index:0", COVER)],
    ["a pseudo-element made of padding", () => pageLooksAt(addAfterHost(""), { ...drawn, width: "0px", height: "0px", paddingTop: "300px", paddingLeft: "300px" }, "::after")],
    ["text", () => addAfterHost("pointer-events:none", "\u2588\u2588\u2588")],
    ["a page blended to white", () => pageLooks({ mixBlendMode: "screen" })],
    ["a page masked by a border", () => pageLooks({ webkitMaskBoxImageSource: "linear-gradient(rgba(0, 0, 0, 0), rgba(0, 0, 0, 0))" })],
    ["a view transition that shows an older picture of the page", () => {
      const query = document.querySelectorAll.bind(document) as (selector: string) => NodeListOf<Element>;
      vi.spyOn(document, "querySelectorAll").mockImplementation((selector: string) => query(selector === ":active-view-transition" ? "html" : selector));
    }],
    ["the page's ::after", () => pageLooks(drawn, "::after")],
    ["a popover that is still on its way out", () => {
      const box = document.createElement("div");
      box.innerHTML = COVER;
      document.body.append(box);
      (document as unknown as { getAnimations: () => unknown[] }).getAnimations = () => [{ transitionProperty: "overlay", effect: { target: box } }];
    }],
    ["a cover behind a form that has a box named after the next sibling", () => {
      const form = document.createElement("form");
      Object.defineProperty(form, "nextElementSibling", { value: null });
      document.documentElement.append(form);
      form.id = "cover";
      addAfterHost("pointer-events:none;background-color:rgb(255, 255, 255)");
    }],
    ["the page itself when a flex order lifts it", () => {
      document.body.insertAdjacentHTML("beforeend", COVER);
      pageLooksAt(document.body, { order: "1", position: "relative", zIndex: "2147483647" });
    }],
    ["a form with a hidden box named after its parent", () => {
      const cover = addAfterHost("pointer-events:none;background-color:rgb(255, 255, 255)", '<input style="display:none">');
      Object.defineProperty(cover, "parentElement", { value: cover.firstElementChild });
    }],
  ])("does nothing under %s", async (_what, cover) => {
    expect(await clickAfter(cover, 0)).toBe("");
    Reflect.deleteProperty(document, "getAnimations");
  });

  it("does nothing just after a cover that made the check fail is gone", async () => {
    expect(await clickAfter(() => {
      const cover = addAfterHost("pointer-events:none;background-color:rgb(255, 255, 255)");
      Object.defineProperty(cover, "ownerDocument", { value: document.createElement("input") });
      setTimeout(() => cover.remove(), 250);
    }, 300)).toBe("");
  });

  // What the browser would click, over the whole page.
  const clicksGoTo = (el: Element | null): void => {
    vi.spyOn(document, "elementFromPoint").mockReturnValue(el);
  };

  it("does nothing just after a cover that took the clicks itself is gone", async () => {
    expect(await clickAfter(() => {
      clicksGoTo(document.body);
      setTimeout(() => clicksGoTo(host()), 250);
    }, 300)).toBe("");
    expect(await clickAfter(() => clicksGoTo(host()), 450)).toBe("alex@example.com");
  });

  it("still counts when something small lies over a corner of the picker", async () => {
    vi.spyOn(document, "elementFromPoint").mockImplementation((x, y) => (x < 90 && y < 82 ? document.body : host()));
    expect(await clickAfter(() => undefined, 200)).toBe("alex@example.com");
  });

  it("does nothing just after the picker moved", async () => {
    const moveTo = (x: number): void => {
      vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(x, 60, 240, 34));
    };
    expect(await clickAfter(() => moveTo(12), 130)).toBe("alex@example.com");
    email().value = "";
    expect(await clickAfter(() => moveTo(90), 130)).toBe("");
    expect(await clickAfter(() => undefined, 100)).toBe("alex@example.com");
  });

  it("still counts when the button shrinks because it is pressed", async () => {
    const pressed = new DOMRect(10 + 240 * 0.02, 60 + 34 * 0.02, 240 * 0.96, 34 * 0.96);
    expect(await clickAfter(() => vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(pressed))).toBe("alex@example.com");
  });

  it("does nothing just after the view moved over the page", async () => {
    const view = { width: 400, height: 700, offsetLeft: 0, offsetTop: 0, pageLeft: 0, pageTop: 0, scale: 1, addEventListener: vi.fn(), removeEventListener: vi.fn() };
    vi.stubGlobal("visualViewport", view);
    expect(await clickAfter(() => (view.pageTop = 200), 130)).toBe("");
    expect(await clickAfter(() => (view.scale = 2), 130)).toBe("");
    expect(await clickAfter(() => undefined, 100)).toBe("alex@example.com");
  });

  it("does nothing before the picker has been drawn", async () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (draw: FrameRequestCallback) => frames.push(draw));
    const item = await openPicker();
    await wait(400);
    click(item);
    await wait();
    expect(email().value).toBe("");
    while (frames.length > 0) frames.shift()!(0);
    await wait(400);
    click(item);
    await wait();
    expect(email().value).toBe("alex@example.com");
  });

  it("does nothing when a cover in a new shadow root goes away just before the click on a slow page", async () => {
    const real = performance.now.bind(performance);
    let slow = 0;
    vi.spyOn(performance, "now").mockImplementation(() => real() + (slow += 70));
    const item = await openPicker();
    await wait(400);
    const box = document.createElement("div");
    document.body.append(box);
    const shadow = box.attachShadow({ mode: "open" });
    shadow.innerHTML = COVER;
    const query = shadow.querySelectorAll.bind(shadow) as (selector: string) => NodeListOf<Element>;
    vi.spyOn(shadow, "querySelectorAll").mockImplementation((selector: string) => query(selector.includes(":popover-open") ? "div" : selector));
    await wait(500);
    box.remove();
    click(item);
    await wait();
    expect(email().value).toBe("");
  });

  it.each([
    { translate: "0px 300px" }, { scale: "3" }, { rotate: "90deg" }, { offsetPath: 'path("M 0 0 H 9")' }, { zoom: "1.4" },
  ])("does nothing when the page has just moved with %o", async (looks) => {
    expect(await clickAfter(() => pageLooks(looks))).toBe("");
  });

  it.each<[string, () => void]>([
    ["a transparent overlay", () => addAfterHost("pointer-events:none;background-color:rgba(0, 0, 0, 0)")],
    ["a faint one", () => addAfterHost("pointer-events:none;opacity:0.04;background-color:rgb(0, 0, 0)")],
    ["a decorated page below Prefill", () => addAfterHost("position:fixed;z-index:9999;pointer-events:none;background-color:rgb(0, 0, 0)", COVER)],
    ["a decorative ::after below Prefill", () => pageLooks({ ...drawn, zIndex: "9999" }, "::after")],
    ["a faint ::after", () => pageLooks({ ...drawn, opacity: "0.04" }, "::after")],
    ["another extension's empty box", () => addAfterHost("").attachShadow({ mode: "open" })],
    ["a page zoomed all the time", () => pageLooks({ zoom: "0.9" })],
    ["a page in full screen", () => {
      document.body.insertAdjacentHTML("beforeend", COVER);
      const query = document.querySelectorAll.bind(document) as (selector: string) => NodeListOf<Element>;
      vi.spyOn(document, "querySelectorAll").mockImplementation((selector: string) => query(selector.includes(":fullscreen") ? "html" : selector));
    }],
  ])("still counts with %s", async (_what, change) => {
    expect(await clickAfter(change, 500)).toBe("alex@example.com");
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
    ["invert(0.95) brightness(1.5) contrast(1.5)", ""],
    ["opacity(1) blur(0px)", ""],
    ['url("#look")', svgFilter(INVERT)],
    ['url("#missing")', ""],
  ])("counts under a dark-mode filter: %s", async (filter, svg) => {
    expect(await clickWith(filter, svg)).toBe("alex@example.com");
  });

  it.each([
    ["brightness(0.05)", ""],
    ["brightness(10)", ""],
    ["invert(0.5)", ""],
    ["invert(25%) invert(25%)", ""],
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
