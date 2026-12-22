# Registered SOP concept boundary: candidate, not released

Base: public v2.97.16 plus f10a46e acceptance tests. The existing 100 terminology assertions and 9 neutral controls are unchanged.

The sole proposed production entry is `privacy::check_sop_body`, called only by `native/protocol/sop_body.rs` after registered-role dispatch, exact root `result`/optional `kb` schema and bounded decoding. It is a post-OpenCode receipt decision, not a pre-model transport filter. This work does not claim to prevent upstream OpenCode from receiving or storing a source it already read.

Old decision: the shared reference-status vocabulary rejects ordinary Chinese narrative following credential-related concept terms; this becomes P002 / REF_RESTRICTED and discards the model-derived portion while retaining independently checked case facts.

Candidate decision: retain the old accepted set. For otherwise rejected SOP prose only, examine the existing concept lexemes at word boundaries. Admit only the documented closed operation/status predicate with no value/assignment syntax, control characters or identifier continuation. Mask only the validated concept lexeme in a temporary check copy, then scan every remaining byte with the unchanged strict sensitive-data matcher. The original body is never rewritten or returned by this checker. No Azure/product-name or whole-sentence exception is added. Ambiguous non-prose, bare terms, values, headers, keys and credential-shaped strings remain rejected.

Unchanged boundaries: `check_text`, `validate`, history/reference metadata, tool input/output registration, byte/decode limits, scope, same-request/session/model binding, reference-copy protection, evidence matching, destination selection, SQLite/outbox, logs, notifications and writeback. No new destination, credential source or data sink. SOP references remain references, never current-case evidence.

Required negative coverage before any reuse: short values; ASCII/Unicode assignment delimiters; headers; credential-name continuations; mixed-language values; percent/Unicode encoded values; sensitive tails; metadata values; wrong scope/session; source-to-evidence promotion. Use only synthetic sentinels. Merely receiving raw final text is not a positive acceptance. Any failed control or uncertain classification keeps the source rejected; do not widen other entry points to make the aggregate green.

This is a bounded candidate, not proof that arbitrary natural language cannot encode a secret. If a synthetic value-shaped counterexample is accepted, stop adoption of the candidate and record the failure before proposing any further scope.

Initial negative check: 1/2 tests passed; synthetic negative index 18 (an existing credential-family sentinel) was accepted by the candidate's generic matcher. Adoption and widening stopped. The candidate must also reuse the established `answer::operational_prose` value/header/credential-family preflight (discarding its temporary display copy) before its stricter SOP clause checks. This preserves that established credential-family detector rather than copying an incomplete signature list. No other entry is changed by this correction.

Second counterexample: script-only Han recognition accepted a short opaque-value sentinel (index 24). That broad candidate was not adopted. Recognition is narrowed to a closed operation/status predicate with optional aspect and status, followed by a clause boundary. It does not match arbitrary Han strings, product names, or complete test sentences. The value/header/signature preflight and complete remaining-byte scan still run. Additional positives use unrelated synthetic service names and operations; opaque Chinese values and trailing value syntax remain negative. This intentionally bounded language subset does not claim to recognize all natural-language prose.

## Remaining boundaries (read-only assessment)

| Entry / flow | Observed guard | Why this candidate is not reused there |
| --- | --- | --- |
| Normal composer / follow-up / general / SOP question / comparison / personal | `commands.rs::Board::apply`, `model.rs::ask`, dispatch | The same action admission includes local management and saved Board state. Replacing its general guard would affect more than a read-only SOP receipt. |
| Case prompt | `native/protocol.rs::prompt` | Question is checked before model transport; title/summary forwarding is independently checked. This is an outbound boundary, not the post-receipt reference decision. |
| General and monitor worker prompt | `native/ticket.rs::analysis_prompt` | Final structured body validation covers question, sources, context and links immediately before transport. Excluding or masking a field here would change the outbound gate explicitly required to remain unchanged. |
| Current-case / monitor evidence | Protocol evidence privacy + exact provenance | Accepting a term-bearing source as verified evidence has a different trust claim from admitting SOP reference context. No relaxation made. |
| History / feedback | `reference_privacy::validate` and registered history parsing | Metadata, nested keys and narrative share validation. The SOP-only checker must not be substituted for the shared validator. |
| Exports / notifications / writeback / persistence / routes | Existing implementations unchanged | No added recipient, source content storage, notification or writeback. Desktop synthetic controls verify the existing applicable sinks, not external OpenCode logging. |

The finite operation/status grammar is a bounded candidate, not a completed general classifier or proof about arbitrary unknown company prose. The original acceptance suite remains unchanged. This candidate cannot satisfy the full 100-term requirement without additional independently justified boundary work; it is not a release and must not be pushed as complete. The prior rejected global replacement was neither retried nor executed.

## Final candidate validation

- Standard Rust: 451 passed, 0 failed, 10 explicitly ignored (including the separate red acceptance commands).
- Existing 64-case acceptance: 11 PASS / 53 FAIL, exit 1.
- Existing 45 desktop entries: 10 PASS / 35 FAIL, exit 1; all 9 neutral controls PASS; zero HARNESS_ERROR.
- Combined terminology only: 12 PASS / 88 FAIL (baseline 6 / 94); neutral controls 9 / 0. The six improvements are three SOP protocol assertions and three assigned-case SOP desktop assertions. All four SOP terms now pass both of those paths. A standalone SOP *question* is a different, still-failing pre-dispatch path.
- Standard actual desktop: 34 PASS, exit 0, with cleanup confirmation; synthetic sensitive/foreign controls and reopen checks remain passing.
- macOS release build and ad-hoc signature verification passed. Windows and company formats/services unverified.
- New SOP tests include 31 synthetic value/identifier/header/control cases plus length/tail checks; nine rejected values are additionally checked both at a 24 KiB body tail and in metadata through the real protocol.
- No acceptance assertion or product path outside SOP-body validation changed. No version bump, push, deployment, new route or new sink.

Desktop entry results (neutral / four terminology trials):

| Entry | Neutral | Terms PASS / FAIL | Observed failure |
| --- | --- | --- | --- |
| manual | PASS | 0 / 4 | evidence |
| follow | PASS | 0 / 4 | dispatch |
| retry | PASS | 0 / 4 | dispatch |
| general | PASS | 0 / 4 | dispatch |
| sop | PASS | 0 / 4 | dispatch |
| comparison | PASS | 0 / 4 | dispatch |
| monitor | PASS | 0 / 4 | reply |
| personal | PASS | 0 / 4 | dispatch |
| feedback | PASS | 1 / 3 | reply |

Replay commands from this worktree (use the packaged binary path below):

```sh
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --offline --locked
node tests/operational-acceptance/run.cjs "$APP_BINARY"
node tests/operational-acceptance/desktop-entries.cjs "$APP_BINARY" all
node tests/native-opencode/fixture.cjs --company "$APP_BINARY"
```

Verified binary: `/tmp/oncall-ade-sop-concept-closed/Oncall ADE.app/Contents/MacOS/oncall-ade`.
This local candidate is offered for review only. It does not meet the requested all-green release condition. No new auto-review rejection occurred in this bounded work; the remaining blocker is unproven safe generalization across the distinct admission, transport, storage and evidence boundaries, not an unavailable credential or request for company data.
