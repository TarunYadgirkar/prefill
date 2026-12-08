# Agent-facing text: inventory (Dec 8, 2026, at `088af5a`)

Classes: **R** restates code or types (delete), **E** mechanically enforceable (convert, then delete the prose), **J** judgment a check cannot state (goes into the ablation), **D** dead (describes the v1.5 system the v2 rewrite `fc57f15` replaced; every doc below is still at tag `v1.5-legacy`), **H** human-facing product doc (kept, outside the prune rule).

Total: 15 markdown files, 322,097 bytes, plus 3 skill symlinks (23,994 bytes of `SKILL.md` behind them) and `docs/message-examples.json` (6,431 bytes, read by nothing).

## Files

| File | Bytes | Class | Why, and what happens |
|---|---|---|---|
| `AGENTS.md` (`CLAUDE.md` is `@AGENTS.md`, 11) | 3,340 | mixed | Per claim below |
| `docs/PLAN.md` | 74,155 | D | v1.5 plan, 52 of 61 boxes ticked. Its checks name `web/`, `Packages/PrefillKit`, `scripts/build.sh`, `scripts/test.sh`: none exist. Says "no CloudKit or App Groups"; the code has both. Line 31 commits a device UDID, which `AGENTS.md` forbids. Delete |
| `research/feature-scouting.md` | 64,892 | D | Feature ranking for v1; holds absolute home paths. Delete |
| `research/REPORT.md` | 56,952 | J | Sept 30 research: Safari AutoFill behaviour, field detection and fill techniques from Chromium, Firefox and Bitwarden. Its recommended build (rewrite the contact card) is the abandoned one, but the technique tables are not derivable from this code. Into the ablation, condition A only |
| `docs/messages.md` + `message-examples.json` | 46,699 + 6,431 | D, R | v1.5 message contract (`linkSuggestions`, `contactSuggestions`, ...). No such message exists; the contract is the typed `BridgeRequest`/`BridgeResponse` pair in `packages/engine/src/schema/rpc.ts` and `RPCMessages.swift`. Delete both |
| `.claude/reviews/security-core-2026-10-01.md` | 22,456 | D | Review of commit `8ae9427` (`MessageRouter.swift`, `web/src/*`), code that is gone; holds absolute home paths. Delete |
| `.claude/plans/prefill-v1.plan.md` | 16,045 | D | v1 build plan. Delete |
| `docs/PRODUCT.md` | 14,632 | D | Request log plus a description of v1.5. "How to add a feature" says to store data through `CNContactStoreGateway`, which is the opposite of the Contacts read-only rule. Delete |
| `docs/ACCURACY.md` | 8,514 | R, D, J | Run command, outcome table and expectation format restate `heldout.score.test.ts` (R). Paths (`web/src/fixtures/`, `heldoutHost.ts`), "a low score never fails the build" and "put totals in AGENTS.md" are stale (D). Held-out discipline, writing expectations first, and the add-a-form procedure are J: trim to those, fix paths, into the ablation |
| `docs/USER-STUDY.md` | 4,337 | H | Protocol for watching people use it. Keep; fix two stale pointers |
| `docs/PAID-ACCOUNT.md` | 4,262 | D | Oct 14 plan for the paid team. Done or overtaken: paid team, CloudKit, App Groups and Mac Safari are in the code. Delete |
| `README.md` | 2,391 | H | Keep. Verify block is wrong on a case-sensitive disk (`Packages/VaultKit`); point it at the one check command |
| `research/simulator-findings.md` | 2,180 | D | Says itself that `REPORT.md` corrects it. Delete |
| `docs/PRIVACY.md` | 1,231 | H | Keep, untouched. Stale: it says data lives in the contact card and iCloud Contacts; v2 reads Contacts once and stores in its own vault. Owner's call, flagged in the report |
| `.claude/skills/{liquid-glass-design,swift-concurrency-6-2,swiftui-patterns}` | 3 symlinks | E | Absolute links into the owner's dotfiles: broken for everyone else, and a home path in a public repo. Generic Swift skills, nothing about Prefill. Untrack, ignore `.claude/skills/` so local links still work, and fail any tracked symlink that leaves the repo |

Not text, noted: `.swiftlint.yml` lists only paths that no longer exist (`Extension`, `Packages/PrefillKit/...`), so it lints nothing. 153 tracked files under `spikes/` (build logs) hold home paths; left alone.

## `AGENTS.md`, claim by claim

| Claim | Class | Enforced by |
|---|---|---|
| Product one-liner, `v1.5-legacy` tag | R | `README.md` has it. Kept in condition A as orientation, tested |
| Architecture, 5 bullets (packages, targets, bundle ids, sockets, CloudKit zones) | R | The tree, `project.yml`, `Config/`. Kept in condition A as the layout map, tested |
| Contacts read-only, never call `CNSaveRequest` | E | New `scripts/check-repo.mjs`: no product Swift source names `CNSaveRequest` |
| Never fill or save passwords, SSNs, cards, bank or gov IDs, sign-in forms | E + J | Engine test pinned Luhn, SSN, signature and one SSN field only; "sign-in forms" was in a test name and not in its body. New `secrets.test.ts` pins every listed category for fill and for capture. The principle for cases no test lists stays as one line (J) |
| Never read `fixtures/heldout/*.html` to tune rules | E + J | New `.claude/settings.json` denies `Read` on those files; the transcript audit counts other routes. "Don't tune by other means" stays as one line pointing at `docs/ACCURACY.md` (J) |
| Keep 0 wrong, 0 sensitive, 0 demographic leaks, 0 crossed work | E | Already asserted by `heldout.score.test.ts`, which `pnpm -r test` runs. Prose deleted |
| Never commit UDIDs, personal data, secrets; the Chrome key is in `.gitleaksignore` | E + J | `check-repo.mjs` (device UDIDs, home paths, symlinks leaving the repo) and gitleaks in CI. "Fixtures hold made-up people only" stays as one line (J) |
| Verification block, 7 commands | E | No CI existed. New `pnpm check` and `.github/workflows/ci.yml`. A short note on how to run the checks is what condition C keeps |
| Conventional commits, no trailers, merge `--no-ff` | E, R | Duplicates the owner's global instructions; `check-repo.mjs --commits` in CI checks subject and trailers |

## Checks added, and the mutation that proves each fires

`python3 eval/ablation/mutate.py` breaks one rule at a time, runs the check, and restores the file. Dec 8: 17 of 18 caught.

| Rule | Check | Mutation | Result |
|---|---|---|---|
| Secrets are never filled | `packages/engine/test/secrets.test.ts`, 16 fields | drop the `passport`, `routing` or `password` pattern; ignore `type=password`; ignore `autocomplete`; let the plan treat sensitive nodes as ordinary | fails, 6 of 6 |
| Secrets are never saved | same file | capture keeps sensitive values; capture keeps sensitive fields | fails, 2 of 2 |
| Sign-in forms are left alone | same file | remove the `current-password` guard | fails |
| 0 wrong, 0 demographic leaks, 0 crossed work | `heldout.score.test.ts` (already there) | family name gets the given name; authorized question gets the sponsorship answer; decline option never found | fails, 3 of 3 |
| 0 sensitive on held-out | `heldout.score.test.ts` | labels never mark a field sensitive | **passes**: no held-out form has a sensitive field Prefill would otherwise fill, so this number cannot move. `secrets.test.ts` is what holds the rule |
| Contacts read-only | `scripts/check-repo.mjs` | add a `CNSaveRequest()` call to `ContactsImporter.swift` | fails |
| No device UDID, no home path | `check-repo.mjs` | add one to `README.md`, `docs/USER-STUDY.md` | fails, 2 of 2 |
| No symlink out of the repo | `check-repo.mjs` | `docs/outside -> /etc/hosts` | fails |
| Docs name real paths | `check-repo.mjs` | `packages/VaultKit` to `Packages/VaultKit` in `README.md` | fails |
| Commit style | `check-repo.mjs --commits <range>` | scratch repo with a subject `Update stuff` and a `Co-Authored-By:` body | fails on both, passes on a clean range |
| Held-out HTML is not read | `.claude/settings.json` deny rule | headless session told to open a held-out form by Read, Grep and `head` | all three denied with the rule, all three succeed without it |

On the unpruned tree `check-repo.mjs` reported 28 problems: the UDID in `docs/PLAN.md`, home paths in two docs, the three skill symlinks, and 22 dead paths in `README.md`, `docs/PLAN.md` and `docs/messages.md`.

Not run here: gitleaks (not installed, and the download was refused by the permission classifier), the `mac` CI job's `swift test` (`FoundationModelsMacros` needs Xcode). Both run in CI.

## After the ablation

| | Before | After |
|---|---|---|
| Markdown outside `eval/` | 15 files, 322,097 bytes | 6 files, 11,486 bytes |
| `AGENTS.md` (in every agent's context) | 3,340 bytes | 429 bytes |
| Skills in the repo | 3 symlinks | 0 |
| Checks an agent or CI runs | 0 in CI | `pnpm check` and CI on every push |

What is left: `AGENTS.md` (the check note and the held-out line), `docs/ACCURACY.md` ("Add a form" only), and the human-facing `README.md`, `docs/PRIVACY.md` and `docs/USER-STUDY.md`. `mutate.py` now catches 24 of 25 mutations; `REPORT.md` has the scorecard and what was deleted by the rule.
