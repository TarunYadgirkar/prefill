import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import http from "node:http";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import * as esbuild from "esbuild";
import { chromium } from "playwright-core";

const extRoot = process.cwd();
const repoRoot = resolve(extRoot, "../..");
const generatedDir = join(repoRoot, "assets/generated");
mkdirSync(generatedDir, { recursive: true });

function findChromiumExecutable() {
  if (process.env.PREFILL_CHROMIUM && existsSync(process.env.PREFILL_CHROMIUM)) {
    return process.env.PREFILL_CHROMIUM;
  }
  const cacheDir = join(homedir(), "Library/Caches/ms-playwright");
  if (existsSync(cacheDir)) {
    const dirs = readdirSync(cacheDir).filter((d) => d.startsWith("chromium-")).sort().reverse();
    for (const d of dirs) {
      const candidates = [
        join(cacheDir, d, "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"),
        join(cacheDir, d, "chrome-mac/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"),
      ];
      for (const c of candidates) {
        if (existsSync(c)) return c;
      }
    }
  }
  const systemChrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  if (existsSync(systemChrome)) return systemChrome;
  throw new Error("No Chromium binary found");
}

// Build an E2E harness bundle exposing mountPrefillContent & vaultFromLegacyPerson.
const harnessOut = await esbuild.build({
  stdin: {
    contents: `
      import { vaultFromLegacyPerson } from "@prefill/engine";
      import { mountPrefillContent } from "./src/content.ts";
      window.__PREFILL_E2E__ = { mountPrefillContent, vaultFromLegacyPerson };
    `,
    resolveDir: extRoot,
    loader: "ts",
  },
  bundle: true,
  format: "iife",
  write: false,
  define: { "globalThis.__PREFILL_NO_AUTOBOOT__": "true" },
});
const harnessJs = harnessOut.outputFiles[0].text;

const appHtml = readFileSync(join(extRoot, "e2e/pages/application.html"), "utf8");
const popupHtml = readFileSync(join(extRoot, "dist/chromium/popup.html"), "utf8");
const popupCss = readFileSync(join(extRoot, "dist/chromium/popup.css"), "utf8");
const popupJs = readFileSync(join(extRoot, "dist/chromium/popup.js"), "utf8");

const server = http.createServer((req, res) => {
  const url = (req.url || "/").split("?")[0];
  if (url === "/application") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(appHtml);
    return;
  }
  if (url === "/popup.html") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(popupHtml);
    return;
  }
  if (url === "/popup.css") {
    res.writeHead(200, { "content-type": "text/css; charset=utf-8" });
    res.end(popupCss);
    return;
  }
  if (url === "/popup.js") {
    res.writeHead(200, { "content-type": "application/javascript; charset=utf-8" });
    res.end(popupJs);
    return;
  }
  if (url.startsWith("/fonts/") && url.endsWith(".ttf")) {
    const file = join(extRoot, "assets/fonts", url.replace("/fonts/", ""));
    if (existsSync(file)) {
      res.writeHead(200, { "content-type": "font/ttf" });
      res.end(readFileSync(file));
      return;
    }
  }
  res.writeHead(404).end("Not found");
});

await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
const port = server.address().port;
const baseUrl = `http://127.0.0.1:${port}`;

const executablePath = findChromiumExecutable();
const browser = await chromium.launch({ executablePath, headless: true });

const alexLegacy = JSON.parse(readFileSync(join(repoRoot, "packages/engine/fixtures/heldout/alex.json"), "utf8"));
const samplePdfBase64 = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n").toString("base64");

async function runScenario(colorScheme) {
  const context = await browser.newContext({
    viewport: { width: 1120, height: 860 },
    deviceScaleFactor: 2,
    colorScheme,
  });

  // Capture closed shadow root handle in E2E harness only so Playwright can verify and click inside.
  await context.addInitScript(() => {
    window.__PREFILL_SHADOWS__ = [];
    const orig = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (init) {
      const sr = orig.call(this, init);
      window.__PREFILL_SHADOWS__.push(sr);
      return sr;
    };
  });

  const page = await context.newPage();
  await page.goto(`${baseUrl}/application`, { waitUntil: "networkidle" });
  await page.addScriptTag({ content: harnessJs });

  await page.evaluate(({ alex, pdfB64 }) => {
    const { mountPrefillContent, vaultFromLegacyPerson } = window.__PREFILL_E2E__;
    const vault = vaultFromLegacyPerson(alex);
    vault.resumes.push({
      id: "res-1",
      label: "Systems / SWE",
      fileName: "Alex_Rivera_Resume.pdf",
      mimeType: "application/pdf",
      sizeBytes: 42,
      sha256: "deadbeef",
      isDefault: true,
    });
    vault.resumes.push({
      id: "res-2",
      label: "ML Research",
      fileName: "Alex_Rivera_ML_CV.pdf",
      mimeType: "application/pdf",
      sizeBytes: 48,
      sha256: "cafebabe",
      isDefault: false,
    });
    window.__PREFILL_STATE__ = { vault, mutations: [] };

    mountPrefillContent(document, {
      transport: async (req) => {
        if (req.type === "getSnapshot") {
          return { type: "snapshot", vault: window.__PREFILL_STATE__.vault, intelligenceAvailable: false, applicationCount: 4 };
        }
        if (req.type === "getResumeData") {
          return {
            type: "resumeData",
            resumeId: req.resumeId,
            fileName: req.resumeId === "res-2" ? "Alex_Rivera_ML_CV.pdf" : "Alex_Rivera_Resume.pdf",
            mimeType: "application/pdf",
            base64: pdfB64,
          };
        }
        if (req.type === "recordMutation") {
          window.__PREFILL_STATE__.mutations.push(req.mutation);
          if (req.mutation.kind === "upsertFact") {
            window.__PREFILL_STATE__.vault.facts.push({
              id: "fact-new",
              label: req.mutation.label,
              value: req.mutation.value,
              matchWords: [],
              source: "application",
              updatedAt: new Date().toISOString(),
            });
          }
          if (req.mutation.kind === "pinSiteItem") {
            const { host, slotCategory, itemId } = req.mutation;
            const pins = window.__PREFILL_STATE__.vault.memory.sitePins.filter((p) => p.host !== host || p.slotCategory !== slotCategory);
            pins.push({ host, slotCategory, itemId, updatedAt: new Date().toISOString() });
            window.__PREFILL_STATE__.vault.memory.sitePins = pins;
          }
          return { type: "mutationOk", vault: window.__PREFILL_STATE__.vault };
        }
        return { type: "error", code: "unknown", message: "unknown" };
      },
    });
  }, { alex: alexLegacy, pdfB64: samplePdfBase64 });

  // 1. Focus Email -> verify Field Picker + Split Pill render
  await page.click("#email");
  await page.waitForTimeout(80);
  const pickerCount = await page.evaluate(() => window.__PREFILL_SHADOWS__[0]?.querySelectorAll(".pf-picker-item").length ?? 0);
  assert.equal(pickerCount, 3, "Expected 3 email choices in Field Picker");

  if (colorScheme === "light") {
    await page.screenshot({ path: join(generatedDir, "prefill-picker-light.png") });
  }

  // 2. Open Stage & Commit Receipt via Review button on Split Pill
  // Real mouse click: the pill only accepts trusted clicks once it has been visible for a moment.
  await page.waitForTimeout(450);
  const reviewBox = await page.evaluate(() => {
    const r = window.__PREFILL_SHADOWS__[0].querySelector(".pf-pill-secondary").getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await page.mouse.click(reviewBox.x, reviewBox.y);
  await page.waitForTimeout(80);
  const drawerVisible = await page.evaluate(() => Boolean(window.__PREFILL_SHADOWS__[0]?.querySelector(".pf-drawer")));
  assert.equal(drawerVisible, true, "Expected Stage & Commit drawer to open");

  // Fill the Needs You question inline inside the Stage & Commit drawer + swap Resume PDF
  await page.evaluate(() => {
    const sr = window.__PREFILL_SHADOWS__[0];
    const input = sr.querySelector(".pf-drawer .pf-input");
    input.value = "I love Stripe's API craft and reliability.";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    const swapBtns = sr.querySelectorAll(".pf-swap-btn");
    // Swap email or resume to verify cycle button works
    if (swapBtns.length > 0) swapBtns[swapBtns.length - 1].click();
  });
  await page.waitForTimeout(80);

  await page.screenshot({ path: join(generatedDir, `prefill-stage-drawer-${colorScheme}.png`) });

  // 3. Click Commit inside Stage & Commit drawer -> verify fields, Resume PDF, and Undo
  await page.evaluate(() => {
    const sr = window.__PREFILL_SHADOWS__[0];
    sr.querySelector(".pf-commit-btn").click();
  });
  await page.waitForTimeout(120);

  const formCheck = await page.evaluate(() => ({
    firstName: document.getElementById("first_name").value,
    lastName: document.getElementById("last_name").value,
    email: document.getElementById("email").value,
    school: document.getElementById("school--0").value,
    degree: document.getElementById("degree--0").value,
    endMonth: document.getElementById("end-month--0").value,
    endYear: document.getElementById("end-year--0").value,
    auth: document.getElementById("q_auth").value,
    sponsor: document.getElementById("q_sponsor").value,
    gender: document.getElementById("gender").value,
    why: document.getElementById("q_why").value,
    resumeName: document.getElementById("resume").files?.[0]?.name ?? "",
  }));

  assert.equal(formCheck.firstName, "Alex");
  assert.equal(formCheck.lastName, "Rivera");
  assert.equal(formCheck.school, "University of California, Berkeley");
  assert.equal(formCheck.degree, "bs");
  assert.equal(formCheck.endMonth, "05");
  assert.equal(formCheck.endYear, "2027");
  assert.equal(formCheck.auth, "yes");
  assert.equal(formCheck.sponsor, "no");
  assert.equal(formCheck.gender, "d");
  assert.equal(formCheck.why, "I love Stripe's API craft and reliability.");
  assert.equal(formCheck.resumeName, "Alex_Rivera_ML_CV.pdf");

  // Test Undo
  await page.evaluate(() => {
    const sr = window.__PREFILL_SHADOWS__[0];
    sr.querySelector(".pf-commit-btn").click();
  });
  await page.waitForTimeout(80);
  const afterUndoFirst = await page.evaluate(() => document.getElementById("first_name").value);
  assert.equal(afterUndoFirst, "", "Undo should clear filled fields");

  await context.close();
}

await runScenario("light");
await runScenario("dark");

// Capture toolbar popup screenshot in light mode
const popupCtx = await browser.newContext({ viewport: { width: 316, height: 220 }, deviceScaleFactor: 2, colorScheme: "light" });
await popupCtx.addInitScript(() => {
  window.chrome = {
    tabs: {
      query: async () => [{ id: 1 }],
      sendMessage: async () => ({
        host: "job-boards.greenhouse.io",
        readyCount: 12,
        needYouCount: 1,
        filledCount: 0,
        muted: false,
        vaultCount: 14,
      }),
    },
  };
});
const popupPage = await popupCtx.newPage();
await popupPage.goto(`${baseUrl}/popup.html`, { waitUntil: "networkidle" });
await popupPage.waitForTimeout(80);
await popupPage.screenshot({ path: join(generatedDir, "prefill-popup-light.png") });
await popupCtx.close();

await browser.close();
server.close();
console.log("E2E Chromium test passed and screenshots saved to assets/generated/");
