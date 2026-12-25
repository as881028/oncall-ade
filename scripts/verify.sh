#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
node tests/core.test.cjs
node tests/ui-copy.cjs
node --test tests/reply-updates.cjs tests/answer-text.cjs tests/release-feed.cjs tests/publish-gitlab.cjs
node --check tests/gitlab-desktop.cjs
node --test tests/reply-target.cjs tests/question-return-values.cjs tests/company-assignments-ui.cjs tests/ticket-investigation-ui.cjs
node --test tests/shift-status-values.cjs tests/daily-details.cjs tests/daily-reply-values.cjs tests/daily-answers.cjs tests/later-updates.cjs tests/recent-checks.cjs tests/reminder-values.cjs tests/schedule.cjs tests/work-priority.cjs tests/return-cases.cjs tests/return-status-values.cjs tests/work-overview-values.cjs tests/case-status-values.cjs tests/investigation-results.cjs
node --test tests/phase0.test.cjs tests/feedback.test.mjs
(
 cd apps/desktop
 npm ci --ignore-scripts --no-audit --no-fund
 npm run build
 sh ../../scripts/oncall-scenarios.sh
 cd src-tauri
 cargo fmt --check
 cargo test --locked
 cargo build --locked
)
# Host query replay is offline. Real OpenCode integration uses the isolated fixture.
node tests/subscription-queries.cjs
node tests/inspect.cjs apps/desktop/src-tauri/target/debug/oncall-ade --offline
if [ "${ADE_WINDOW_TESTS:-0}" = 1 ]; then
 node tests/profile-instance.cjs
 node tests/platform-smoke.cjs
 node tests/shift-home.cjs
 node tests/display-mode.cjs
 node tests/busy-commands.cjs
 node tests/question-return.cjs
 node tests/interrupted-question.cjs
 node tests/detail-result.cjs
 node tests/investigations.cjs
 node tests/requested-investigations.cjs
 node tests/requested-investigations.cjs apps/desktop/src-tauri/target/debug/oncall-ade --details
 node tests/result-sequence.cjs
 node tests/question-history.cjs
 node tests/revise-question.cjs
 node tests/daily-pages.cjs
 node tests/daily-activity.cjs
 node tests/daily-replies.cjs
 node tests/reply-tasks.cjs
 node tests/reply-tasks.cjs apps/desktop/src-tauri/target/debug/oncall-ade --advanced
 node tests/first-task.cjs
 node tests/priority-resume.cjs
 node tests/priority-read.cjs
 node tests/resume-review.cjs
 node tests/resume-reply.cjs
 node tests/unfinished-edits.cjs
 node tests/daily-questions.cjs
 node tests/recent-check.cjs
 node tests/reminder-time.cjs
 node tests/reminder-unread.cjs
 node tests/return-hint.cjs
 node tests/return-list.cjs
 node tests/return-status.cjs
 node tests/work-overview.cjs
 node tests/company-assignments.cjs apps/desktop/src-tauri/target/debug/oncall-ade --inspect
 node tests/inspect.cjs
 node tests/work-sequence.cjs
 node tests/case-status.cjs
 node tests/schedule-desk.cjs
 node tests/clean-workspace.cjs
 node tests/desktop-smoke.cjs
 node tests/feedback-smoke.mjs
fi
if [ "${ADE_OPENCODE_TESTS:-0}" = 1 ]; then
 sh scripts/test-native-opencode.sh
 for scenario in default denied noask 1 serial early cancel withdraw; do
  ADE_TEST_QUESTIONS="$scenario" sh scripts/test-native-opencode.sh --company apps/desktop/src-tauri/target/debug/oncall-ade
 done
 node tests/operational-acceptance/inspect-parity.cjs apps/desktop/src-tauri/target/debug/oncall-ade
 for mode in --desktop --personal --company --shift --picker; do
  sh scripts/test-native-opencode.sh "$mode" apps/desktop/src-tauri/target/debug/oncall-ade
 done
fi
