// The cases of GitHub issue #3 that are about Fill, Undo and Review on one page, by their number.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VaultDocument } from "@prefill/engine";
import { input, makeVault, openPage, shownText, until, valueOf, wait, type TestPage } from "./page";

const at = <T extends HTMLElement = HTMLInputElement>(id: string): T => document.getElementById(id) as unknown as T;
const yesNo = (name: string, question: string): string =>
  `<fieldset><legend>${question}</legend>${["Yes", "No"].map((o) => `<label><input type="radio" name="${name}" value="${o}"> ${o}</label>`).join("")}</fieldset>`;
const list = (id: string, label: string, ...options: string[]): string =>
  `<label for="${id}">${label}</label><select id="${id}"><option value="">Select...</option>${options.map((o) => `<option>${o}</option>`).join("")}</select>`;
const picked = (name: string): string => document.querySelector<HTMLInputElement>(`input[name="${name}"]:checked`)?.value ?? "";

function withEverything(): VaultDocument {
  const vault = makeVault({
    emails: ["alex.rivera@example.com", "arivera@example.org", "alex@example.net"],
    custom: [
      { label: "Work authorization", value: "Yes" },
      { label: "Sponsorship", value: "No" },
    ],
  });
  vault.resumes.push({ id: "r1", label: "Systems", fileName: "systems.pdf", mimeType: "application/pdf", sizeBytes: 4, sha256: "one", isDefault: true });
  return vault;
}

let page: TestPage | undefined;
beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 60, 200, 32));
});
afterEach(async () => {
  page?.close();
  page = undefined;
  // A fill that has not quite ended would write its answers into the next test's page.
  await wait(1);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const pill = (): string => page!.root.querySelector(".pf-pill")?.textContent ?? "";
async function fill(): Promise<void> {
  await until(() => pill().includes("Undo"), () => page!.click(".pf-pill-primary"));
}
async function undo(): Promise<void> {
  await until(() => !pill().includes("Undo"), () => page!.click(".pf-pill-secondary"));
  await wait(60);
}

const press = (id: string, key: string): void => void at(id).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, composed: true }));
// By keyboard, because happy-dom shows clicks inside a closed shadow root to the page.
async function pick(id: string, value: string): Promise<void> {
  at(id).blur();
  at(id).focus();
  const rows = await until(() => {
    const all = [...page!.root.querySelectorAll(".pf-picker-item")].map(shownText);
    return all.length > 0 && all;
  });
  for (let i = 0; i <= rows.findIndex((row) => row.includes(value)); i += 1) press(id, "ArrowDown");
  press(id, "Enter");
  await wait(20);
}

const FORM =
  input("first", "First name") + input("mail", "Email") + input("tel", "Phone", 'type="tel"') +
  list("auth", "Are you legally authorized to work in the United States?", "Yes", "No") +
  yesNo("visa", "Will you need visa sponsorship?") + input("cv", "Resume", 'type="file"');
const filledForm = (): unknown[] => [valueOf("first"), valueOf("mail"), valueOf("tel"), at<HTMLSelectElement>("auth").value, picked("visa"), at("cv").files?.[0]?.name ?? ""];

describe("Undo", () => {
  it("05: puts every kind of field back, also one changed in the picker after Fill", async () => {
    page = await openPage(`<form>${FORM}</form>`, withEverything());
    const before = filledForm();
    await fill();
    expect(filledForm()).toEqual(["Alex", "alex.rivera@example.com", "+1 (510) 555-0134", "Yes", "No", "systems.pdf"]);

    await pick("mail", "arivera@example.org");
    expect(valueOf("mail")).toBe("arivera@example.org");
    await undo();
    expect(filledForm()).toEqual(before);
  });

  it("05: puts back what was typed before a pick", async () => {
    page = await openPage(`<form>${FORM}</form>`, withEverything());
    at("mail").value = "typed@example.net";
    await pick("mail", "arivera@example.org");
    expect(valueOf("mail")).toBe("arivera@example.org");
    at("mail").dispatchEvent(new Event("pointerover", { bubbles: true }));
    await wait(400);
    page.click(".pf-field-undo");
    expect(valueOf("mail")).toBe("typed@example.net");
  });

  it("05: goes back past two picks in a row, but keeps a pick from before Fill", async () => {
    page = await openPage(`<form>${FORM}</form>`, withEverything());
    await fill();
    await pick("mail", "arivera@example.org");
    await pick("mail", "alex@example.net");
    await undo();
    expect([valueOf("first"), valueOf("mail"), valueOf("tel")]).toEqual(["", "", ""]);

    await pick("mail", "arivera@example.org");
    await fill();
    await undo();
    expect([valueOf("first"), valueOf("mail"), valueOf("tel")]).toEqual(["", "arivera@example.org", ""]);
  });

  it("06: keeps every answer corrected by hand after Fill", async () => {
    page = await openPage(`<form>${FORM}</form>`, withEverything());
    await fill();
    at("mail").value = "corrected@example.net";
    at<HTMLSelectElement>("auth").value = "No";
    document.querySelector<HTMLInputElement>('input[name="visa"][value="Yes"]')!.click();
    const mine = new DataTransfer();
    mine.items.add(new File(["mine"], "my-own.pdf", { type: "application/pdf" }));
    at("cv").files = mine.files;
    await undo();
    expect(filledForm()).toEqual(["", "corrected@example.net", "", "No", "Yes", "my-own.pdf"]);
  });

  // The chip sits over the right end of its box, so it takes every press there from the moment it is drawn.
  const chip = (): HTMLElement | null => page!.root.querySelector(".pf-field-undo");
  function tapRightEnd(id: string): void {
    const press = (type: string): boolean => (chip() ?? at(id)).dispatchEvent(new MouseEvent(type, { bubbles: true, composed: true, cancelable: true }));
    at(id).dispatchEvent(new PointerEvent("pointerover", { bubbles: true, composed: true, pointerType: "touch" }));
    if (press("mousedown")) at(id).focus();
    const pressed = chip();
    press("mouseup");
    if (chip() === pressed) (pressed ?? at(id)).click();
  }

  it("06: a tap on a filled box on a phone keeps its answer and puts the cursor there", async () => {
    page = await openPage(`<form>${FORM}</form>`, withEverything());
    await fill();
    const clicked = vi.fn();
    at("mail").addEventListener("click", clicked);
    tapRightEnd("mail");
    await wait(20);
    expect(valueOf("mail")).toBe("alex.rivera@example.com");
    expect(document.activeElement).toBe(at("mail"));
    expect(clicked).toHaveBeenCalledOnce();
  });

  it("06: the first option of a filled choice can be clicked, with no chip on top of it", async () => {
    page = await openPage(`<form>${FORM}</form>`, withEverything());
    await fill();
    expect(picked("visa")).toBe("No");
    const yes = document.querySelector<HTMLInputElement>('input[name="visa"][value="Yes"]')!;
    yes.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, composed: true, pointerType: "mouse" }));
    (chip() ?? yes).click();
    expect(picked("visa")).toBe("Yes");
  });

  it("06: a filled box hardly wider than the chip stays free to click", async () => {
    page = await openPage(`<form>${FORM}</form>`, withEverything());
    await fill();
    const point = (): boolean => at("first").dispatchEvent(new PointerEvent("pointerover", { bubbles: true, composed: true, pointerType: "mouse" }));
    point();
    expect(chip()!.style.display).toBe("");
    vi.mocked(Element.prototype.getBoundingClientRect).mockReturnValue(new DOMRect(0, 60, 70, 32));
    point();
    expect(chip()?.style.display ?? "none").toBe("none");
  });

  it("06: a double tap keeps the answer too, and the chip still undoes it a moment later", async () => {
    page = await openPage(`<form>${FORM}</form>`, withEverything());
    await fill();
    tapRightEnd("mail");
    await until(chip);
    chip()!.click();
    expect(valueOf("mail")).toBe("alex.rivera@example.com");
    await wait(400);
    chip()!.click();
    await wait(20);
    expect([valueOf("first"), valueOf("mail")]).toEqual(["Alex", ""]);
  });
});

const go = (path: string): void => window.history.pushState({}, "", path);
const review = (): string => shownText(page!.root.querySelector(".pf-drawer"));
const commit = (): void => page!.click(".pf-commit-btn");

describe("Review", () => {
  it("04: keeps an answer typed on the page while Review is open", async () => {
    page = await openPage(`<form>${FORM}</form>`, withEverything());
    await page.openReview();
    at("mail").value = "typed@example.net";
    await wait(400);
    commit();
    await until(() => valueOf("first") === "Alex");
    await wait(60);
    expect(valueOf("mail")).toBe("typed@example.net");
  });

  const role = (name: string): string => `<h1>${name}</h1><form>${FORM}${input("why", "Why this role?")}</form>`;
  const everyAnswer = (): unknown[] => [...filledForm(), valueOf("why")];

  it.each(["/jobs/b/apply", "/apply?job=b", "/apply#/jobs/b"])("07: writes nothing from role A into role B at %s", async (path) => {
    page = await openPage(role("Role A"), withEverything());
    await page.openReview();
    page.answer("Why this role?", "Because of A");
    await wait(400);
    document.body.innerHTML = role("Role B");
    go(path);
    commit();
    await wait(400);
    expect(everyAnswer()).toEqual(["", "", "", "", "", "", ""]);
    expect(review()).toBe("");
  });

  it("07: writes nothing from role A when role B reuses its boxes", async () => {
    page = await openPage(role("Role A"), withEverything());
    await page.openReview();
    page.answer("Why this role?", "Because of A");
    await wait(400);
    document.querySelector("h1")!.textContent = "Role B";
    go("/jobs/b/apply");
    commit();
    await wait(400);
    expect(everyAnswer()).toEqual(["", "", "", "", "", "", ""]);
  });

  it("47: opens Review on role B with nothing carried over from role A", async () => {
    page = await openPage(role("Role A"), withEverything());
    await page.openReview();
    page.answer("Why this role?", "Because of A");
    [...page.root.querySelectorAll<HTMLElement>(".pf-swap-btn")].forEach((swap) => swap.click());
    page.click(".pf-close");
    document.body.innerHTML = role("Role B");
    go("/jobs/b/apply");
    await page.openReview();
    expect(page.root.querySelector<HTMLInputElement>(".pf-row .pf-input")!.value).toBe("");
    expect(review()).toContain("alex.rivera@example.com");
    expect([...page.root.querySelectorAll(".pf-swap-btn")].map((swap) => swap.textContent)).toEqual(["⇄ 1/3"]);
    await until(() => valueOf("first") === "Alex", commit);
    expect(valueOf("mail")).toBe("alex.rivera@example.com");
    expect(page.mutations.filter((m) => m.kind === "upsertFact")).toEqual([]);
  });

  it("47: does not call role B filled because role A was", async () => {
    page = await openPage(role("Role A"), withEverything());
    await fill();
    document.body.innerHTML = role("Role B");
    go("/jobs/b/apply");
    const left = Date.now();
    await until(() => pill().startsWith("Fill 6"));
    expect(Date.now() - left).toBeLessThan(2000);
    await page.openReview();
    expect(page.root.querySelector(".pf-commit-btn")!.textContent).toContain("6");
  });

  it("07: keeps Undo when saving a draft changes the address", async () => {
    page = await openPage(role("Role A"), withEverything());
    await fill();
    go("/apply?draft=1");
    document.querySelector("h1")!.className = "saved";
    await wait(500);
    expect(pill()).toContain("Undo");
    await undo();
    expect(filledForm()).toEqual(["", "", "", "", "", ""]);
  });

  describe("a site that changes its own address", () => {
    const POSTING = '<h1>Role A</h1><p id="place">Sample Corp, Berkeley</p>';
    const SEARCH = '<h1>Sample Corp</h1><input type="search" placeholder="Search jobs"><h2 id="open">Role A</h2>';
    const PLAIN = SEARCH.replaceAll("h2", "p");
    const LIST = '<h1>Sample Corp</h1><h3>Role A</h3><h3>Role B</h3><h2 id="open">Role A</h2>';
    const openPosting = async (path = "/apply?utm_source=mail", top = POSTING): Promise<void> => {
      page = await openPage(`${top}<p id="note"></p><form>${FORM}${input("why", "Which team interests you?")}</form>`, withEverything(), `https://jobs.example.com${path}`);
    };
    const readdress = async (path: string, note: string): Promise<void> => {
      window.history.replaceState({}, "", path);
      at("note").textContent = note;
      await wait(500);
    };

    const NEXT = "/apply?utm_source=mail&job=b";
    const follow = (href: string, then?: () => void): void => {
      document.body.insertAdjacentHTML("beforeend", `<a id="link" href="${href}"><b>Role A, Paris</b></a>`);
      at("link").addEventListener("click", (ev) => {
        ev.preventDefault();
        then?.();
      });
      at("link").querySelector("b")!.click();
    };
    const pass = (ms: number): void => {
      const later = Date.now() + ms;
      vi.spyOn(Date, "now").mockReturnValue(later);
    };
    const goBack = (): void => {
      window.history.replaceState({}, "", NEXT);
      window.dispatchEvent(new PopStateEvent("popstate"));
    };
    const followSlowly = (): void => {
      follow(NEXT);
      pass(5000);
      go(NEXT);
    };

    it.each(["/apply", "/apply?utm_source=mail&draft=77"])("fills at the first click after it became %s", async (path) => {
      await openPosting();
      await until(() => pill().includes("Fill 6"));
      await wait(400);
      window.history.replaceState({}, "", path);
      page!.click(".pf-pill-primary");
      await wait(300);
      expect(filledForm()).toEqual(["Alex", "alex.rivera@example.com", "+1 (510) 555-0134", "Yes", "No", "systems.pdf"]);
    });

    it.each([["Not saved yet", "Draft saved"], ["You have unsaved changes", "All changes saved"], ["Autosaving...", "Autosaved at 10:32"]])("keeps Review open from %j to %j, and what was typed in it reaches the form and the app", async (before, after) => {
      await openPosting();
      at("note").textContent = before;
      await page!.openReview();
      page!.answer("Which team interests you?", "Archives");
      await readdress("/apply?draft=77", after);
      expect(review()).toContain("Which team interests you?");
      commit();
      await until(() => valueOf("why"));
      expect(everyAnswer()).toEqual(["Alex", "alex.rivera@example.com", "+1 (510) 555-0134", "Yes", "No", "systems.pdf", "Archives"]);
      await until(() => pill().includes("Filled 7"));
      expect(page!.vault.facts.map((f) => f.value)).toContain("Archives");
    });

    it("keeps Review when a line of the page changes soon after its address did", async () => {
      await openPosting();
      at("note").textContent = "Loading the description";
      await until(() => pill().includes("Fill 6"));
      await readdress("/apply", "Loading the description");
      await page!.openReview();
      page!.answer("Which team interests you?", "Archives");
      await wait(400);
      at("note").textContent = "You will look after the archive.";
      await wait(500);
      commit();
      await until(() => valueOf("why"));
      expect(valueOf("why")).toBe("Archives");
    });

    it("keeps Review when it takes the resume and saves a draft", async () => {
      await openPosting();
      document.querySelector("form")!.prepend(at("cv"));
      await page!.openReview();
      page!.answer("Which team interests you?", "Archives");
      at("cv").outerHTML = "<p>systems.pdf</p>";
      await readdress("/apply?utm_source=mail&draft=77", "Draft saved");
      commit();
      await until(() => valueOf("why"));
      expect(valueOf("why")).toBe("Archives");
    });

    it.each([["the site", () => go(NEXT)], ["a link", () => follow(NEXT, () => go(NEXT))]])("47: does not call the next job filled when it shows after its address, changed by %s", async (_, open) => {
      await openPosting();
      await fill();
      open();
      at("mail").focus();
      await wait(500);
      document.body.innerHTML = role("Role B");
      await until(() => pill().startsWith("Fill 6"));
      await page!.openReview();
      expect(page!.root.querySelector(".pf-commit-btn")!.textContent).toContain("6");
    });

    it("keeps the suggestions open", async () => {
      await openPosting();
      await until(() => pill().includes("Fill 6"));
      at("mail").focus();
      await until(() => page!.root.querySelector(".pf-picker-item"));
      await readdress("/apply", "Welcome back");
      expect(page!.root.querySelectorAll(".pf-picker-item")).toHaveLength(3);
    });

    it("keeps Review when the page changes its heading long after its address", async () => {
      await openPosting();
      await page!.openReview();
      await readdress("/apply", "Draft saved");
      const later = Date.now() + 61_000;
      vi.spyOn(Date, "now").mockReturnValue(later);
      await readdress("/apply", "Draft saved again");
      document.querySelector("h1")!.textContent = "Apply for Role A";
      await wait(500);
      expect(review()).toContain("Which team interests you?");
    });

    it.each([
      ["h1", "Role B", POSTING], ["#place", "Sample Corp, Paris", POSTING], ["#team", "Team B", `${POSTING}<a id="team" href="/teams/a">Team A</a>`],
      ["h1", "Role B", POSTING.replace("Role A", "Energy Saving Manager")],
    ])("07: writes nothing into the next job when only its %s differs, now %s: %s", async (line, text, top) => {
      await openPosting(undefined, top);
      await page!.openReview();
      page!.answer("Which team interests you?", "Archives");
      await wait(400);
      document.querySelector(line)!.textContent = text;
      go("/apply?utm_source=mail&job=b");
      commit();
      await wait(400);
      expect(everyAnswer()).toEqual(["", "", "", "", "", "", ""]);
    });

    it.each([0, 30_000, 90_000])("07: writes nothing into the next job when the site shows it %d ms after its address", async (late) => {
      await openPosting();
      await page!.openReview();
      page!.answer("Which team interests you?", "Archives");
      await readdress("/apply?utm_source=mail&job=b", "Loading");
      const later = Date.now() + late;
      vi.spyOn(Date, "now").mockReturnValue(later);
      // React writes into the text itself, which tells Prefill of no change.
      (document.querySelector("h1")!.firstChild as Text).data = "Role B";
      commit();
      await wait(400);
      expect(everyAnswer()).toEqual(["", "", "", "", "", "", ""]);
      expect(review()).toBe("");
    });

    it.each([["/jobs/a/apply", "/jobs/b/apply"], ["/apply?id=1", "/apply?id=2"], ["/#/jobs/a", "/#/jobs/b"]])("07: writes nothing into the next job when its page reads the same, from %s to %s", async (from, to) => {
      await openPosting(from);
      await page!.openReview();
      page!.answer("Which team interests you?", "Archives");
      await wait(400);
      go(to);
      commit();
      await wait(400);
      expect(everyAnswer()).toEqual(["", "", "", "", "", "", ""]);
      expect(review()).toBe("");
    });

    it.each([["/jobs", "/jobs?open=b", SEARCH], ["/jobs?open=a", "/jobs", SEARCH], ["/jobs?open=a&open=x", "/jobs?open=b&open=x", SEARCH], ["/jobs", "/jobs?open=b", PLAIN], ["/jobs", "/jobs?open=b", LIST]])("07: writes nothing into the next job beside a list of jobs, from %s to %s, %s", async (from, to, top) => {
      await openPosting(from, top);
      await page!.openReview();
      page!.answer("Which team interests you?", "Archives");
      await wait(400);
      at("open").textContent = "Role B";
      go(to);
      commit();
      await wait(400);
      expect(everyAnswer()).toEqual(["", "", "", "", "", "", ""]);
      expect(review()).toBe("");
    });

    it("07: writes nothing into the next job when its address is the first one again", async () => {
      await openPosting("/apply");
      await page!.openReview();
      page!.answer("Which team interests you?", "Archives");
      await readdress("/apply?draft=77", "Draft saved");
      document.querySelector("h1")!.textContent = "Role B";
      go("/apply");
      commit();
      await wait(400);
      expect(everyAnswer()).toEqual(["", "", "", "", "", "", ""]);
      expect(review()).toBe("");
    });

    it.each([
      ["a link", () => follow(NEXT, () => go(NEXT))], ["a link with another address", () => follow("/jobs/view/b", () => go(NEXT))],
      ["a link that takes a while", followSlowly], ["Back", goBack],
    ])("07: writes nothing into a next job that reads the same, opened by %s", async (_, open) => {
      await openPosting();
      await page!.openReview();
      page!.answer("Which team interests you?", "Archives");
      await wait(400);
      open();
      commit();
      await wait(400);
      expect(everyAnswer()).toEqual(["", "", "", "", "", "", ""]);
      expect(review()).toBe("");
    });

    it.each([["#", 0], ["javascript:void(0)", 0], ["https://example.org/privacy", 11_000]])("keeps Review when the site saves a draft after a click on a link to %s", async (href, ms) => {
      await openPosting();
      await page!.openReview();
      page!.answer("Which team interests you?", "Archives");
      follow(href);
      pass(ms);
      await readdress("/apply?utm_source=mail&draft=77", "Draft saved");
      commit();
      await until(() => valueOf("why"));
      expect(valueOf("why")).toBe("Archives");
    });

    it("07: writes nothing into the boxes of the next job when no heading names it", async () => {
      await openPosting("/apply", "<h1>Apply for this job</h1>");
      await page!.openReview();
      page!.answer("Which team interests you?", "Archives");
      await readdress("/apply?job=b", "Loading");
      const later = Date.now() + 61_000;
      vi.spyOn(Date, "now").mockReturnValue(later);
      document.querySelector("form")!.outerHTML = `<form>${FORM}${input("why", "Which team interests you?")}</form>`;
      await wait(500);
      commit();
      await wait(400);
      expect(everyAnswer()).toEqual(["", "", "", "", "", "", ""]);
      expect(review()).toBe("");
    });

    it("07: writes nothing into the next job after a long look at the list of jobs", async () => {
      await openPosting("/jobs/a");
      await page!.openReview();
      page!.answer("Which team interests you?", "Archives");
      await wait(400);
      const form = document.querySelector("form")!;
      form.remove();
      await readdress("/jobs", "All jobs");
      const later = Date.now() + 61_000;
      vi.spyOn(Date, "now").mockReturnValue(later);
      at("note").textContent = "All jobs, newest first";
      await wait(500);
      document.body.append(form);
      go("/jobs/b");
      commit();
      await wait(400);
      expect(everyAnswer()).toEqual(["", "", "", "", "", "", ""]);
      expect(review()).toBe("");
    });
  });

  it("47: still offers Fill when role B reuses the boxes of role A", async () => {
    page = await openPage(role("Role A"), withEverything());
    await until(() => pill().includes("Fill"));
    go("/jobs/b/apply");
    document.querySelector("h1")!.textContent = "Role B";
    await wait(800);
    expect(pill()).toContain("Fill 6");
  });

  it("15: shows what the app holds now, not when the pill was drawn", async () => {
    page = await openPage(`<form>${FORM}</form>`, withEverything());
    await until(() => pill().includes("Fill"));
    await wait(400);
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 3_600_000);
    page.vault.identity.emails[0]!.value = "changed@example.net";
    page.click(".pf-pill-secondary");
    await until(() => review() !== "");
    expect(review()).toContain("changed@example.net");
    expect(page.root.querySelectorAll(".pf-pill")).toHaveLength(0);
    page.click(".pf-close");
  });

  it("15: Fill also uses what the app holds now", async () => {
    page = await openPage(`<form>${FORM}</form>`, withEverything());
    await until(() => pill().includes("Fill"));
    await wait(400);
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 3_600_000);
    page.vault.identity.emails[0]!.value = "changed@example.net";
    page.click(".pf-pill-primary");
    await until(() => valueOf("mail") !== "");
    expect(valueOf("mail")).toBe("changed@example.net");
  });

  it("15: Fill leaves a box the page added after the pill counted, and one that now asks for something else", async () => {
    page = await openPage(`<form>${input("first", "First name")}${input("mail", "Email")}${input("last", "Last name")}<div id="more"></div></form>`, withEverything());
    await until(() => pill().includes("Fill 3"));
    await wait(400);
    document.querySelector("label[for=last]")!.textContent = "Phone";
    at("more").innerHTML = input("tel", "Phone", 'type="tel"');
    page.click(".pf-pill-primary");
    await until(() => pill().includes("Filled"));
    expect(["first", "mail", "last", "tel"].map(valueOf)).toEqual(["Alex", "alex.rivera@example.com", "", ""]);
  });

  it.each([["Fill", ".pf-pill-primary"], ["Review", ".pf-commit-btn"]])("17: %s leaves a box the page hid after offering it", async (_name, button) => {
    page = await openPage(`<form>${FORM}</form>`, withEverything());
    await until(() => pill().includes("Fill 6"));
    if (button === ".pf-commit-btn") await page.openReview();
    at("tel").style.opacity = "0";
    at("mail").style.position = "fixed";
    at("mail").getBoundingClientRect = () => new DOMRect(0, -400, 200, 32);
    await until(() => at("first").value, () => page!.click(button));
    await wait(100);
    expect(filledForm()).toEqual(["Alex", "", "", "Yes", "No", "systems.pdf"]);
  });

  it("15: Fill fills a box the page has drawn again", async () => {
    page = await openPage(`<form>${input("first", "First name")}<div id="more">${input("mail", "Email")}</div></form>`, withEverything());
    await until(() => pill().includes("Fill 2"));
    await wait(400);
    at("more").innerHTML = input("mail", "Email");
    page.click(".pf-pill-primary");
    await until(() => pill().includes("Filled"));
    expect(["first", "mail"].map(valueOf)).toEqual(["Alex", "alex.rivera@example.com"]);
  });

  it("50: shows the pill again on role B after Escape on role A", async () => {
    page = await openPage(role("Role A"), withEverything());
    await until(() => pill().includes("Fill"));
    press("first", "Escape");
    await wait(500);
    expect(pill()).toBe("");
    document.body.innerHTML = role("Role B");
    go("/jobs/b/apply");
    await until(() => pill().includes("Fill"));
  });
});

describe("09: a question that changes country while Review is open", () => {
  const QUESTIONS = `${input("first", "First name")}${list("auth", "Are you legally authorized to work in the United States?", "Yes", "No")}${input("permit", "Which permit lets you work in the United States?")}`;
  function twoCountries(): VaultDocument {
    const vault = withEverything();
    vault.workAuth = {
      US: { authorized: true, requiresSponsorshipNow: false, requiresSponsorshipFuture: false },
      CA: { authorized: false, requiresSponsorshipNow: true, requiresSponsorshipFuture: true },
    };
    return vault;
  }
  const chooseCanada = (): void => {
    for (const label of document.querySelectorAll("label")) label.textContent = label.textContent.replace("the United States", "Canada");
  };

  it("asks again instead of using the first country's answers", async () => {
    page = await openPage(`<form>${QUESTIONS}</form>`, twoCountries());
    await page.openReview();
    page.answer("Which permit lets you work in the United States?", "Citizen");
    await wait(400);
    chooseCanada();
    commit();
    await until(() => valueOf("first") === "Alex");
    await wait(60);
    expect([at<HTMLSelectElement>("auth").value, valueOf("permit")]).toEqual(["", ""]);
    page.click(".pf-close");
    await until(() => at<HTMLSelectElement>("auth").value !== "", () => page!.click(".pf-pill-primary"));
    expect(at<HTMLSelectElement>("auth").value).toBe("No");
  }, 12_000);

  it("still fills a field whose label only gained an error message", async () => {
    page = await openPage(`<form>${QUESTIONS}</form>`, twoCountries());
    await page.openReview();
    page.answer("Which permit lets you work in the United States?", "Citizen");
    await wait(400);
    for (const label of document.querySelectorAll("label")) label.textContent += " This field is required";
    commit();
    await until(() => valueOf("first") === "Alex");
    await wait(60);
    expect([at<HTMLSelectElement>("auth").value, valueOf("permit")]).toEqual(["Yes", "Citizen"]);
  });

  it("asks again when the same words mean another country now", async () => {
    const question = "Are you legally authorized to work in this country?";
    page = await openPage(`<h1 id="job">Engineer, New York, United States</h1><form>${input("first", "First name")}${list("auth", question, "Yes", "No")}</form>`, twoCountries());
    await page.openReview();
    await wait(400);
    at("job").textContent = "Engineer, Toronto, Canada";
    commit();
    await until(() => valueOf("first") === "Alex");
    await wait(60);
    expect(at<HTMLSelectElement>("auth").value).not.toBe("Yes");
  });
});

describe("23: one email for both boxes", () => {
  it("shows in Review the address the confirmation will get", async () => {
    const vault = withEverything();
    vault.identity.emails[1]!.role = "school";
    page = await openPage(`<form>${input("mail", "School email")}${input("again", "Confirm email")}</form>`, vault);
    await page.openReview();
    expect([...page.root.querySelectorAll(".pf-ledger-row .pf-row-value")].map(shownText)).toEqual(["arivera@example.org", "arivera@example.org"]);
  });

  it.each([["the email", 0], ["the confirmation", 1]])("keeps them the same when %s is changed in Review", async (_, row) => {
    page = await openPage(`<form>${input("mail", "Email")}${input("again", "Email again")}${input("school", "School email")}</form>`, withEverything());
    await page.openReview();
    page.root.querySelectorAll<HTMLElement>(".pf-swap-btn")[row as number]!.click();
    commit();
    await until(() => valueOf("mail") !== "");
    expect([valueOf("mail"), valueOf("again")]).toEqual(["arivera@example.org", "arivera@example.org"]);
  });
});

describe("51: a page that never stops moving", () => {
  const QUESTION = `<div id="tab"></div><div id="step">${input("color", "Favorite color?")}</div><div id="spinner"></div>`;
  const NO_BOX = new DOMRect(0, 0, 0, 0);
  const finish = (id: string): void => void at(id).dispatchEvent(new Event("transitionend", { bubbles: true }));

  it("does not ask the app again and again because of a spinner", async () => {
    page = await openPage(QUESTION);
    await wait(500);
    const now = Date.now.bind(Date);
    let later = 0;
    vi.spyOn(Date, "now").mockImplementation(() => now() + later);
    const before = page.requests.length;
    for (let i = 0; i < 4; i += 1) {
      later += 6000;
      finish("spinner");
      at("spinner").style.width = `${String(i)}px`;
      await wait(400);
    }
    expect(page.requests.length).toBe(before);
  });

  it("still shows the pill for a new step", async () => {
    page = await openPage(QUESTION, withEverything());
    await wait(500);
    const moving = setInterval(() => (at("step").style.width = `${String(Math.random())}px`), 40);
    at("step").innerHTML = FORM;
    await wait(2000);
    clearInterval(moving);
    expect(pill()).toContain("Fill 6");
  });

  it.each([
    ["a step that fades in", () => finish("step")],
    ["a step that a class elsewhere shows", () => (at("tab").className = "on")],
  ])("still shows the pill for %s", async (_name, reveal) => {
    page = await openPage(`<div id="tab"></div><div id="step">${FORM}</div>`, withEverything());
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(NO_BOX);
    await wait(500);
    expect(pill()).toBe("");
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 60, 200, 32));
    reveal();
    await until(() => pill().includes("Fill 6"));
  });

  it("is let go of completely", async () => {
    const listening = new Map<string, number>();
    for (const target of [document, window] as EventTarget[]) {
      const count = (by: number) => (type: string): void => void listening.set(type, (listening.get(type) ?? 0) + by);
      const { addEventListener, removeEventListener } = target;
      vi.spyOn(target, "addEventListener").mockImplementation((type, ...rest) => (count(1)(type), addEventListener.call(target, type, ...rest)));
      vi.spyOn(target, "removeEventListener").mockImplementation((type, ...rest) => (count(-1)(type), removeEventListener.call(target, type, ...rest)));
    }
    page = await openPage(`<form>${FORM}</form>`, withEverything());
    await fill();
    expect(listening.size).toBeGreaterThan(5);
    page.close();
    page = undefined;
    expect([...listening].filter(([, left]) => left !== 0)).toEqual([]);
  });
});

describe("34: events made up by the page", () => {
  const real = (ev: Event): boolean => ev.isTrusted;

  it("write nothing into the form", async () => {
    page = await openPage(`<form>${FORM}</form>`, withEverything(), undefined, real);
    await until(() => pill().includes("Fill"));
    at("mail").focus();
    for (const key of ["ArrowDown", "Enter", "Tab"]) press("mail", key);
    for (const type of ["pointerdown", "mousedown", "focusin", "input", "click"]) at("mail").dispatchEvent(new MouseEvent(type, { bubbles: true, composed: true }));
    await wait(450);
    for (const selector of [".pf-pill-primary", ".pf-picker-item", ".pf-pill-secondary"]) page.click(selector);
    await wait(200);
    expect(filledForm()).toEqual(["", "", "", "", "", ""]);
    expect(page.mutations).toEqual([]);
  });

  // In Chrome, window.find() reaches the text of a closed shadow root.
  it("find no saved value in the text of the suggestions or of Review", async () => {
    page = await openPage(`<form>${FORM}<input type="file" id="cover" name="resume2"></form>`, withEverything());
    at("mail").focus();
    await until(() => page!.root.querySelector(".pf-picker"));
    const values = ["Alex", "alex.rivera@", "systems.pdf", "Systems"];
    const readable = (): string[] => values.filter((v) => page!.root.textContent!.includes(v));
    expect(shownText(page.root.querySelector(".pf-picker"))).toContain("alex.rivera@");
    expect(readable()).toEqual([]);
    await page.openReview();
    expect(values.filter((v) => review().includes(v))).toEqual(values);
    expect(readable()).toEqual([]);
  });

  it("cannot restyle what Prefill draws", async () => {
    page = await openPage(`<form>${FORM}</form>`, withEverything());
    const css = page.root.querySelector("style")!.textContent!;
    expect(css).toContain("system-ui");
    expect(css).not.toContain("var(");
    expect(css).not.toContain("undefined");
  });

  const picker = (): Element | null => page!.root.querySelector(".pf-picker");
  it("open no suggestions", async () => {
    page = await openPage(`<form>${FORM}</form>`, withEverything(), undefined, real);
    await until(() => pill().includes("Fill"));
    at("mail").click();
    await wait(60);
    expect(picker()).toBeNull();
  });

  it("open no suggestions on a phone before the person has touched the page", async () => {
    vi.spyOn(window, "matchMedia").mockImplementation((query: string) =>
      ({ matches: query.includes("coarse"), media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
    const userActivation = { isActive: false, hasBeenActive: false };
    vi.stubGlobal("navigator", Object.create(navigator, { userActivation: { value: userActivation } }));
    page = await openPage(`<form>${FORM}</form>`, withEverything(), undefined, real);
    await until(() => pill().includes("Fill"));
    at("mail").focus();
    await wait(60);
    expect(picker()).toBeNull();
    userActivation.hasBeenActive = true;
    at("first").focus();
    await until(picker);
  });

  it("save no application", async () => {
    page = await openPage(`<form>${FORM}</form><button type="button" id="send">Submit application</button>`, withEverything(), undefined, real);
    at("first").value = "Alex";
    at("first").focus();
    await wait(60);
    at("send").click();
    document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true }));
    window.dispatchEvent(new Event("pagehide"));
    await wait(60);
    expect(page.mutations).toEqual([]);
  });
});

describe("42: a page left open while the extension was reloaded", () => {
  it("takes the old copy off the page, for good", async () => {
    const runtime: { id?: string; onMessage: object } = { id: "prefill", onMessage: { addListener: vi.fn(), removeListener: vi.fn() } };
    vi.stubGlobal("chrome", { runtime });
    page = await openPage(`<form>${FORM}</form>`, withEverything());
    await until(() => pill().includes("Fill"));
    const drawn = (): Element | null => document.querySelector("[data-prefill-clean]");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(drawn()).not.toBeNull();

    delete runtime.id;
    document.dispatchEvent(new Event("visibilitychange"));
    expect(drawn()).toBeNull();
    at("mail").focus();
    at("mail").append(document.createElement("i"));
    await wait(500);
    expect(drawn()).toBeNull();
  });

  it("leaves by itself while its pill is showing", async () => {
    const runtime: { id?: string; onMessage: object } = { id: "prefill", onMessage: { addListener: vi.fn(), removeListener: vi.fn() } };
    const openOrClosedShadowRoot = (el: Element): ShadowRoot | null => {
      if (runtime.id === undefined) throw new Error("Extension context invalidated.");
      return el.shadowRoot;
    };
    vi.stubGlobal("chrome", { runtime, dom: { openOrClosedShadowRoot } });
    page = await openPage(`<form>${FORM}</form>`, withEverything());
    await until(() => pill().includes("Fill"));
    delete runtime.id;
    await wait(400);
    expect(document.querySelector("[data-prefill-clean]")).toBeNull();
  });

  it("stays when the browser never gave an id", async () => {
    vi.stubGlobal("chrome", { runtime: { onMessage: { addListener: vi.fn(), removeListener: vi.fn() } } });
    page = await openPage(`<form>${FORM}</form>`, withEverything());
    document.dispatchEvent(new Event("visibilitychange"));
    await until(() => pill().includes("Fill"));
  });
});

describe("17: Safari switches the extension off while a page is open", () => {
  it("can fill again after a tap while the extension was switched off", async () => {
    page = await openPage(`<form>${FORM}</form>`, withEverything());
    await until(() => pill().includes("Fill"));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    vi.setSystemTime(Date.now() + 10_000);
    page.silent = true;
    page.click(".pf-pill-primary");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(valueOf("mail")).toBe("");
    vi.useRealTimers();
    page.silent = false;
    await fill();
    expect(valueOf("mail")).toBe("alex.rivera@example.com");
  });
});

// Seen in Safari on the iPhone: after a site was allowed again, one page ran the script six times.
describe("17 and 42: Safari runs the script again on an open page", () => {
  const run = async (): Promise<void> => {
    vi.resetModules();
    await import("../src/content");
  };
  const start = async (answer: () => Promise<unknown>): Promise<void> => {
    vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
    vi.stubGlobal("__PREFILL_NO_AUTOBOOT__", undefined);
    Reflect.deleteProperty(globalThis, "__PREFILL_COPY__");
    vi.stubGlobal("chrome", { runtime: { id: "prefill", sendMessage: answer, onMessage: { addListener: vi.fn(), removeListener: vi.fn() } } });
    await run();
  };
  const drawn = (): number => document.querySelectorAll("[data-prefill-clean]").length;
  afterEach(() => {
    (globalThis as { __PREFILL_COPY__?: { leave: () => void } }).__PREFILL_COPY__?.leave();
    vi.useRealTimers();
  });

  it("keeps to one copy, without asking the extension each time a page loads", async () => {
    const answer = vi.fn(async () => ({}));
    await start(answer);
    const asked = answer.mock.calls.length;
    for (let i = 0; i < 5; i += 1) await run();
    expect(drawn()).toBe(1);
    expect(answer).toHaveBeenCalledTimes(asked);
  });

  it("starts on a page with an element of the name it keeps the copy under", async () => {
    // A browser finds such an element behind the window's own properties.
    Object.defineProperty(Object.prototype, "__PREFILL_COPY__", { configurable: true, writable: true, value: document.body });
    await start(async () => ({}));
    expect(drawn()).toBe(1);
    Reflect.deleteProperty(Object.prototype, "__PREFILL_COPY__");
  });

  it("keeps the first copy when the extension is switched back on", async () => {
    await start(async () => ({}));
    await vi.advanceTimersByTimeAsync(60_000);
    await run();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(drawn()).toBe(1);
  });

  it("takes the copy off the page after an update, when Safari answers it no more", async () => {
    await start(() => new Promise(() => undefined));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(drawn()).toBe(1);
    await run();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(drawn()).toBe(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(drawn()).toBe(0);
  });
});

describe("14: the Mac app goes away during Review", () => {
  it("says what was not done", async () => {
    page = await openPage(`<form>${FORM}${input("color", "Favorite color?")}</form>`, withEverything());
    await page.openReview();
    page.answer("Favorite color?", "green");
    page.offline = true;
    commit();
    await until(() => pill().includes("Filled 6 · Resume not attached · Answers not saved"));
    page.offline = false;
    page.click(".pf-close");
    page.click(".pf-pill-close");
    at("cv").focus();
    await until(() => page!.root.querySelector(".pf-picker"));
    press("cv", "ArrowDown");
    press("cv", "Enter");
    await until(() => at("cv").files!.length === 1);
    expect(pill()).not.toContain("not attached");
  });

  it("says that a picked resume was not attached", async () => {
    page = await openPage(`<form>${FORM}</form>`, withEverything());
    at("cv").focus();
    await until(() => page!.root.querySelector(".pf-picker"));
    page.offline = true;
    press("cv", "ArrowDown");
    press("cv", "Enter");
    await until(() => pill().includes("Resume not attached"));
    expect(pill()).not.toContain("Filled");
  });
});

describe("31: a resume added in Review", () => {
  const add = async (bytes: number): Promise<void> => {
    page = await openPage(`<form>${FORM}</form>`, withEverything());
    await page.openReview();
    const box = page.root.querySelector<HTMLInputElement>(".pf-add-resume input")!;
    const file = new File([new Uint8Array(bytes)], "big.pdf", { type: "application/pdf" });
    vi.spyOn(box, "files", "get").mockReturnValue([file] as unknown as FileList);
    page.offline = true;
    box.dispatchEvent(new Event("change"));
  };

  it("says when it is too big", async () => {
    await add(5 * 1024 * 1024 + 1);
    await until(() => pill().includes("Resume must be a PDF under 5 MB"));
  });

  it("says when it could not be saved", async () => {
    await add(100);
    await until(() => pill().includes("Resume not added"));
  });
});

describe("35: a resume that may have left the page", () => {
  const NOTE = "The site may already have your resume";

  it("says so after Undo, and only then", async () => {
    page = await openPage(`<form>${FORM}</form>`, withEverything());
    await fill();
    expect(pill()).toContain("Filled 6");
    expect(pill()).not.toContain(NOTE);
    await until(() => pill().includes(NOTE), () => page!.click(".pf-pill-secondary"));
    expect(filledForm()).toEqual(["", "", "", "", "", ""]);
    expect(pill()).toContain("Fill 6");
  });

  it("says so when only the resume is undone", async () => {
    page = await openPage(`<form>${FORM}</form>`, withEverything());
    await fill();
    at("cv").focus();
    await until(() => page!.root.querySelector(".pf-field-undo"));
    await until(() => pill().includes(NOTE), () => page!.click(".pf-field-undo"));
    expect(at("cv").files).toHaveLength(0);
  });

  it("is uploaded once, and not again on Undo", async () => {
    page = await openPage(`<form>${FORM}</form>`, withEverything());
    const uploads: string[] = [];
    at("cv").addEventListener("change", () => at("cv").files![0] && uploads.push(at("cv").files![0]!.name));
    await fill();
    await undo();
    expect(uploads).toEqual(["systems.pdf"]);
    expect(at("cv").files).toHaveLength(0);
  });

  it("says nothing about a resume when none was attached", async () => {
    page = await openPage(`<form>${input("first", "First name")}${input("mail", "Email")}</form>`, withEverything());
    await fill();
    await until(() => pill().includes("Fill 2"), () => page!.click(".pf-pill-secondary"));
    expect(pill()).not.toContain("resume");
  });
});

describe("31 and 35: a site that takes the resume and empties its box", () => {
  // Empties the box as soon as it has the file, or only once the upload is over.
  async function fillAndUpload(isAtOnce: boolean): Promise<string[]> {
    page = await openPage(`<form>${FORM}</form>`, withEverything());
    const uploads: string[] = [];
    at("cv").addEventListener("change", () => {
      const file = at("cv").files![0];
      if (!file) return;
      uploads.push(file.name);
      const empty = (): void => void (at("cv").value = "");
      if (isAtOnce) empty();
      else setTimeout(empty, 20);
    });
    await fill();
    await until(() => at("cv").files!.length === 0);
    return uploads;
  }

  it("asks to check the upload when the box is empty again at once", async () => {
    await fillAndUpload(true);
    expect(pill()).toContain("Filled 6 · Check that your resume uploaded");
  });

  it.each([true, false])("does not upload it a second time (emptied at once: %s)", async (isAtOnce) => {
    const uploads = await fillAndUpload(isAtOnce);
    for (const id of ["first", "mail"]) at(id).value = "";
    // The receipt has gone by now.
    const now = Date.now.bind(Date);
    vi.spyOn(Date, "now").mockImplementation(() => now() + 20_000);
    await until(() => /Fill \d/u.test(pill()), () => (at("first").blur(), at("first").focus()));
    expect(pill()).toContain("Fill 2");
    await until(() => valueOf("first") === "Alex", () => page!.click(".pf-pill-primary"));
    await wait(100);
    expect(uploads).toEqual(["systems.pdf"]);
  });

  it.each([true, false])("says after Undo that the site may have it (emptied at once: %s)", async (isAtOnce) => {
    await fillAndUpload(isAtOnce);
    await until(() => pill().includes("The site may already have your resume"), () => page!.click(".pf-pill-secondary"));
    expect(pill()).not.toContain("Couldn't clear");
  });

  it.each([true, false])("still gives the next job a resume in the same box (emptied at once: %s)", async (isAtOnce) => {
    const uploads = await fillAndUpload(isAtOnce);
    document.querySelector("form")!.reset();
    go("/jobs/b/apply");
    at("first").className = "b";
    await until(() => pill().startsWith("Fill 6"));
    await fill();
    expect(uploads).toEqual(["systems.pdf", "systems.pdf"]);
  });
});

describe("what is saved when a form is sent", () => {
  const GREENHOUSE = "https://boards.greenhouse.io/acme/jobs/1";
  const send = (): void => document.querySelector<HTMLButtonElement>("form button:last-of-type")!.click();
  const saved = (): Array<Extract<TestPage["mutations"][number], { kind: "recordSubmission" }>["application"]> =>
    page!.mutations.flatMap((m) => (m.kind === "recordSubmission" ? [m.application] : []));
  const answersOf = (i: number): Record<string, string> => Object.fromEntries(saved()[i]!.answers.map((a) => [a.question, a.answer]));
  const visa = input("type", "Which visa do you hold?");
  const FORM_21 = `${input("first", "First name")}${list("sponsor", "Will you need visa sponsorship?", "Yes", "No")}<div id="more"></div><button>Submit application</button>`;

  async function toggled(show: () => void, hide: () => void): Promise<void> {
    page = await openPage(`<form>${FORM_21}</form>`, makeVault(), GREENHOUSE);
    for (let i = 0; i < 2; i += 1) {
      at<HTMLSelectElement>("sponsor").value = "Yes";
      show();
      at("type").blur();
      at("type").focus();
      at("type").value = "H-1B";
      await wait(60);
      at<HTMLSelectElement>("sponsor").value = "No";
      hide();
    }
    at("first").value = "Alex";
    send();
    await wait(30);
  }

  it("21: leaves out a follow-up that was taken away again", async () => {
    await toggled(() => (at("more").innerHTML = visa), () => (at("more").innerHTML = ""));
    expect(answersOf(0)).toEqual({ "First name": "Alex", "Will you need visa sponsorship?": "No" });
  });

  it("21: leaves out a follow-up that was only hidden", async () => {
    await toggled(
      () => (at("more").innerHTML ||= visa, (at("more").style.display = "block")),
      () => (at("more").style.display = "none"),
    );
    expect(answersOf(0)).toEqual({ "First name": "Alex", "Will you need visa sponsorship?": "No" });
  });

  it("21: keeps the answers of a step that is over", async () => {
    page = await openPage(`<form><div id="one">${input("first", "First name")}${input("why", "Why do you want this job?")}</div><button>Submit application</button></form>`, makeVault(), GREENHOUSE);
    at("why").focus();
    at("first").value = "Alex";
    at("why").value = "Because";
    await wait(60);
    at("one").style.display = "none";
    send();
    await wait(30);
    expect(answersOf(0)).toEqual({ "First name": "Alex", "Why do you want this job?": "Because" });
  });

  it("21: keeps the resume when the site puts its name in place of the upload box", async () => {
    page = await openPage(`<form>${input("first", "First name")}<div id="upload">${input("cv", "Resume", 'type="file"')}</div><button>Submit application</button></form>`, withEverything(), GREENHOUSE);
    await fill();
    at("upload").textContent = "systems.pdf";
    send();
    await wait(30);
    expect(saved()[0]!.resumeFileName).toBe("systems.pdf");
  });
});

describe("one application, however often it is sent", () => {
  const GREENHOUSE = "https://boards.greenhouse.io/acme/jobs/1";
  const saved = (): Array<Extract<TestPage["mutations"][number], { kind: "recordSubmission" }>["application"]> =>
    page!.mutations.flatMap((m) => (m.kind === "recordSubmission" ? [m.application] : []));

  it("26: keeps one record when a refused form is corrected and sent again", async () => {
    page = await openPage(`<form>${input("first", "First name")}${input("mail", "Email", "required")}<button>Submit application</button></form>`, makeVault(), GREENHOUSE);
    const send = (): void => document.querySelector("button")!.click();
    at("first").focus();
    at("first").value = "Alex";
    await wait(60);
    send();
    await wait(30);
    expect(saved()).toEqual([]);
    for (const mail of ["typo@example", "alex.rivera@example.com"]) {
      at("mail").value = mail;
      send();
      await wait(30);
    }
    expect(new Set(saved().map((a) => a.id)).size).toBe(1);
    expect(saved().at(-1)!.emailUsed).toBe("alex.rivera@example.com");
  });

  it("43: saves a form in steps once, at the end, with every answer", async () => {
    const steps = [
      [input("first", "First name"), "Continue"],
      [list("auth", "Are you legally authorized to work in the United States?", "Yes", "No"), "Next"],
      [input("why", "Why do you want this job?"), "Save and continue"],
      [input("start", "When can you start?"), "Submit application"],
    ] as const;
    page = await openPage(`<div id="step"></div>`, makeVault(), GREENHOUSE);
    for (const [field, button] of steps) {
      expect(saved()).toEqual([]);
      at("step").innerHTML = `${field}<button type="button">${button}</button>`;
      const box = document.querySelector<HTMLInputElement | HTMLSelectElement>("#step input, #step select")!;
      box.focus();
      box.value = box.localName === "select" ? "Yes" : `answer to ${box.id}`;
      await wait(60);
      document.querySelector<HTMLButtonElement>("#step button")!.click();
      await wait(30);
    }
    expect(saved()).toHaveLength(1);
    expect(Object.fromEntries(saved()[0]!.answers.map((a) => [a.question, a.answer]))).toEqual({
      "First name": "answer to first",
      "Are you legally authorized to work in the United States?": "Yes",
      "Why do you want this job?": "answer to why",
      "When can you start?": "answer to start",
    });
  });
});

describe("49: a step that only CSS shows", () => {
  it("gets its pill after the click that shows it", async () => {
    page = await openPage(`<a href="#step">Next</a><div id="step">${FORM}</div>`, withEverything());
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 0, 0));
    await wait(500);
    expect(pill()).toBe("");
    document.querySelector("a")!.click();
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 60, 200, 32));
    await until(() => pill().includes("Fill 6"));
  });
});

describe("29: Review above the iPhone keyboard", () => {
  afterEach(() => void Reflect.deleteProperty(window, "visualViewport"));

  it("scrolls as a whole when the keyboard leaves little room, and shows the box being typed in", async () => {
    const screen = { offsetLeft: 0, offsetTop: 0, pageLeft: 0, pageTop: 0, width: 800, height: 340 };
    const viewport = Object.assign(new EventTarget(), screen);
    Object.defineProperty(window, "visualViewport", { configurable: true, value: viewport });
    page = await openPage(`<form>${FORM}${input("why", "Why us?")}</form>`, withEverything());
    await page.openReview();
    const drawer = page.root.querySelector<HTMLElement>(".pf-drawer")!;
    const box = page.root.querySelector<HTMLInputElement>(".pf-row .pf-input")!;
    vi.spyOn(page.root, "activeElement", "get").mockReturnValue(box);
    const shown = vi.spyOn(box, "scrollIntoView").mockImplementation(() => undefined);
    const see = (over: Partial<typeof screen>, type = "resize"): void => {
      Object.assign(viewport, over);
      viewport.dispatchEvent(new Event(type));
    };
    expect(drawer.hasAttribute("data-tight")).toBe(false);
    see({ height: 150 });
    expect(drawer.hasAttribute("data-tight")).toBe(true);
    expect(shown).toHaveBeenCalledTimes(1);
    see({ offsetTop: 40 }, "scroll");
    expect(shown).toHaveBeenCalledTimes(1);
    see({ height: 340, offsetTop: 0 });
    expect(drawer.hasAttribute("data-tight")).toBe(false);
  });
});
