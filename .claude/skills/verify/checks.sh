#!/usr/bin/env zsh
# Every automated check, in parallel. usage: checks.sh [--no-xcode]. Logs and e2e screenshots go to build/verify/.
set -uo pipefail
cd "$(dirname "$0")/../../.."
OUT=build/verify
SHOTS=(assets/generated/prefill-{picker-light,stage-drawer-light,stage-drawer-dark,popup-light}.png)
mkdir -p $OUT
failed=0
typeset -A pids

start() {
  local name=$1; shift
  "$@" > $OUT/$name.log 2>&1 &
  pids[$name]=${!}
}
finish() {
  for name in ${(k)pids}; do
    if wait $pids[$name]; then echo "ok    $name"; else echo "FAIL  $name  ($OUT/$name.log)"; failed=1; fi
  done
  pids=()
}

git diff --quiet -- $SHOTS && restore=1 || restore=0

# Both browser runs and both apps read dist/, so it is built once here and `pnpm check`, which rebuilds it, is split up.
start extension-build pnpm --filter @prefill/extension build
finish
(( failed )) && exit 1

start typecheck pnpm -r typecheck
start engine-tests pnpm --filter @prefill/engine test
start extension-tests pnpm --filter @prefill/extension test
start repo-rules node scripts/check-repo.mjs
start e2e pnpm --filter @prefill/extension test:e2e
start installed-extension pnpm --filter @prefill/extension test:installed
start vaultkit swift test --package-path packages/VaultKit
finish

cp $SHOTS $OUT/
(( restore )) && git checkout -q -- $SHOTS

if [[ "${1:-}" != "--no-xcode" ]]; then
  xcodegen generate -q || exit 1
  start ios-build xcodebuild -quiet -project Prefill.xcodeproj -scheme Prefill -configuration Personal \
    -destination 'generic/platform=iOS Simulator' -derivedDataPath build/verify-ios build
  start mac-build xcodebuild -quiet -project Prefill.xcodeproj -scheme PrefillMac -configuration Personal \
    -destination 'platform=macOS' -derivedDataPath build/verify-mac build
  finish
  # Building registers a second Prefill extension with the Mac's Safari, next to the installed one.
  pluginkit -r "$PWD/build/verify-mac/Build/Products/Personal/Prefill.app/Contents/PlugIns/PrefillSafariMac.appex" 2>/dev/null
fi
exit $failed
