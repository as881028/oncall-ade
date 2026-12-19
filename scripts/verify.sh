#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
node tests/core.test.cjs
node tests/ui-copy.cjs
node --test tests/model-template.test.cjs tests/phase0.test.cjs tests/feedback.test.mjs
(
 cd apps/desktop
 npm ci --ignore-scripts --no-audit --no-fund
 npm run build
 if [ "${ADE_PLATFORM_ONLY:-0}" != 1 ]; then sh ../../scripts/oncall-scenarios.sh; fi
 cd src-tauri
 cargo fmt --check
 cargo test --locked
 cargo build --locked
)
if [ "${ADE_WINDOW_TESTS:-0}" = 1 ]; then
 node tests/profile-instance.cjs
 node tests/clean-workspace.cjs
 node tests/desktop-smoke.cjs
 node tests/feedback-smoke.mjs
fi
