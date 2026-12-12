#!/usr/bin/env zsh
set -euo pipefail
cd "$(dirname "$0")/.."

INSTALLED="/Applications/Prefill.app"
CHROME_EXT_DIR="$PWD/Chrome Extension"

pnpm --filter @prefill/extension build
xcodegen generate

xcodebuild -project Prefill.xcodeproj \
  -scheme PrefillMac \
  -configuration Personal \
  -destination 'platform=macOS' \
  -derivedDataPath build/mac \
  -allowProvisioningUpdates \
  build

# Copy next to the old app first: a running browser host relaunches Prefill on demand, and a half-copied
# bundle fails its signature check. The swap below leaves only a moment with no app at the path.
STAGED="$PWD/build/mac/staged/Prefill.app"
rm -rf "$STAGED" && mkdir -p "${STAGED:h}"
ditto build/mac/Build/Products/Personal/Prefill.app "$STAGED"

osascript -e 'quit app id "com.tarunyadgirkar.prefill.mac"' 2>/dev/null || true
osascript -e 'quit app id "com.tarunyadgirkar.prefill.clean.mac"' 2>/dev/null || true
pkill -f "$INSTALLED/Contents/MacOS/prefill-host" 2>/dev/null || true
sleep 1
rm -rf /Applications/PrefillClean.app "$INSTALLED"
mv "$STAGED" "$INSTALLED"
rm -f ~/Library/Application\ Support/Google/Chrome/NativeMessagingHosts/com.tarunyadgirkar.prefill.clean.json
rm -f ~/Library/Application\ Support/Arc/User\ Data/NativeMessagingHosts/com.tarunyadgirkar.prefill.clean.json

# Unregister any stale build-directory Safari extensions so Safari sees only /Applications/Prefill.app
while IFS= read -r appex; do
  [[ -n "$appex" && "$appex" != "$INSTALLED/"* ]] && pluginkit -r "$appex" 2>/dev/null || true
done < <(pluginkit -m -v -D 2>/dev/null | grep -i 'com.tarunyadgirkar.prefill.mac.safari' | awk '{print $NF}')
pluginkit -a "$INSTALLED/Contents/PlugIns/PrefillSafariMac.appex" 2>/dev/null || true

# Mirror the Chrome extension to a plain folder outside the .app bundle for easy Load Unpacked
rm -rf "$CHROME_EXT_DIR"
ditto "$INSTALLED/Contents/Resources/ChromeExtension" "$CHROME_EXT_DIR"

open "$INSTALLED"

echo ""
echo "Prefill is installed at $INSTALLED and running in your menu bar."
echo "For Chrome or Arc: open chrome://extensions (or arc://extensions), enable Developer mode, click Load unpacked, and select:"
echo "  $CHROME_EXT_DIR"
