# OpenCode 桌面驗收

## v2.97.26 本機指令

沿用下方隔離環境與 `app` 設定。執行 `node tests/operational-acceptance/inspect-parity.cjs "$app"`，先查預覽，再從真實 WebView 送出一次合成查證，比對本案卡片、規則、原文及採用狀態。完整步驟見[指令驗收](../../docs/validation/v2.97.26.md)。

## v2.97.25 與 v2.97.24 重跑方式

請在有圖形登入工作階段的 macOS 上執行，使用 Node.js 22.22、已安裝的 OpenCode 1.19.6 和同一版前後端封裝的 ADE。從儲存庫根目錄執行，將 `app` 設為套件內可執行檔的絕對路徑。若 OpenCode 裝在其他位置，可設定 `ADE_OPENCODE_BIN` 指向該執行檔。

```sh
app='/absolute/path/Oncall ADE.app/Contents/MacOS/oncall-ade'
node tests/operational-acceptance/word-independent.cjs "$app"
node tests/operational-acceptance/independent-terminology.cjs "$app"
node tests/operational-acceptance/verbatim-final.cjs "$app"
sh scripts/test-native-opencode.sh --company "$app"
sh scripts/test-native-opencode.sh --personal "$app"
sh scripts/test-native-opencode.sh --desktop "$app"
sh scripts/test-native-opencode.sh --shift "$app"
sh scripts/test-native-opencode.sh --picker "$app"
node tests/operational-acceptance/run-isolation.cjs "$app" 1
```

腳本會啟動實際的桌面 WebView 與 OpenCode，在暫存目錄建立獨立的 `HOME`、設定、合成登入資料與 SQLite 資料庫。模型回覆由本機迴路服務提供，MCP 使用本機合成資料。無須公司的 SOP、帳密或工單內容。測試檢查 ADE 資料表、空的寄送佇列及工作程序結束情形，無法據此判定外部模型、OpenCode 本身的紀錄或其他作業系統的行為。

### 驗收範圍

| 腳本或模式 | 驗證項目 |
| --- | --- |
| `word-independent.cjs` | 46 例。16 個一般問題，其餘六組各 5 例。使用中性對照與密碼到期、套件名稱、長時間戳及網址等實例，分辨問題、工具回傳和回答各自的影響。 |
| `independent-terminology.cjs` | 48 例。手動調查、續問、重試、一般問答、SOP、跨案比較、監控與歷史回饋各測 6 組詞句。 |
| `verbatim-final.cjs` | 7 例。逐字比對 Markdown、JSON、空白和標記文字，檢查未驗證回覆沒有成為證據或寫入資料庫。含已登錄 SOP 與模型重述 SOP 內容的重啟檢查。 |
| `--company` | 公司自動調查、手動重查、問答、跨案和參考來源。確認本案標題原樣傳送、他案資料隔離、已驗證結果保留、原始回覆重開後不重播。 |
| `--shift`、`--picker`、`run-isolation.cjs` | 同一班次與直接使用 OpenCode 的四輪結果對照、重選案件、快速切案及取消後重跑。 |
| `--personal`、`--desktop` | 個人聊天及手動查案的模型選擇、追問、當輪原文和儲存收據。手動查案另測雙案並行。取消則由 `--rust` 模式驗證。 |

可用 `node tests/operational-acceptance/word-independent.cjs "$app" general 4` 單跑密碼到期問題。省略末尾數字會跑完整群組。`general` 的索引為 0 至 15，其他群組採用相同清單的 0、4、7、8、9。`manual` 和 `feedback` 讓模型回覆帶有被測詞句。`fixed-manual` 和 `fixed-feedback` 固定結論，僅更換讀取內容。`ticket-sop` 更換已登錄手冊正文，`verbatim` 則改變本案工單內容並維持同一份無引文回答。

以每個命令的結束碼及輸出判定結果。逐字比對使用 WebView 原文區塊的完整文字，同時確認該區塊沒有把文字解析成 HTML 元素。通過還須確認本輪來源、結果歸屬及儲存方式。手動調查的有效引文可保存其來源、代次與時間。歷史和 SOP 只供參考。未驗證回答只留固定收據，畫面顯示原文與採用證據分別檢查。

### 歷史資料

下方 v2.97.16 的紀錄和 [舊桌面矩陣](DESKTOP_MATRIX.md) 保留原始判準。早期的 `local-negative.cjs`、`journey-boundaries.cjs`、`local-quotes.cjs`、`production-gaps.cjs` 和 `personal-journeys.cjs` 含有按詞彙拒絕或不同儲存政策的舊版對照。若要重現過往結果，請配合各自版本的測試和應用程式。v2.97.24 的驗收請使用上方命令。

---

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
