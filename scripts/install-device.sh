#!/usr/bin/env zsh
set -euo pipefail
cd "$(dirname "$0")/.."

UDID="${1:-${PREFILL_DEVICE:-}}"
if [[ -z "$UDID" ]]; then
  xcrun devicectl list devices
  echo "\nusage: install-device.sh <device-id>  (or set PREFILL_DEVICE)" >&2
  exit 64
fi

pnpm --filter @prefill/extension build
xcodegen generate

xcodebuild -project Prefill.xcodeproj \
  -scheme Prefill \
  -configuration Personal \
  -destination "id=$UDID" \
  -derivedDataPath build/ios \
  -allowProvisioningUpdates \
  build

xcrun devicectl device install app --device "$UDID" build/ios/Build/Products/Personal-iphoneos/Prefill.app
