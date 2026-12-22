# Independent integration baseline — v2.97.18

This is test-only work based on public `690a1d80499c4523fee9518810961c969835cd82` (tree `2766fec072841beb0580e5d425bfcdf36969e1f8`). No implementation, safety policy, version, route or stored user data is changed. No publication is authorized for this partial integration branch.

The interrupted audit was preserved separately as `9920e133c6ddc9804d8a209a9ba8ae229234cab1`; its preliminary failed harness runs are not silently replaced by subsequent successful runs. The final wait correction distinguishes a cancelled case with no final text from a completed case with text. It does not modify product cancellation behavior or accept old text.

## Isolation

Worktree: `/tmp/oncall-ade-parallel-integration-9718` (detached exact base).
Cargo target: `/tmp/oncall-ade-parallel-integration-9718-target`.
Artifacts and app: `/tmp/oncall-ade-parallel-integration-9718-artifacts`.
Frontend dependencies are a separate local copy. Each native fixture generates its own temporary HOME, profile, SQLite state and synthetic MCP/model server on a loopback ephemeral port. No worker shares a test HOME or port. The installed OpenCode executable is reused read-only; the operator's profile must remain unchanged. Rust tests execute with a separate temporary HOME and minimal environment.

## Executable checks

Use Node 22, the installed OpenCode 1.19.6 and the locally built app binary. All model responses are deterministic synthetic responses sent through the installed runtime, not claims about a commercial model or company environment.

```sh
export CARGO_TARGET_DIR=/tmp/oncall-ade-parallel-integration-9718-target
export ADE_APP_OUT='/tmp/oncall-ade-parallel-integration-9718-artifacts/Oncall ADE.app'
sh scripts/package-demo.sh
app="$ADE_APP_OUT/Contents/MacOS/oncall-ade"
node tests/operational-acceptance/run-isolation.cjs "$app" 2
node tests/operational-acceptance/independent-terminology.cjs "$app"
node tests/operational-acceptance/local-negative.cjs "$app"
node tests/operational-acceptance/journey-boundaries.cjs "$app"
node tests/operational-acceptance/persistent-evidence.cjs "$app"
```

The independent terminology runner is additive. The original 100-case probes, neutral controls, older reports and all pass criteria remain unchanged. It tests six new descriptions across eight current routes: manual case investigation, follow-up, retry, general analysis, registered SOP, comparison, monitoring and registered history/feedback. The model fixture must observe the exact tested input/source and produce a term-bound conclusion with next step. Current-case evidence is required where applicable; SOP/history remain references. Raw-final-only survival, dropped source, status-only success and no model turn do not pass. Any failing row causes a nonzero command exit.

## Concurrency scope and limitations

- Two assigned synthetic cases complete via the actual automatic UI route, then rapid reselect must display the matching case's answer and evidence. Automatic initial requests are **serialized**, consistent with `model/ticket.rs::initial`; this is not evidence of simultaneous two-case model completion.
- Cancel an observed in-flight case after its read-only tool completions, immediately rerun, then delay the old provider response beyond the new run. Check new answer/evidence, old-generation receipt/progress invalidation, no late answer/evidence in ADE SQLite and no outbox entry.
- The old provider completion attempt occurs on an already disconnected response. This does **not** prove a complete old OpenCode final receipt was delivered late to ADE. Unit regressions separately cover stale receipts/generations.
- Comparison runs after the case rerun completes. Both current-case evidence rows must be visible; existing case generations/receipts stay unchanged. Simultaneous live comparison/case execution remains unverified by this harness.
- Diagnostic run IDs are unique, contain no case/source text and clear on disable. The diagnostic schema is anonymous; it does not expose a per-case mapping. Generation-bound progress is checked separately.
- No native Windows/Linux desktop execution, unknown company schemas or company systems are tested. No new model destination, writeback or automatic external dispatch is introduced.

## Integration ownership

Only test hooks, synthetic fixture modules, new runners and this report are modified. `testOpenCode.ts`, `testEntryAcceptance.ts`, `testProductionGaps.ts`, `tests/native-opencode/{fixture,company,desk}.cjs` and `entry-host.cjs` may overlap other workers' test hunks at cherry-pick time. No other worker's files or worktrees have been edited. Wait for parent-directed integration; preserve both assertions when resolving any overlap.

## Verified baseline results

The final independent matrix is **8 PASS / 40 FAIL / 0 HARNESS_ERROR**, exit **1**. Each route passes the neutral operational description `TLS 憑證輪替後握手失敗`; all five broader concept-only descriptions fail. These results are not a release gate success and are not folded into the old diagnostic score.

| Current route | PASS | FAIL | Observed failure boundary (no inferred matcher) |
|---|---:|---:|---|
| Manual case | 1 | 5 | Model turn exists, but required complete answer/accepted source condition fails at reply |
| Follow-up | 1 | 5 | Clean seed turn succeeds; tested follow-up rejected at dispatch, zero tested turns |
| Retry | 1 | 5 | Genuine failed-request prelude exists; edited tested question rejected at dispatch |
| General analysis | 1 | 5 | Dispatch; zero model turns |
| Registered SOP | 1 | 5 | Dispatch; zero model turns and no SOP tool read |
| Comparison | 1 | 5 | Dispatch; zero model turns |
| Monitoring | 1 | 5 | A model turn exists, but tested source label is absent at model and source/answer acceptance fails |
| Registered history/feedback | 1 | 5 | One model turn; blocked result reports `REF_RESTRICTED`, no required analysis/next step |

The five failing descriptions are `OAuth access token 自動更新失敗`, `database password 輪替作業需要核對`, `Authorization header 設定需要檢查`, `Kubernetes Secret 掛載更新未生效`, and `API key 到期通知未觸發`. All are synthetic descriptions without credential values. This establishes reproducible acceptance gaps at the base, not a claim about an unknown company incident or its exact matcher.

The first independent run is retained separately: **6 PASS / 40 FAIL / 2 HARNESS_ERROR**. Its neutral TLS SOP/comparison cases incorrectly used the transient-input positive index, although ordinary neutral questions are legitimately durable under the existing contract. The test now uses the existing neutral index for that control and leaves all sensitive-value/persistence negatives unchanged. The preliminary follow-up model also emitted a tested phrase during its clean seed; the final fixture emits the tested conclusion only after observing the phrase in the actual input/source. No result was relabelled in place: the complete 48-row matrix was rerun.

Other completed checks:

- Current-run isolation: **2/2 complete desktop repetitions PASS**, each with four case calls and one comparison call; same-case cancellation generation 3 cannot replace rerun generation 4. Both observed initial two-case scheduling as serialized.
- Rust: **486 PASS / 0 FAIL / 10 ignored**, clean dedicated HOME. Includes stale receipt, authorization revision, cancelled identical question, scope, credential/value, destination, persistence and export controls.
- Standard company desktop: **34 PASS lines, exit 0**, including raw final text, foreign/tool failure, restart and no automatic writeback controls.
- Dedicated input negative controls: **5/5 PASS**; zero rejected-input model calls and no rejected value in ADE SQLite.
- Monitoring/comparison boundary controls: **5/5 PASS**.
- Persistent evidence/restart: **9/9 PASS** (five intended ordinary exact-evidence positives, four sensitive/foreign/rewritten/substring negatives).
- macOS arm64 release build and ad-hoc signature verification succeeded. App version remains **2.97.18**. This is a locally built test app, not a deployment or replacement of company settings.

Reference checks occur after the existing OpenCode tool/model path. Their rejection/adoption tests do not establish that a reference never reached OpenCode or its own storage. No new upstream destination, persistence or visibility is introduced by these tests. Pre-dispatch negative controls and post-receipt adoption controls are reported separately.

Historical original-probe results remain historical diagnostics, not new passes: the previously reported 64 PASS / 32 FAIL / 4 UNVERIFIED is not rewritten, and the obsolete-tab probes are not rerun as a new release condition. The unchanged current-entry suite is run separately and its final count is recorded below.

Unchanged current-entry suite: **45/45 PASS, exit 0**, comprising nine neutral controls and 36 existing terminology journeys. This includes the current personal composer, not the obsolete personal tab/probes. These 45 are reported separately from the additional 48; neither changes the historical 100-row score.

## Handoff verdict

**Test candidate only; HOLD integration/release pending the three implementation workers and parent-directed cherry-picks.** No product fix, version bump, push or deployment was made. The new independent matrix is intentionally red and provides an executable baseline. Keep all 40 failures visible; do not weaken input, credential, source, authorization, evidence, persistence or destination protections to make them pass.

Local logs/results are under `/tmp/oncall-ade-parallel-integration-9718-artifacts`. The handoff manifest records the exact final commit/tree/parent, file list, app hash and copied result artifacts. No fixture HOME, operator profile or SQLite database is included in the handoff.
