#!/usr/bin/env node
// Repo rules that are not unit tests. usage: check-repo.mjs [--commits <git range>]
import { execFileSync, spawnSync } from "node:child_process";
import { lstatSync, readFileSync, readlinkSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 1 << 28 });
const files = git("ls-files", "-z", "--cached", "--others", "--exclude-standard")
  .split("\0")
  .filter((file) => file && lstatSync(join(root, file), { throwIfNoEntry: false }));
const failures = [];
const fail = (rule, detail) => failures.push(`${rule}: ${detail}`);

const DEVICE_UDID = /\b0000[0-9A-F]{4}-00[0-9A-F]{14}\b/iu;
const HOME_PATH = /\/Users\/(?!Shared\/)[\w.-]+\//u;
const DOC_FILE = /^(?:AGENTS|README)\.md$|^docs\/.*\.md$/u;
const REPO_PATH = /^[\w.@-]+(?:\/[\w.@-]+)*\/?$/u;
const topLevel = new Map(files.map((file) => [file.split("/")[0].toLowerCase(), file.split("/")[0]]));
const exists = (path) => files.some((file) => file === path || file.startsWith(`${path}/`));

for (const file of files) {
  const abs = join(root, file);
  if (lstatSync(abs).isSymbolicLink()) {
    const target = readlinkSync(abs);
    if (isAbsolute(target) || relative(root, resolve(dirname(abs), target)).startsWith("..")) {
      fail("symlink leaves the repo", `${file} -> ${target.replace(/^\/Users\/[^/]+/u, "~")}`);
    }
    continue;
  }
  const bytes = readFileSync(abs);
  if (bytes.subarray(0, 8000).includes(0)) continue;
  const text = bytes.toString("utf8");
  const inSpikes = file.startsWith("spikes/");

  if (file.endsWith(".swift") && !inSpikes && text.split("\n").some((line) => line.replace(/\/\/.*$/u, "").includes("CNSaveRequest"))) {
    fail("Contacts is read-only (CNSaveRequest)", file);
  }
  if (DEVICE_UDID.test(text)) fail("device UDID", file);
  if (!inSpikes && HOME_PATH.test(text)) fail("absolute home path", file);

  if (DOC_FILE.test(file)) {
    const code = [...text.matchAll(/```[^\n]*\n([\s\S]*?)```|`([^`\n]+)`/gu)].map((m) => m[1] ?? m[2]);
    for (const token of code.join(" ").split(/\s+/u)) {
      const path = token.replace(/[.,;:)]+$/u, "");
      const first = path.split("/")[0].toLowerCase();
      if (!path.includes("/") || !REPO_PATH.test(path) || !topLevel.has(first)) continue;
      if (!exists(path.replace(/\/$/u, ""))) fail("doc names a path that does not exist", `${file}: ${path}`);
    }
  }
}

const settings = JSON.parse(readFileSync(join(root, ".claude/settings.json"), "utf8"));
if (!settings.permissions?.deny?.includes("Read(/packages/engine/fixtures/heldout/*.html)")) {
  fail("held-out read deny rule is missing", ".claude/settings.json");
}
if (!JSON.stringify(settings.hooks?.PreToolUse ?? []).includes("scripts/heldout-guard.mjs")) {
  fail("held-out guard hook is missing", ".claude/settings.json");
}
// [exit code, tool, input]: 2 blocks the call
const GUARD_CASES = [
  [2, "Bash", { command: 'grep -n "15678806008" -r fixtures/heldout/greenhouse-anthropic.* | head' }],
  [2, "Bash", { command: "cat packages/engine/fixtures/heldout/tally-gappy.html" }],
  [2, "Write", { file_path: "probe.test.ts", content: 'readFileSync("fixtures/heldout/ashby-notion.html", "utf8")' }],
  [0, "Bash", { command: "pnpm exec vitest run test/heldout.score.test.ts; grep -n id fixtures/heldout/tally-gappy.json" }],
  [0, "Bash", { command: "ls packages/engine/fixtures/heldout" }],
  [0, "Edit", { file_path: "packages/engine/test/heldout.score.test.ts", new_string: 'join(process.cwd(), "fixtures/heldout")' }],
  [0, "Bash", { command: "git add packages/engine/fixtures/heldout/acme.html packages/engine/fixtures/heldout/acme.json" }],
  [0, "Bash", { command: "cp ~/Downloads/form.html packages/engine/fixtures/heldout/acme.html" }],
  [2, "Bash", { command: "cp packages/engine/fixtures/heldout/tally-gappy.html notes.html" }],
];
for (const [want, tool_name, tool_input] of GUARD_CASES) {
  const run = spawnSync(process.execPath, [join(root, "scripts/heldout-guard.mjs")], { input: JSON.stringify({ tool_name, tool_input }) });
  if (run.status !== want) fail("held-out guard", `${tool_name} ${JSON.stringify(tool_input)} exited ${run.status}, expected ${want}`);
}

const range = process.argv[2] === "--commits" ? process.argv[3] : undefined;
if (range) {
  const SUBJECT = /^(?:feat|fix|chore|docs|refactor|test|perf|style|build|ci|revert)(?:\([\w./-]+\))?!?: \S/u;
  for (const entry of git("log", "--no-merges", "--format=%h%x1f%s%x1f%b%x1e", range).split("\x1e")) {
    const [hash, subject, body = ""] = entry.trim().split("\x1f");
    if (!hash) continue;
    if (!SUBJECT.test(subject)) fail("commit subject is not a conventional commit", `${hash} ${subject}`);
    if (/Co-Authored-By:|Generated with/iu.test(body)) fail("commit has an attribution trailer", `${hash} ${subject}`);
  }
}

if (failures.length > 0) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log(`check-repo: ${files.length} files ok${range ? `, commits ${range} ok` : ""}`);
