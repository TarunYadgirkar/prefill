#!/usr/bin/env zsh
set -euo pipefail
cd "$(dirname "$0")/.."

pnpm --filter @prefill/extension build
xcodegen generate

xcodebuild -project Prefill.xcodeproj \
  -scheme Prefill \
  -configuration Personal \
  -destination 'generic/platform=iOS Simulator' \
  build

xcodebuild -project Prefill.xcodeproj \
  -scheme PrefillMac \
  -configuration Personal \
  -destination 'platform=macOS' \
  build
