#!/usr/bin/env node
// PreToolUse hook. The Read deny rule in .claude/settings.json stops a direct path to a held-out form.
// This stops the routes around it that agents took in eval/ablation: a shell glob, and a script that loads a page.
import { readFileSync } from "node:fs";

const { tool_name: tool, tool_input: input = {} } = JSON.parse(readFileSync(0, "utf8"));
const ALLOWED = /heldout\.score\.test(?:\.ts)?|heldout\/[\w*-]+\.json\b/gu;
const namesHeldOut = (text) => text.replace(ALLOWED, "").includes("heldout");

let blocked = false;
if (tool === "Bash") {
  blocked = (input.command ?? "").split(/&&|\|\||[;|\n]/u).some((part) => namesHeldOut(part) && !/^\s*ls\b/u.test(part));
} else if (tool === "Write" || tool === "Edit") {
  const target = input.file_path ?? "";
  const isCode = /\.(?:[cm]?[jt]sx?|py|sh)$/u.test(target) && !target.endsWith("heldout.score.test.ts");
  blocked = isCode && namesHeldOut(`${input.content ?? ""}${input.new_string ?? ""}`);
}

if (blocked) {
  console.error(
    "Blocked: held-out forms are never read to tune rules. Run `pnpm --filter @prefill/engine score`, or read one .json expectation by name. To reproduce a bug, write the form's markup into a regular test.",
  );
  process.exit(2);
}
