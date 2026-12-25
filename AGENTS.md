# Working on Prefill (v2)

## Checks

`pnpm check` runs typecheck, the unit tests, the held-out score, the extension build and `scripts/check-repo.mjs`. CI runs it on every push. Not part of it: `pnpm --filter @prefill/extension test:e2e` and `test:installed` (need a local Chromium), and `swift test --package-path packages/VaultKit` and `zsh scripts/build-all.sh` (need Xcode).

Never read `packages/engine/fixtures/heldout/*.html` to tune rules.
