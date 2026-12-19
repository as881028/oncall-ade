#!/bin/sh
set -eu
cd "$(dirname "$0")/../apps/desktop/src-tauri"
log=$(mktemp)
trap 'rm -f "$log"' EXIT
if ! cargo test --locked oncall_version -- --include-ignored --nocapture --test-threads=1 --color never >"$log" 2>&1; then
  cat "$log" >&2
  exit 1
fi
cat "$log"
# Cargo exits successfully even if a renamed filter matches no tests.
for id in 01 02 03 05 07 08; do
  grep -Fxq "OC-$id PASS" "$log" || { echo "Missing OC-$id result" >&2; exit 1; }
done
