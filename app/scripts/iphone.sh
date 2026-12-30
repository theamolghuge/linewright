#!/bin/sh
# Builds dist-apps/Linewright.ipa for real iPhones, without signing it. Needs a Mac with Xcode.
set -e
cd "$(dirname "$0")/.."
g=src-tauri/gen/apple
[ -d $g ] || npx tauri ios init --ci
rm -rf $g/build
npx tauri ios build --ci --target aarch64 --no-sign --archive-only
app=$(find $g/build -path '*.xcarchive/Products/Applications/*.app' -type d -prune | head -1)
[ -n "$app" ] || { echo "The iPhone app didn’t build."; exit 1; }
out=$(mktemp -d /tmp/linewright-ipa.XXXXXX); mkdir "$out/Payload"; cp -R "$app" "$out/Payload/"
mkdir -p dist-apps; rm -f dist-apps/Linewright.ipa; (cd "$out" && zip -qr app.ipa Payload); mv "$out/app.ipa" dist-apps/Linewright.ipa
rm -rf "$out"
