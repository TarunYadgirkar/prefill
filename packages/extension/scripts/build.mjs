import { cpSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import * as esbuild from "esbuild";

const root = process.cwd();

async function buildTarget(targetName, manifestFile, targetPlatform) {
  const outDir = join(root, "dist", targetName);
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  cpSync(join(root, "manifests", manifestFile), join(outDir, "manifest.json"));
  cpSync(join(root, "assets", "images"), join(outDir, "images"), { recursive: true });
  cpSync(join(root, "assets", "fonts"), join(outDir, "fonts"), { recursive: true });
  cpSync(join(root, "assets", "_locales"), join(outDir, "_locales"), { recursive: true });
  cpSync(join(root, "src", "popup", "popup.html"), join(outDir, "popup.html"));
  cpSync(join(root, "src", "popup", "popup.css"), join(outDir, "popup.css"));

  await esbuild.build({
    entryPoints: [join(root, "src", "content.ts")],
    bundle: true,
    format: "iife",
    target: targetPlatform,
    minify: true,
    outfile: join(outDir, "content.js"),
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
console.log("Built dist/chromium and dist/safari");
