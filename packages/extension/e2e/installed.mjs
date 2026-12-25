// The built extension installed in a throwaway headless Chromium: its real manifest, background worker, popup and
// native messaging, with stand-ins for the Mac helper (helper.mjs) and the Mac app. Every page is served from here,
// so nothing reaches the network. Set ONLY to a regular expression to run some of the cases.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import * as esbuild from "esbuild";
import { chromium } from "playwright-core";
import { findChromiumExecutable } from "./chromium.mjs";

const extension = join(process.cwd(), "dist/chromium");
const { key } = JSON.parse(readFileSync(join(extension, "manifest.json"), "utf8"));
const extensionId = createHash("sha256").update(Buffer.from(key, "base64")).digest("hex").slice(0, 32)
  .replace(/./gu, (digit) => String.fromCharCode(97 + Number.parseInt(digit, 16)));
const scratch = mkdtempSync(join(tmpdir(), "pf-"));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(get, what, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const found = await get();
    if (found) return found;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(40);
  }
}

await esbuild.build({
  stdin: { contents: 'export { vaultFromLegacyPerson } from "@prefill/engine";', resolveDir: process.cwd() },
  bundle: true,
  format: "esm",
  outfile: join(scratch, "engine.mjs"),
});
const { vaultFromLegacyPerson } = await import(pathToFileURL(join(scratch, "engine.mjs")));

const pdf = (bytes, mark) => Buffer.from(`%PDF-1.7\n${mark}\n`.padEnd(bytes, mark)).toString("base64");

function makeVault(over = {}) {
  const vault = vaultFromLegacyPerson({
    name: { given: "Alex", family: "Rivera" },
    emails: ["alex.rivera@example.com", "arivera@example.edu"],
    phones: ["+1 (510) 555-0134"],
    addresses: [],
    links: [],
    custom: [],
    ...over,
  });
  for (const [id, label] of [["r1", "Systems"], ["r2", "Research"]]) {
    vault.resumes.push({
      id, label, fileName: `Alex_Rivera_${label}.pdf`, mimeType: "application/pdf", sizeBytes: 9, sha256: id, isDefault: id === "r1",
    });
  }
  return vault;
}

// Stand-in for Prefill.app: answers the helper over a Unix socket and saves what BridgeDispatcher.swift saves.
class App {
  constructor(dir) {
    this.socketPath = join(dir, "app.sock");
    this.buildPath = join(dir, "build");
    this.build = 0;
    this.install();
    this.reset();
  }

  // As install-mac.sh does: helpers that are already running belong to the old app.
  install() {
    this.build += 1;
    writeFileSync(this.buildPath, String(this.build));
  }

  reset() {
    this.vault = makeVault();
    this.pdfs = { r1: pdf(400, "one"), r2: pdf(400, "two") };
    this.requests = [];
    this.applications = [];
    this.intelligence = false;
    this.delay = () => 0;
  }

  start() {
    if (this.server?.listening) return undefined;
    this.server = net.createServer((socket) => {
      let waiting = Buffer.alloc(0);
      socket.on("error", () => undefined);
      socket.on("data", async (chunk) => {
        waiting = Buffer.concat([waiting, chunk]);
        if (waiting.length < 4 || waiting.length < 4 + waiting.readUInt32LE(0)) return;
        const request = JSON.parse(waiting.subarray(4));
        if (request.build !== String(this.build)) return socket.destroy();
        this.requests.push(request);
        await sleep(this.delay(request));
        const reply = Buffer.from(JSON.stringify(this.answer(request)));
        const size = Buffer.alloc(4);
        size.writeUInt32LE(reply.length);
        socket.end(Buffer.concat([size, reply]));
      });
    });
    return new Promise((resolve) => this.server.listen(this.socketPath, resolve));
  }

  stop() {
    return new Promise((resolve) => this.server.close(resolve));
  }

  answer(request) {
    const { vault } = this;
    if (request.type === "getSnapshot") {
      return { type: "snapshot", vault, intelligenceAvailable: this.intelligence, applicationCount: this.applications.length };
    }
    if (request.type === "getResumeData") {
      const { id, fileName, mimeType } = vault.resumes.find((r) => r.id === request.resumeId);
      const file = Buffer.from(this.pdfs[id], "base64");
      const part = file.subarray(request.offset, request.offset + request.length);
      return { type: "resumeData", resumeId: id, fileName, mimeType, base64: part.toString("base64"), total: file.length };
    }
    if (request.type === "resolveQuestions") return { type: "resolvedQuestions", bindings: {} };
    const now = new Date().toISOString();
    const { kind, ...m } = request.mutation;
    if (kind === "pinSiteItem") {
      vault.memory.sitePins = vault.memory.sitePins.filter((p) => p.host !== m.host || p.slotCategory !== m.slotCategory);
      vault.memory.sitePins.push({ ...m, updatedAt: now });
    }
    if (kind === "upsertFact") vault.facts.push({ id: `f${vault.facts.length}`, matchWords: [], updatedAt: now, ...m });
    if (kind === "recordSubmission") {
      const old = this.applications.find((a) => a.id === m.application.id);
      const asked = new Set(m.application.answers.map((a) => a.question));
      if (old) old.answers = [...old.answers.filter((a) => !asked.has(a.question)), ...m.application.answers];
      else this.applications.push(m.application);
    }
    if (kind === "queueInboxItem" && !vault.inbox.some((i) => i.value === m.value && i.label === m.label)) {
      vault.inbox.push({ id: `i${vault.inbox.length}`, kind: m.itemKind, createdAt: now, ...m });
    }
    return { type: "mutationOk", vault };
  }
}

// Prefill draws in a closed shadow root, which only the debugger can look into.
class Tab {
  constructor(page, cdp, frame) {
    Object.assign(this, { page, cdp, frame });
    this.errors = [];
    page.on("pageerror", (error) => this.errors.push(error.message));
    page.on("console", (message) => message.type() === "error" && this.errors.push(message.text()));
  }

  // A panel can be drawn again between finding a node and reading it.
  find = (selector, text) => this.read(selector, text).catch((error) => {
    if (!/node with given id|find context/iu.test(error.message)) throw error;
    return this.find(selector, text);
  });

  async read(selector, text) {
    const { root } = await this.cdp.send("DOM.getDocument", { depth: -1, pierce: true });
    const wanted = selector.replace(/^\./u, "");
    const found = [];
    const walk = (node) => {
      const attributes = node.attributes ?? [];
      for (let i = 0; i < attributes.length; i += 2) {
        if (attributes[i] === "class" && attributes[i + 1].split(" ").includes(wanted)) found.push(node.nodeId);
      }
      for (const child of [...(node.children ?? []), ...(node.shadowRoots ?? [])]) walk(child);
    };
    walk(root);
    const out = [];
    for (const nodeId of found) {
      const { object } = await this.cdp.send("DOM.resolveNode", { nodeId });
      const { result } = await this.cdp.send("Runtime.callFunctionOn", {
        objectId: object.objectId,
        returnByValue: true,
        functionDeclaration: `function () {
          const { left, top, width, height } = this.getBoundingClientRect();
          const saved = [this, ...this.querySelectorAll("[data-text]")].map((el) => el.dataset.text);
          const text = [this.value ?? this.textContent, this.getAttribute("aria-label"), ...saved].filter(Boolean).join(" ");
          return { text, x: left + width / 2, y: top + height / 2, left, top, width, height };
        }`,
      });
      out.push(result.value);
    }
    return text === undefined ? out : out.filter((n) => n.text.includes(text));
  }

  async click(selector, text) {
    const node = await until(async () => (await this.find(selector, text))[0], `${selector} ${text ?? ""}`);
    const frame = this.frame ? await (await this.frame.frameElement()).boundingBox() : { x: 0, y: 0 };
    await this.page.mouse.click(frame.x + node.x, frame.y + node.y);
  }

  // Prefill's buttons take no click in the first third of a second after they appear.
  async press(selector) {
    await until(async () => (await this.find(selector)).length > 0, selector);
    await sleep(450);
    await this.click(selector);
  }

  fill = async () => {
    await this.press(".pf-pill-primary");
    await until(async () => (await this.find(".pf-pill", "Undo")).length > 0, "the Undo pill");
  };

  review = async () => {
    await this.press(".pf-pill-secondary");
    await until(async () => (await this.find(".pf-drawer")).length > 0, "the Review panel");
  };

  pill = async () => (await this.find(".pf-pill"))[0]?.text ?? "";

  says = (text, ms) => until(async () => (await this.pill()).includes(text), `the pill to say "${text}"`, ms);

  undo = () => this.press(".pf-pill-secondary");

  commit = async () => {
    await this.press(".pf-commit-btn");
    await this.says("Filled");
  };

  async type(label, text) {
    await this.click(".pf-input", label);
    await this.page.keyboard.type(text);
  }

  values(...ids) {
    return (this.frame ?? this.page).evaluate((all) => all.map((id) => {
      const el = document.getElementById(id);
      return el.type === "file" ? [...el.files].map((f) => f.name).join() : el.type === "checkbox" || el.type === "radio" ? el.checked : el.value;
    }), ids);
  }
}

const cases = [];
const test = (name, run) => cases.push({ name, run });

const dir = mkdtempSync(join(scratch, "p-"));
const app = new App(dir);
await app.start();
const helper = join(dir, "helper");
const starts = join(dir, "starts");
const HELPER_TIMEOUT_MS = 1500;
const QUESTIONS_TIMEOUT_MS = 4000;
writeFileSync(helper, `#!/bin/sh
echo >> "${starts}"
exec "${process.execPath}" "${join(process.cwd(), "e2e/helper.mjs")}" "${app.socketPath}" ${HELPER_TIMEOUT_MS} ${QUESTIONS_TIMEOUT_MS} "$(cat "${app.buildPath}")"
`);
const helpersStarted = () => (existsSync(starts) ? readFileSync(starts, "utf8").length : 0);
chmodSync(helper, 0o755);
const hostName = "com.tarunyadgirkar.prefill";
const pages = new Map();

async function startBrowser(profile) {
  mkdirSync(join(profile, "NativeMessagingHosts"), { recursive: true });
  writeFileSync(join(profile, "NativeMessagingHosts", `${hostName}.json`), JSON.stringify({
    name: hostName, description: "Stand-in", path: helper, type: "stdio", allowed_origins: [`chrome-extension://${extensionId}/`],
  }));
  const browser = await chromium.launchPersistentContext(profile, {
    executablePath: findChromiumExecutable(),
    headless: true,
    viewport: { width: 1100, height: 900 },
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  await browser.route("**/*", (route) => {
    if (route.request().url().startsWith("chrome-extension:")) return route.continue();
    const body = pages.get(route.request().url().split("#")[0]);
    return body === undefined ? route.abort() : route.fulfill({ contentType: "text/html", body });
  });
  return browser;
}

// One browser for all cases, since starting it is the slow part. Each case gets a new vault and new tabs.
const context = await startBrowser(dir);
const worker = () => until(() => context.serviceWorkers()[0], "the background worker");

async function open(url, html, browser = context) {
  pages.set(url, `<!doctype html><meta charset="utf-8"><title>Engineer</title>${html}`);
  const page = await browser.newPage();
  await page.goto(url);
  return new Tab(page, await browser.newCDPSession(page));
}

// Returns a function that stops the background worker, and its helper with it, the way an idle browser does.
async function workerStopper() {
  const inside = await context.newPage();
  await inside.goto(`chrome-extension://${extensionId}/popup.html`);
  const cdp = await context.newCDPSession(inside);
  let status = "";
  cdp.on("ServiceWorker.workerVersionUpdated", ({ versions }) => (status = versions.at(-1)?.runningStatus ?? status));
  await cdp.send("ServiceWorker.enable");
  return async () => {
    await until(() => status === "running", "the worker to run");
    await cdp.send("ServiceWorker.stopAllWorkers");
    await until(() => status === "stopped", "the worker to stop");
  };
}

const input = (id, label, attrs = "") => `<p><label for="${id}">${label}</label> <input id="${id}" ${attrs}></p>`;
const FORM = `<h1>Apply</h1><form style="margin-top:80px">${input("first", "First name")}${input("last", "Last name")}${input("email", "Email")}${input("cv", "Resume", 'type="file"')}</form>`;

test("fills a form through the background worker and the helper", async () => {
  const tab = await open("https://jobs.example.com/apply", FORM);
  await tab.fill();
  assert.deepEqual(await tab.values("first", "last", "email", "cv"), ["Alex", "Rivera", "alex.rivera@example.com", "Alex_Rivera_Systems.pdf"]);
});

const question = input("color", "Favorite color?");
const ids = ["first", "last", "email", "cv"];
const FILLED = ["Alex", "Rivera", "alex.rivera@example.com", "Alex_Rivera_Systems.pdf"];
const EMPTY = ["", "", "", ""];
const fileText = (tab) => tab.page.evaluate(() => document.getElementById("cv").files[0].text());
const lookAt = (tab) => tab.page.bringToFront();

test("08: two tabs keep their own email and resume", async () => {
  const a = await open("https://jobs.lever.co/acme/1/apply", FORM);
  const b = await open("https://jobs.lever.co/globex/2/apply", FORM);
  await a.review();
  await a.click(".pf-swap-btn", "Email");
  await a.click(".pf-swap-btn", "Resume");
  await until(async () => (await a.find(".pf-row-value", "Research")).length > 0, "the other resume in A");
  await b.review();
  await b.commit();
  await a.commit();
  const inA = ["Alex", "Rivera", "arivera@example.edu", "Alex_Rivera_Research.pdf"];
  assert.deepEqual([await a.values(...ids), await b.values(...ids)], [inA, FILLED]);
  assert.match(await fileText(a), /^%PDF-1\.7\ntwo\n/u);
  assert.match(await fileText(b), /^%PDF-1\.7\none\n/u);
  await a.undo();
  await a.says("may already have");
  assert.deepEqual([await a.values(...ids), await b.values(...ids)], [EMPTY, FILLED]);
});

test("13: old and new tabs reach an app that was replaced", async () => {
  const old = await open("https://jobs.example.com/a", FORM);
  await old.fill();
  await app.stop();
  app.install();
  await app.start();
  const fresh = await open("https://jobs.example.com/b", FORM);
  await fresh.fill();
  await old.undo();
  await old.says("may already have");
  await old.says("Fill 4");
  await old.fill();
  assert.deepEqual([await old.values(...ids), await fresh.values(...ids)], [FILLED, FILLED]);
});

test("14: says what is missing when the app goes away during Review", async () => {
  const tab = await open("https://jobs.example.com/apply", FORM.replace("</form>", `${question}</form>`));
  await tab.review();
  await tab.type("Favorite color?", "green");
  await app.stop();
  await tab.commit();
  assert.deepEqual(await tab.values(...ids, "color"), ["Alex", "Rivera", "alex.rivera@example.com", "", "green"]);
  await tab.says("Filled 4 · Resume not attached · Answers not saved");
  assert.equal(app.vault.facts.length, 0);
  await app.start();
  await tab.click(".pf-close");
  // The note about what went wrong stays for 15 seconds.
  await tab.says("Fill 1", 20000);
  await tab.fill();
  assert.deepEqual(await tab.values("cv"), ["Alex_Rivera_Systems.pdf"]);
});

test("16: one browser keeps filling when the other closes, and both get an answer saved meanwhile", async () => {
  const html = FORM.replace("</form>", `${question}</form>`);
  const profile = join(scratch, "second");
  let second = await startBrowser(profile);
  try {
    const [here, there] = [await open("https://jobs.example.com/a", html), await open("https://jobs.example.com/a", html, second)];
    await Promise.all([here.fill(), there.fill()]);
    assert.deepEqual([await here.values(...ids), await there.values(...ids)], [FILLED, FILLED]);
    await second.close();
    await here.undo();
    await here.says("Fill 4");
    await here.review();
    await here.type("Favorite color?", "green");
    await here.commit();
    assert.deepEqual(await here.values(...ids, "color"), [...FILLED, "green"]);
    second = await startBrowser(profile);
    for (const browser of [context, second]) {
      const tab = await open("https://jobs.example.com/b", html, browser);
      await tab.fill();
      assert.deepEqual(await tab.values(...ids, "color"), [...FILLED, "green"]);
    }
  } finally {
    await second.close();
  }
});

test("18: Review left open through a sleep fills this form once, and Undo takes it back", async () => {
  const count = `<script>const changes = {}; addEventListener("change", (e) => { changes[e.target.id] = (changes[e.target.id] ?? 0) + 1; }, true)</script>`;
  const tab = await open("https://jobs.example.com/apply", FORM + count);
  await tab.review();
  const rows = async () => (await tab.find(".pf-row-value")).map((row) => row.text);
  const shown = await rows();
  const stop = await workerStopper();
  await tab.cdp.send("Page.setWebLifecycleState", { state: "frozen" });
  await stop();
  await sleep(2000);
  await tab.cdp.send("Page.setWebLifecycleState", { state: "active" });
  await lookAt(tab);
  assert.deepEqual(await rows(), shown);
  await tab.commit();
  assert.deepEqual(await tab.values(...ids), FILLED);
  assert.deepEqual(await tab.page.evaluate("changes"), { first: 1, last: 1, email: 1, cv: 1 });
  assert.equal((await tab.find(".pf-pill")).length, 1);
  await tab.undo();
  await tab.says("may already have");
  assert.deepEqual(await tab.values(...ids), EMPTY);
});

for (const [name, bytes] of [["900 KB", 900_000], ["2 MB", 2_000_000]]) {
  test(`31: attaches a resume of ${name} without restarting the helper`, async () => {
    app.pdfs.r1 = pdf(bytes, "big");
    const other = await open("https://jobs.example.com/other", FORM);
    await other.says("Fill 4");
    const before = helpersStarted();
    const tab = await open("https://jobs.example.com/apply", FORM);
    await Promise.all([tab.fill(), other.fill()]);
    for (const t of [tab, other]) {
      const got = await t.page.evaluate(() => document.getElementById("cv").files[0].size);
      assert.equal(got, bytes);
      assert.equal(Buffer.from(await fileText(t)).toString("base64"), app.pdfs.r1);
    }
    assert.equal(helpersStarted(), before);
  });
}

test("34: events made up by the page write, save and reveal nothing", async () => {
  const tab = await open("https://jobs.example.com/apply", `${FORM}<button type="button" id="send">Submit application</button>`);
  await tab.says("Fill 4");
  await tab.page.click("#email");
  await until(async () => (await tab.find(".pf-picker")).length > 0, "the picker");
  await sleep(5200);
  const seen = await tab.page.evaluate(async () => {
    const box = document.getElementById("email");
    const host = document.querySelector("[data-prefill-clean]");
    for (const target of [box, host]) {
      for (const key of ["ArrowDown", "Enter", "Tab"]) target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, composed: true }));
      for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) target.dispatchEvent(new MouseEvent(type, { bubbles: true, composed: true }));
      target.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    }
    document.getElementById("send").click();
    document.forms[0].dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await new Promise((resolve) => setTimeout(resolve, 200));
    getSelection().selectAllChildren(document.body);
    const selected = getSelection().toString();
    getSelection().removeAllRanges();
    return { root: host.shadowRoot, text: host.textContent + host.innerText + host.innerHTML, selected, found: window.find("arivera") };
  });
  assert.deepEqual(await tab.values(...ids), EMPTY);
  assert.deepEqual(app.requests.filter((r) => r.type === "recordMutation"), []);
  assert.equal(seen.root, null);
  assert.equal(seen.text, "");
  assert.ok(!seen.selected.includes("arivera"), "the selection shows a saved email");
  assert.ok(!seen.found, "window.find finds a saved email");
});

// Only an installed extension can look into closed shadow roots, so no other test covers these.
const WHITE = "position:fixed;inset:0;width:100vw;height:100vh;margin:0;border:0;background:#fff;pointer-events:none";
const COVERS = {
  "a cover": `z-index:2147483647;${WHITE}">Next question`,
  "a popover": `${WHITE}" popover="manual">Next question`,
  "an inert cover": `z-index:2147483647;${WHITE};pointer-events:auto" inert>Next question`,
  "the shadow of a small box": `position:fixed;top:0;left:0;width:9px;height:9px;z-index:2147483647;box-shadow:0 0 0 3000px #fff">`,
};
for (const [name, cover] of Object.entries(COVERS)) {
  test(`34: a click through ${name} in a closed shadow root fills nothing`, async () => {
    const tab = await open("https://jobs.example.com/apply", FORM);
    await tab.says("Fill 4");
    await sleep(450);
    await tab.page.evaluate((html) => {
      const host = document.documentElement.appendChild(document.createElement("aside"));
      const root = host.attachShadow({ mode: "closed" });
      root.innerHTML = html;
      if (root.firstChild.popover) root.firstChild.showPopover();
      window.uncover = () => host.remove();
    }, `<div style="${cover}</div>`);
    await sleep(300);
    await tab.click(".pf-pill-primary");
    await sleep(500);
    assert.deepEqual(await tab.values(...ids), EMPTY);
    await tab.page.evaluate(() => window.uncover());
    await tab.fill();
    assert.deepEqual(await tab.values(...ids), FILLED);
  });
}

const LURES = {
  "a cover goes away": (css) => {
    const cover = document.documentElement.appendChild(document.createElement("div"));
    cover.style.cssText = css;
    addEventListener("pointermove", () => cover.remove(), { once: true });
  },
  "the form moves under the pointer": () => {
    const shift = (by) => {
      document.forms[0].style.translate = by;
      visualViewport.dispatchEvent(new Event("scroll"));
    };
    shift("0 200px");
    addEventListener("pointermove", () => shift(""), { once: true });
  },
};
for (const [name, lure] of Object.entries(LURES)) {
  test(`34: a click fills nothing when ${name} just before`, async () => {
    const tab = await open("https://jobs.example.com/apply", FORM);
    await tab.says("Fill 4");
    await sleep(450);
    const { x, y } = (await tab.find(".pf-pill-primary"))[0];
    await tab.page.evaluate(lure, `z-index:2147483647;${WHITE};pointer-events:auto`);
    await sleep(500);
    await tab.page.mouse.move(x, y);
    await sleep(150);
    await tab.page.mouse.click(x, y);
    await sleep(500);
    assert.deepEqual(await tab.values(...ids), EMPTY);
    await tab.fill();
    assert.deepEqual(await tab.values(...ids), FILLED);
  });
}

const AFTER_UPLOAD = {
  "keeps the file in its box": ["", ""],
  "empties the box at once": ["box.value = ''", ""],
  "empties the box after the upload": ["", "box.value = ''"],
};
for (const [name, [atOnce, after]] of Object.entries(AFTER_UPLOAD)) {
  test(`35: uploads once to a site that ${name}, and says after Undo that it may have the file`, async () => {
    let uploads = 0;
    await context.route("https://jobs.example.com/upload", (route) => {
      uploads += 1;
      return route.fulfill({ body: "ok" });
    });
    const upload = `<script>
      const box = document.getElementById("cv");
      box.onchange = async () => {
        if (!box.files[0]) return;
        const sent = fetch("/upload", { method: "POST", body: box.files[0] });
        ${atOnce};
        await sent;
        ${after};
      };
    </script>`;
    const tab = await open("https://jobs.example.com/apply", FORM + upload);
    await tab.fill();
    await until(() => uploads === 1, "the upload");
    assert.equal((await tab.pill()).includes("Filled 4 · Check that your resume uploaded"), atOnce !== "");
    assert.doesNotMatch(await tab.pill(), /not attached/u);
    await tab.undo();
    await tab.says("The site may already have your resume");
    if (process.env.SHOTS) await tab.page.screenshot({ path: join(process.env.SHOTS, "undo-note.png") });
    await sleep(300);
    assert.deepEqual([await tab.values("cv"), uploads], [[""], 1]);
  });
}

test("37: four tabs at once each get their own answers, and nothing is dropped", async () => {
  app.intelligence = true;
  app.delay = () => Math.random() * 40;
  const links = `${input("phone", "Phone")}${input("site", "LinkedIn URL")}${question}<button>Submit application</button>`;
  const tabs = await Promise.all([1, 2, 3, 4].map((n) =>
    open(`https://jobs.example.com/${n}/apply`, FORM.replace("</form>", `${links}</form>`).replace("<form", '<form onsubmit="event.preventDefault()"'))));
  await Promise.all(tabs.map((tab) => tab.fill()));
  for (const tab of tabs) assert.deepEqual(await tab.values(...ids), FILLED);
  await Promise.all(tabs.map(async (tab, n) => {
    await tab.page.fill("#email", `new${n}@example.com`);
    await tab.page.fill("#phone", `+1 510 555 020${n}`);
    await tab.page.fill("#site", `https://www.linkedin.com/in/new${n}`);
    await tab.page.click("form button:not([type])");
  }));
  await until(() => app.vault.inbox.length >= 12 && app.applications.length >= 4, "every record to arrive");
  assert.deepEqual(app.applications.map((a) => a.answers.find((x) => x.question === "Email").answer).sort(), [0, 1, 2, 3].map((n) => `new${n}@example.com`));
  assert.equal(app.vault.inbox.length, 12);
  assert.equal(app.requests.filter((r) => r.type === "resolveQuestions").length, 4);
});

for (const [name, delay] of Object.entries({ "a slow question": HELPER_TIMEOUT_MS + 1000, "a question that never gets its answer in time": QUESTIONS_TIMEOUT_MS + 1000 })) {
  test(`38: ${name} neither holds up Fill nor is asked twice`, async () => {
    app.intelligence = true;
    app.delay = (request) => (request.type === "resolveQuestions" ? delay : 0);
    const tab = await open("https://jobs.example.com/apply", FORM.replace("</form>", `${question}</form>`));
    await until(() => app.requests.some((r) => r.type === "resolveQuestions"), "the question");
    const helpers = helpersStarted();
    const started = Date.now();
    await tab.fill();
    const took = Date.now() - started;
    assert.deepEqual(await tab.values(...ids), FILLED);
    assert.ok(took < 1200, `Fill took ${took} ms`);
    await sleep(delay + HELPER_TIMEOUT_MS);
    assert.equal(app.requests.filter((r) => r.type === "resolveQuestions").length, 1);
    assert.equal(helpersStarted(), helpers);
  });
}

test("41: the first click works after the background worker was stopped", async () => {
  const tab = await open("https://jobs.example.com/apply", FORM);
  await tab.says("Fill 4");
  const stop = await workerStopper();
  await stop();
  await lookAt(tab);
  await tab.fill();
  assert.deepEqual(await tab.values(...ids), FILLED);
  await tab.undo();
  await tab.says("Fill 4");
  await stop();
  await lookAt(tab);
  await tab.review();
  await tab.commit();
  assert.deepEqual(await tab.values(...ids), FILLED);
});

test("44: the toolbar popup fills and reviews an embedded form", async () => {
  const src = "https://boards.greenhouse.io/embed/job_app?token=1";
  pages.set(src, FORM);
  const tab = await open("https://careers.example.com/jobs", `<h1>Join us</h1><iframe src="${src}" width="900" height="600"></iframe>`);
  const frame = await until(() => tab.page.frames()[1]?.url() === src && tab.page.frames()[1], "the frame");
  const inside = new Tab(tab.page, await context.newCDPSession(frame), frame);
  await inside.says("Fill 4");
  const tabId = await (await worker()).evaluate(async () => (await chrome.tabs.query({ url: "https://careers.example.com/*" }))[0].id);
  const popup = async (button) => {
    const page = await context.newPage();
    await page.addInitScript((id) => { chrome.tabs.query = async () => [{ id }]; }, tabId);
    await page.goto(`chrome-extension://${extensionId}/popup.html`);
    await page.waitForFunction(() => document.getElementById("site-host").textContent === "boards.greenhouse.io");
    const title = await page.textContent("#status-title");
    await page.click(button);
    return title;
  };
  assert.equal(await popup("#fill-btn"), "Fill this application");
  await inside.says("Filled 4");
  assert.deepEqual(await inside.values(...ids), FILLED);
  assert.equal(await popup("#review-btn"), "Filled 4 fields");
  await until(async () => (await inside.find(".pf-drawer")).length === 1, "Review in the frame");
});

test("45: a form in a frame on an unlisted site is left alone, but fills in its own tab", async () => {
  const src = "https://jobs.example.com/form";
  pages.set(src, FORM);
  const tab = await open("https://careers.example.com/jobs", `<h1>Join us</h1><iframe src="${src}" width="900" height="600"></iframe>`);
  const frame = await until(() => tab.page.frames()[1]?.url() === src && tab.page.frames()[1], "the frame");
  await sleep(1500);
  assert.equal(await frame.evaluate(() => document.querySelector("[data-prefill-clean]")), null);
  const own = await open(src, FORM);
  await own.fill();
  assert.deepEqual(await own.values(...ids), FILLED);
});

const LATER = {
  "shown by display": ["#two { display: none } .on #two { display: block }", 'document.body.className = "on"'],
  "faded in and no longer aria-hidden": [
    "#two { opacity: 0; transition: opacity 300ms }",
    'two.style.opacity = 1; two.removeAttribute("aria-hidden")',
  ],
  "shown by a class on another element": ["#two { display: none } .done ~ #two { display: block }", 'one.className = "done"'],
  "shown by a checkbox": ["#two { display: none } #next:checked ~ #two { display: block }"],
  "shown by a link to it": ["#two { display: none } #two:target { display: block }"],
  "mounted after two seconds": ["", 'setTimeout(() => { two.innerHTML = two.dataset.html }, 2000)'],
};
for (const [name, [style, show]] of Object.entries(LATER)) {
  test(`49: offers Fill beside a visible box for a step ${name}`, async () => {
    const tiny = '<label for="cv0">Resume</label><input id="cv0" type="file" style="position:absolute;width:1px;height:1px;left:-9999px">';
    const step = tiny + ["first", "last", "email"].map((id, i) => input(id, ["First name", "Last name", "Email"][i])).join("");
    const lazy = name.startsWith("mounted");
    const next = name.includes("link") ? '<a id="go" href="#two">Next</a>' : '<label id="go" for="next">Next</label>';
    const html = `<style>${style}</style><input type="checkbox" id="next" hidden><section id="one"><h1>Step 1</h1>${question}${next}</section>
      <section id="two" ${name.startsWith("faded") ? 'aria-hidden="true"' : ""} data-html='${lazy ? step : ""}'>${lazy ? "" : step}</section>`;
    const tab = await open("https://jobs.example.com/apply", html);
    await sleep(900);
    assert.equal(await tab.pill(), "");
    await (show ? tab.page.evaluate(show) : tab.page.click("#go"));
    await tab.says("Fill 4");
    const pill = (await tab.find(".pf-pill"))[0];
    const beside = await tab.page.evaluate(({ y }) => ["first", "last", "email"].find((id) => {
      const r = document.getElementById(id).getBoundingClientRect();
      return Math.abs(r.top + r.height / 2 - y) < 40;
    }), pill);
    assert.ok(beside, `the pill is at ${pill.left}, ${pill.top}`);
  });
}

test("51: an endless animation costs next to nothing", async () => {
  const busy = `<style>#s { height: 9px; width: 9px; background: teal; transition: width 90ms }</style><div id="s"></div>
    <script>setInterval(() => { const s = document.getElementById("s"); s.style.width = s.style.width === "90px" ? "9px" : "90px"; }, 100);</script>`;
  const tab = await open("https://jobs.example.com/apply", question.repeat(3) + busy);
  await sleep(1500);
  await tab.cdp.send("Performance.enable");
  const scripts = async () => (await tab.cdp.send("Performance.getMetrics")).metrics.find((m) => m.name === "ScriptDuration").value;
  const [asked, from] = [app.requests.length, await scripts()];
  await sleep(8000);
  const share = ((await scripts()) - from) / 8;
  assert.equal(app.requests.length, asked);
  assert.ok(share < 0.02, `scripts took ${(share * 100).toFixed(1)}% of the time`);
});

// Last, because this browser does not bring an extension from the command line back after a reload.
test("42: a reload of the extension takes the old copy off open pages", async () => {
  const tab = await open("https://jobs.example.com/apply", FORM);
  await tab.says("Fill 4");
  await (await worker()).evaluate(() => chrome.runtime.reload()).catch(() => undefined);
  await until(async () => !(await tab.page.$("[data-prefill-clean]")), "the old copy to leave");
  await tab.page.click("#email");
  await sleep(600);
  assert.equal(await tab.page.$("[data-prefill-clean]"), null);
  assert.deepEqual(tab.errors, []);
});

const only = new RegExp(process.env.ONLY ?? "", "iu");
let failed = 0;
for (const { name, run } of cases.filter((c) => only.test(c.name))) {
  const started = Date.now();
  app.reset();
  await app.start();
  let result = "ok   ";
  try {
    await run();
  } catch (error) {
    failed += 1;
    result = `FAIL  ${String(error.stack ?? error).split("\n").slice(0, 12).join("\n")}\n     `;
  }
  console.log(`${result} ${name} (${((Date.now() - started) / 1000).toFixed(1)} s)`);
  for (const page of context.pages().slice(1)) await page.close();
}
await context.close();
await app.stop();
rmSync(scratch, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
