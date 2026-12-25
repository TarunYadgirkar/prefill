import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { vaultFromLegacyPerson, type BridgeRequest, type BridgeResponse, type SubmittedApplicationPayload, type VaultDocument } from "@prefill/engine";
import { mountPrefillContent } from "../src/content";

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

const form = (extra = "", button = "Apply"): string =>
  `<form id="f"><label for="fn">First name</label><input id="fn"><label for="em">Email</label><input id="em" type="email">${extra}<button id="go">${button}</button></form>`;

beforeEach(() => {
  sent = [];
  intelligence = false;
  vault = vaultFromLegacyPerson({
    name: { given: "Alex", family: "Rivera" }, emails: ["alex@example.com"], phones: [], addresses: [], links: [], custom: [],
  });
  window.sessionStorage.clear();
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 60, 240, 34));
});

afterEach(() => {
  cleanup();
  cleanup = () => undefined;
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
