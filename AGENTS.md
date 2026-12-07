# Working on Prefill (v2)

Prefill is a local-first typed personal vault, whole-form compiler, and Stage & Commit autofill system for Safari (iPhone + Mac) and Chromium (Chrome, Arc, Brave, Edge). Legacy v1.5 is tagged `v1.5-legacy`.

## Architecture

- **`packages/engine`** (`@prefill/engine`): Typed `VaultDocument` schema, section-aware `FormGraph` parser, named ATS adapters (Greenhouse, Ashby, Lever, Workable, Tally, Airtable, Luma), typed projection compiler (`compileFillPlan`), DOM/combobox/file actuators, and submission capture.
- **`packages/extension`** (`@prefill/extension`): Closed Shadow-DOM Field Picker, Split Pill (`Fill N` / `Review ▾`), Stage & Commit drawer, `GestureGate` (trusted user gesture required), popup, and persistent native messaging bridge (`com.tarunyadgirkar.prefill`). Builds to `dist/chromium` and `dist/safari`.
- **`packages/VaultKit`**: Swift 6 shared package: `VaultDocument`, `VaultStore` (`vault-v2.json`, `applications-v2.json`, `google-sheet-v2.json`, `ResumesV2`, `keyboard-v2.json`), `SecretGuard`, read-only `ContactsImporter` (never calls `CNSaveRequest`), read-only `LegacyPrefillMigrator` (one-time import from `~/Library/Application Support/Prefill/`), `VaultIntelligence` (`FoundationModels`), `ApplicationSheet`, `GoogleSheetsOAuth`, and `BridgeDispatcher`.
- **`App/` + `SafariIOS/` + `Keyboard/`**: iOS app (`com.tarunyadgirkar.prefill.dev` in Personal, `com.tarunyadgirkar.prefill` in AppStore), iOS Safari Web Extension, and iOS Keyboard extension sharing App Groups via `Info.plist` keys `PrefillAppGroup` and `PrefillKeyboardGroup`.
- **`MacApp/` + `SafariMac/` + `MacHost/` + `MacShared/`**: macOS menu bar app + Vault window (`com.tarunyadgirkar.prefill.mac`). `AppDelegate` boots relays, legacy migration, and CloudKit immediately on launch. Chrome/Arc native host (`prefill-host`) connects over `~/Library/Application Support/PrefillV2/chrome-v2.sock`; sandboxed Mac Safari extension connects over `5AKJYZ7USP.prefill/safari-v2.sock`. Both verify peer team signature (`5AKJYZ7USP`) via `LOCAL_PEERTOKEN` + `SecCodeCheckValidityWithErrors`.
- **`AppCloud/VaultCloudSync.swift`**: Private CloudKit `CKSyncEngine` syncing `VaultV2` (vault JSON + `CKAsset` resume PDFs) and `ApplicationsV2` (50-record chunked batches) in `iCloud.com.tarunyadgirkar.prefill`.

## Safety & Accuracy Rules

- **Contacts is strictly read-only:** Never call `CNSaveRequest`.
- **Secrets:** Never fill or save passwords, SSNs, card numbers (Luhn), bank/gov IDs, or sign-in forms (`current-password`).
- **Held-out benchmark:** Never read `packages/engine/fixtures/heldout/*.html` to tune rules. Run `pnpm --filter @prefill/engine score` and keep `0 wrong, 0 sensitive, 0 demographic leaks, 0 crossed work`.
- **Public repo:** Never commit personal UDIDs, personal data, or secrets. The public Chrome extension key in `packages/extension/manifests/chromium.json` is listed in `.gitleaksignore`.

## Verification

```bash
pnpm -r typecheck
pnpm -r test
pnpm --filter @prefill/engine score
pnpm --filter @prefill/extension build
pnpm --filter @prefill/extension test:e2e
swift test --package-path packages/VaultKit
zsh scripts/build-all.sh
```

## Commits

Conventional commits, short imperative subjects, no `Co-Authored-By:` or `Generated with` trailers. Merge with `--no-ff` into `main` and push.
