---
name: verify
description: Prove a Prefill change works by running it, not only its unit tests. Use after changing the engine, extension, iOS app, keyboard, Mac app or VaultKit, before saying the change is done, and when asked to verify, test or check Prefill.
---

# Verify Prefill

1. Run the automated checks.
2. Drive each surface the change touches (table below).
3. Try to break what changed.
4. Report what you ran, what you saw, and what you did not exercise.

## 1. Automated checks

```bash
.claude/skills/verify/checks.sh             # everything, about a minute
.claude/skills/verify/checks.sh --no-xcode  # skips the app builds
```

Logs and fresh e2e screenshots land in `build/verify/`. Open the screenshots after any UI change: the e2e run asserts values, not looks.

The e2e run mounts the content script in a page with a fake transport. It does not test the manifest, the background worker, native messaging or Safari. `test:installed` tests the first three: it installs the built extension in a headless Chromium, with stand-ins for the Mac helper and app. `ONLY='^38' pnpm --filter @prefill/extension test:installed` runs one case.

## 2. Which surfaces to drive

| Changed | Drive |
| --- | --- |
| `packages/engine`, `packages/extension` | Safari on the simulator |
| `App`, `AppCloud`, `SharedUI` | iOS app |
| `Keyboard` | Keyboard, with full access off and on |
| `packages/VaultKit` | iOS app, Safari and keyboard: all three read its files |
| `SafariIOS` | Safari on the simulator |
| `MacApp`, `MacHost`, `SafariMac`, `packages/VaultKit/Sources/VaultKit/MacRelay` | See "Mac" |

## 3. Simulator

Use a simulator with no Apple Account. The app pushes its vault to iCloud on launch, so test data on a signed-in one would sync into a real vault. `seed-vault.mjs` refuses if it finds an account.

Launch `build/verify-ios/Build/Products/Personal-iphonesimulator/Prefill.app` once, then load the made-up Alex Rivera vault (3 emails, 2 phones, no resume; replaces whatever is there):

```bash
node .claude/skills/verify/seed-vault.mjs <simulator-udid>
```

**iOS app.** Vault tab shows "Alex Rivera, 12 items". The badge says "iCloud off", since the simulator has no account. Add an email, relaunch, and check it is still there. It must also be in both `vault-v2.json` and `keyboard-v2.json`:

```bash
xcrun simctl get_app_container <simulator-udid> com.tarunyadgirkar.prefill.dev groups
```

**Delete.** Settings, Delete All Prefill Data, Delete Everything. Neither container may still hold a vault value. Reseed afterwards.

**Safari.**
1. Settings app, Apps, Safari, Extensions, Prefill, Allow Extension.
2. Serve the test form: `python3 -m http.server 8791 --bind 127.0.0.1 --directory packages/extension/e2e/pages`
3. `xcrun simctl openurl <simulator-udid> http://127.0.0.1:8791/application.html`
4. First time: page menu, Prefill, Allow for One Day, then load the page again.
5. The pill says "Fill 13". Tapping Email lists every saved email, including one just added in the app.
6. Fill, then compare every field with Alex's values. The resume and "Why do you want to intern" stay empty.
7. Undo empties them all. The "Filled 13 · Undo" pill hides itself after a few seconds, so tap Undo straight after Fill.

**Keyboard.** Settings app, Apps, Prefill, Keyboards, turn on Prefill. Focus a field, hold the globe key, pick Prefill.
- Full access off: only "Turn on Allow Full Access", no vault values.
- Full access on: chips show the vault. Tapping one types it and returns to the previous keyboard. Check the chips are on screen before tapping: the keyboard can take seconds to start, and earlier taps are lost. After reinstalling the app, restart Safari or it keeps the old keyboard.
- Password field: iOS shows its own keyboard instead, so no vault values.

Settings scrolls with momentum. Wait for it to settle before tapping, or the tap lands on another row.

## 4. Mac

`checks.sh` proves the Mac app builds. Going further needs `scripts/install-mac.sh`, which quits and replaces the Prefill in `/Applications` that Tarun uses with his real vault. Ask first. Never seed or delete data there.

## 5. Try to break it

Pick what fits the change:
- Form: two people's fields on one page, a field added after load, an already filled field, an iframe, dark mode, landscape.
- Data: empty vault, one email, a very long value, emoji, a phone with a country code.
- Must never be filled: passwords, one-time codes, card numbers, SSN, signatures, someone else's details.
- Fill twice, undo twice, edit a filled field and then undo.

Fixing a wrong fill: reproduce it in a regular test in `packages/engine/test`. Never open the held-out forms (`AGENTS.md`).

## Clean up

Stop the form server and uninstall the app (`xcrun simctl uninstall <simulator-udid> com.tarunyadgirkar.prefill.dev`), which also removes the test vault and the extension permissions. `git status` should show only your change.
