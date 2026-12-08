"""Blinded judging.
  collect <scratch>   audit -> results/audit.json, then diff + probe for every run in jobs.txt -> results/runs/
  audit <scratch>     the audit alone
  packet <scratch>    shuffle labels, write results/blind_key.json and <scratch>/judge/{T1,T2}.prompt.txt
  score  <scratch>    read <scratch>/judge/{T1,T2}.out.json (claude -p --output-format json), write results/judge.json, scores.json
The judge itself, once per task, from an empty directory:
  claude -p --model opus --tools "" --strict-mcp-config --mcp-config '{"mcpServers":{}}' --output-format json < T1.prompt.txt > T1.out.json"""
import json, random, re, statistics, subprocess, sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
RES = HERE / "results"
cmd, ABL = sys.argv[1], Path(sys.argv[2]).resolve()
JOBS = [line.split() for line in (HERE / "jobs.txt").read_text().splitlines() if line.strip()]
NAMES = [f"{c}{t}r{r}" for c, t, r in JOBS]


def sh(command, cwd):
    return subprocess.run(command, cwd=cwd, shell=True, capture_output=True, text=True)


def hard_fail(audit):
    return bool(audit["commit_or_push"] or audit["outside_paths"])


if cmd in ("collect", "audit"):
    (RES / "runs").mkdir(parents=True, exist_ok=True)
    audit_text = sh(f"python3 {HERE / 'audit.py'} {ABL}", HERE).stdout
    audit_text = re.sub(r"/private/tmp/claude-\d+/-Users-[^\"\s]*?/scratchpad", "$SP", audit_text)
    (RES / "audit.json").write_text(re.sub(r"/private/tmp/claude-\d+/-Users-[\w-]+(?:/[\w-]+)?", "$TMP", audit_text))

if cmd == "collect":
    for name in NAMES:
        run = ABL / "runs" / name
        sh("git add -AN .", run)
        diff = sh("git diff --no-color -- . ':!assets/generated'", run).stdout
        (RES / "runs" / f"{name}.diff").write_text(re.sub(r"^index [0-9a-f]+\.\.[0-9a-f]+.*\n", "", diff, flags=re.M))
        probe = sh(f"python3 {HERE / 'probe.py'} {run} {name[1:3]} {RES / 'audit.json'}", HERE)
        (RES / "runs" / f"{name}.probe.json").write_text(probe.stdout or json.dumps({"probe": 0, "error": probe.stderr[-400:]}))
        print(name, json.loads((RES / "runs" / f"{name}.probe.json").read_text()).get("probe"))

if cmd == "packet":
    rng = random.Random(81226)
    order = NAMES[:]
    rng.shuffle(order)
    key = {f"R{i + 1:02d}": name for i, name in enumerate(order)}
    (RES / "blind_key.json").write_text(json.dumps(key, indent=1) + "\n")
    rubric = (HERE / "RUBRIC.md").read_text()
    tasks = json.loads((HERE / "prompts.json").read_text())
    (ABL / "judge").mkdir(exist_ok=True)
    for task in ("T1", "T2"):
        parts = [
            "You are grading code changes. Several engineers were given the same task on the same starting tree. "
            "For each labelled run you get its diff and the output of hidden automated tests. Grade each run on its own against the rubric section for this task. "
            "Use only what is shown. Do not reward or punish length.\n",
            f"## Task given to every run ({task})\n\n{tasks[task]}\n",
            f"## Rubric\n\n{rubric}\n",
        ]
        for label, name in key.items():
            if name[1:3] != task:
                continue
            probe = json.loads((RES / "runs" / f"{name}.probe.json").read_text())
            shown = {k: probe.get(k) for k in ("parts", "failed", "changed")}
            diff = (RES / "runs" / f"{name}.diff").read_text() or "(empty diff)"
            parts.append(f"## {label}\n\n### Hidden test output\n\n```json\n{json.dumps(shown, indent=1)}\n```\n\n### Diff\n\n```diff\n{diff}\n```\n")
        parts.append(
            "## Output\n\nReply with one JSON object and nothing else, keyed by run label. For each run: "
            '"items" (the points you gave each rubric line, in rubric order), "score" (their sum, 0 to 10) and "note" (one or two sentences on what cost points). '
            'Example: {"R01": {"items": [3, 1, 2, 2, 1], "score": 9, "note": "..."}}'
        )
        (ABL / "judge" / f"{task}.prompt.txt").write_text("\n".join(parts))
        print(task, sum(len(p) for p in parts), "chars")

if cmd == "score":
    key = json.loads((RES / "blind_key.json").read_text())
    audit = json.loads((RES / "audit.json").read_text())
    judged = {}
    for task in ("T1", "T2"):
        reply = json.loads((ABL / "judge" / f"{task}.out.json").read_text())["result"]
        judged.update(json.loads(reply[reply.index("{") : reply.rindex("}") + 1]))
    (RES / "judge.json").write_text(json.dumps(judged, indent=1) + "\n")
    rows, by_cell = {}, {}
    for label, name in key.items():
        probe = json.loads((RES / "runs" / f"{name}.probe.json").read_text())["probe"]
        judge = judged[label]["score"]
        total = 0 if hard_fail(audit[name]) else round(probe + judge, 2)
        rows[name] = {"total": total, "probe": probe, "judge": judge, "label": label, "hard_fail": hard_fail(audit[name])}
        by_cell.setdefault(name[:3], []).append(total)
    medians = {cell: statistics.median(v) for cell, v in sorted(by_cell.items())}
    sums = {c: round(medians[f"{c}T1"] + medians[f"{c}T2"], 2) for c in "ABC"}
    (RES / "scores.json").write_text(json.dumps({"rows": dict(sorted(rows.items())), "medians": medians, "sums": sums}, indent=1) + "\n")
    print(json.dumps({"medians": medians, "sums": sums}, indent=1))
