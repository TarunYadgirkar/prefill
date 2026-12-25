import { describe, expect, it, vi } from "vitest";
import { compileFillPlan, extractFormGraph, vaultFromLegacyPerson } from "@prefill/engine";
import { StageDrawer } from "../src/ui/stageDrawer";

const person = { name: { given: "Alex", family: "Rivera" }, emails: [], phones: [], addresses: [], links: [], custom: [] };
const meta = { mimeType: "application/pdf", sizeBytes: 1, sha256: "x", isDefault: false };

function openDrawer(resumes: ReturnType<typeof vaultFromLegacyPerson>["resumes"]) {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 32));
  const vault = { ...vaultFromLegacyPerson(person), resumes };
  document.body.innerHTML = `<form><label for="cv">Resume</label><input id="cv" type="file"></form>`;
  const plan = compileFillPlan(extractFormGraph(document), vault, "example.com");
  const host = document.createElement("div");
  document.body.append(host);
  const root = host.attachShadow({ mode: "open" });
  const onResumePick = vi.fn();
  const onAddResume = vi.fn();
  new StageDrawer().open({
    root, plan, formTitle: "Apply", isCommitted: false,
    onCommit: () => undefined, onUndo: () => undefined, onClose: () => undefined,
    onResumePick, onAddResume,
  });
  return { root, onResumePick, onAddResume };
}

describe("resume row in the review drawer", () => {
  it("lets you add a resume when the Vault has none", () => {
    const { root, onAddResume } = openDrawer([]);
    const input = root.querySelector<HTMLInputElement>('input[type="file"]')!;
    expect(input.closest("label")?.textContent).toBe("Add resume…");
    const file = new File(["%PDF-1.7"], "Alex_2030.pdf", { type: "application/pdf" });
    Object.defineProperty(input, "files", { value: [file] });
    input.dispatchEvent(new Event("change"));
    expect(onAddResume).toHaveBeenCalledWith(file);
  });

  it("switching resumes asks for a plan built around the new one", () => {
    const { root, onResumePick } = openDrawer([
      { ...meta, id: "r28", label: "2028", fileName: "Alex_2028.pdf", isDefault: true },
      { ...meta, id: "r30", label: "2030", fileName: "Alex_2030.pdf" },
    ]);
    root.querySelector<HTMLButtonElement>(".pf-swap-btn")!.click();
    expect(onResumePick).toHaveBeenCalledWith("r30");
  });
});

describe("committed drawer title", () => {
  it("counts what was actually filled, including answers typed in the drawer", () => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 32));
    document.body.innerHTML = `<form><label for="fn">First name</label><input id="fn" type="text"></form>`;
    const plan = compileFillPlan(extractFormGraph(document), vaultFromLegacyPerson(person), "example.com");
    const host = document.createElement("div");
    document.body.append(host);
    const root = host.attachShadow({ mode: "open" });
    new StageDrawer().open({
      root, plan, formTitle: "Apply", isCommitted: true, committedCount: 7,
      onCommit: () => undefined, onUndo: () => undefined, onClose: () => undefined,
    });
    expect(root.querySelector(".pf-title")?.textContent).toBe("Committed 7 fields");
  });
});

it("keeps the Commit button above the iPhone keyboard", () => {
  // Keyboard up on a page Safari zoomed in: 330 x 330 is visible, and fixed boxes start 310px higher.
  Object.defineProperty(window, "visualViewport", {
    configurable: true,
    value: Object.assign(new EventTarget(), { offsetLeft: 12, offsetTop: 310, pageLeft: 0, pageTop: 0, width: 330, height: 330 }),
  });
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(314);
  const { style } = openDrawer([]).root.querySelector<HTMLElement>(".pf-drawer")!;
  expect([style.left, style.width, style.top]).toEqual(["20px", "314px", "318px"]);
  expect(style.maxHeight).toContain("314px");
  Reflect.deleteProperty(window, "visualViewport");
  vi.restoreAllMocks();
});
