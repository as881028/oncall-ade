# Explicit analysis ingress audit (v2.97.18 base)

This records the initial heading-spacing commit. The nine admission gaps below are addressed by the follow-up [trusted-input validation report](trusted-analysis-input-9718.md). The old diagnostic printer is now an asserted admission regression.

Base: `690a1d80499c4523fee9518810961c969835cd82`. Synthetic-only detached worktree `/tmp/oncall-ade-parallel-ingress-9718`; unique `CARGO_TARGET_DIR=/tmp/oncall-ade-parallel-ingress-9718-target`. No company records, deployment, external messages, or main-branch changes.

## Fixed defect

`查 SOP ：Azure token 更新失敗` failed in the explicit-analysis dispatcher although the same question without the space was admitted. `Text::headed` required the colon immediately after its caller-supplied action heading. The fix recognizes only ASCII space, tab, and ideographic space before that delimiter. Original input is retained verbatim. The complete body still passes the existing bounded value/prose checks. Newlines, arbitrary labels, changed headings, value assignments, scope and destination gates are unchanged.

Ownership: `model/local_analysis.rs` changes only the suffix extraction inside `Text::headed`. `model/local_question.rs` adds tests. The existing production-gap UI/host fixtures gain `spaced` and `spaced-negative` scenarios; the host's SOP reference assertion now recognizes negative suffixes consistently. No source normalizer or output/quote subsystem was edited.

## Current routes (source inspection)

- `AgentChat.send`: submitted normal composer -> `ask_analysis`; selected-case composer -> `ask_case`; edited failure -> `ask_retry`. These map to `dispatch::submit_analysis`, `submit_case`, and `submit_retry` in `main.rs`.
- `submit_analysis` retains the strict path for ordinary input. Its typed fallback chooses zero-case `local_question`, one-case `local_analysis`, or two-case `local_comparison` using the existing scope checks. Only zero-case SOP and comparison callers provide fixed colon headings.
- `agent` is still reachable: non-submitted choice buttons, “查看最新未讀”, and “這兩件事有關係嗎？” use `send` without `submitted`. Model-disabled fallback also uses it. It calls the strict `dispatch::submit`. Removing it would lose supported behavior.
- `local_command` is still reachable from advanced command mode, a retained command draft, and local-only status/results/priority buttons. `control::local_command` checks input and calls its command router with model fallback disabled. Ordinary analysis must not be silently reclassified as a command.
- Legacy personal native flow remains reachable through `ocRoute` draft transfer, case OpenCode buttons, and `OpenCodeQueue`. `native::act` reauthorizes the case; its typed input fallback rejects company mode and foreign/ordinal scope. No route was removed.

## Verification

- New dispatcher regression failed before the fix, then passed. It covers 64 positive combinations of heading case, whitespace, colon style, and four terminology descriptions; 80 body negative combinations and three malformed-heading controls.
- `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --offline --locked model::local_ -- --nocapture`: 12 passed before the diagnostic audit was added.
- Full native suite: **487 passed, 0 failed, 11 ignored**. One ignored test is the explicitly diagnostic terminology audit; ten were already ignored on the base.
- Frontend TypeScript/build and native offline build passed. `git diff --check` passed.
- Actual WebView SOP spaced-heading scenario: PASS, visible analysis/reference, one observed model turn, literal question preserved, transient input absent from SQLite, outbox empty, fixture cleanup passed (`/tmp/ade-production-gaps-hSbfeT`).
- Actual WebView comparison spaced-heading scenario: PASS, visible analysis and both authorized sources, one observed model turn, literal question preserved, transient input absent from SQLite, cleanup passed (`/tmp/ade-production-gaps-m4N4IK`).

- Actual WebView spaced-heading negatives: **6/6 PASS**, covering synthetic API-key assignment, bearer header, ambiguous token phrase, token assignment, personal-data marker, and foreign case ID. All observed zero model turns, no rejected input persisted, empty outbox, and successful fixture cleanup (`/tmp/ade-production-gaps-FbJCo3`). An initial run hit a fixture-only reference assertion because it recognized only the exact `negative` kind; the suffix-aware host correction above resolved that harness error.

Reproduce UI scenarios using this worktree's built binary:

```sh
node tests/operational-acceptance/production-gaps.cjs /tmp/oncall-ade-parallel-ingress-9718-target/debug/oncall-ade sop spaced 1
node tests/operational-acceptance/production-gaps.cjs /tmp/oncall-ade-parallel-ingress-9718-target/debug/oncall-ade comparison spaced 1
node tests/operational-acceptance/production-gaps.cjs /tmp/oncall-ade-parallel-ingress-9718-target/debug/oncall-ade sop spaced-negative
```

## Remaining shared-interface work

Run `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --offline --locked broad_terminology_audit -- --ignored --nocapture` with the unique target directory. This is a diagnostic printer, **not an acceptance test**: 15 of 24 harmless descriptions were admitted, nine rejected. Rejections are `token 更新失敗.`, `狀態：token 更新失敗`, `password reset failed`, `password 已過期`, `API keys 輪替`, `API  key 輪替`, `secrets 已過期`, `token rotation failed`, and `please explain token rotation`. Admission alone does not prove end-to-end usability for these rows.

The broader false-positive objective remains incomplete. `Text::parse` calls `privacy::check_history_summary`, which calls the shared SOP/reference normalizers. Recommend a separate trusted-input recognizer returning validation only, retaining original text and all credential-value/ambiguity checks; do not broaden untrusted SOP/history adoption implicitly. Label grammar also needs an explicit trusted-input contract rather than generic colon removal. These dependencies were left to the coordinating owner to avoid conflicting shared-subsystem edits.

Company authorization and external service integration were not exercised. No existing old browser tabs were used. Scope/source/destination negatives are covered by native regressions; the eight new WebView scenarios do not represent every possible route or terminology variation.
