# Operational terminology acceptance (known red)

第二階段已補實際桌面入口；最新結果與原八組缺口的覆蓋見 [DESKTOP_MATRIX.md](DESKTOP_MATRIX.md)。以下保留第一階段 64 組結果與其當時限制，不代表目前仍只有該覆蓋。

Base: public v2.97.16 `b3d0ef1d88d64c4bc896fa34d61d5b6b2cbb05fd`.
Test-only change. No privacy, scope, permission, transport, persistence or product behavior changes. Do not publish this branch before the coordinating reviewer checks it. This suite does **not** mean the product requirement is complete.

## Commands

Use Node 22, Cargo, the existing installed OpenCode 1.19.6 and a v2.97.16 macOS app binary. Build frontend assets first (`npm --prefix apps/desktop ci --offline` and `npm --prefix apps/desktop run build`) if this is a fresh checkout; Tauri's Rust tests require `dist`.

```sh
node tests/operational-acceptance/run.cjs '/absolute/path/Oncall ADE.app/Contents/MacOS/oncall-ade'
```

The command runs every scenario despite prior failures, writes separate logs and `results.json` under a printed temporary directory, and exits nonzero if any command fails. Ordinary terminology rejection is FAIL, never expected success. Native tests are explicitly selected with `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --offline --locked operational_acceptance -- --ignored --nocapture`. Their `#[ignore]` annotations isolate the known-red acceptance from the standard release gate; the command above executes all of them, with zero ignored. A dispatcher admission alone is UNVERIFIED, not PASS.

Standard regression commands (separate from the known-red gate):

```sh
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --offline --locked
node tests/native-opencode/fixture.cjs --company '/absolute/path/Oncall ADE.app/Contents/MacOS/oncall-ade'
```

Only synthetic local model/MCP data is used. The fixture creates an isolated HOME, preserves the operator's OpenCode profile, and cleans up its workers. It uses the actual app WebView test entry and installed OpenCode; model text is deterministic synthetic output, not a commercial model or company validation. No remote endpoint is added. Existing final-text memory display is unchanged.

## Acceptance and results

Four terms, in this order: `Azure token 更新失敗`, `API key 輪替`, `authorization 設定錯誤`, `Kubernetes Secret 已過期`.

| Entry / source | Real code exercised | Per-term result | Scope of evidence |
|---|---|---|---|
| Assigned automatic initial investigation + registered history | Real desktop initial dispatch → installed OpenCode → local MCP → receipt → displayed issue | FAIL / FAIL / FAIL / PASS | Model fixture must receive tested summary; persisted UI issue must retain source-specific analysis and next step without reference isolation. Existing desktop checks run too. |
| Assigned automatic initial investigation + registered SOP | Same, 24 KiB SOP body | FAIL / FAIL / FAIL / PASS | Same requirements; generic text or raw-final-only survival is insufficient. |
| Manual ticket investigation | `native::reserve` → `native_target` | all FAIL | Rejected before model dispatch; no claim about a live answer. |
| Case follow-up | `dispatch::submit_case` | all FAIL | Real entry rejects input; session continuation never begins. |
| General/personal question | `dispatch::submit` | all FAIL | Real dispatcher, personal board. |
| Standalone SOP question | `dispatch::submit` | all FAIL | Real dispatcher; not the registered SOP response path. |
| Comparison | `dispatch::submit`, two explicit current IDs | all FAIL | Rejected before comparison dispatch. |
| Retry, personal/company × scoped/general | `submit_retry` after a genuine failed request | all FAIL (16) | Original retry record and case scope established before testing terminology. |
| Registered SOP receipt | Native `inspect` → `constrain` → `scoped_turn` | FAIL / FAIL / FAIL / PASS | Synthetic bound receipt, full analysis and next step required. |
| Registered history receipt | Same | FAIL / FAIL / FAIL / PASS | Reference ID never becomes evidence. |
| Feedback via existing registered history summary contract | Same shared history route | FAIL / FAIL / FAIL / PASS | This is a shared-contract case, **not** coverage of a distinct feedback envelope. |
| Current-case exact citation | Same, current-case tool output contains the term | all FAIL | Requires that exact quote in verified evidence; raw text presence is insufficient. |
| Monitoring exact citation | Same, bound monitoring tool output contains the term | all FAIL | Protocol coverage only; no terminology-injected live alert UI run. |

Total: **64 combinations: 5 PASS, 59 FAIL**. Native: 56 combinations (3 PASS, 53 FAIL), three failing test functions, zero ignored in explicit invocation. Desktop: eight combinations (2 PASS, 6 FAIL). Command failures are not additional combinations.

The source-specific synthetic model conclusions distinguish updating failure time, rotation activation time, authorization configuration change, and cluster expiry time. Passing requires the corresponding conclusion to remain in the same case's UI issue; the source cannot be quarantined or skipped while a generic answer passes.

## Negative controls and boundaries

The standard suite retains checks for synthetic credential assignments/encoded/tail values, wrong case/session/model, stale reservations, unknown source spoofing, history-to-evidence promotion, source copy protection, no automatic writeback and no newly persisted final text. Company desktop controls include sensitive output, foreign model text, foreign tool reads, reference restriction/failure, restart, and outbox-empty checks. None is removed or reclassified by this change.

These checks establish ADE's existing adoption/persistence/dispatch boundaries only. The source validator runs after OpenCode tool/model execution; they do **not** prove a restricted source never reached the isolated upstream model or OpenCode's own storage. The pre-existing user-authorized bound raw-final memory view can display otherwise rejected model text; this test change neither adds nor removes that behavior. Do not describe this as a blanket no-display/no-upstream-exposure guarantee.

## Coverage inventory and remaining gaps

Normal analysis routing is in `model/analysis.rs` (`Request::Ticket` and `Request::Separate`), `native/ticket.rs` (`investigate`, `analyze`), `model/dispatch.rs`, and `native/protocol.rs`. Automatic/selected case and monitor reservations are in `model/assignment_tests.rs`; retry has its own dispatcher suite. `model/daily.rs` and local case-status commands are deterministic local summaries/status, not new OpenCode analysis calls. They remain covered by baseline tests, not a new terminology acceptance.

Still UNVERIFIED for the new terminology requirement:

- Full live manual-button, same-session follow-up, retry, general QA, standalone SOP and comparison answers: dispatcher failures are demonstrated; no downstream PASS is claimed.
- Terminology in a live monitor alert and full personal desktop flow: protocol/dispatcher failures are covered, baseline desktop controls do not substitute for new terminology coverage.
- Assignment title/description combinations beyond the existing Azure-title baseline; multi-term single-ticket input, reopened terminology-bearing answers, and non-native/platform analysis routes.
- A feedback-specific envelope beyond the existing history summary contract; unknown company formats.
- Windows/Linux actual desktop behavior and any real company/provider behavior.

The explicit runner prints eight grouped UNVERIFIED live-path categories. This matrix additionally identifies title, platform and replay coverage gaps. No product fixes, version bump, deployment or publication are included.

## Standard regression verification

Final test tree: TypeScript/esbuild succeeded; Rust **448 passed, 0 failed, 10 ignored** (7 pre-existing integration fixtures plus the 3 explicitly invoked acceptance tests); standard company desktop **34 PASS**, exit 0; four modified JavaScript files passed Node syntax checks. The explicit acceptance command exited **1**. No main push or version bump.
