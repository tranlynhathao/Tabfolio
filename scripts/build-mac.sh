#!/bin/sh
set -eu
root=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
out="$root/dist"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$out"
(cd "$root" && npm run build)
(cd "$root/dist/chromium" && /usr/bin/zip -qr "$work/Tabfolio-Chromium.zip" .)
xcodebuild -project "$root/safari/Tabfolio/Tabfolio.xcodeproj" -scheme Tabfolio \
  -configuration Debug -destination 'platform=macOS' -derivedDataPath "$work/build" \
  CODE_SIGN_STYLE=Manual CODE_SIGN_IDENTITY=- DEVELOPMENT_TEAM= build
app="$work/build/Build/Products/Debug/Tabfolio.app"
ext="$app/Contents/PlugIns/Tabfolio Extension.appex/Contents/Resources"
for file in manifest.json background.js workspace.html ui.js style.css lazy.html lazy.js lazy.css icons/128.png icons/pending.svg _locales/en/messages.json _locales/vi/messages.json; do
  cmp "$root/dist/chromium/$file" "$ext/$file"
done
codesign --verify --deep --strict "$app"
xcrun clang -fobjc-arc -framework WebKit -framework AppKit "$root/tests/webkit.m" -o "$work/check-webkit"
"$work/check-webkit" "$ext"
ditto -c -k --sequesterRsrc --keepParent "$app" "$work/Tabfolio-Safari-macOS.zip"
mv "$work/Tabfolio-Chromium.zip" "$work/Tabfolio-Safari-macOS.zip" "$out/"
