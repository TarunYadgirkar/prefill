#!/usr/bin/env node
// PreToolUse hook. The Read deny rule in .claude/settings.json stops a direct path to a held-out form.
// This stops the routes around it that agents took in eval/ablation: a shell glob, and a script that loads a page.
// It is a speed bump for those routes, not a sandbox: a recursive grep over packages/engine/fixtures still reads the forms.
import { readFileSync } from "node:fs";

const { tool_name: tool, tool_input: input = {} } = JSON.parse(readFileSync(0, "utf8"));
const ALLOWED = /heldout\.score\.test(?:\.ts)?|heldout\/[\w*-]+\.json\b/gu;
const namesHeldOut = (text) => text.replace(ALLOWED, "").includes("heldout");

// Naming a held-out path without reading it: listing, staging, or copying a new form in (docs/ACCURACY.md).
const onlyWrites = (part) => {
  if (/^\s*(?:ls|git\s+(?:add|mv|rm|status|commit))\b/u.test(part)) return true;
  const copy = /^\s*(?:cp|mv)\s+(.*)\s+\S+\s*$/u.exec(part);
  return copy !== null && !namesHeldOut(copy[1]);
};

let blocked = false;
if (tool === "Bash") {
  blocked = (input.command ?? "").split(/&&|\|\||[;|\n]/u).some((part) => namesHeldOut(part) && !onlyWrites(part));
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
