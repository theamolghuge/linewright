#!/bin/sh
# Drives a debug build in a scratch folder, then starts it again to check what comes back. Never touches real notes.
set -e
cd "$(dirname "$0")/.."
if [ "$1" != --skip-build ]; then npx tauri build --debug --no-bundle >/tmp/linewright-build.log 2>&1 || { grep -A8 -E "^(error|warning)" /tmp/linewright-build.log; exit 1; }; fi
home=$(mktemp -d /tmp/linewright-rust.XXXXXX)
# Build servers are slower, and have `timeout` where a Mac has only perl.
run() { if command -v timeout >/dev/null; then timeout 150 target/debug/linewright; else perl -e 'alarm 40; exec @ARGV' target/debug/linewright; fi; }
for mode in full relaunch again quit; do LINEWRIGHT_HOME="$home" LINEWRIGHT_SELFTEST=$mode run || bad=1; done
LINEWRIGHT_SIZE=390x800 LINEWRIGHT_HOME="$home/phone" LINEWRIGHT_SELFTEST=narrow run || bad=1
grep -rqs "typed just before quitting" "$home/Entries" && echo "quitting saves" || { echo "FAIL quitting lost text"; bad=1; }
rm -rf "$home"; exit ${bad:-0}
