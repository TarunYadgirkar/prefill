# Prefill

Typed personal vault, whole-form compiler, and Stage & Commit autofill for Safari (iPhone + Mac) and Chromium (Chrome, Arc, Brave, Edge).

## What Changed

- **Typed Vault instead of Contacts hacks:** `VaultDocument` v1 stores structured `identity`, `education`, `experience`, `workAuth` (scoped by jurisdiction), `links`, `resumes` (PDF blobs), and reusable `facts`. Syncs over private CloudKit (`VaultV2` and `ApplicationsV2` zones in `iCloud.com.tarunyadgirkar.prefill`). `CNContactStore` is read-only for one-tap import (including legacy `Prefill · <Name>` cards); your Apple Contact card is never modified.
- **Whole-Form Graph + Named ATS Adapters:** `@prefill/engine` parses forms into a section-aware graph (`FormGraph`) with explicit adapters for Greenhouse, Ashby, Lever, Workable, Tally, Airtable, and Luma, plus strict entity boundaries (`other_person`, `signature`, conditional follow-ups).
- **Stage & Commit Receipt:** Click a field for the ranked Field Picker, click `Fill N` on the split pill for one-tap fill, or click `Review ▾` to inspect every value, cycle emails or Resume PDFs, answer remaining `Needs You` questions inline (with `Save to Vault`), and commit or undo cleanly.
- **Applications + Google Sheets:** Captures submitted applications (with secrets stripped), syncs them via CloudKit, exports CSV, and sends deduplicated rows to Google Sheets via Apps Script (`scripts/sheet/Code.gs`) or Google OAuth.

## Install

Requirements: Xcode 27+, `pnpm`, `xcodegen`, and your paid Apple Developer team (`5AKJYZ7USP`).

**Mac (Menu bar app + Mac Safari + Chrome/Arc host):**

```bash
zsh scripts/install-mac.sh
```

Then open **Prefill** in the menu bar:
1. Click **Import Contacts** (read-only import of your card and any legacy Prefill card).
2. Enable **Prefill** in Safari Settings -> Extensions.
3. For Chrome/Arc: click **Copy Chrome Folder**, open `chrome://extensions` or `arc://extensions`, turn on Developer mode, click **Load unpacked**, and paste. The native messaging host (`com.tarunyadgirkar.prefill`) installs automatically.

**iPhone (App + iOS Safari + Keyboard):**

```bash
zsh scripts/install-device.sh <device-udid>
```

## Develop & Verify

```bash
pnpm check
pnpm --filter @prefill/extension test:e2e
swift test --package-path packages/VaultKit
zsh scripts/build-all.sh
```

`pnpm check` is typecheck, unit tests, the held-out accuracy score, the extension build and the repo checks.
