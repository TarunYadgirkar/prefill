import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { vaultFromLegacyPerson, type BridgeRequest, type BridgeResponse, type SubmittedApplicationPayload, type VaultDocument } from "@prefill/engine";
import { mountPrefillContent } from "../src/content";
import { nameHost } from "./page";

let vault: VaultDocument;
let sent: BridgeRequest[];
let intelligence = false;
let resume: (req: Extract<BridgeRequest, { type: "getResumeData" }>) => BridgeResponse;
let shadow: ShadowRoot | undefined;
let cleanup = (): void => undefined;

const wait = (ms = 20): Promise<void> => new Promise((r) => setTimeout(r, ms));
const go = (url: string): void => (window as unknown as { happyDOM: { setURL: (u: string) => void } }).happyDOM.setURL(url);
const field = (id: string): HTMLInputElement => document.getElementById(id) as HTMLInputElement;
const applications = (): SubmittedApplicationPayload[] =>
  sent.flatMap((r) => (r.type === "recordMutation" && r.mutation.kind === "recordSubmission" ? [r.mutation.application] : []));
const inbox = (): BridgeRequest[] => sent.filter((r) => r.type === "recordMutation" && r.mutation.kind === "queueInboxItem");

function mount(isTrusted?: (ev: Event) => boolean): void {
  cleanup();
  const attach = Element.prototype.attachShadow;
  vi.spyOn(Element.prototype, "attachShadow").mockImplementationOnce(function (this: Element, init: ShadowRootInit) {
    shadow = attach.call(this, init);
    return shadow;
  });
  cleanup = mountPrefillContent(document, {
    isTrusted,
    transport: async (req): Promise<BridgeResponse> => {
      sent.push(req);
      if (req.type === "getSnapshot") return { type: "snapshot", vault, intelligenceAvailable: intelligence, applicationCount: 0 };
      if (req.type === "getResumeData") return resume(req);
      if (req.type === "recordMutation") return { type: "mutationOk", vault };
      return { type: "error", code: "x", message: "x" };
    },
  });
}

async function focus(id: string): Promise<void> {
  field(id).dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
  await wait();
}

async function press(id: string): Promise<void> {
  document.getElementById(id)!.click();
  await wait();
}

// Lets Prefill fill the form through its own pill, the way a person would.
async function fill(id: string): Promise<void> {
  await focus(id);
  await wait(400);
  shadow!.querySelector<HTMLElement>(".pf-pill-primary")!.click();
  await wait(40);
}

const realNow = Date.now;
const later = (ms: number): void => {
  vi.spyOn(Date, "now").mockImplementation(() => realNow() + ms);
};

const form = (extra = "", button = "Apply"): string =>
  `<form id="f"><label for="fn">First name</label><input id="fn"><label for="em">Email</label><input id="em" type="email">${extra}<button id="go">${button}</button></form>`;

// The real background script, which outlives page loads.
let sender = { tab: { id: 1 }, url: "" };
async function startBackground(): Promise<void> {
  let toBackground: ((msg: unknown, from: unknown, respond: (r: unknown) => void) => unknown) | undefined;
  let onRemoved: ((tab: number) => void) | undefined;
  vi.stubGlobal("chrome", {
    runtime: {
      onMessage: { addListener: (l: typeof toBackground) => (toBackground ??= l), removeListener: () => undefined },
      sendMessage: async (msg: unknown) => new Promise((r) => {
        if (toBackground!(structuredClone(msg), { ...sender, url: window.location.href }, r) !== true) r(undefined);
      }),
    },
    tabs: { onRemoved: { addListener: (l: typeof onRemoved) => (onRemoved = l) } },
  });
  vi.resetModules();
  await import("../src/background");
  closeTab = () => onRemoved!(1);
}
let closeTab = (): void => undefined;

beforeEach(async () => {
  sender = { tab: { id: 1 }, url: "" };
  await startBackground();
  sent = [];
  intelligence = false;
  vault = vaultFromLegacyPerson({
    name: { given: "Alex", family: "Rivera" }, emails: ["alex@example.com"], phones: [], addresses: [], links: [], custom: [],
  });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 60, 240, 34));
});

afterEach(() => {
  cleanup();
  cleanup = () => undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("which submits are saved", () => {
  it("saves a form Prefill filled, and nothing it did not touch", async () => {
    go("https://careers.example.com/jobs/1");
    document.title = "Engineer at Acme";
    document.body.innerHTML = form() + `<form id="s"><label for="msg">Message</label><textarea id="msg"></textarea><button id="book">Book</button></form>`;
    mount(() => true);
    await fill("em");
    field("msg").value = "chest pain";
    await focus("msg");
    await press("book");
    expect(applications()).toEqual([]);
    await press("go");
    expect(applications().map((a) => a.answers.map((x) => x.answer))).toEqual([["Alex", "alex@example.com"]]);
  });

  it("comes to an end when another form is sent on a page whose filled form is named host", async () => {
    go("https://careers.example.com/jobs/1");
    document.title = "Engineer at Acme";
    document.body.innerHTML = form() + `<form id="s"><label for="msg">Message</label><textarea id="msg"></textarea><button id="book">Book</button></form>`;
    const reads = nameHost(document.getElementById("f")!);
    mount(() => true);
    await fill("em");
    await press("book");
    Reflect.deleteProperty(document, "host");
    expect(reads()).toBeLessThan(99);
  });

  it("saves nothing typed by hand on an ordinary site, and does save it on an applicant system", async () => {
    document.title = "Contact";
    for (const [url, count] of [["https://clinic.example.com/contact", 0], ["https://jobs.lever.co/acme/1/apply", 1]] as const) {
      go(url);
      document.body.innerHTML = form();
      mount(() => true);
      field("em").value = "someone.else@example.org";
      await focus("em");
      await press("go");
      expect(applications()).toHaveLength(count);
      expect(inbox()).toHaveLength(count);
    }
  });

  it("saves no sign-up, checkout or search, even after Prefill filled the page", async () => {
    document.title = "Shop";
    for (const [url, html] of [
      ["https://shop.example.com/checkout", form()],
      ["https://shop.example.com/join", form(`<label for="pw">Password</label><input id="pw" type="password">`)],
    ] as const) {
      go(url);
      document.body.innerHTML = html;
      mount(() => true);
      await fill("em");
      await press("go");
    }
    go("https://careers.example.com/jobs/1");
    document.body.innerHTML = form() + `<form id="s"><input id="q" name="q" placeholder="Search jobs" value="nurse"><button id="find">Go</button></form>`;
    mount(() => true);
    await fill("em");
    await focus("q");
    await press("find");
    expect(applications()).toEqual([]);
    expect(inbox()).toEqual([]);
  });

  it("ignores submits a page makes by itself", async () => {
    go("https://jobs.lever.co/acme/1/apply");
    document.body.innerHTML = form();
    mount();
    await wait(450);
    field("em").value = "junk@evil.test";
    field("f").dispatchEvent(new Event("submit", { bubbles: true }));
    document.getElementById("go")!.click();
    await wait();
    expect(applications()).toEqual([]);

    // requestSubmit() fires a trusted submit, but nobody clicked.
    mount((ev) => ev.type === "submit" || ev.type === "focusin");
    await focus("em");
    field("f").dispatchEvent(new Event("submit", { bubbles: true }));
    await wait();
    expect(applications()).toEqual([]);
    expect(inbox()).toEqual([]);
  });
});

describe("submits that used to be missed", () => {
  const review = {
    "a new form": (type: string) => `<form><h2>Review</h2><p>Alex</p><button id="n" type="${type}">Submit application</button></form>`,
    "a button outside any form": () => `<h2>Review</h2><form><input type="search" id="q"></form><footer><button id="n" type="button">Submit</button></footer>`,
  };
  const toReview = async (html: string): Promise<void> => {
    go("https://jobs.smartrecruiters.com/acme/1/apply");
    document.title = "SWE at Acme";
    document.body.innerHTML = `<form><label for="fn">First name</label><input id="fn" value="Alex"><button id="n" type="button">Next</button></form>`;
    mount(() => true);
    await focus("fn");
    await press("n");
    document.body.innerHTML = html;
    later(60_000);
  };

  it.each([
    ["a new form, submit", review["a new form"]("submit")],
    ["a new form, button", review["a new form"]("button")],
    ["a button outside any form", review["a button outside any form"]()],
  ])("saves the steps when the last page has no fields: %s", async (_what, html) => {
    await toReview(html);
    await press("n");
    window.dispatchEvent(new Event("pagehide"));
    expect(applications().map((a) => a.answers.map((x) => x.answer))).toEqual([["Alex"]]);
    expect(Date.parse(applications()[0]!.submittedAt)).toBeGreaterThan(0);
  });

  it("saves nothing when the person leaves at the review page or searches from it", async () => {
    await toReview(`${review["a new form"]("submit")}<form role="search"><input id="q" name="q" value="nurse"><button id="find">Go</button></form>`);
    await press("find");
    window.dispatchEvent(new Event("pagehide"));
    expect(applications()).toEqual([]);
  });

  it("saves a one-page form whose only button says Continue", async () => {
    go("https://careers.example.com/jobs/1");
    document.title = "Engineer at Acme";
    document.body.innerHTML = form("", "Continue");
    mount(() => true);
    await fill("em");
    await press("go");
    document.body.innerHTML = "<p>Thank you</p>";
    later(60_000);
    window.dispatchEvent(new Event("pagehide"));
    expect(applications()).toHaveLength(1);
  });

  it("saves nothing when the person leaves at the next step", async () => {
    await toReview(form("", "Submit"));
    window.dispatchEvent(new Event("pagehide"));
    expect(applications()).toEqual([]);
  });

  it("saves a submit that comes long after the click, once", async () => {
    go("https://jobs.lever.co/acme/1/apply");
    document.body.innerHTML = form();
    field("em").value = "alex@example.com";
    document.getElementById("go")!.addEventListener("click", (e) => e.preventDefault());
    mount(() => true);
    await focus("em");
    await press("go");
    later(25_000);
    for (let i = 0; i < 2; i += 1) field("f").dispatchEvent(new Event("submit", { bubbles: true }));
    await wait();
    expect(applications()).toHaveLength(1);
  });

  it("still ignores a late submit when the click was not on the form's button", async () => {
    go("https://jobs.lever.co/acme/1/apply");
    document.body.innerHTML = form();
    field("em").value = "alex@example.com";
    mount(() => true);
    await focus("em");
    await press("em");
    later(25_000);
    field("f").dispatchEvent(new Event("submit", { bubbles: true }));
    await wait();
    expect(applications()).toEqual([]);
  });

  it("does not save a feedback box shown after the filled form was submitted", async () => {
    go("https://careers.example.com/jobs/1");
    document.title = "Engineer at Acme";
    document.body.innerHTML = form();
    mount(() => true);
    await fill("em");
    await press("go");
    document.body.innerHTML = `<form><label for="x">How was your visit?</label><textarea id="x">meh</textarea><button id="s">Send</button></form>`;
    await focus("x");
    await press("s");
    expect(applications()).toHaveLength(1);
  });
});

describe("one id per application", () => {
  const values = (): void => {
    field("fn").value = "Alex";
    field("em").value = "alex@example.com";
  };

  it("gives two jobs in the query string two ids", async () => {
    mount(() => true);
    for (const pid of [1, 2]) {
      go(`https://jobs.lever.co/apply?pid=${String(pid)}`);
      document.title = `Job ${String(pid)} at Acme`;
      document.body.innerHTML = form();
      values();
      await focus("em");
      await press("go");
    }
    const [one, two] = applications();
    expect(one!.id).not.toBe(two!.id);
  });

  it("gives the next job at the same address its own id once the first was submitted", async () => {
    mount(() => true);
    go("https://jobs.lever.co/apply");
    for (const job of ["One", "Two"]) {
      document.title = `Job ${job} at Acme`;
      document.body.innerHTML = form();
      values();
      await focus("em");
      await press("go");
    }
    expect(new Set(applications().map((a) => a.id)).size).toBe(2);
  });

  it("saves the steps of one application once, when it is submitted", async () => {
    document.title = "SWE at Acme";
    mount(() => true);
    const step = (label: string, value: string, button: string): string =>
      `<div><label for="x">${label}</label><input id="x" value="${value}"><button id="n" type="button">${button}</button></div>`;
    for (const [path, html] of [
      ["info", step("First name", "Alex", "Next")],
      ["questions", step("Why us?", "Because", "Save and continue")],
      ["schritt", step("Start", "June", "Submit application")],
    ] as const) {
      expect(applications()).toEqual([]);
      go(`https://jobs.lever.co/job/1/apply/${path}`);
      document.body.innerHTML = html;
      await focus("x");
      await press("n");
    }
    expect(applications().map((a) => a.answers.map((x) => x.answer))).toEqual([["Alex", "Because", "June"]]);
  });

  it("gives a second job at the same address and title its own id after a new page load", async () => {
    document.title = "Apply | Acme";
    go("https://careers.example.com/apply");
    for (const job of ["Nurse", "Cook"]) {
      document.body.innerHTML = form(`<label for="w">Why?</label><textarea id="w">${job}</textarea>`);
      mount(() => true);
      await fill("em");
      await press("go");
    }
    // Even when the site's own page linked back to the same address, a minute later.
    vi.spyOn(document, "referrer", "get").mockReturnValue("https://careers.example.com/apply");
    later(60_000);
    document.body.innerHTML = form();
    mount(() => true);
    await fill("em");
    await press("go");
    expect(new Set(applications().map((a) => a.id)).size).toBe(3);
  });

  it("gives a job begun after leaving another one halfway its own id", async () => {
    document.title = "Apply | Acme";
    go("https://jobs.lever.co/apply");
    for (const from of ["https://jobs.lever.co/jobs", "https://jobs.lever.co/jobs?page=2"]) {
      vi.spyOn(document, "referrer", "get").mockReturnValue(from);
      document.body.innerHTML = form("", "Next");
      values();
      mount(() => true);
      await focus("em");
      await press("go");
      window.dispatchEvent(new Event("pagehide"));
    }
    expect(new Set(applications().map((a) => a.id)).size).toBe(2);
  });

  it("keeps the id when a step or a rejected submit loads a new page", async () => {
    document.title = "SWE at Acme";
    go("https://jobs.lever.co/job/1/apply/info");
    document.body.innerHTML = form("", "Next");
    values();
    mount(() => true);
    await focus("em");
    document.getElementById("go")!.setAttribute("type", "button");
    await press("go");
    window.dispatchEvent(new Event("pagehide"));
    vi.spyOn(document, "referrer", "get").mockReturnValue("https://jobs.lever.co/job/1/apply/review");
    for (let i = 0; i < 2; i += 1) {
      go("https://jobs.lever.co/job/1/apply/review");
      document.body.innerHTML = form();
      values();
      mount(() => true);
      await focus("em");
      await press("go");
    }
    expect(applications()).toHaveLength(3);
    expect(new Set(applications().map((a) => a.id)).size).toBe(1);
  });

  // The next page of an application, loaded by a click on the last one.
  const nextPage = async (host = "jobs.lever.co"): Promise<string> => {
    document.title = "SWE at Acme";
    go(`https://${host}/job/1/apply/review`);
    vi.spyOn(document, "referrer", "get").mockReturnValue(`https://${host}/job/1/apply/info`);
    document.body.innerHTML = form();
    values();
    mount(() => true);
    await focus("em");
    await press("go");
    return applications().at(-1)!.id;
  };

  it("keeps ids where the page can neither read nor choose them", async () => {
    const forged = "00000000-0000-4000-8000-000000000000";
    window.sessionStorage.setItem("prefill-applications", JSON.stringify({ "/job/1/apply?": { id: forged, title: "SWE at Acme" } }));
    const before = JSON.stringify({ ...window.sessionStorage });
    expect(await nextPage()).not.toBe(forged);
    expect(JSON.stringify({ ...window.sessionStorage })).toBe(before);
    window.sessionStorage.clear();
  });

  it("keeps ids per tab and site, until the tab closes", async () => {
    const id = await nextPage();
    expect(await nextPage()).toBe(id);
    expect(await nextPage("jobs.eu.lever.co")).not.toBe(id);
    sender.tab.id = 2;
    expect(await nextPage()).not.toBe(id);
    sender.tab.id = 1;
    expect(await nextPage()).toBe(id);
    closeTab();
    expect(await nextPage()).not.toBe(id);
  });

  it("goes on with later pages' ids when Back brings a page back", async () => {
    const id = await nextPage();
    await chrome.runtime.sendMessage({ channel: "prefill_applications", ids: {}, replace: true });
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    await wait();
    await focus("em");
    await press("go");
    expect(applications().at(-1)!.id).not.toBe(id);
  });
});

describe("what leaves the page", () => {
  it("sends no question text from a muted site or a page with nothing to fill", async () => {
    intelligence = true;
    const asked = (): number => sent.filter((r) => r.type === "resolveQuestions").length;
    const visit = `<label for="why">Reason for your therapy visit</label><input id="why">`;
    go("https://clinic.example.com/portal");
    document.body.innerHTML = `<form>${visit}</form>`;
    mount(() => true);
    await focus("why");
    expect(asked()).toBe(0);

    vault.policies.mutedHosts = ["example.com"];
    document.body.innerHTML = form(visit);
    mount(() => true);
    await focus("em");
    expect(asked()).toBe(0);

    vault.policies.mutedHosts = [];
    mount(() => true);
    await focus("em");
    expect(asked()).toBe(1);
  });
});

describe("resumes", () => {
  const withResume = async (): Promise<void> => {
    vault.resumes = [{ id: "r1", label: "R", fileName: "a.pdf", mimeType: "application/pdf", sizeBytes: 9, sha256: "0", isDefault: true }];
    go("https://careers.example.com/jobs/1");
    document.body.innerHTML = form(`<label for="cv">Resume</label><input id="cv" name="resume" type="file">`);
    mount(() => true);
    await fill("em");
  };

  it("loads a large resume in parts under Chrome's 1 MB reply limit", async () => {
    const pdf = "%PDF" + "x".repeat(1_200_000);
    let largest = 0;
    resume = (req) => {
      const base64 = btoa(pdf.slice(req.offset ?? 0, (req.offset ?? 0) + (req.length ?? pdf.length)));
      largest = Math.max(largest, base64.length);
      return { type: "resumeData", resumeId: "r1", fileName: "a.pdf", mimeType: "application/pdf", base64, total: pdf.length };
    };
    await withResume();
    await wait(200);
    expect(field("cv").files?.[0]?.size).toBe(pdf.length);
    expect(largest).toBeLessThan(1_000_000);
  });

  it("still takes the whole resume from an older app", async () => {
    resume = () => ({ type: "resumeData", resumeId: "r1", fileName: "a.pdf", mimeType: "application/pdf", base64: btoa("%PDF-1.4") });
    await withResume();
    expect(field("cv").files?.[0]?.size).toBe(8);
  });

  it("says so when the resume could not be attached", async () => {
    resume = () => ({ type: "error", code: "native_error", message: "x" });
    await withResume();
    expect(shadow!.querySelector(".pf-pill-primary")?.textContent).toBe("Filled 2 · Resume not attached");
  });
});
