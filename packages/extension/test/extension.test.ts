import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  isAllowedFrameUrl,
  vaultFromLegacyPerson,
  type BridgeRequest,
  type BridgeResponse,
  type LegacyPerson,
} from "@prefill/engine";
import { mountPrefillContent } from "../src/content";
import { GestureGate } from "../src/gesture";

const person: LegacyPerson = {
  name: { given: "Alex", family: "Rivera" },
  emails: ["alex.rivera@example.com", "alex.school@example.edu"],
  phones: ["+1 (510) 555-0134"],
  addresses: [
    { street: "2400 Durant Ave", city: "Berkeley", state: "CA", postalCode: "94704", country: "United States" },
  ],
  links: [{ type: "linkedin", url: "https://www.linkedin.com/in/alex-rivera-example" }],
  custom: [
    { label: "School", value: "University of California, Berkeley" },
    { label: "Work authorization", value: "Yes" },
    { label: "Sponsorship", value: "No" },
  ],
};

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 60, 240, 34));
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("@prefill/extension", () => {
  it("enforces user gesture window and untrusted event rejection", () => {
    const gate = new GestureGate();
    const fakeEvent = new Event("click");
    gate.recordInteraction(fakeEvent);
    expect(gate.canWriteTo()).toBe(false);

    const trustedGate = new GestureGate(() => true);
    const input = document.createElement("input");
    trustedGate.recordInteraction(new Event("focusin"), input);
    expect(trustedGate.canWriteTo(input)).toBe(true);
    expect(trustedGate.canWriteTo(document.createElement("input"))).toBe(false);
  });

  it("blocks untrusted iframes while allowing known ATS frames", () => {
    expect(isAllowedFrameUrl("https://evil.example.com/ad", false)).toBe(false);
    expect(isAllowedFrameUrl("https://job-boards.greenhouse.io/acme/jobs/1", false)).toBe(true);
    expect(isAllowedFrameUrl("https://jobs.ashbyhq.com/notion/apply", false)).toBe(true);
    expect(isAllowedFrameUrl("https://any.example.com/form", true)).toBe(true);
  });

  it("runs in embedded form-builder frames but not in other Google frames", () => {
    for (const url of [
      "https://docs.google.com/forms/d/e/1FAIpQLSf/viewform?embedded=true",
      "https://forms.office.com/Pages/ResponsePage.aspx?id=abc",
      "https://acme.applytojob.com/apply/xyz",
      "https://jobs.jobvite.com/acme/job/abc/apply",
      "https://umdsurvey.umd.edu/jfe/form/SV_3x",
      "https://acme.qualtrics.com/jfe/form/SV_3x",
      "https://www.surveymonkey.com/r/ABC",
      "https://app.smartsheet.com/b/form/abc",
      "https://www.comeet.co/jobs/43.001/B7.765/apply",
      "https://softgarden.career.softgarden.de/application/ID/63710444/",
    ]) {
      expect(isAllowedFrameUrl(url, false), url).toBe(true);
    }
    expect(isAllowedFrameUrl("https://docs.google.com/spreadsheets/d/abc/htmlview", false)).toBe(false);
    expect(isAllowedFrameUrl("https://docs.google.com/document/d/abc/pub", false)).toBe(false);
  });

  it("opens closed Shadow DOM picker, commits selection via keyboard, and pins site choice", async () => {
    const vault = vaultFromLegacyPerson(person);
    const mutations: BridgeRequest[] = [];
    const shadows: ShadowRoot[] = [];
    const origAttach = Element.prototype.attachShadow;
    vi.spyOn(Element.prototype, "attachShadow").mockImplementation(function (this: Element, init: ShadowRootInit) {
      const sr = origAttach.call(this, init);
      shadows.push(sr);
      return sr;
    });

    document.body.innerHTML = `
      <form>
        <label for="first_name">First Name</label><input id="first_name" type="text">
        <label for="email">Email</label><input id="email" type="email">
      </form>
    `;

    const cleanup = mountPrefillContent(document, {
      isTrusted: () => true,
      transport: async (req): Promise<BridgeResponse> => {
        if (req.type === "getSnapshot") {
          return { type: "snapshot", vault, intelligenceAvailable: false, applicationCount: 0 };
        }
        if (req.type === "recordMutation") {
          mutations.push(req);
          return { type: "mutationOk", vault };
        }
        return { type: "error", code: "unsupported", message: "unsupported" };
      },
    });

    const email = document.getElementById("email") as HTMLInputElement;
    email.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 15));

    const root = shadows[0];
    expect(root).toBeDefined();
    expect(root?.querySelector(".pf-picker")).not.toBeNull();
    expect(root?.querySelector(".pf-pill")).not.toBeNull();

    // Enter before any arrow key belongs to the page, never to a suggestion.
    email.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(email.value).toBe("");
    expect(root?.querySelector(".pf-picker")).not.toBeNull();

    email.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    email.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    email.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await new Promise((r) => setTimeout(r, 10));

    expect(email.value).toBe("alex.school@example.edu");
    expect(mutations.some((m) => m.type === "recordMutation" && m.mutation.kind === "pinSiteItem")).toBe(true);
    cleanup();
  });

  function mountWithVault(): { cleanup: () => void; root: () => ShadowRoot | undefined } {
    const vault = vaultFromLegacyPerson(person);
    const shadows: ShadowRoot[] = [];
    const origAttach = Element.prototype.attachShadow;
    vi.spyOn(Element.prototype, "attachShadow").mockImplementation(function (this: Element, init: ShadowRootInit) {
      const sr = origAttach.call(this, init);
      shadows.push(sr);
      return sr;
    });
    const cleanup = mountPrefillContent(document, {
      isTrusted: () => true,
      transport: async (req): Promise<BridgeResponse> =>
        req.type === "getSnapshot"
          ? { type: "snapshot", vault, intelligenceAvailable: false, applicationCount: 0 }
          : req.type === "recordMutation"
            ? { type: "mutationOk", vault }
            : { type: "error", code: "unsupported", message: "unsupported" },
    });
    return { cleanup, root: () => shadows[0] };
  }

  it("on a phone, keeps the email picker right under the field as the keyboard moves the page", async () => {
    document.body.innerHTML = `<form><label for="email">Email</label><input id="email" type="email"></form>`;
    vi.spyOn(window, "matchMedia").mockImplementation((query: string) =>
      ({ matches: query.includes("coarse"), media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
    // Keyboard up: layout viewport stays 800 tall, only 400px of it is on screen, panned down 120px.
    const viewport = Object.assign(new EventTarget(), { offsetLeft: 0, offsetTop: 120, pageLeft: 0, pageTop: 120, width: 400, height: 400 });
    Object.defineProperty(window, "visualViewport", { configurable: true, value: viewport });
    let fieldTop = 300;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(() => new DOMRect(10, fieldTop, 380, 44));
    try {
      const { cleanup, root } = mountWithVault();
      const email = document.getElementById("email") as HTMLInputElement;
      email.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 15));
      const panel = (): HTMLElement => root()!.querySelector(".pf-picker") as HTMLElement;
      expect(panel().style.top).toBe("352px");
      expect(panel().style.left).toBe("10px");

      // Safari slides the field up for the keyboard; the picker follows instead of staying behind.
      fieldTop = 180;
      viewport.dispatchEvent(new Event("scroll"));
      expect(panel().style.top).toBe("232px");

      // No room left below the field inside the visible area: open above it.
      fieldTop = 440;
      viewport.dispatchEvent(new Event("resize"));
      expect(panel().style.top).toBe("352px");
      cleanup();
    } finally {
      Reflect.deleteProperty(window, "visualViewport");
    }
  });

  it("on iOS 26 Safari, draws the picker under the field even though fixed boxes start above the screen", async () => {
    document.body.innerHTML = `<form><label for="email">Email</label><input id="email" type="email"></form>`;
    vi.spyOn(window, "matchMedia").mockImplementation((query: string) =>
      ({ matches: query.includes("coarse"), media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
    // Measured in the iOS 26.3 simulator with the keyboard up: scrollY 394, pageTop 394, offsetTop 310,
    // the field's rect at 178 on screen, and a fixed box at top T drawn at T - 310.
    const viewport = Object.assign(new EventTarget(), { offsetLeft: 0, offsetTop: 310, pageLeft: 0, pageTop: 394, width: 402, height: 404 });
    Object.defineProperty(window, "visualViewport", { configurable: true, value: viewport });
    const scrollY = Object.getOwnPropertyDescriptor(window, "scrollY");
    Object.defineProperty(window, "scrollY", { configurable: true, value: 394 });
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(() => new DOMRect(16, 178, 370, 46));
    try {
      const { cleanup, root } = mountWithVault();
      const email = document.getElementById("email") as HTMLInputElement;
      email.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 15));
      const panel = root()!.querySelector(".pf-picker") as HTMLElement;
      // 8px under the field's bottom (224), shifted into the layout viewport's fixed coordinates.
      expect(panel.style.top).toBe(`${String(224 + 8 + 310)}px`);
      cleanup();
    } finally {
      Reflect.deleteProperty(window, "visualViewport");
      if (scrollY) Object.defineProperty(window, "scrollY", scrollY);
      else Reflect.deleteProperty(window, "scrollY");
    }
  });

  it("in landscape with the keyboard up, shrinks the picker to fit the visible area beside the field", async () => {
    document.body.innerHTML = `<form><label for="email">Email</label><input id="email" type="email"></form>`;
    vi.spyOn(window, "matchMedia").mockImplementation((query: string) =>
      ({ matches: query.includes("coarse"), media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
    // iPhone landscape, keyboard up: only 150px of the page is on screen.
    const viewport = Object.assign(new EventTarget(), { offsetLeft: 0, offsetTop: 0, pageLeft: 0, pageTop: 0, width: 800, height: 150 });
    Object.defineProperty(window, "visualViewport", { configurable: true, value: viewport });
    let fieldTop = 10;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(() => new DOMRect(10, fieldTop, 380, 40));
    // jsdom has no layout: the panel's content is 196px tall, drawn no taller than its max-height.
    const offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
      configurable: true,
      get(this: HTMLElement) {
        const cap = Number.parseFloat(this.style.maxHeight);
        return Number.isFinite(cap) ? Math.min(196, cap) : 196;
      },
    });
    try {
      const { cleanup, root } = mountWithVault();
      const email = document.getElementById("email") as HTMLInputElement;
      email.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 15));
      const panel = (): HTMLElement => root()!.querySelector(".pf-picker") as HTMLElement;
      // Below the field (bottom 50), down to 8px above the visible bottom: 150 - 8 - 58.
      expect(panel().style.top).toBe("58px");
      expect(panel().style.maxHeight).toBe("84px");

      // Field near the bottom: more room above, so open above and fit there.
      fieldTop = 96;
      viewport.dispatchEvent(new Event("resize"));
      expect(panel().style.maxHeight).toBe("80px");
      expect(panel().style.top).toBe("8px");

      // Portrait again: back to the full height.
      Object.assign(viewport, { width: 400, height: 800 });
      viewport.dispatchEvent(new Event("resize"));
      expect(panel().style.maxHeight).toBe("196px");
      expect(panel().style.top).toBe("144px");
      cleanup();
    } finally {
      Reflect.deleteProperty(window, "visualViewport");
      if (offsetHeight) Object.defineProperty(HTMLElement.prototype, "offsetHeight", offsetHeight);
    }
  });

  it("narrows the picker to what is being typed and never overwrites it on Enter", async () => {
    document.body.innerHTML = `<form><label for="email">Email</label><input id="email" type="email"></form>`;
    const { cleanup, root } = mountWithVault();
    const email = document.getElementById("email") as HTMLInputElement;
    email.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 15));
    const values = (): string[] =>
      [...(root()?.querySelectorAll(".pf-picker-val") ?? [])].map((el) => el.getAttribute("data-text") ?? "");
    expect(values()).toEqual(["alex.rivera@example.com", "alex.school@example.edu"]);

    const type = (text: string): void => {
      email.value = text;
      email.dispatchEvent(new Event("input", { bubbles: true }));
    };
    type("alex.s");
    expect(values()).toEqual(["alex.school@example.edu"]);
    type("alex.school@example.edu");
    expect(root()?.querySelector(".pf-picker")).toBeNull();
    type("alex.");
    expect(values()).toHaveLength(2);
    type("someone.else@");
    expect(root()?.querySelector(".pf-picker")).toBeNull();

    email.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(email.value).toBe("someone.else@");
    cleanup();
  });

  it("offers the Fill pill without a click and drops UI whose field left the page", async () => {
    document.body.innerHTML = `<form id="f"><label for="name">Full name</label><input id="name" type="text"></form>`;
    const { cleanup, root } = mountWithVault();
    await new Promise((r) => setTimeout(r, 420));
    expect(root()?.querySelector(".pf-pill-primary")?.textContent).toBe("Fill 1");

    // A pill that just appeared ignores clicks until it has been on screen for a moment.
    (root()?.querySelector(".pf-pill-primary") as HTMLElement).click();
    await new Promise((r) => setTimeout(r, 20));
    expect((document.getElementById("name") as HTMLInputElement).value).toBe("");
    await new Promise((r) => setTimeout(r, 400));

    (root()?.querySelector(".pf-pill-primary") as HTMLElement).click();
    await new Promise((r) => setTimeout(r, 20));
    expect((document.getElementById("name") as HTMLInputElement).value).toBe("Alex Rivera");

    document.getElementById("f")!.remove();
    await new Promise((r) => setTimeout(r, 420));
    expect(root()?.querySelector(".pf-pill")).toBeNull();
    cleanup();
  });

  it("starts the Fill pill at a text box and not on the answers of a question below it", async () => {
    document.body.innerHTML = `<form><label for="name">Full name</label><input id="name" type="text">
      <p id="q">Are you legally authorized to work in the United States?</p>
      <div role="radiogroup" aria-labelledby="q"><span role="radio" aria-checked="false" aria-label="Yes"></span> Yes
        <span role="radio" aria-checked="false" aria-label="No"></span> No</div></form>`;
    for (const radio of document.querySelectorAll("[role=radio]")) radio.getBoundingClientRect = () => new DOMRect(10, 400, 24, 24);
    const { cleanup, root } = mountWithVault();
    await new Promise((r) => setTimeout(r, 420));
    const pill = root()?.querySelector<HTMLElement>(".pf-pill");
    expect(pill?.textContent).toContain("Fill 2");
    expect(Number.parseFloat(pill!.style.top)).toBeLessThan(100);
    cleanup();
  });

  it("offers the Fill pill when every field lives in a web component's shadow root (SmartRecruiters)", async () => {
    document.body.innerHTML = `<x-form></x-form>`;
    const shadow = document.querySelector("x-form")!.attachShadow({ mode: "open" });
    shadow.innerHTML = `<label for="fn">First name</label><input id="fn" type="text"><label for="ln">Last name</label><input id="ln" type="text">`;
    const { cleanup, root } = mountWithVault();
    await new Promise((r) => setTimeout(r, 420));
    expect(root()?.querySelector(".pf-pill-primary")?.textContent).toBe("Fill 2");
    cleanup();
  });

  it("puts the page back where it was after filling (Google Forms scrolls to each clicked choice)", async () => {
    document.body.innerHTML = `<form id="f"><label for="name">Full name</label><input id="name" type="text"></form>`;
    const name = document.getElementById("name") as HTMLInputElement;
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
    name.addEventListener("input", () => { Object.defineProperty(window, "scrollY", { value: 900, configurable: true }); });
    Object.defineProperty(window, "scrollY", { value: 120, configurable: true });
    const { cleanup, root } = mountWithVault();
    await new Promise((r) => setTimeout(r, 420));
    await new Promise((r) => setTimeout(r, 400));
    (root()?.querySelector(".pf-pill-primary") as HTMLElement).click();
    await new Promise((r) => setTimeout(r, 30));
    expect(name.value).toBe("Alex Rivera");
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ top: 120 }));
    // The scroll that putting the view back causes must leave the Filled · Undo receipt up.
    window.dispatchEvent(new Event("scroll"));
    expect(root()?.querySelector(".pf-pill")).not.toBeNull();
    Reflect.deleteProperty(window, "scrollY");
    cleanup();
  });

  it("waits for Undo to finish and names a field the page would not clear", async () => {
    document.body.innerHTML = `<form><label for="fn">First name</label><input id="fn" type="text">
      <fieldset><legend>Are you authorized to work in the United States?</legend><label><input type="radio" name="w" value="y">Yes</label><label><input type="radio" name="w" value="n">No</label></fieldset></form>`;
    const fn = document.getElementById("fn") as HTMLInputElement;
    const yes = document.querySelector("[name=w]") as HTMLInputElement;
    // Workable keeps the answer in its own state and puts it back.
    yes.addEventListener("change", () => { setTimeout(() => { yes.checked = true; }, 0); });
    const { cleanup, root } = mountWithVault();
    await vi.waitFor(() => expect(root()?.querySelector(".pf-pill-primary")).not.toBeNull(), { timeout: 3000 });
    await new Promise((r) => setTimeout(r, 400));
    (root()?.querySelector(".pf-pill-primary") as HTMLElement).click();
    await vi.waitFor(() => expect(root()?.querySelector(".pf-pill-primary")?.textContent).toBe("Filled 2"));
    await new Promise((r) => setTimeout(r, 400));
    (root()?.querySelector(".pf-pill-secondary") as HTMLElement).click();
    await vi.waitFor(() => expect(root()?.querySelector(".pf-pill-primary")?.textContent).toContain("Couldn't clear Are you authorized to work"), { timeout: 2000 });
    expect(root()?.querySelector(".pf-pill-secondary")).toBeNull();
    expect([fn.value, yes.checked]).toEqual(["", true]);
    cleanup();
  });

  it("undoes one filled field from its Undo chip and leaves it out of the next Fill", async () => {
    document.body.innerHTML = `<form><label for="fn">First name</label><input id="fn" type="text"><label for="ln">Last name</label><input id="ln" type="text"></form>`;
    const fn = document.getElementById("fn") as HTMLInputElement;
    const ln = document.getElementById("ln") as HTMLInputElement;
    const { cleanup, root } = mountWithVault();
    await new Promise((r) => setTimeout(r, 820));
    (root()?.querySelector(".pf-pill-primary") as HTMLElement).click();
    await new Promise((r) => setTimeout(r, 30));
    expect([fn.value, ln.value]).toEqual(["Alex", "Rivera"]);

    ln.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, composed: true }));
    const chip = root()?.querySelector<HTMLElement>(".pf-field-undo");
    expect(chip?.textContent).toContain("Undo");
    await new Promise((r) => setTimeout(r, 400));
    chip!.click();
    await new Promise((r) => setTimeout(r, 0));
    expect([fn.value, ln.value]).toEqual(["Alex", ""]);
    expect(root()?.querySelector(".pf-field-undo")).toBeNull();

    fn.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, composed: true }));
    expect(root()?.querySelector(".pf-field-undo")).not.toBeNull();
    document.body.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, composed: true }));
    expect(root()?.querySelector(".pf-field-undo")).toBeNull();

    fn.value = "";
    await new Promise((r) => setTimeout(r, 5500));
    document.body.append(document.createElement("div"));
    await new Promise((r) => setTimeout(r, 820));
    expect(root()?.querySelector(".pf-pill-primary")?.textContent).toBe("Fill 1");
    cleanup();
  }, 10000);

  it("hides the pill for the page from its × button", async () => {
    document.body.innerHTML = `<form><label for="name">Full name</label><input id="name" type="text"></form>`;
    const { cleanup, root } = mountWithVault();
    await new Promise((r) => setTimeout(r, 420));
    await new Promise((r) => setTimeout(r, 400));
    (root()?.querySelector(".pf-pill-close") as HTMLElement).click();
    expect(root()?.querySelector(".pf-pill")).toBeNull();
    document.body.append(document.createElement("div"));
    await new Promise((r) => setTimeout(r, 420));
    expect(root()?.querySelector(".pf-pill")).toBeNull();
    cleanup();
  });

  it("offers the saved spelling on a field a site filled in all caps", async () => {
    document.body.innerHTML = `<form><label for="name">Name</label><input id="name" type="text" value="ALEX RIVERA"></form>`;
    const { cleanup, root } = mountWithVault();
    document.getElementById("name")!.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 15));
    expect(root()?.querySelector(".pf-picker-val")?.getAttribute("data-text")).toBe("Alex Rivera");
    cleanup();
  });

  it("ignores page-dispatched keys and clicks", async () => {
    document.body.innerHTML = `<form><label for="email">Email</label><input id="email" type="email"></form>`;
    const vault = vaultFromLegacyPerson(person);
    const shadows: ShadowRoot[] = [];
    const origAttach = Element.prototype.attachShadow;
    vi.spyOn(Element.prototype, "attachShadow").mockImplementation(function (this: Element, init: ShadowRootInit) {
      const sr = origAttach.call(this, init);
      shadows.push(sr);
      return sr;
    });
    const cleanup = mountPrefillContent(document, {
      isTrusted: (ev) => ev.type === "focusin",
      transport: async (): Promise<BridgeResponse> =>
        ({ type: "snapshot", vault, intelligenceAvailable: false, applicationCount: 0 }),
    });
    const email = document.getElementById("email") as HTMLInputElement;
    email.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 15));
    expect(shadows[0]?.querySelector(".pf-picker")).not.toBeNull();

    email.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    email.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    (shadows[0]?.querySelector(".pf-picker-item") as HTMLElement).click();
    await new Promise((r) => setTimeout(r, 10));
    expect(email.value).toBe("");
    cleanup();
  });

  it("queues newly typed emails into Inbox on form submit", async () => {
    const vault = vaultFromLegacyPerson(person);
    const mutations: BridgeRequest[] = [];
    (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL("https://jobs.lever.co/acme/1/apply");
    document.body.innerHTML = `
      <form id="f">
        <label for="email">Email</label><input id="email" type="email" value="brandnew@startup.io">
        <button type="submit">Apply</button>
      </form>
    `;
    const cleanup = mountPrefillContent(document, {
      isTrusted: () => true,
      transport: async (req): Promise<BridgeResponse> => {
        if (req.type === "getSnapshot") {
          return { type: "snapshot", vault, intelligenceAvailable: false, applicationCount: 0 };
        }
        if (req.type === "recordMutation") {
          mutations.push(req);
          return { type: "mutationOk", vault };
        }
        return { type: "error", code: "unsupported", message: "unsupported" };
      },
    });
    const email = document.getElementById("email") as HTMLInputElement;
    email.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 15));
    document.querySelector("button")!.click();
    await new Promise((r) => setTimeout(r, 15));

    expect(
      mutations.some(
        (m) => m.type === "recordMutation" && m.mutation.kind === "queueInboxItem" && m.mutation.value === "brandnew@startup.io",
      ),
    ).toBe(true);
    cleanup();
  });
});
