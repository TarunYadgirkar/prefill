import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { pickScope, vaultFromLegacyPerson, type BridgeResponse, type VaultDocument } from "@prefill/engine";
import { mountPrefillContent } from "../src/content";

// The pill ignores clicks for a moment after it appears, so keep acting until the page shows the result.
async function until<T>(get: () => T | null | undefined, act: () => void = () => undefined): Promise<T> {
  for (let i = 0; i < 150; i += 1) {
    const found = get();
    if (found) return found;
    act();
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error("timed out");
}

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 60, 240, 34));
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

function makeVault(): VaultDocument {
  const vault = vaultFromLegacyPerson({
    name: { given: "Alex", family: "Rivera" },
    emails: ["alex.rivera@example.com", "alex.school@example.edu"],
    phones: [],
    addresses: [],
    links: [],
    custom: [
      { label: "School", value: "UC Berkeley" },
      { label: "Graduation date", value: "2027-05" },
    ],
  });
  const pdf = { mimeType: "application/pdf", sizeBytes: 1, sha256: "x" };
  vault.resumes = [
    { ...pdf, id: "r27", label: "Default", fileName: "Alex_Default.pdf", isDefault: true, graduation: { year: 2027, month: 5 } },
    { ...pdf, id: "r28", label: "Tailored", fileName: "Alex_Tailored.pdf", isDefault: false, graduation: { year: 2028, month: 5 } },
  ];
  return vault;
}

// Opens one application page with the real content script, over a vault that stores picks the way the app does.
async function openForm(url: string, vault: VaultDocument) {
  (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL(url);
  document.body.innerHTML = `<form>
    <label for="email">Email</label><input id="email" type="email">
    <label for="grad">Expected graduation year</label><input id="grad" type="text">
    <label for="resume">Resume</label><input id="resume" type="file"></form>`;
  const shadows: ShadowRoot[] = [];
  const attach = Element.prototype.attachShadow;
  const spy = vi.spyOn(Element.prototype, "attachShadow").mockImplementation(function (this: Element, init: ShadowRootInit) {
    const root = attach.call(this, init);
    shadows.push(root);
    return root;
  });
  const unmount = mountPrefillContent(document, {
    isTrusted: () => true,
    transport: async (req): Promise<BridgeResponse> => {
      if (req.type === "getSnapshot") return { type: "snapshot", vault, intelligenceAvailable: false, applicationCount: 0 };
      if (req.type === "getResumeData") {
        const resume = vault.resumes.find((r) => r.id === req.resumeId)!;
        return { type: "resumeData", resumeId: resume.id, fileName: resume.fileName, mimeType: resume.mimeType, base64: btoa("%PDF") } as BridgeResponse;
      }
      if (req.type === "recordMutation" && req.mutation.kind === "pinSiteItem") {
        const { host, slotCategory, itemId } = req.mutation;
        const others = vault.memory.sitePins.filter((p) => p.host !== host || p.slotCategory !== slotCategory);
        vault.memory.sitePins = [{ host, slotCategory, itemId, updatedAt: "2026-12-24T00:00:00Z" }, ...others];
        return { type: "mutationOk", vault };
      }
      return { type: "error", code: "unsupported", message: "unsupported" };
    },
  });
  const email = document.getElementById("email") as HTMLInputElement;
  const find = (selector: string): HTMLElement | null | undefined => shadows[0]?.querySelector<HTMLElement>(selector);
  const pinned = (category: string): boolean | undefined => vault.memory.sitePins.some((p) => p.slotCategory === category) || undefined;
  return {
    pickSchoolEmail: async () => {
      await until(() => find(".pf-picker"), () => email.dispatchEvent(new FocusEvent("focusin", { bubbles: true })));
      for (const key of ["ArrowDown", "ArrowDown", "Enter"]) email.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
      await until(() => pinned("email"));
    },
    swapResume: async () => {
      const row = await until(
        () => [...(shadows[0]?.querySelectorAll(".pf-ledger-row") ?? [])].find((r) => r.querySelector('[data-text="Alex_Default.pdf"]')),
        () => find(".pf-pill-secondary")?.click(),
      );
      row.querySelector<HTMLElement>(".pf-swap-btn")!.click();
      await until(() => pinned("resume"));
    },
    filled: async () => {
      const resume = document.getElementById("resume") as HTMLInputElement;
      const file = await until(
        () => resume.files?.[0]?.name,
        () => {
          const fill = find(".pf-pill-primary");
          if (fill?.textContent.startsWith("Fill ")) fill.click();
        },
      );
      return [email.value, (document.getElementById("grad") as HTMLInputElement).value, file];
    },
    close: () => {
      unmount();
      spy.mockRestore();
    },
  };
}

it("keeps a resume and email picked for one company out of another company's form", async () => {
  const vault = makeVault();
  const acme = await openForm("https://jobs.lever.co/acme/1/apply", vault);
  await acme.pickSchoolEmail();
  await acme.swapResume();
  acme.close();
  expect(vault.memory.sitePins.map((p) => [p.slotCategory, p.itemId]).sort()).toEqual([
    ["email", vault.identity.emails[1]!.id],
    ["resume", "r28"],
  ]);

  const other = await openForm("https://jobs.lever.co/othercorp/2/apply", vault);
  expect(await other.filled()).toEqual(["alex.rivera@example.com", "2027", "Alex_Default.pdf"]);
  other.close();

  const again = await openForm("https://jobs.lever.co/acme/3/apply", vault);
  expect(await again.filled()).toEqual(["alex.school@example.edu", "2028", "Alex_Tailored.pdf"]);
  again.close();
}, 20000);

it("no longer uses a pick saved for a whole job board", async () => {
  const vault = makeVault();
  vault.memory.sitePins = [
    { host: "jobs.lever.co", slotCategory: "email", itemId: vault.identity.emails[1]!.id, updatedAt: "2026-12-01T00:00:00Z" },
    { host: "jobs.lever.co", slotCategory: "resume", itemId: "r28", updatedAt: "2026-12-01T00:00:00Z" },
  ];
  const form = await openForm("https://jobs.lever.co/acme/1/apply", vault);
  expect(await form.filled()).toEqual(["alex.rivera@example.com", "2027", "Alex_Default.pdf"]);
  form.close();
}, 20000);

it.each([
  ["https://jobs.lever.co/acme/1/apply", "https://jobs.lever.co/othercorp/1/apply"],
  ["https://jobs.ashbyhq.com/acme/1/application", "https://jobs.ashbyhq.com/other/1/application"],
  ["https://boards.greenhouse.io/acme/jobs/1", "https://boards.greenhouse.io/other/jobs/1"],
  ["https://boards.greenhouse.io/embed/job_app?for=acme&token=1", "https://boards.greenhouse.io/embed/job_app?for=other&token=1"],
  ["https://boards.greenhouse.io/embed/job_app?token=1", "https://boards.greenhouse.io/embed/job_app?token=2"],
  ["https://apply.workable.com/acme/j/1/apply", "https://apply.workable.com/other/j/1/apply"],
  ["https://apply.workable.com/j/AB12", "https://apply.workable.com/j/CD34"],
  ["https://jobs.smartrecruiters.com/Acme/1-intern", "https://jobs.smartrecruiters.com/Other/1-intern"],
  ["https://jobs.smartrecruiters.com/oneclick-ui/company/Acme/publication/1", "https://jobs.smartrecruiters.com/oneclick-ui/company/Other/publication/1"],
  ["https://ats.rippling.com/en-GB/acme/jobs/1", "https://ats.rippling.com/en-GB/other/jobs/1"],
  ["https://app.dover.com/apply/acme/1", "https://app.dover.com/apply/other/1"],
  ["https://jobs.jobvite.com/careers/acme/job/1", "https://jobs.jobvite.com/careers/other/job/1"],
  ["https://app.jobvite.com/j?cj=o1", "https://app.jobvite.com/j?cj=o2"],
  ["https://docs.google.com/forms/d/e/1FAaa/viewform", "https://docs.google.com/forms/d/e/1FAbb/viewform"],
  ["https://docs.google.com/forms/u/0/d/e/1FAaa/viewform", "https://docs.google.com/forms/u/0/d/e/1FAbb/viewform"],
  ["https://forms.office.com/Pages/ResponsePage.aspx?id=aa", "https://forms.office.com/Pages/ResponsePage.aspx?id=bb"],
  ["https://forms.office.com/r/aa11", "https://forms.office.com/r/bb22"],
  ["https://tally.so/r/aa11", "https://tally.so/r/bb22"],
  ["https://airtable.com/embed/appAA/shr1", "https://airtable.com/embed/appBB/shr1"],
  ["https://airtable.com/appAA/pag1/form", "https://airtable.com/appBB/pag1/form"],
  ["https://forms.fillout.com/t/aa11", "https://forms.fillout.com/t/bb22"],
  ["https://form.jotform.com/231000001", "https://form.jotform.com/231000002"],
  ["https://www.jotform.com/form/231000001", "https://www.jotform.com/form/231000002"],
  ["https://acme.typeform.com/to/aa11", "https://acme.typeform.com/to/bb22"],
  ["https://lu.ma/hack-night", "https://lu.ma/demo-day"],
  ["https://luma.com/embed/event/evt-aa/simple", "https://luma.com/embed/event/evt-bb/simple"],
  ["https://berkeley.qualtrics.com/jfe/form/SV_aa", "https://berkeley.qualtrics.com/jfe/form/SV_bb"],
  ["https://survey.example.edu/jfe/form/SV_aa", "https://survey.example.edu/jfe/form/SV_bb"],
  ["https://www.surveymonkey.com/r/AA11", "https://www.surveymonkey.com/r/BB22"],
  ["https://app.smartsheet.com/b/form/aa11", "https://app.smartsheet.com/b/form/bb22"],
])("tells %s from %s, and both from the bare host", (one, two) => {
  expect(new Set([pickScope(one), pickScope(two), new URL(one).hostname]).size).toBe(3);
});

it.each([
  ["https://jobs.lever.co/acme/1/apply", "https://jobs.lever.co/acme/2/apply?source=x"],
  ["https://jobs.ashbyhq.com/Acme/1", "https://jobs.ashbyhq.com/acme/2/application"],
  ["https://boards.greenhouse.io/acme/jobs/1", "https://boards.greenhouse.io/embed/job_app?token=2&for=acme"],
  ["https://jobs.smartrecruiters.com/Acme/1-intern", "https://jobs.smartrecruiters.com/oneclick-ui/company/Acme/publication/2"],
  ["https://docs.google.com/forms/d/e/1FAaa/viewform?usp=sf_link", "https://docs.google.com/forms/d/e/1FAaa/formResponse"],
  ["https://acme.wd5.myworkdayjobs.com/en-US/Careers/job/1/apply", "https://acme.wd5.myworkdayjobs.com/Careers/job/2"],
  ["https://careers-acme.icims.com/jobs/1/intern/job", "https://careers-acme.icims.com/jobs/2/engineer/job"],
  ["https://acme.softgarden.io/job/12345/intern", "https://acme.softgarden.io/job/67890/engineer"],
  ["https://careers.example.com/jobs/1", "https://careers.example.com/apply/2"],
])("keeps a pick between %s and %s", (one, two) => {
  expect(pickScope(two)).toBe(pickScope(one));
});

it("keeps nothing else of a personal link", () => {
  expect(pickScope("https://jobs.jobvite.com/apply?cj=o1&email=alex.rivera@example.com&key=abc")).toBe("jobs.jobvite.com/o1");
});

it("still remembers a pick by hostname on a company's own site", () => {
  expect(pickScope("https://careers.example.com/jobs/1")).toBe("careers.example.com");
  expect(pickScope("https://careers-acme.icims.com/jobs/1/intern/job")).toBe("careers-acme.icims.com");
});
