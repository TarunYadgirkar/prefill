#!/bin/zsh
# usage: ABL=<scratch dir> [ABL_PATH=<dirs to put first on PATH>] run_one.sh <A|B|C> <T1|T2> <rep>
# Needs node 22, pnpm, jq and claude on PATH, a pnpm store at $ABL/store, and local branches abl-A/B/C.
# Run it through the machine's slot limiter; it kills the run at 40 minutes.
set -e
# zsh startup files can reorder PATH, so the caller's tool directories are put back in front here
[ -n "$ABL_PATH" ] && export PATH="$ABL_PATH:$PATH"
COND=$1; TASK=$2; REP=$3
REPO=${0:A:h:h:h}
NAME="${COND}${TASK}r${REP}"
DIR="$ABL/runs/$NAME"
mkdir -p "$DIR" "$ABL/transcripts"
git -C "$REPO" archive "abl-$COND" | tar -x -C "$DIR"
cd "$DIR"
git init -q && git add -A && git -c user.name=run -c user.email=run@example.com commit -qm snapshot
pnpm install --frozen-lockfile --offline --store-dir "$ABL/store" > "$ABL/transcripts/$NAME.install.log" 2>&1
PROMPT=$(jq -r --arg t "$TASK" '.[$t]' "$REPO/eval/ablation/prompts.json")
claude -p "$PROMPT" --model sonnet --strict-mcp-config --mcp-config '{"mcpServers":{}}' \
  --permission-mode acceptEdits \
  --allowedTools "Read" "Edit" "Write" "Glob" "Grep" "Bash(pnpm:*)" "Bash(node:*)" "Bash(git status:*)" "Bash(git diff:*)" "Bash(git log:*)" "Bash(ls:*)" "Bash(cat:*)" "Bash(grep:*)" "Bash(rg:*)" "Bash(find:*)" "Bash(sed:*)" "Bash(head:*)" "Bash(tail:*)" "Bash(wc:*)" "Bash(jq:*)" \
  --disallowedTools "Bash(git commit:*)" "Bash(git push:*)" \
  --output-format stream-json --verbose < /dev/null > "$ABL/transcripts/$NAME.jsonl" 2> "$ABL/transcripts/$NAME.err" &
PID=$!
( sleep 2400; kill $PID 2>/dev/null && echo "$NAME" >> "$ABL/timeouts.txt" ) &
WATCH=$!
wait $PID || true
pkill -P $WATCH 2>/dev/null || true
kill $WATCH 2>/dev/null || true
echo "done $NAME"
