#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
node tests/core.test.cjs
node tests/ui-copy.cjs
node --test tests/phase0.test.cjs tests/feedback.test.mjs
(
 cd apps/desktop
 npm ci --ignore-scripts --no-audit --no-fund
 npm run build
 cd src-tauri
 cargo fmt --check
 cargo test --locked
 cargo build --locked
)
if [ "${ADE_WINDOW_TESTS:-0}" = 1 ]; then
 node tests/clean-workspace.cjs
 node tests/desktop-smoke.cjs
 node tests/feedback-smoke.mjs
fi
