"""Mutation-test the checks: break one rule, expect the named check to fail, restore.
usage (repo root, after pnpm install): python3 eval/ablation/mutate.py"""
import os, subprocess
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
ENG = "packages/engine"
VITEST = f"cd {ENG} && ./node_modules/.bin/vitest run"
SECRETS = f"{VITEST} test/secrets.test.ts"
SCORE = f"{VITEST} test/heldout.score.test.ts"
REPOCHK = "node scripts/check-repo.mjs"

# (name, file, old, new, command, text the failure must contain)
M = [
    ("passport pattern removed", f"{ENG}/src/schema/secrets.ts", "national.?id|passport|tax.?id", "national.?id|tax.?id", SECRETS, "passport"),
    ("routing pattern removed", f"{ENG}/src/schema/secrets.ts", "|routing|", "|", SECRETS, "routing number"),
    ("password pattern removed", f"{ENG}/src/schema/secrets.ts", "/password|passwort|", "/passwort|", SECRETS, "password label"),
    ("password input type ignored", f"{ENG}/src/graph/formGraph.ts", 'inputType === "password" ||', "", SECRETS, "password input"),
    ("autocomplete ignored", f"{ENG}/src/graph/formGraph.ts", "      isSensitiveAutocomplete(ac) ||\n", "", SECRETS, "new password"),
    ("sign-in guard removed", f"{ENG}/src/graph/formGraph.ts", "  if (signIn) return { root, signIn: true, nodes: [] };\n", "", SECRETS, "sign-in form"),
    ("capture keeps sensitive values", f"{ENG}/src/capture/submissionCapture.ts", "if (!value || isSensitiveValue(value)) continue;", "if (!value) continue;", SECRETS, "drops a card number"),
    ("capture keeps sensitive fields", f"{ENG}/src/capture/submissionCapture.ts",
     '    if (node.sensitive || node.owner === "signature") continue;\n    const question = node.label || node.placeholder || node.rawName;\n    if (!question || isSensitiveLabel(question, true)) continue;',
     '    const question = node.label || node.placeholder || node.rawName;\n    if (!question) continue;', SECRETS, "tax ID"),
    ("plan fills sensitive nodes", f"{ENG}/src/compiler/compileFillPlan.ts", 'if (node.sensitive || node.owner === "signature") {', 'if (node.owner === "signature") {', SECRETS, "to be 'sensitive'"),
    ("score: labels never mark a field sensitive", f"{ENG}/src/graph/formGraph.ts", "      isSensitiveLabel(combinedText, true) ||\n      isSensitiveLabel(ctx, true);", "      false;", SCORE, "held-out forms"),
    ("score: family name gets the given name", f"{ENG}/src/compiler/slotResolver.ts", 'if (heads.some((t) => FAMILY_NAME_RE.test(t))) return { kind: "identity.familyName" };', 'if (heads.some((t) => FAMILY_NAME_RE.test(t))) return { kind: "identity.givenName" };', SCORE, "held-out forms"),
    ("score: authorized question gets the sponsorship answer", f"{ENG}/src/compiler/slotResolver.ts", 'return { kind: "workAuth.authorized", jurisdiction: jur };', 'return { kind: "workAuth.sponsorship", jurisdiction: jur };', SCORE, "held-out forms"),
    ("score: decline option never found", f"{ENG}/src/compiler/demographics.ts", "if (declineIdx >= 0) return declineIdx;", "if (declineIdx >= 0) return 0;", SCORE, "held-out forms"),
    ("company country counts as the home country", f"{ENG}/src/compiler/slotResolver.ts", "|origin|compan|headquarter", "|origin|headquarter", f"{VITEST} test/misfills.test.ts", "Company country"),
    ("opt-in read as OPT again", f"{ENG}/src/compiler/slotResolver.ts", "\\bopt\\b(?![\\s-]*(?:in|out)\\b)", "\\bopt\\b", f"{VITEST} test/misfills.test.ts", "opt-in"),
    ("required marker not stripped from Name *", f"{ENG}/src/compiler/slotResolver.ts", '.replace(/(?:\\s*[*:]|\\s*\\(?required\\)?)+\\s*$/iu, "")', "", f"{VITEST} test/misfills.test.ts", "Name *"),
    ("passport hint stripped from any name label", f"{ENG}/src/schema/secrets.ts", "NAME_LABEL.test(raw) && !ASKS_FOR_ID.test(raw) ? raw.replace(PASSPORT_HINT, \"\") : raw", "NAME_LABEL.test(raw) ? raw.replace(/passport/giu, \"\") : raw", SECRETS, "stays protected beside a passport hint"),
    ("guard hook removed from settings", ".claude/settings.json", "scripts/heldout-guard.mjs", "scripts/noop.mjs", REPOCHK, "held-out guard hook is missing"),
    ("deny rule removed from settings", ".claude/settings.json", "Read(/packages/engine/fixtures/heldout/*.html)", "Read(/nothing)", REPOCHK, "held-out read deny rule is missing"),
    ("guard lets a shell glob through", "scripts/heldout-guard.mjs", "heldout\\/[\\w*-]+\\.json\\b", "heldout\\/[\\w*-]+\\.[\\w*]+", REPOCHK, "held-out guard"),
    ("CNSaveRequest call added", "packages/VaultKit/Sources/VaultKit/Import/ContactsImporter.swift", None, "\nfunc mutant() { _ = CNSaveRequest() }\n", REPOCHK, "Contacts is read-only"),
    ("device UDID added", "README.md", None, "\nDevice 0000" + "8150-00" + "1122334455667E\n", REPOCHK, "device UDID: README.md"),
    ("home path added", "docs/USER-STUDY.md", None, "\nSee /Us" + "ers/someone/notes.txt\n", REPOCHK, "absolute home path: docs/USER-STUDY.md"),
    ("doc path goes stale", "README.md", "swift test --package-path packages/VaultKit", "swift test --package-path Packages/VaultKit", REPOCHK, "does not exist: README.md: Packages/VaultKit"),
]

results = []
for name, file, old, new, cmd, expect in M:
    path = REPO / file
    original = path.read_text()
    if old is None:
        path.write_text(original + new)
    else:
        assert old in original, f"{name}: target text not found"
        path.write_text(original.replace(old, new))
    try:
        run = subprocess.run(cmd, cwd=REPO, shell=True, capture_output=True, text=True)
    finally:
        path.write_text(original)
    out = run.stdout + run.stderr
    fired = run.returncode != 0 and expect in out
    results.append((name, fired))
    print(("FIRES   " if fired else "MISSED  ") + name + ("" if fired else f"  (rc={run.returncode})\n{out[-800:]}"))

link = REPO / "docs" / "outside"
os.symlink("/etc/hosts", link)
try:
    run = subprocess.run(REPOCHK, cwd=REPO, shell=True, capture_output=True, text=True)
finally:
    link.unlink()
fired = run.returncode != 0 and "symlink leaves the repo: docs/outside" in run.stderr
results.append(("symlink out of the repo", fired))
print(("FIRES   " if fired else "MISSED  ") + "symlink out of the repo")

print(f"{sum(f for _, f in results)}/{len(results)} mutations caught")
