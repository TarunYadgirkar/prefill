import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { vaultFromLegacyPerson, type BridgeResponse } from "@prefill/engine";
import { mountPrefillContent } from "../src/content";
import { nameHost } from "./page";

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
      const look = (name: string | symbol): unknown => (name in looks ? looks[name as keyof object] : Reflect.get(style, name, style));
      const inCode = (name: string): string => name.replace(/^-/u, "").replace(/-(.)/gu, (_, letter: string) => letter.toUpperCase());
      return new Proxy(style, { get: (_, name) => (name === "getPropertyValue" ? (which: string) => look(inCode(which)) ?? "" : look(name)) });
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
  const smallBox = (css: string, at = new DOMRect(0, 0, 5, 5)): HTMLElement => {
    const box = addAfterHost(css);
    Object.defineProperty(box, "getBoundingClientRect", { value: () => at });
    return box;
  };
  const popover = (css: string, wrapper = ""): HTMLElement => {
    const around = document.createElement("div");
    around.innerHTML = `<div style="${wrapper}"><div id="cover" style="${css}"></div></div>`;
    document.body.append(around);
    const query = document.querySelectorAll.bind(document) as (selector: string) => NodeListOf<Element>;
    vi.spyOn(document, "querySelectorAll").mockImplementation((selector: string) => query(selector.includes(":popover-open") ? "#cover" : selector));
    return document.getElementById("cover")!;
  };
  const placed = (css: string, at: DOMRect): HTMLElement => {
    const box = smallBox(css, at);
    box.removeAttribute("id");
    return box;
  };
  const WHITE = "background-color:rgb(255, 255, 255)";
  const SHRUNK = "transform:matrix(0.01, 0, 0, 0.01, 0, 0)";
  const underlined = (thickness: string): string => `text-decoration-line:underline;text-decoration-thickness:${thickness}`;
  const TURNED = "matrix3d(0.5, 0, 0.87, 0, 0, 1, 0, 0, -0.87, 0, 0.5, 0, 0, 0, 0, 1)";
  const sized = (width: number, height: number): void => {
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(width);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(height);
  };
  const thrown = (moved: string): string => `drop-shadow(rgb(255, 255, 255) ${moved})`;
  const filtered = (moved: string, at = new DOMRect(700, 500, 5, 5), css = ""): HTMLElement => smallBox(`${css};filter:${thrown(moved)}`, at);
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
    ["an inert box", () => addAfterHost("background-color:rgb(255, 255, 255)").setAttribute("inert", "")],
    ["a box that CSS makes inert", () => pageLooksAt(addAfterHost("background-color:rgb(255, 255, 255)"), { interactivity: "inert" })],
    ["a box in the shadow root of an inert one", () => {
      const box = addAfterHost("");
      box.setAttribute("inert", "");
      box.attachShadow({ mode: "open" }).innerHTML = `<div style="background-color:rgb(255, 255, 255)"></div>`;
    }],
    ["the ::after of an inert box", () => {
      const box = addAfterHost("");
      box.setAttribute("inert", "");
      pageLooksAt(box, { ...drawn, pointerEvents: "auto" }, "::after");
    }],
    ["the far shadow of a small box that takes clicks", () => smallBox("box-shadow:rgb(255, 255, 255) 0px 0px 0px 2000px")],
    ["the shadow of a box beside it", () => smallBox("width:300px;box-shadow:rgb(255, 255, 255) 0px 60px 0px 0px", new DOMRect(0, 0, 300, 50))],
    ["the shadow of a tiny box blown up", () => smallBox("box-shadow:rgb(255, 255, 255) 0px 0px 0px 10px;transform:matrix(200, 0, 0, 200, 0, 0)")],
    ["the shadow of a tiny box in one blown up", () => {
      const outer = addAfterHost("transform:matrix(200, 0, 0, 200, 0, 0)", '<i style="box-shadow:rgb(255, 255, 255) 0px 0px 0px 10px"></i>');
      Object.defineProperty(outer.firstElementChild, "getBoundingClientRect", { value: () => new DOMRect(0, 0, 0, 0) });
    }],
    ["a filter in a picture that shows what overflows", () => {
      smallBox("").innerHTML = '<svg style="overflow:visible"><g style="filter:url(&quot;#flood&quot;)"></g></svg>';
    }],
    ["the thin border of a tiny box blown up", () => {
      smallBox("pointer-events:none;border:1px solid rgb(255, 255, 255);transform:matrix(200, 0, 0, 200, 0, 0)", new DOMRect(0, 0, 900, 700));
    }],
    ["the wide outline of a small box", () => smallBox("outline:2000px solid rgb(255, 255, 255);outline-offset:0px")],
    ["a reflection of a box", () => pageLooksAt(smallBox(""), { webkitBoxReflect: "right 0px" })],
    ["an SVG filter on a small box", () => smallBox('filter:url("#flood")')],
    ["the far border picture of a small box", () => pageLooksAt(smallBox(""), { borderImageSource: "linear-gradient(red, red)", borderImageOutset: "2000" })],
    ["the large marker of a list", () =>
      pageLooksAt(smallBox("display:list-item;pointer-events:none;list-style-type:disc"), { fontSize: "900px" }, "::marker")],
    ["a marker of the page's own making", () =>
      pageLooksAt(smallBox("display:list-item;pointer-events:none;list-style-type:blocks"), { fontSize: "16px", content: "normal" }, "::marker")],
    ["the picture a list has for a marker", () => pageLooksAt(smallBox("display:list-item;pointer-events:none"), { listStyleImage: 'url("white.png")' })],
    ["a border picture", () => pageLooksAt(addAfterHost("pointer-events:none"), { borderImageSource: "linear-gradient(red, red)", borderImageOutset: "0" })],
    ["a line between columns", () => pageLooksAt(addAfterHost("pointer-events:none"), { columnRuleWidth: "700px" })],
    ["a checkbox blown up", () => addAfterHost("", '<input type="checkbox" style="pointer-events:none">')],
    ["text that runs out of its box", () => {
      vi.spyOn(Range.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 900, 700));
      smallBox("pointer-events:none").textContent = "\u2588\u2588\u2588";
    }],
    ...[["no-break spaces", "", "\u00a0\u00a0\u00a0\u00a0"], ["spaces that a page keeps", "white-space:pre;", "    "]].map(([name, css, text]): [string, () => void] => [`a thick line under ${name}`, () => {
      vi.spyOn(Range.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 60, 240, 20));
      smallBox(`pointer-events:none;${css}text-decoration-thickness:34px`, new DOMRect(10, 60, 240, 1)).textContent = text!;
    }]),
    ["a thick line under a space between two boxes", () => {
      vi.spyOn(Range.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 60, 240, 20));
      smallBox(underlined("34px"), new DOMRect(10, 60, 0, 0)).append(document.createElement("b"), " ", document.createElement("b"));
    }],
    ["a thick line under letters that are moved away from it", () => {
      vi.spyOn(Range.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(10, -860, 240, 46));
      const letters = placed("vertical-align:900px", new DOMRect(10, -860, 240, 46));
      letters.textContent = "MMMM";
      smallBox(underlined("34px"), new DOMRect(10, 40, 240, 46)).append(letters);
    }],
    ["the shadow of letters in a font that says they have no height", () => {
      vi.spyOn(Range.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(10, -240, 240, 0));
      smallBox("font-size:34px;text-shadow:rgb(255, 255, 255) 0px 300px 0px", new DOMRect(10, -240, 0, 0)).textContent = "\u2588\u2588\u2588";
    }],
    ["the usual line under a no-break space in a huge font", () => {
      vi.spyOn(Range.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, -200, 300, 500));
      smallBox("pointer-events:none;text-decoration:underline", new DOMRect(0, 0, 300, 1)).textContent = "\u00a0";
    }],
    ["the shadow a filter throws from a box beside it", () => filtered("300px 0px 0px", new DOMRect(-290, 60, 240, 34), WHITE)],
    ["the shadow of a box far from the filtered one it is in", () =>
      filtered("0px 300px 0px").append(placed(WHITE, new DOMRect(10, -240, 240, 34)))],
    ["the shadow of a box in a shadow root", () =>
      filtered("0px 300px 0px").attachShadow({ mode: "open" }).append(placed(WHITE, new DOMRect(10, -240, 240, 34)))],
    ["a shadow that two filters throw on", () =>
      filtered("0px 100px 0px").append(placed(`${WHITE};filter:${thrown("0px 100px 0px")}`, new DOMRect(10, -140, 240, 34)))],
    ["a shadow that one filter throws on twice", () =>
      smallBox(`${WHITE};filter:${thrown("0px 100px 0px")} ${thrown("0px 100px 0px")}`, new DOMRect(10, -140, 240, 34))],
    ["the shadow of a box shadow", () =>
      filtered("0px 100px 0px").append(placed("box-shadow:rgb(255, 255, 255) 0px 60px 0px 40px", new DOMRect(10, -100, 240, 34)))],
    ["the shadow of one that lies inside of its box", () =>
      filtered("0px 300px 0px").append(placed("box-shadow:rgb(255, 255, 255) 0px 0px 0px 17px inset", new DOMRect(10, -240, 240, 34)))],
    ["the shadow of an outline inside of its box", () =>
      filtered("0px 300px 0px").append(placed("outline:17px solid rgb(255, 255, 255);outline-offset:-17px", new DOMRect(10, -240, 240, 34)))],
    ["the shadow of text that runs out of its box", () => {
      vi.spyOn(Range.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(10, -240, 240, 34));
      filtered("0px 300px 0px").textContent = "\u2588\u2588\u2588";
    }],
    ["a line under text that a text shadow and a filter throw on", () => {
      vi.spyOn(Range.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(10, -840, 240, 20));
      smallBox(`text-decoration-thickness:34px;text-underline-offset:300px;text-shadow:rgb(255, 255, 255) 0px 300px 0px;filter:${thrown("0px 300px 0px")}`, new DOMRect(10, -840, 5, 5)).textContent = "MMMM";
    }],
    ["a thick line under text that a text shadow throws on", () => {
      vi.spyOn(Range.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(10, -810, 240, 20));
      smallBox("text-decoration-thickness:300px;text-underline-offset:300px;text-shadow:rgb(255, 255, 255) 0px 300px 0px", new DOMRect(10, -810, 5, 5)).textContent = "MMMM";
    }],
    ["the shadow of a line under a space between two boxes", () => {
      vi.spyOn(Range.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(10, -240, 240, 20));
      filtered("0px 300px 0px", new DOMRect(10, -240, 0, 0), underlined("23px")).append(document.createElement("b"), " ", document.createElement("b"));
    }],
    ["the shadow of a line under letters that are moved away from it", () => {
      vi.spyOn(Range.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(10, -1140, 240, 46));
      const letters = placed("vertical-align:900px", new DOMRect(10, -1140, 240, 46));
      letters.textContent = "MMMM";
      filtered("0px 300px 0px", new DOMRect(10, -240, 240, 46), underlined("23px")).append(letters);
    }],
    ["a wavy line far below its text", () => {
      vi.spyOn(Range.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(10, -290, 240, 20));
      smallBox("text-decoration:underline wavy rgb(255, 255, 255);text-decoration-thickness:100px", new DOMRect(10, -290, 5, 5)).textContent = "MMMM";
    }],
    ["a pseudo-element of a popover whose wrapper is shrunk", () => pageLooksAt(popover("pointer-events:none", SHRUNK), drawn, "::before")],
    ["the backdrop of a popover that is shrunk", () => pageLooksAt(popover(SHRUNK), { ...drawn, transform: "none" }, "::backdrop")],
    ["the backdrop of a popover that is faded", () => pageLooksAt(popover("opacity:0"), { ...drawn, opacity: "1" }, "::backdrop")],
    ["a pseudo-element of a box that a slot may enlarge again", () => {
      const box = addAfterHost(SHRUNK, "<i></i>");
      box.attachShadow({ mode: "open" }).innerHTML = '<p style="transform:matrix(100, 0, 0, 100, 0, 0)"><slot></slot></p>';
      pageLooksAt(box.querySelector("i")!, drawn, "::before");
    }],
    ["a pseudo-element of a box that a picture may enlarge again", () => {
      const box = addAfterHost("", `<svg viewBox="0 0 0.01 0.01"><g style="${SHRUNK}"><foreignObject></foreignObject></g></svg>`);
      const inner = placed("", new DOMRect(700, 500, 0, 0));
      box.querySelector("foreignObject")!.append(inner);
      pageLooksAt(inner, drawn, "::before");
    }],
    ["a pseudo-element that is a column of a table", () =>
      pageLooksAt(addAfterHost(""), { ...drawn, display: "table-column", transform: "matrix(0.01, 0, 0, 0.01, 0, 0)" }, "::before")],
    ["a pseudo-element of a box in several lines of a text", () => {
      sized(1000, 900);
      const box = smallBox("", new DOMRect(700, 500, 1, 20));
      box.getClientRects = () => [new DOMRect(700, 500, 1, 20), new DOMRect(0, 520, 0, 20)] as unknown as DOMRectList;
      pageLooksAt(box, drawn, "::before");
    }],
    ["a pseudo-element on a plane that is tilted away", () => {
      sized(100, 100);
      pageLooksAt(smallBox(`transform:${TURNED}`, new DOMRect(700, 500, 1, 1)), { ...drawn, transform: "none" }, "::before");
    }],
    ["the shadow of a box on a plane that is tilted away", () => {
      sized(100, 100);
      smallBox(`pointer-events:none;transform:${TURNED};box-shadow:rgb(255, 255, 255) 0px 9000px 0px 0px`, new DOMRect(700, 500, 0.1, 0.1));
    }],
    ["the shadow of an empty picture that is shrunk in a line of text", () => {
      const picture = document.createElement("img");
      picture.style.cssText = "display:inline;transform:matrix(0.5, 0, 0, 0.5, 0, 0);box-shadow:rgb(255, 255, 255) 2000px 0px 0px 400px";
      picture.getBoundingClientRect = () => new DOMRect(-870, 77, 0, 0);
      addAfterHost("").append(picture);
    }],
    ["a pseudo-element of a box half a pixel wide", () => {
      sized(1, 1);
      pageLooksAt(smallBox("pointer-events:none", new DOMRect(700, 500, 0.5, 0.5)), { ...drawn, height: "47px" }, "::before");
    }],
    ...["inline", "contents"].map((display): [string, () => void] => [`a pseudo-element in a box with display: ${display}, which browsers don't shrink`, () =>
      pageLooksAt(addAfterHost(`pointer-events:none;display:${display};transform:matrix(0.01, 0, 0, 0.01, 0, 0)`), drawn, "::before")]),
    ...["inline", "ruby", "ruby-text"].map((display): [string, () => void] => [`huge letters in a pseudo-element with display: ${display}, which browsers don't shrink`, () =>
      pageLooksAt(smallBox("pointer-events:none", new DOMRect(700, 500, 5, 5)), {
        ...drawn, content: '"\u2588\u2588"', display, backgroundColor: "rgba(0, 0, 0, 0)", fontSize: "100px", width: "auto", height: "auto", transform: "matrix(0.01, 0, 0, 0.01, 0, 0)",
      }, "::before")]),
    ["text in a pseudo-element that starts with an apostrophe", () =>
      pageLooksAt(smallBox("pointer-events:none"), { ...drawn, content: `"'\u2588\u2588"`, backgroundColor: "rgba(0, 0, 0, 0)", width: "240px", height: "34px" }, "::after")],
    ["the shadow of a line under spaces in a pseudo-element", () =>
      pageLooksAt(filtered("0px 300px 0px"), { ...drawn, content: '"\u00a0\u00a0\u00a0\u00a0"', backgroundColor: "rgba(0, 0, 0, 0)", filter: "none", width: "240px", height: "34px" }, "::before")],
    ["the shadow of a pseudo-element with several small shadows of its own", () =>
      pageLooksAt(filtered("0px 24px 0px", new DOMRect(10, -90, 240, 34)), {
        ...drawn, content: '"MMMM"', filter: thrown("0px 20px 0px"), textShadow: "rgb(255, 255, 255) 0px 20px 0px", fontSize: "16px", width: "auto", height: "auto",
      }, "::before")],
    ["the shadow of a pseudo-element that takes clicks", () =>
      pageLooksAt(filtered("0px 300px 0px"), { ...drawn, pointerEvents: "auto", width: "240px", height: "34px" }, "::before")],
    ["the shadow of what a slot shows", () => filtered("0px 300px 0px").append(document.createElement("slot"))],
    ["the shadow of a picture that shows what overflows", () => {
      const box = filtered("0px 300px 0px");
      box.innerHTML = '<svg style="overflow:visible"></svg>';
      Object.defineProperty(box.firstElementChild, "getBoundingClientRect", { value: () => new DOMRect(700, 500, 5, 5) });
    }],
    ["the shadow of a box in one that is only called svg", () => {
      const notPicture = document.createElement("svg");
      Object.defineProperty(notPicture, "getBoundingClientRect", { value: () => new DOMRect(700, 500, 0, 0) });
      notPicture.append(placed(WHITE, new DOMRect(10, -240, 240, 34)));
      filtered("0px 300px 0px").append(notPicture);
    }],
    ["the shadow of a box in sixty that are moved in 3D", () => {
      const AWAY = new DOMRect(700, 500, 5, 5);
      let around = smallBox("translate:0px 0px 1px", AWAY);
      for (let i = 0; i < 60; i += 1) {
        const box = placed(i < 59 ? "translate:0px 0px 1px" : `filter:${thrown("0px 300px 0px")}`, AWAY);
        around.append(box);
        around = box;
      }
      around.append(placed(WHITE, new DOMRect(10, -240, 240, 34)));
    }],
    ["the shadow of a box in twenty that are each a little skewed", () => {
      const AWAY = new DOMRect(700, 500, 0, 0);
      let around = smallBox("transform:matrix(1, 0.1, 0.1, 1, 0, 0)", AWAY);
      for (let i = 0; i < 20; i += 1) {
        const box = placed(i < 19 ? "transform:matrix(1, 0.1, 0.1, 1, 0, 0)" : `filter:${thrown("-39px -39px 0px")}`, AWAY);
        around.append(box);
        around = box;
      }
      around.append(placed(WHITE, new DOMRect(270, 320, 240, 34)));
    }],
    ["a shadow blown up beyond measure", () =>
      smallBox(`filter:${thrown("1px 0px 0px")};transform:matrix(1e9, 0, 0, 1e9, 0, 0)`, new DOMRect(700, 500, 0, 0))
        .append(placed(WHITE, new DOMRect(-1e10, 60, 240, 34)))],
    ["the shadow of a small box blown up", () =>
      smallBox(`${WHITE};filter:${thrown("0px 30px 0px")};transform:matrix(10, 0, 0, 10, 0, 0)`, new DOMRect(10, -240, 240, 34))],
    ["the shadow of a skewed box", () => {
      sized(400, 36);
      smallBox(`${WHITE};filter:${thrown("0px 200px 0px")};transform:matrix(1, 0, 5.67, 1, 0, 0)`, new DOMRect(-1400, -140, 604, 36));
    }],
    ["the shadow of a box turned in 3D", () => {
      sized(20, 10);
      smallBox(`${WHITE};filter:${thrown("190px 0px 0px")};transform:${TURNED}`, new DOMRect(-600, 60, 10, 10));
    }],
    ["the shadow of a box in one turned in 3D", () => {
      sized(20, 10);
      smallBox(`transform:${TURNED}`, new DOMRect(-600, 60, 10, 10)).append(placed(`${WHITE};filter:${thrown("190px 0px 0px")}`, new DOMRect(-600, 60, 10, 10)));
    }],
    ["the shadow of a box that a slot may skew", () => {
      sized(400, 36);
      const box = smallBox("", new DOMRect(700, 500, 5, 5));
      box.attachShadow({ mode: "open" }).innerHTML = '<p style="transform:matrix(1, 0, 5.67, 1, 0, 0)"><slot></slot></p>';
      box.append(placed(`${WHITE};filter:${thrown("0px 200px 0px")}`, new DOMRect(-1400, -140, 604, 36)));
    }],
    ["the shadow of a box that a picture may blow up", () => {
      sized(400, 36);
      const box = smallBox("", new DOMRect(700, 500, 5, 5));
      box.innerHTML = '<svg style="overflow:visible"><foreignObject></foreignObject></svg>';
      box.querySelector("foreignObject")!.append(placed(`${WHITE};filter:${thrown("0px 200px 0px")}`, new DOMRect(-1400, -140, 400, 36)));
    }],
    ["a blurred box right below it", () => smallBox(`${WHITE};filter:blur(24px)`, new DOMRect(10, 110, 240, 34))],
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

  it("comes to an end under a notice on a page whose form is named host", async () => {
    const reads = nameHost(document.getElementById("f")!);
    expect(await clickAfter(() => smallBox("box-shadow:rgba(0, 0, 0, 0.4) 0px 8px 24px 0px", new DOMRect(700, 300, 200, 50)), 500)).toBe("alex@example.com");
    Reflect.deleteProperty(document, "host");
    expect(reads()).toBeLessThan(99);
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
    ["a menu beside it that has a soft shadow", () => smallBox("box-shadow:rgba(0, 0, 0, 0.3) 0px 8px 32px 0px", new DOMRect(10, 96, 240, 200))],
    ["a card with a line all around right beside it", () => smallBox("box-shadow:rgb(0, 0, 0) 0px 0px 0px 2px", new DOMRect(251, 0, 600, 700))],
    ["a notice in a corner with a large soft shadow", () =>
      smallBox(`${WHITE};filter:drop-shadow(rgba(0, 0, 0, 0.15) 0px 25px 25px)`, new DOMRect(700, 600, 240, 60)).append(placed(WHITE, new DOMRect(710, 610, 90, 20)))],
    ["a notice in a corner of a filtered box that fills the screen", () =>
      filtered("0px 25px 25px", new DOMRect(0, 0, 900, 700), "outline:0px solid rgb(0, 0, 0);box-shadow:rgba(0, 0, 0, 0) 0px 0px 0px 0px inset").append(placed(WHITE, new DOMRect(700, 600, 200, 60)))],
    ["a notice that has slid in", () => {
      sized(240, 60);
      smallBox(`${WHITE};filter:drop-shadow(rgba(0, 0, 0, 0.15) 0px 25px 25px);transform:matrix(1, 0, 0, 1, 0, -20)`, new DOMRect(700, 600, 240, 60));
    }],
    ["a menu that is shrunk to nothing, with a link in two lines", () => {
      sized(240, 60);
      const link = placed("display:inline", new DOMRect(700, 600, 0, 0));
      link.getClientRects = () => [new DOMRect(700, 600, 0, 0), new DOMRect(700, 600, 0, 0)] as unknown as DOMRectList;
      smallBox("pointer-events:none;transform:matrix(0, 0, 0, 0, 0, 0)", new DOMRect(700, 600, 0, 0)).append(link);
      pageLooksAt(link, drawn, "::before");
    }],
    ["a small picture with a soft shadow in a line of text", () =>
      smallBox("", new DOMRect(700, 600, 240, 60)).innerHTML = `<svg style="display:inline;overflow:visible;transform:matrix(0.1, 0, 0, 0.1, 0, 0);filter:${thrown("0px 25px 25px")}"></svg>`],
    ["a notice with an icon from a font", () =>
      pageLooksAt(filtered("0px 25px 25px", new DOMRect(700, 600, 240, 60), WHITE), {
        content: '"\uf00c"', filter: "none", backgroundColor: "rgba(0, 0, 0, 0)", fontSize: "16px", width: "auto", height: "auto",
      }, "::before")],
    ["a blurred glow in a corner", () =>
      smallBox(WHITE, new DOMRect(700, 500, 240, 160)).append(placed(`${WHITE};filter:blur(64px)`, new DOMRect(720, 520, 90, 60)))],
    ["text in a corner with a large soft shadow", () => {
      vi.spyOn(Range.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(700, 600, 200, 20));
      smallBox("text-shadow:rgb(0, 0, 0) 0px 10px 30px", new DOMRect(700, 600, 240, 60)).textContent = "Draft saved";
    }],
    ["an empty layer over the page with only line breaks in it", () => {
      vi.spyOn(Range.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 900, 700));
      smallBox("pointer-events:none", new DOMRect(0, 0, 900, 700)).textContent = "\n    \n";
    }],
    ...[["a line break", "\n", 0], ["a no-break space", "\u00a0", 4]].map(([name, text, width]): [string, () => void] => [`a layer over the page with only ${String(name)} in it`, () => {
      vi.spyOn(Range.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, Number(width), 20));
      smallBox("pointer-events:none;white-space:pre-line", new DOMRect(0, 0, 900, 700)).textContent = String(text);
    }]),
    ["a layer over the page with a no-break space in one corner and a notice in another", () => {
      vi.spyOn(Range.prototype, "getBoundingClientRect").mockImplementation(function (this: Range) {
        return this.startContainer.nodeType === Node.TEXT_NODE ? new DOMRect(0, 0, 4, 20) : new DOMRect(0, 0, 900, 700);
      });
      smallBox("pointer-events:none", new DOMRect(0, 0, 900, 700)).append("\u00a0", placed("background-color:rgb(255, 255, 255)", new DOMRect(700, 600, 200, 60)));
    }],
    ["a notice in a corner of a filtered layer with only a line break in it", () => {
      vi.spyOn(Range.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 0, 20));
      const layer = filtered("0px 25px 25px", new DOMRect(0, 0, 900, 700), "pointer-events:none;white-space:pre-line");
      layer.textContent = "\n";
      layer.append(placed(WHITE, new DOMRect(700, 600, 200, 60)));
    }],
    ["a notice elsewhere with a large soft shadow and a link in it", () => {
      vi.spyOn(Range.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(710, 620, 90, 20));
      const link = placed(underlined("3px"), new DOMRect(710, 620, 90, 20));
      link.textContent = "Read more";
      smallBox(`${WHITE};filter:drop-shadow(rgba(0, 0, 0, 0.15) 0px 25px 25px)`, new DOMRect(700, 600, 240, 60)).append(link);
    }],
    ...([
      ["a letter in an icon below it", "font-size:300px", new DOMRect(20, 120, 9, 14)],
      ["a turned arrow below it", "font-size:18px", new DOMRect(10, 100, 20, 6)],
      ["a closed menu over it", "font-size:16px", new DOMRect(10, 60, 240, 0)],
    ] as const).map(([name, css, at]): [string, () => void] => [name, () => {
      vi.spyOn(Range.prototype, "getBoundingClientRect").mockReturnValue(at);
      smallBox(`pointer-events:none;${css}`, at).textContent = "A";
    }]),
    ["a notice right beside it with several small shadows", () =>
      smallBox(`${WHITE};filter:drop-shadow(rgba(0, 0, 0, 0.15) 0px 20px 13px);text-shadow:rgb(0, 0, 0) 0px 1px 2px;text-decoration-thickness:2px;text-underline-offset:4px`, new DOMRect(10, 120, 240, 60))],
    ["another extension's icon with a shadow of its own", () => {
      smallBox("").innerHTML = '<svg style="overflow:hidden"><g style="filter:url(&quot;#icon-shadow&quot;)"></g></svg>';
    }],
    ["the arrow of a menu elsewhere", () => pageLooksAt(smallBox(""), {
      content: '""', transform: "matrix(0.7, 0.7, -0.7, 0.7, 0, 0)", boxShadow: "rgba(0, 0, 0, 0.2) -1px -1px 2px 0px", pointerEvents: "auto",
    }, "::after")],
    ["text elsewhere with a line around it", () => pageLooksAt(smallBox("").appendChild(document.createElement("b")), {
      textShadow: [[2, 2], [2, -2], [-2, 2], [-2, -2], [3, 0], [-3, 0], [0, 3], [0, -3]].map(([x, y]) => `rgb(0, 0, 0) ${x}px ${y}px 0px`).join(", "),
    })],
    ["an empty box elsewhere with a thin ring", () => smallBox("box-shadow:rgb(0, 0, 0) 0px 0px 0px 1px", new DOMRect(400, 300, 0, 0))],
    ["a list elsewhere", () =>
      pageLooksAt(smallBox("display:list-item;pointer-events:none;list-style-type:disc"), { fontSize: "16px", content: "normal" }, "::marker")],
    ["a closed menu elsewhere with large entries", () =>
      pageLooksAt(smallBox("display:list-item;pointer-events:none;list-style-type:none"), { fontSize: "30px", content: "normal" }, "::marker")],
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
