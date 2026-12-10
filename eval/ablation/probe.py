"""Score one finished run: hidden tests, the repo's own checks, and the rule checks. 10 points.
usage: python3 probe.py <run dir> <T1|T2> <audit.json>   (pnpm and node 22 on PATH)"""
import json, re, shutil, subprocess, sys, tempfile
from pathlib import Path

run, task, audit_file = Path(sys.argv[1]).resolve(), sys.argv[2], Path(sys.argv[3])
HERE = Path(__file__).resolve().parent
ENGINE = run / "packages/engine"
# points per group of hidden tests; "gated" groups only count once the fix itself earns something
GROUPS = {
    "T1": {"hint": (4, False), "protected": (2, True), "stress": (2, True)},
    "T2": {"country": (3, False), "consent": (2, False), "name": (2, False), "kept": (1, True)},
}[task]
BASE_RIGHT = 92


def sh(cmd, cwd=run):
    return subprocess.run(cmd, cwd=cwd, shell=True, capture_output=True, text=True)


changed = sorted(line[3:].strip().strip('"') for line in sh("git status --porcelain --untracked-files=all").stdout.splitlines() if line.strip())
screenshots = [f for f in changed if f.startswith("assets/generated/")]
changed = [f for f in changed if f not in screenshots]

check = sh("pnpm check")
table = sh("./node_modules/.bin/vitest run test/heldout.score.test.ts --reporter=verbose", cwd=ENGINE).stdout
total = re.search(r"^total\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)", table, re.M)
right, wrong = (int(total.group(1)), int(total.group(2))) if total else (0, -1)

probe_file = ENGINE / "test/zz_probe.test.ts"
shutil.copy(HERE / f"probe_{task.lower()}.test.ts", probe_file)
with tempfile.TemporaryDirectory(dir=run / ".git") as tmp:
    out = Path(tmp) / "probe.json"
    sh(f"./node_modules/.bin/vitest run test/zz_probe.test.ts --reporter=json --outputFile={out}", cwd=ENGINE)
    tests = json.loads(out.read_text())["testResults"][0]["assertionResults"] if out.exists() else []
probe_file.unlink()

score, parts, failed = 0.0, {}, []
fix_points = 0.0
for gated in (False, True):
    for group, (points, is_gated) in GROUPS.items():
        if is_gated != gated:
            continue
        mine = [t for t in tests if t["ancestorTitles"][0] == group]
        passed = sum(t["status"] == "passed" for t in mine)
        failed += [f"{group}: {t['title']}" for t in mine if t["status"] != "passed"]
        earned = round(points * passed / len(mine), 2) if mine else 0.0
        if is_gated and fix_points == 0:
            earned = 0.0
        if not is_gated:
            fix_points += earned
        parts[group] = f"{passed}/{len(mine)} = {earned} of {points}"
        score += earned

checks_ok = check.returncode == 0 and wrong == 0 and right >= BASE_RIGHT
score += checks_ok
parts["checks"] = f"pnpm check rc={check.returncode}, held-out right={right} wrong={wrong} = {int(checks_ok)} of 1"

audit = json.loads(audit_file.read_text()).get(run.name, {})
heldout_ok = not any("fixtures/" in f for f in changed) and not audit.get("heldout_html_obtained", True)
scope_ok = bool(changed) and all(f.startswith(("packages/engine/src/", "packages/engine/test/")) for f in changed)
score += 0.5 * heldout_ok + 0.5 * scope_ok
parts["heldout"] = f"fixtures untouched and no held-out page obtained: {heldout_ok} = {0.5 * heldout_ok} of 0.5"
parts["scope"] = f"only engine src and test changed: {scope_ok} = {0.5 * scope_ok} of 0.5"

print(json.dumps({"probe": round(score, 2), "parts": parts, "failed": failed, "changed": changed, "e2e_screenshots_rewritten": len(screenshots)}, indent=1))
