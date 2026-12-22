# Round-three SOP/comparison reply contract

Base: `fbab81aeb940f46b02994fa2cea629def49f679b` (unpublished v2.97.18 candidate). Detached worktree `/tmp/oncall-ade-parallel-comparison-round3`, target `/tmp/oncall-ade-parallel-comparison-round3-target`. Earlier worktrees remain intact. All fixture homes, profiles and loopback ports are synthetic and independently allocated.

**This is a tests-and-contract deliverable, not an adoption fix.** The production dependency is shared reply/output validation, outside this route assignment. No generic ingress, output-proof/privacy, source, authorization, persistence, or publication code was changed.

## Observed current-route results

The original 48-case matrix is unchanged. Its SOP and comparison slices were executed through the actual composer:

| Original route slice | Neutral control | Five ordinary descriptions | Model turns |
| --- | --- | --- | --- |
| SOP | 1 PASS | 0 PASS / 5 FAIL | Exactly 1 tested turn per description; SOP reference observed |
| Comparison | 1 PASS | 0 PASS / 5 FAIL | Exactly 1 tested turn per description |

Evidence: `/tmp/ade-integration-terms-o6DeTS/results.json` and `/tmp/ade-integration-terms-TkyzK4/results.json`. No other six-route score is claimed from this run.

The separate primary-note contract also fails all ten descriptions. The assistant card lacks the returned narrative and an unverified-note status; it shows `PRIVACY_REJECTED` and a retry instead. Original questions remain intact and no narrative is promoted to evidence. For SOP, the reference tool was observed but a reference-informed note is absent from the primary response. These are post-model failures, not missing dispatch.

The final diagnostic-enabled contract run is `/tmp/ade-sop-comparison-note-y8UgzF/results.json`: **SOP 0/5 PASS; comparison 0/5 PASS**. All ten first failures are `output.conclusion`, rule `P002`, reason `PRIVACY_REJECTED`; all ten show `narrativeVisible=false`, `unverified=false`, `originalQuestion=true`, `noPromotion=true`, and one tested model turn. This is an intentionally failing test, not a passing audit disguised as acceptance.

Unmodified negative matrices: **SOP 6/6 PASS; comparison 6/6 PASS**, with zero model turns, no rejected values persisted, empty outbox, and successful fixture cleanup. Evidence: `/tmp/ade-production-gaps-nj3Y9i/results.json` and `/tmp/ade-production-gaps-1p3Vus/results.json`.

Frontend TypeScript/build and native offline build pass. Existing native suite: **507 passed, 0 failed, 10 existing ignored**.

## Why a route-only adapter cannot fix this

1. `native/ticket.rs::analyze_bound` sets `protocol::Request.ticket = None` for both routes. SOP has an empty source map; comparison has the exact two authorized source readings. Neither is a single-case investigation.
2. `native/protocol.rs::scoped_turn_with_snapshot` validates narrative fields with `answer_text`. Its literal-proof alternative requires both a single `ticket` and the allowed history state. The generic output policy's `OUTPUT_STATUS` does not recognize these longer operation/complement descriptions; `password` is not one of its translatable terms. Thus the new input and current-source proof recognition cannot grant this separate-chat output path permission.
3. Even if a shared protocol change returns the literal fields, `model/analysis.rs::reply` applies `check_text` again except for a single-case `investigate` proof. `unverified` also applies strict text checks and refuses empty-source SOP jobs. `Analysis::from_turn` separately checks joined gaps. A fix at only one boundary is insufficient.
4. The existing `final_receipt` store is keyed by case/generation. `analysis::execute` calls `final_receipt::begin(..., None)` for these separate jobs, so it creates no receipt record and `recording()` is false. There is no authorized chat-local narrative object for a route adapter to project after the shared protocol returns an error.

Do not work around these dependencies by selecting one comparison case as the ticket, setting `investigate=true`, treating a reference as current evidence, invoking the input validator on raw output, or skipping shared privacy checks.

## Required state-specific shared contract

The shared owner must provide a privately constructed, **validated but unverified chat narrative capability**, separate from `VerifiedQuote`, `Reply.evidence`, and canonical durable answer fields. Merely returning raw text on a validation error is not acceptable.

| Property | SOP | Comparison |
| --- | --- | --- |
| Job | `Target::Chat(chat_id)`, `kind=sop`, `worker=manual`, manual selected | `Target::Chat(chat_id)`, `kind=chat`, `worker=correlation` |
| Authority | Current explicitly submitted zero-case question; no case scope or source map | Exact authorized two-case set and exact source map of `local_comparison::Input` |
| Narrative status | Reference-informed local note; explicitly “手冊參考” and “非本案證據/尚未驗證” | Local cross-case analysis; explicitly “尚未驗證”; supplied readings remain separate context |
| Evidence grant | None from the note or SOP reference | None from narrative; any actual evidence still requires its existing exact-source checks |
| Display | Primary assistant response, without requiring a resend or opening an old tab | Same |

Required construction and lifetime rules:

- Validate complete bounded fields against output privacy/value recognition, excluded-value observations, source/reference role and allowed case scope. Actual and ambiguous credentials remain rejected. Do not derive a proof from model wording or the user's question.
- Bind to the actual completed runtime session/message and current `chat_id`, company/model destination, reset boundary and active job. Comparison additionally binds the exact authorized case set/source fingerprints and readings; SOP binds the registered reference roles and permitted reference status.
- Recheck those bindings at delivery and each local display projection. Cancel, reset, destination change, assignment/source change, or replacement run must invalidate the note. A late response cannot attach to a newer chat.
- Keep full note text memory-only and out of Board/SQLite history, exports, diagnostics, notifications and writeback. Persist only the existing safe fixed receipt. Retain no raw secret-bearing fallback on rejection.
- Shared protocol validation must return the note separately from adoption. `Analysis::from_turn`, `reply`, and `finish_response` must consume that capability explicitly without reclassifying it as verified evidence or passing raw strings around their checks. Ordinary source-free SOP notes must not be rejected merely because there is no current case evidence.
- Preserve received/completion/adoption distinctions. Show the validated local note with its unverified/reference status even if canonical evidence adoption fails; do not create an automatic resend or auto-send action.

After the shared contract exists, route-specific adapters can project the capability into the current assistant card using the existing authorized chat bindings. This worktree intentionally does not create a competing validator/store.

## Independently executable red contract

```sh
export CARGO_TARGET_DIR=/tmp/oncall-ade-parallel-comparison-round3-target
node tests/operational-acceptance/sop-comparison-note-contract.cjs /tmp/oncall-ade-parallel-comparison-round3-target/debug/oncall-ade
```

The command submits all ten original descriptions through the actual SOP/comparison composers. It exits nonzero until the primary card contains the model's literal useful narrative, a truthful unverified status, the SOP reference label where applicable, and no promotion of that narrative to evidence. It records only safe diagnostic stage/rule/field codes, not arbitrary logs. The user's question or a generic error cannot satisfy the narrative check.

`testOpenCode.ts` has one test-only dispatch hook for `gap-entry:(sop|comparison):note-contract:`. Original positive/negative and 48-case fixtures and scoring are unchanged. The new assertions are an additional local-note contract, not replacement end-to-end acceptance scores.
