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
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 40, 240, 34));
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

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await new Promise((r) => setTimeout(r, 10));

    expect(email.value).toBe("alex.school@example.edu");
    expect(mutations.some((m) => m.type === "recordMutation" && m.mutation.kind === "pinSiteItem")).toBe(true);
    cleanup();
  });

  it("queues newly typed emails into Inbox on form submit", async () => {
    const vault = vaultFromLegacyPerson(person);
    const mutations: BridgeRequest[] = [];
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
    document.getElementById("f")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 15));

    expect(
      mutations.some(
        (m) => m.type === "recordMutation" && m.mutation.kind === "queueInboxItem" && m.mutation.value === "brandnew@startup.io",
      ),
    ).toBe(true);
    cleanup();
  });
});
