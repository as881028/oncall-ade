# Output-only transient reply contract

Base: `fbab81aeb940f46b02994fa2cea629def49f679b`.
Worktree: `/tmp/oncall-ade-parallel-output-round3`.

Follow-up, retry and general analysis can receive valid ordinary operational prose
without an exact evidence quote. The original 48-case harness requires a complete
visible answer for these routes, not a new durable evidence turn. Its definitions
and assertions are unchanged.

A new `native::Narrative` is bounded, nonserializable and has private fields. It
can only be created by output validation (apart from test fixtures). Every field
passes the output-only prose/value checks and the request's existing scope checks.
Reference-bearing/restricted responses and monitor snapshots cannot select this
fallback. Unmatched evidence is never promoted: the fallback clears all evidence
and live proofs and replaces durable output fields with fixed receipts.

`model::local_reply` delivers only to the current claimed authorized chat request:
zero cases require its existing typed `local_question`; one case requires its
existing typed `local_analysis`, current source and running generation. It retains
at most eight memory-only replies. On the WebView copy, the exact current visible
reply link, company, reset epoch, engine, authorization and case generation/source
are rechecked. The UI shows inert text explicitly marked unverified and not
case evidence. SQLite receives only a fixed receipt, no reply prose, new evidence,
continuation or outbox item. A new process cannot replay the reply.

## Shared integration hunks

- `native/protocol.rs`: Request `allow_transient`, final scope validation and
  `Turn.transient_reply` construction. Default native record requests remain false.
- `native/ticket.rs`: carry `Analysis.transient_reply`; grant the flag only after
  existing typed local input validation in investigation/current case routes.
- `native/mod.rs`: nonserializable Turn field and Narrative re-export.
- `model.rs`: serde-skipped bounded local reply store.
- `model/analysis.rs`: `finish_response` delegates this distinct capability before
  the ordinary durable reply path. Test literals only add `None`.
- `model/progress.rs`: exact reply-link membership helper and view-only projection.
- `AgentChat.tsx`: volatile reply text rendering, no evidence/advice affordance.

The safe extension point is `Analysis.transient_reply: Option<native::Narrative>`
plus `local_reply::deliver`, not relaxed `check_text` or a forged VerifiedQuote.
SOP/comparison integration still needs a distinct validated reference/multi-case
binding, retaining the typed `local_comparison` capability and each current source,
generation and scope. Do not merely enable the boolean for every worker, remove
the no-reference gate, or change zero/one-case checks to accept arbitrary topics.
This patch intentionally does not authorize those routes or touch their code.

## Reproduction

From the worktree, with the bundled runtime Node on PATH and production desktop
assets built:

```sh
export PATH=/Users/stanley/.local/share/oncall-ade/runtime:$PATH
export CARGO_TARGET_DIR=/tmp/oncall-ade-output-round3-target
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml -- --test-threads=1
cargo build --manifest-path apps/desktop/src-tauri/Cargo.toml
node tests/operational-acceptance/independent-terminology.cjs "$CARGO_TARGET_DIR/debug/oncall-ade" follow
node tests/operational-acceptance/independent-terminology.cjs "$CARGO_TARGET_DIR/debug/oncall-ade" retry
node tests/operational-acceptance/independent-terminology.cjs "$CARGO_TARGET_DIR/debug/oncall-ade" general
node tests/operational-acceptance/output-transient-reply.cjs "$CARGO_TARGET_DIR/debug/oncall-ade"
node tests/operational-acceptance/output-transient-reply.cjs "$CARGO_TARGET_DIR/debug/oncall-ade" general novel
node tests/operational-acceptance/output-transient-negative.cjs "$CARGO_TARGET_DIR/debug/oncall-ade"
node tests/operational-acceptance/local-negative.cjs "$CARGO_TARGET_DIR/debug/oncall-ade"
node apps/desktop/node_modules/typescript/bin/tsc --noEmit -p apps/desktop/tsconfig.json
```

Each desktop fixture uses its own synthetic HOME, profile and ports and verifies
profile preservation and worker cleanup. The new positive audit reuses the original
UI assertions, then checks SQLite and launches a fresh desktop process. The negative
audit injects synthetic hostile model outputs after an authorized request; it
requires the original visible-answer assertion to fail, verifies the safe retry
diagnostic, and separately requires no raw value in SQLite and an empty outbox.
This does not turn a failing positive into a passing positive.

Final results are reported with the commit. No push, deployment, global classifier
change, source normalization change, original matrix edit or version bump.

## Observed results

- Original unchanged matrix: follow 6/6, retry 6/6, general 6/6; 18/18
  dispatch and visible-answer PASS. This includes all 15 target misses plus
  three neutral controls. Final result directories: `/tmp/ade-integration-terms-Fcxewi`,
  `/tmp/ade-integration-terms-pGqqF1`, `/tmp/ade-integration-terms-RuuHzr`.
- Independent output audit: 15/15 visible answer, receipt-only SQLite, no new
  evidence/turn/outbox, fresh-process clearing and no automatic model request.
- Novel mixed-language output: 1/1 with two independently composed English/Chinese
  maintenance clauses, including punctuation; same SQLite/restart checks.
- Hostile output: 5/5 rejected after one observed model dispatch (explicit value,
  ambiguous value, foreign case, encoded value, trailing value). No raw persistence.
- Existing input negative suite: 5/5 rejected before model dispatch; output code
  did not broaden ingress. Results: `/tmp/ade-negative-input-results-jUMicd`.
- Rust: 512 passed, zero failed, 10 ignored (522 total). The new tests include
  request permission, scope/reference restrictions, all narrative fields, bounds,
  forged deserialization, durable round-trip, late/unauthorized completion and
  source/generation/assignment/reset/company/engine/reply-link revocation.
- TypeScript `tsc --noEmit`: pass. `git diff --check`: pass.

Other 30 original matrix cases were not rerun in this output worker. Ten existing
ignored Rust tests remain ignored. No claim of durable evidence adoption is made
for these 15 transient replies; their visible status is explicitly unverified.
