# Registered history summary candidate — not a release

Parent: fe776483716e100b00e177eb3fc11c4ff0dc731a (unpublished SOP candidate), itself above unchanged f10a46e acceptance and public v2.97.16.

## Pre-dispatch assessment

The common failures are not four unrelated model failures. `Board::apply` checks input before selecting an action; `model::ask` checks before management-command dispatch and again after workspace resolution; `dispatch::case_input` and `submit_retry` check before calling `accept_chat`. Case and general native prompt construction check again before transport. The desktop neutral controls reach an actual model turn; terminology trials at these guards have zero tested turns.

A successful `accept_chat` creates `QueuedQuestion`, changes chat serial/session bindings and stores the question in `Model`. `App::change` reconciles and calls `storage::save` before notification. The existing `queued_positions_stay_live_without_changing_the_legacy_snapshot_format` regression explicitly confirms the current question is in the saved workspace while queued questions are excluded. Therefore the shared input guard is also part of the protection before storage, not merely a disposable prompt formatter. There is no existing typed “validated operational description” admission contract distinct from management commands and saved question state.

No pre-dispatch product condition was changed. A safe independent correction needs a demonstrated question-only admission contract, structured short-value/assignment/encoding checks, and explicit proof that management, persistence and outbound checks retain their protection. A post-receipt SOP checker alone does not prove this. The finite operation/status grammar cannot certify arbitrary natural language or unknown value formats. This is a concrete unproven boundary, not a new platform denial or a request for company data.

## Independent history change

Only the existing registered history role may use an alternate result contract:

- An array, `results` array, or `result.results` array; wrapper metadata retains existing privacy and scope checks.
- Each row is exactly `key` plus string `summary`; valid case ID, at most 64 rows, nonempty summary at most 1024 bytes.
- Existing reference decoding, bounded operation/status recognition and credential/header/value/PII checks apply to the summary. Unknown shapes fall back to the original conservative handling.
- Existing per-row ID ownership applies to raw and decoded summary; no ID is added to global scope, and a subsequent direct read of the historical case remains forbidden.
- Original summary/ID remain in the copy guard; only minimal history markers can be shown. Nothing becomes current-case evidence, a prompt addition, a notification or a new saved raw source.
- Metadata is copied only for validation after removing the independently validated rows. The temporary copy is never returned as source or evidence; no unvalidated field is stripped from a model payload.

This is post-OpenCode receipt processing. It does not claim to prevent an upstream runtime from having read or logged its source. No route, account, model binding, permissions, output policy, storage implementation, writeback or notification implementation changed.

## Controls

New tests cover neutral and four terminology descriptions in three supported envelopes; credential short values, opaque values, assignments, headers, token-family sentinels, percent/Unicode forms, personal data and authenticated URLs both in summary and metadata; malformed/unknown/full-detail fields, length and foreign scope; unknown tools and direct foreign reads; copying a newly admitted summary and citing it as current evidence; later direct read of an identified historical case.

The first new foreign-control test incorrectly used ARCH-901, which the existing fixture's `within` closure does not classify as foreign. It was corrected to OPS-402, which that fixture explicitly rejects. No existing acceptance assertions or product condition was changed to fix the test. The full original reference-role controls continue to run.

The original f10a46e terminology acceptance is unchanged. Remaining failures must stay failures. This candidate is not approved for main unless the requested complete acceptance becomes green.

## Final results

- Existing 64 acceptance trials: 20 PASS / 44 FAIL, exit 1 (previous candidate 11 / 53).
- Existing 45 actual desktop trials: 13 PASS / 32 FAIL, exit 1, no harness errors. All nine neutral controls pass. Registered feedback's four terminology trials now show complete analysis, next step, current-case checks and the historical reference marker.
- Combined terminology-only acceptance: **24 PASS / 76 FAIL**, previously 12 / 88. No FAIL was skipped or converted to expected success. The 12 gains are history/feedback protocol (6), assigned-case history desktop (3), feedback desktop (3).
- Standard Rust: 455 passed, 0 failed, 10 explicitly ignored, with the red acceptance run separately.
- Standard actual desktop: 34 PASS, exit 0, worker/profile cleanup confirmed; sensitive/foreign/reopen/no-writeback controls remain green.
- macOS release packaging, plist and ad-hoc signature verification pass. Windows, real company services and unknown company formats are unverified.
- All f10a46e acceptance files remain byte-for-byte unchanged. No version bump, push, deployment or external data transfer.

| Desktop entry | Neutral | Terms PASS / FAIL | Remaining stage |
| --- | --- | --- | --- |
| manual | PASS | 0 / 4 | evidence |
| follow | PASS | 0 / 4 | dispatch |
| retry | PASS | 0 / 4 | dispatch |
| general | PASS | 0 / 4 | dispatch |
| sop | PASS | 0 / 4 | dispatch |
| comparison | PASS | 0 / 4 | dispatch |
| monitor | PASS | 0 / 4 | reply |
| personal | PASS | 0 / 4 | dispatch |
| feedback | PASS | 4 / 0 | none |

The separate original assigned-case history and SOP desktop paths pass all four terms each. “SOP question” in this table is a different, still-rejected pre-dispatch input.

Replay from this worktree:

```sh
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --offline --locked
node tests/operational-acceptance/run.cjs "$APP_BINARY"
node tests/operational-acceptance/desktop-entries.cjs "$APP_BINARY" all
node tests/native-opencode/fixture.cjs --company "$APP_BINARY"
```

Verified APP_BINARY: `/tmp/oncall-ade-history-concept/Oncall ADE.app/Contents/MacOS/oncall-ade`.

This is auditable partial progress, not a completed release. Shared pre-dispatch admission remains unmodified for the documented reason; current/monitor evidence also retains its stricter policy. No new auto-review denial occurred and the earlier rejected global replacement was not retried.
