import { vi } from "vitest";
import { vaultFromLegacyPerson, type BridgeRequest, type BridgeResponse, type VaultDocument, type VaultMutation } from "@prefill/engine";

// Importing the content script would otherwise start a second copy on the test page.
(globalThis as { __PREFILL_NO_AUTOBOOT__?: boolean }).__PREFILL_NO_AUTOBOOT__ = true;

export const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

// The pill ignores clicks for a moment after it appears, so keep acting until the page shows the result.
export async function until<T>(get: () => T | null | undefined | false, act: () => void = () => undefined): Promise<T> {
  for (let i = 0; i < 150; i += 1) {
    const found = get();
    if (found) return found;
    act();
    await wait(40);
  }
  throw new Error("timed out");
}

export function makeVault(over: Partial<Parameters<typeof vaultFromLegacyPerson>[0]> = {}): VaultDocument {
  return vaultFromLegacyPerson({
    name: { given: "Alex", family: "Rivera" },
    emails: ["alex.rivera@example.com"],
    phones: ["+1 (510) 555-0134"],
    addresses: [],
    links: [],
    custom: [],
    ...over,
  });
}

export const input = (id: string, label: string, attrs = ""): string => `<label for="${id}">${label}</label><input id="${id}" ${attrs}>`;
export const valueOf = (id: string): string => (document.getElementById(id) as HTMLInputElement).value;

// Saved values are drawn from data-text, which a page cannot search.
export const shownText = (el: Element | null | undefined): string =>
  el ? [el, ...el.querySelectorAll("[data-text]")].map((n) => n.getAttribute("data-text") ?? "").join("") + (el.textContent ?? "") : "";

// A form or picture named "host" is document.host. It gives up after 99 reads, so that a search for the outermost
// element that runs in circles fails the test instead of hanging it. Returns the reads so far.
export function nameHost(el: Element): () => number {
  let reads = 0;
  Object.defineProperty(document, "host", { configurable: true, get: () => ((reads += 1) < 99 ? el : null) });
  return () => reads;
}

export interface TestPage {
  root: ShadowRoot;
  vault: VaultDocument;
  mutations: VaultMutation[];
  requests: BridgeRequest[];
  // While true, the Mac app cannot be reached.
  offline: boolean;
  // While true, nothing is ever answered, like in Safari while the extension is switched off.
  silent: boolean;
  click: (selector: string) => void;
  openReview: () => Promise<void>;
  // Types into the Review panel's row with this label.
  answer: (label: string, value: string) => void;
  close: () => void;
}

// Runs the real content script on a page, over a vault that stores changes the way the app does.
export async function openPage(
  html: string,
  vault = makeVault(),
  url = "https://jobs.example.com/apply",
  isTrusted: (ev: Event) => boolean = () => true,
): Promise<TestPage> {
  const { mountPrefillContent } = await import("../src/content");
  (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL(url);
  document.body.innerHTML = html;
  const mutations: VaultMutation[] = [];
  const requests: BridgeRequest[] = [];
  const page = { offline: false } as TestPage;
  let root!: ShadowRoot;
  const attach = Element.prototype.attachShadow;
  const spy = vi.spyOn(Element.prototype, "attachShadow").mockImplementation(function (this: Element, init: ShadowRootInit) {
    const made = attach.call(this, init);
    if (this.getAttribute("data-prefill-clean")) root = made;
    return made;
  });
  const unmount = mountPrefillContent(document, {
    isTrusted,
    transport: async (req: BridgeRequest): Promise<BridgeResponse> => {
      requests.push(req);
      if (page.silent) return new Promise(() => undefined);
      if (page.offline) return { type: "error", code: "app_offline", message: "Open Prefill on your Mac" };
      if (req.type === "getSnapshot") return { type: "snapshot", vault, intelligenceAvailable: false, applicationCount: 0 };
      if (req.type === "getResumeData") {
        const resume = vault.resumes.find((r) => r.id === req.resumeId)!;
        return { type: "resumeData", resumeId: resume.id, fileName: resume.fileName, mimeType: resume.mimeType, base64: btoa("%PDF") } as BridgeResponse;
      }
      if (req.type !== "recordMutation") return { type: "error", code: "unsupported", message: "unsupported" };
      mutations.push(req.mutation);
      if (req.mutation.kind === "pinSiteItem") {
        const { host, slotCategory, itemId } = req.mutation;
        const others = vault.memory.sitePins.filter((p) => p.host !== host || p.slotCategory !== slotCategory);
        vault.memory.sitePins = [{ host, slotCategory, itemId, updatedAt: "2026-12-24T00:00:00Z" }, ...others];
      }
      if (req.mutation.kind === "upsertFact") {
        const { label, value, source } = req.mutation;
        const same = vault.facts.find((f) => f.label.toLowerCase() === label.toLowerCase());
        if (same) same.value = value;
        else vault.facts.push({ id: `f${String(vault.facts.length)}`, label, value, matchWords: [], source: source ?? "application", updatedAt: "2026-12-24T00:00:00Z" });
      }
      return { type: "mutationOk", vault };
    },
  });
  spy.mockRestore();
  const click = (selector: string): void => root.querySelector<HTMLElement>(selector)?.click();
  return Object.assign(page, {
    root,
    vault,
    mutations,
    requests,
    click,
    openReview: async () => {
      await until(() => root.querySelector(".pf-drawer"), () => click(".pf-pill-secondary"));
    },
    answer: (label: string, value: string) => {
      const row = [...root.querySelectorAll(".pf-row")].find((r) => r.querySelector(".pf-row-label")?.textContent === label);
      const box = row?.querySelector<HTMLInputElement | HTMLSelectElement>(".pf-input");
      if (!box) throw new Error(`no row called ${label}`);
      box.value = value;
      box.dispatchEvent(new Event(box.localName === "select" ? "change" : "input", { bubbles: true }));
    },
    close: unmount,
  });
}
