# Remaining analysis boundary decision — test-only, not a release

Base: 84c8ced589d89a66a37434f81118c83121e2de1d. Product remains 24/100 terminology PASS, 76 FAIL, 9/9 neutral PASS. This change adds contract probes and evidence, not a product fix. Probe success must never be added to terminology PASS counts. Original f10a46e assertions are unchanged.

## Corrected actual entry map

The normal Tauri `main.rs::action` intercepts `agent`, `ask_case`, `ask_retry`, `investigate` and applicable `standard` actions before falling through to `Board::apply`. Therefore `Board::apply` is NOT the universal first gate for these actual desktop paths; the previous broad static inventory overstated that point. The failures remain reproduced at `model::ask`, `dispatch::case_input`/`submit_retry`, native reservation/prompt validation, and later evidence adoption.

Explicit action names exist, but they do not identify an existing non-persistent analysis channel:

- `ask_case` calls `submit_case`; `ask_retry` preserves the original `Sent`/scope and calls `case_input` or `accept_chat`.
- `investigate` / applicable `standard` calls `ticket::investigate`, then `accept_chat` and `reserve`.
- `accept_chat` uses the shared `Model.question` / `QueuedQuestion`; `App::change` writes the Board before transport. The new SQLite probe demonstrates that even explicit case-only neutral input enters saved workspace data. No outbox entry is created in that probe.
- Seven synthetic credential/header/encoded/PII/authenticated-URL controls fail before any Board mutation. Their rejection remains intact.

Consequently merely routing by `ask_case` does not isolate storage, continuation or retry. No common entry condition was loosened. A generic question is also permitted to select management behavior through its text, which must remain unchanged on the old route.

## Evidence path: exact match is not the only gate

`Observations::matches` accepts each of the four literal concept quotes from an exact synthetic current-case status field. `scoped_turn` then calls `answer_text`, which replaces concept lexemes with Chinese display terms. The new probe proves the resulting display string differs from the source and no longer matches it. This must not be called verified original evidence.

Keeping the original quote at that one point is also insufficient: `model::analysis::reply` checks every `MCP OpenCode · <quote>` before constructing the durable Reply. The probe confirms a neutral exact quote passes and all four original concept quotes fail there. `model::ticket::finish` copies accepted evidence into session turns; `App::change` persists the Board. These are real saved/adopted objects, not an ephemeral evidence panel.

No source, matcher, output, persistence or outbound protection was changed. No rewritten quotation is substituted to obtain an acceptance PASS.

## Exact remaining counts

The full 100+9 results are from the unchanged product at 84c8ced. Counts include independently defined native and desktop trials, not unique user actions.

| Remaining group | Native FAIL | Desktop FAIL | Total | Observed boundary |
| --- | ---: | ---: | ---: | --- |
| Manual custom analysis question | 4 | 0 | 4 | native reservation / question admission |
| Case follow-up | 4 | 4 | 8 | case input, before tested model turn |
| Retry (company/personal, scoped/general) | 16 | 4 | 20 | retry input with original saved scope |
| General QA | 4 | 4 | 8 | shared question admission |
| Standalone SOP question | 4 | 4 | 8 | question admission; separate from successful SOP reference |
| Comparison question | 4 | 4 | 8 | question admission / multiple-case scope |
| Personal question | 0 | 4 | 4 | question admission |
| Exact current-case evidence | 4 | 4 | 8 | quote display transformation / durable reply gate |
| Monitor source/evidence | 4 | 4 | 8 | source projection before model plus evidence admission |
| **Total** | **44** | **32** | **76** | **60 admission + 16 source/evidence** |

## Minimum necessary architectural changes

1. **The 60 admission failures:** introduce a trusted, typed read-only analysis request lifecycle separate from `Model.question`, management parsing and the persistent queue. Selection must originate from an explicit action/enum, not text. Keep route/user/case/session/generation bindings, scope checks and credential/unknown-format rejection before submission. Hold admitted operational text only in a non-serialized runtime slot; do not silently restore or replay it. Follow-up/retry needs a fresh explicit action retaining the original authorized scope and a defined expiry/cancellation path. General/SOP/comparison modes need explicit trusted modes instead of inferring the wider channel from question wording. Existing management, queue, notification and saved-state gates remain unchanged.
2. **Eight current-case evidence failures:** introduce a distinct transient exact-quote view with immutable original text, source receipt identity, current case/session/generation and matching range. Keep display-only transformations separate from verified text. Exclude this view from `Reply`, `Advice`, persisted `Turn`, feedback/writeback/export and continuation until separately validated under those existing policies. Compose the authorized current UI view from the ephemeral object; do not upgrade a reference or fabricated quote. A one-line change to `answer_text` or `reply` cannot supply these guarantees.
3. **Eight monitor failures:** preserve an independently authenticated monitor-source binding through the same transient source/evidence view. The existing desktop fixture records `sourcePresentAtModel:false` for the four terms; allowing a final quote cannot recover source text omitted before transport. A source-specific bounded projection contract and original approved transport are necessary; do not replace the generic sources/body validator.

These are minimum design dependencies, not implemented or verified features. Both proposed small checker substitutions are stopped because their consequences cross the explicitly protected saved/adopted boundaries. This is not a claim that the architecture can never be changed, nor a new automatic-review denial. The earlier global denial remains respected; no retry or alternative execution method was used.

## New executable proof and fresh desktop checks

`cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --offline --locked boundary_probe -- --nocapture`

Four contract probes pass: SQLite persistence of explicit neutral case input; seven value controls rejected before mutation; current exact quote matching versus changed display identity; neutral-versus-concept quote admission into the durable reply. These document the blocker and do not count as successful product acceptance.

Full Rust: 459 PASS, 0 FAIL, 10 explicitly ignored. Initial test scaffolding compilation failed because the include was placed in the wrong test module; moved into the existing synthetic-fixture module before this final run. No production condition was changed.

Fresh actual WebView replays using the unchanged 84c8ced release binary:

| Entry | Input | Acceptance | Tested model turns | Stage |
| --- | --- | --- | ---: | --- |
| Manual investigation | neutral | PASS | 1 | complete visible answer |
| Manual investigation | ordinary term | FAIL | 1 | evidence |
| Follow-up | neutral | PASS | 1 | complete visible answer |
| Follow-up | ordinary term | FAIL | 0 | dispatch (one prior setup turn excluded) |

Commands: `node tests/operational-acceptance/desktop-entries.cjs "$APP_BINARY" manual 0`, then `manual 1`, `follow 0`, `follow 1`. The terminal exit results are 0,1,0,1 respectively; cleanup verified by the unchanged runner. APP_BINARY is `/tmp/oncall-ade-history-concept/Oncall ADE.app/Contents/MacOS/oncall-ade`.

No full 100-case rerun or release rebuild was needed for this test-only change: runtime source is unchanged. The prior complete matrix, 34 standard desktop controls and release verification remain explicitly attributed to 84c8ced, not counted as newly executed here. Real company data/services, unknown vendor formats and Windows remain unverified. No push, version bump, deployment or production safety modification.
