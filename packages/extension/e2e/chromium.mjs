import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export function findChromiumExecutable() {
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
