import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as esbuild from "esbuild";

const root = process.cwd();

// Chrome keeps showing the old number on reload unless the manifest changes, so each build
// stamps days since 2026-01-01 and the UTC minute of the day onto the base version.
function buildVersion(base, now = new Date()) {
  const [major, minor] = base.split(".");
  const day = Math.floor((now.getTime() - Date.UTC(2026, 0, 1)) / 86_400_000);
  const minute = now.getUTCHours() * 60 + now.getUTCMinutes();
  return `${major}.${minor}.${String(day)}.${String(minute)}`;
}

async function buildTarget(targetName, manifestFile, targetPlatform) {
  const outDir = join(root, "dist", targetName);
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  const manifest = JSON.parse(readFileSync(join(root, "manifests", manifestFile), "utf8"));
  if (targetName === "chromium") manifest.version = buildVersion(manifest.version);
  writeFileSync(join(outDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  cpSync(join(root, "assets", "images"), join(outDir, "images"), { recursive: true });
  cpSync(join(root, "assets", "fonts"), join(outDir, "fonts"), { recursive: true });
  cpSync(join(root, "assets", "_locales"), join(outDir, "_locales"), { recursive: true });
  cpSync(join(root, "src", "popup", "popup.html"), join(outDir, "popup.html"));
  cpSync(join(root, "src", "popup", "popup.css"), join(outDir, "popup.css"));

  await esbuild.build({
    entryPoints: [join(root, "src", "content.ts"), join(root, "src", "frames.ts")],
    bundle: true,
    format: "iife",
    target: targetPlatform,
    minify: true,
    outdir: outDir,
  });

  await esbuild.build({
    entryPoints: [join(root, "src", "background.ts")],
    bundle: true,
    format: "esm",
    target: targetPlatform,
    minify: true,
    outfile: join(outDir, "background.js"),
  });

  await esbuild.build({
    entryPoints: [join(root, "src", "popup", "popup.ts")],
    bundle: true,
    format: "esm",
    target: targetPlatform,
    minify: true,
    outfile: join(outDir, "popup.js"),
  });
}

await buildTarget("chromium", "chromium.json", "chrome120");
await buildTarget("safari", "safari.json", "safari26");
console.log(`Built dist/chromium (${JSON.parse(readFileSync(join(root, "dist", "chromium", "manifest.json"), "utf8")).version}) and dist/safari`);
