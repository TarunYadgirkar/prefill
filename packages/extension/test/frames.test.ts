import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { vaultFromLegacyPerson, type BridgeRequest, type BridgeResponse } from "@prefill/engine";
import { mountPrefillContent } from "../src/content";
import { isFrameShown } from "../src/frameVisible";

type Listener = (msg: unknown, sender: unknown, respond: (r: unknown) => void) => boolean | void;

const wait = (ms = 20): Promise<void> => new Promise((r) => setTimeout(r, ms));

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 60, 400, 300));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
  document.body.innerHTML = "";
});

describe("frames nobody can see", () => {
  // happy-dom has no hit test: what is drawn at a point, front to back.
  const draw = (...stack: Element[]): void => {
    (document as { elementsFromPoint: unknown }).elementsFromPoint = () => [...stack, document.body, document.documentElement];
  };
  const frame = (): HTMLElement => document.getElementById("a")!;
  const cover = (): HTMLElement => document.getElementById("cover")!;
  const at = (x: number, y: number): void => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(x, y, 400, 300));
  };
  const shownUnder = (css: string): boolean => {
    document.body.innerHTML = `<div id="cover" style="${css}"></div><iframe id="a"></iframe>`;
    draw(cover(), frame());
    return isFrameShown(frame());
  };

  it("sees no frame beside the page, or fixed above or below it", () => {
    document.body.innerHTML = `<iframe id="a"></iframe>`;
    draw(frame());
    expect(isFrameShown(frame())).toBe(true);
    at(5000, 60);
    expect(isFrameShown(frame())).toBe(false);
    at(10, 5000);
    expect(isFrameShown(frame())).toBe(true);
    frame().style.position = "fixed";
    expect(isFrameShown(frame())).toBe(false);
  });

  it("sees no frame behind something opaque, and one behind a see-through or partial overlay", () => {
    expect(shownUnder("background-color:rgb(255, 255, 255)")).toBe(false);
    expect(shownUnder("background-color:rgba(0, 0, 0, 0.5)")).toBe(true);
    expect(shownUnder("background-color:rgb(255, 255, 255);opacity:0.5")).toBe(true);
    expect(shownUnder("")).toBe(true);
    const real = window.getComputedStyle.bind(window);
    const styles = vi.spyOn(window, "getComputedStyle").mockImplementation((el, pseudo) =>
      (el.id === "cover" && pseudo === "::after" ? { content: '""', backgroundColor: "rgb(255, 255, 255)", backgroundImage: "none" } as CSSStyleDeclaration : real(el)));
    expect(shownUnder("")).toBe(false);
    styles.mockRestore();
    // A chat bubble in the corner.
    (document as { elementsFromPoint: unknown }).elementsFromPoint = (x: number, y: number) => (x > 300 && y > 280 ? [cover(), frame()] : [frame()]);
    cover().style.backgroundColor = "rgb(0, 0, 0)";
    expect(isFrameShown(frame())).toBe(true);
    draw();
    expect(isFrameShown(frame())).toBe(false);
  });

  it("sees no frame behind the body, unless the body's color is the page's", () => {
    document.body.innerHTML = `<iframe id="a" style="z-index:-1"></iframe>`;
    document.body.style.backgroundColor = "rgb(255, 255, 255)";
    (document as { elementsFromPoint: unknown }).elementsFromPoint = () => [document.body, frame(), document.documentElement];
    expect(isFrameShown(frame())).toBe(true);
    document.documentElement.style.backgroundColor = "rgb(255, 255, 255)";
    expect(isFrameShown(frame())).toBe(false);
    document.documentElement.removeAttribute("style");
    document.body.removeAttribute("style");
  });

  it("leaves the page's style sheets as they were", () => {
    const own = new CSSStyleSheet();
    document.adoptedStyleSheets = [own];
    shownUnder("");
    expect(document.adoptedStyleSheets).toEqual([own]);
    document.adoptedStyleSheets = [];
  });

  it("tells shown frames from faded, collapsed and tiny ones", () => {
    document.body.innerHTML = `<iframe id="a"></iframe><div style="opacity:0"><iframe id="b"></iframe></div><iframe id="c" style="display:none"></iframe>`;
    const shown = (id: string): boolean => isFrameShown(document.getElementById(id)!);
    draw(document.getElementById("a")!);
    expect([shown("a"), shown("b"), shown("c")]).toEqual([true, false, false]);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 20, 20));
    expect(shown("a")).toBe(false);
  });

  it("answers a frame's question only for the frame that asked", async () => {
    const sendMessage = vi.fn(async () => undefined);
    vi.stubGlobal("chrome", { runtime: { sendMessage } });
    vi.resetModules();
    const fresh = await import("../src/frameVisible");
    document.body.innerHTML = `<div style="opacity:0"><iframe id="b"></iframe></div>`;
    const stop = fresh.answerFrameChecks(document);
    const source = (document.getElementById("b") as HTMLIFrameElement).contentWindow;
    window.dispatchEvent(new MessageEvent("message", { data: { prefillFrame: "t1" }, source }));
    window.dispatchEvent(new MessageEvent("message", { data: { prefillFrame: "t2" }, source: window }));
    window.dispatchEvent(new MessageEvent("message", { data: "hello", source }));
    await wait();
    expect(sendMessage.mock.calls.flat()).toEqual(["t1", "t2"].flatMap((token) => [{ channel: "prefill_frame", token }]).concat(
      ["t1", "t2"].map((token) => ({ channel: "prefill_frame", token, visible: false }))));
    stop();
  });

  it("takes a token only from the first frame that sends it", async () => {
    const sendMessage = vi.fn(async () => undefined);
    vi.stubGlobal("chrome", { runtime: { sendMessage } });
    vi.resetModules();
    const fresh = await import("../src/frameVisible");
    document.body.innerHTML = `<iframe id="hidden" style="display:none"></iframe><iframe id="a"></iframe>`;
    draw(frame());
    const stop = fresh.answerFrameChecks(document);
    for (const id of ["hidden", "a"]) {
      const source = (document.getElementById(id) as HTMLIFrameElement).contentWindow;
      window.dispatchEvent(new MessageEvent("message", { data: { prefillFrame: "t1" }, source }));
    }
    await wait();
    expect(sendMessage.mock.calls.flat()).toEqual([{ channel: "prefill_frame", token: "t1" }, { channel: "prefill_frame", token: "t1", visible: false }]);
    stop();
  });

  it("listens before the page's own scripts can", () => {
    for (const name of ["chromium", "safari"]) {
      const manifest = JSON.parse(readFileSync(`manifests/${name}.json`, "utf8")) as { content_scripts: Array<{ js: string[]; run_at: string; all_frames: boolean }> };
      expect(manifest.content_scripts.find((s) => s.js.includes("frames.js"))).toMatchObject({ run_at: "document_start", all_frames: true });
    }
  });
});

describe("popup messages", () => {
  const vault = vaultFromLegacyPerson({
    name: { given: "Alex", family: "Rivera" }, emails: ["alex@example.com"], phones: [], addresses: [], links: [], custom: [],
  });
  let ask: (msg: object) => Promise<Record<string, unknown> | undefined>;
  let sent: BridgeRequest[];
  let cleanup: () => void;

  beforeEach(() => {
    sent = [];
    let listener: Listener | undefined;
    vi.stubGlobal("chrome", {
      runtime: { onMessage: { addListener: (l: Listener) => (listener = l), removeListener: () => undefined }, sendMessage: async () => undefined },
    });
    document.body.innerHTML = `<form><label for="em">Email</label><input id="em"></form>`;
    (window as unknown as { happyDOM: { setURL: (u: string) => void } }).happyDOM.setURL("https://boards.greenhouse.io/acme");
    cleanup = mountPrefillContent(document, {
      isTrusted: () => true,
      transport: async (req): Promise<BridgeResponse> => {
        sent.push(req);
        return req.type === "getSnapshot" ? { type: "snapshot", vault, intelligenceAvailable: false, applicationCount: 0 } : { type: "mutationOk", vault };
      },
    });
    ask = (msg) => new Promise((resolve) => {
      if (listener!({ channel: "prefill_popup", ...msg }, {}, (r) => resolve(r as Record<string, unknown>)) !== true) resolve(undefined);
    });
  });
  afterEach(() => {
    cleanup();
    vault.policies.mutedHosts = [];
  });

  it("fills only the frame the popup shows", async () => {
    const email = document.getElementById("em") as HTMLInputElement;
    const status = await ask({ action: "getPageStatus" });
    expect(await ask({ action: "triggerFill", frame: "another-frame" })).toBeUndefined();
    expect(email.value).toBe("");
    await ask({ action: "triggerFill", frame: status!.frame });
    expect(email.value).toBe("alex@example.com");
  });

  it("fills only the boxes the popup counted", async () => {
    expect((await ask({ action: "getPageStatus" }))!.readyCount).toBe(1);
    document.querySelector("form")!.insertAdjacentHTML("beforeend", `<label for="fn">First name</label><input id="fn">`);
    await ask({ action: "triggerFill" });
    const value = (id: string): string => (document.getElementById(id) as HTMLInputElement).value;
    expect([value("em"), value("fn")]).toEqual(["alex@example.com", ""]);
  });

  it("sets the state the switch shows, and lifts a muted parent domain", async () => {
    const mutations = (): unknown[] => sent.flatMap((r) => (r.type === "recordMutation" ? [r.mutation] : []));
    vault.policies.mutedHosts = ["boards.greenhouse.io"];
    await ask({ action: "setMuted", frame: "another-frame", muted: true });
    expect(mutations()).toEqual([{ kind: "setHostMuted", host: "boards.greenhouse.io", muted: true }]);
    sent = [];
    vault.policies.mutedHosts = ["greenhouse.io"];
    await ask({ action: "setMuted", muted: false });
    expect(mutations()).toEqual([{ kind: "setHostMuted", host: "greenhouse.io", muted: false }]);
  });
});

describe("the popup", () => {
  it("shows the frame with the most ready fields and addresses only that one", async () => {
    document.body.innerHTML = /<main[\s\S]*<\/main>/u.exec(readFileSync("src/popup/popup.html", "utf8"))![0];
    vi.spyOn(window, "close").mockImplementation(() => undefined);
    const status = (frame: string, readyCount: number, isTop: boolean): object =>
      ({ frame, isTop, host: `${frame}.example.com`, readyCount, needYouCount: 0, filledCount: 0, muted: false, vaultCount: 1 });
    let onStatus: Listener | undefined;
    const sendMessage = vi.fn(async (_tab: number, msg: { action: string }) => (msg.action === "getPageStatus" ? status("top", 1, true) : undefined));
    vi.stubGlobal("chrome", {
      runtime: { onMessage: { addListener: (l: Listener) => (onStatus = l) } },
      tabs: { query: async () => [{ id: 7 }], sendMessage },
    });
    // @ts-expect-error -- the popup is a script, not a module
    await import("../src/popup/popup");
    await wait();
    onStatus!({ channel: "prefill_status", status: status("form", 9, false) }, { tab: { id: 7 } }, () => undefined);
    onStatus!({ channel: "prefill_status", status: status("other", 20, false) }, { tab: { id: 8 } }, () => undefined);
    expect(document.getElementById("site-host")!.textContent).toBe("FORM.EXAMPLE.COM");
    document.getElementById("fill-btn")!.click();
    const toggle = document.getElementById("mute-toggle") as HTMLInputElement;
    toggle.checked = false;
    toggle.dispatchEvent(new Event("change"));
    await wait();
    expect(sendMessage.mock.calls.slice(1).map((c) => c[1])).toEqual([
      { channel: "prefill_popup", action: "triggerFill", frame: "form" },
      { channel: "prefill_popup", action: "setMuted", frame: "form", muted: true },
    ]);
  });
});
