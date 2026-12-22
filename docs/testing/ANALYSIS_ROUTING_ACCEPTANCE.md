# Explicit analysis routing candidate (unpublished)

Parent: `46b410ad9c9cf68ea54c42b4bea59c1bb52085c4`. No version bump, push or deployment.

## Product changes

The ordinary non-command composer now submits the explicit `ask_analysis` action. Management mode and the legacy `agent` API retain their old checks. Strict-passing input still follows the compatible legacy dispatch behavior; the new branch never invokes the management parser.

For terminology rejected by that strict path, the whole input must satisfy the existing bounded operational-prose/value predicate and the additional typed-input limits. One explicitly named, currently authorized case uses the prior case/source/generation-bound transient input. Zero-case input uses a separate non-serializable type, requires no case IDs, no selected cases and an empty source set, and uses the existing fresh-session OpenCode analysis transport. More than one case remains rejected by this new branch. No new destination, account, tools, session reuse or permission is introduced.

The zero-case input is bound to the request serial, company mode and reset epoch. Runtime activity checks revalidate it; a nonempty/injected source set fails closed. The native prompt builder validates all other fields through the unchanged privacy validator. Only the already-validated typed question is placed into the actual prompt, unchanged. The durable question contains an explicit fixed submission receipt, not the original question. UI projections show the original with the existing local-memory label. No serialized input type, queue, feedback, notification or writeback field is added. The approved OpenCode service still receives the original validated question and retains its existing logging/storage behavior; the no-persistence assertions concern ADE SQLite and its own transient state.

An edited retry can use that zero-case path only when the original retry scope is empty. It cannot gain case authority. Existing case-scoped retry behavior is retained. Duplicate retries are consumed only after successful validation.

The input contract is deliberately conservative: 1024 bytes / 900 characters; assignments/header separators, unknown encodings, controls, private values and ambiguous credential-like forms are rejected. It is not a general URL/formatting relaxation. The pre-existing strict-entry acceptance of the synthetic `credential=正常` remains unchanged; the new typed constructor rejects it. Do not claim complete credential detection or globally disabled word checks.

## Unchanged acceptance results

The six original assertion/runner files remain byte-identical to f10a46e. The original matrix now has **44/100 terminology PASS, 56 FAIL**, up from 24/100. All **9 neutral controls PASS**.

Original 64: 20 PASS / 44 FAIL. Original desktop 45: 33 PASS / 12 FAIL (includes 9 neutral controls).

| Original desktop route | Terminology PASS | FAIL | Neutral |
|---|---:|---:|---|
| Follow-up | 4 | 0 | PASS |
| Retry | 4 | 0 | PASS |
| General question | 4 | 0 | PASS |
| SOP question | 4 | 0 | PASS |
| Personal mode | 4 | 0 | PASS |
| Feedback reference | 4 | 0 | PASS |
| Manual investigation evidence | 0 | 4 | PASS |
| Monitor evidence | 0 | 4 | PASS |
| Comparison | 0 | 4 | PASS |

The 20 new PASS results are original matrix rows, not substitutions from the separate explicit-action tests. They require a real fixture transport round, meaningful analysis and next step, and the original source requirements.

## Why 100/100 cannot be claimed

The remaining 56 rows are:

- Legacy dispatcher admission probes: 20 (manual-ticket, case-followup, general-chat, SOP-question, comparison; four phrases each).
- Legacy retry admission probes: 16 (company/personal, scoped/general, four phrases).
- Protocol current/monitor evidence: 8.
- Desktop manual/monitor evidence: 8.
- Desktop comparison: 4.

The first 36 probes call the older APIs and do not create the approved live native route. More importantly, their unchanged test code has only FAIL or UNVERIFIED branches: successful admission prints `UNVERIFIED ... live answer not exercised`. There is no full-analysis PASS branch. This candidate does not rename UNVERIFIED, change expectations or make the shared management API accept private/ambiguous input. Obtaining genuine PASS for those rows requires connecting the same scenarios to the actual approved action/transport and validating the answer, rather than changing a failure into success. That harness migration has not been performed under the unchanged-matrix constraint.

## Persistent evidence evaluation (not implemented)

The previous local quote proof is deliberately non-deserializable, keeps its case ID out of the serialized view, and carries a source ordinal rather than durable provenance. It must not simply authorize `Turn.evidence` strings after restart.

Two distinct failures remain. Current-case exact quote matching can succeed before `answer_text` transforms the quote; the durable reply path still applies its strict string check. Monitor terminology can be omitted before it reaches the model (`sourcePresentAtModel=false` in the original desktop failures). A post-response quote view cannot repair that missing input.

A safe next implementation needs a private proof carrier through native outcome and reply, and a versioned local evidence record with current-case ID, generation/request binding, observed source kind/fingerprint and exact bounded quote. Construction must require the existing exact source match plus complete value/privacy checks. Deserialization must not manufacture a fresh proof; reopened records need an explicitly historical/unconfirmed state until their current binding is revalidated. Existing export, feedback, notification and writeback checks must remain independent. Monitor inputs need their own typed, timestamped source projection before generation. No persistence schema, output check or source gate was changed in this candidate; this is unfinished engineering, not a claim that the local view satisfies durable evidence acceptance.

Comparison similarly needs an explicitly bound multi-case snapshot contract. The zero/one-case types must not be reused to broaden it implicitly.

## Verification and retained limitations

- Rust: 469 PASS, 0 FAIL, 10 existing ignored tests. The separate red acceptance command was run, not counted as ignored success.
- Standard desktop regression plus foreign repetition: 38 PASS (all original 34, plus two extra foreign first-run/restart pairs). Foreign was generated in three separate fixture workspaces and reopened each time. The prior transient assertion failure did not reproduce; its root cause is not claimed fixed. Fixed-category assertion diagnostics now preserve phase, known reason codes and whether a reply was observed, without raw text.
- Actual desktop input negatives: 5/5 PASS; synthetic credential value, unknown case, authorization header, multiple-case input and encoded value. Every case had zero tested model calls, no rejected input in SQLite and no outbox entry.
- Fresh-process transient reset: 30/30 PASS (24 transient-input cases and 6 neutral controls): explicit case follow/retry (10) and original general/retry/SOP/personal paths (20), with original answer assertions intact. Original typed text, volatile UI labels and case receipts are absent after restart; no automatic generation occurs.
- Exact local quote regression: 9/9 PASS, including scope, rewritten/sub-string controls and restart.
- macOS release built and signature verified. No company service, company format or Windows validation.

Replay (Node/Cargo on PATH):

```sh
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --offline --locked
node tests/operational-acceptance/run.cjs APP_BINARY
node tests/operational-acceptance/desktop-entries.cjs APP_BINARY all
node tests/operational-acceptance/local-negative.cjs APP_BINARY
node tests/operational-acceptance/local-input.cjs APP_BINARY all
ADE_LOCAL_QUESTION_ACCEPTANCE=1 node tests/operational-acceptance/desktop-entries.cjs APP_BINARY general
ADE_LOCAL_QUESTION_ACCEPTANCE=1 node tests/operational-acceptance/desktop-entries.cjs APP_BINARY retry
ADE_LOCAL_QUESTION_ACCEPTANCE=1 node tests/operational-acceptance/desktop-entries.cjs APP_BINARY sop
ADE_LOCAL_QUESTION_ACCEPTANCE=1 node tests/operational-acceptance/desktop-entries.cjs APP_BINARY personal
ADE_FOREIGN_REPEATS=3 node tests/native-opencode/fixture.cjs --company APP_BINARY
```

No release is authorized by these partial results. Keep the candidate unpublished while the agreed matrix remains red.
