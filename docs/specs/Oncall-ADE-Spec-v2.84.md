# V2.84　所有 AI 分析沿用既有 OpenCode

**2026-12-20 · v2.84.0**　[階段報告](../reports/v2.84.html) · [架構與責任](../planning/ONCALL_ENVIRONMENT.md) · [接手清單](../handoff/INTERNAL_HANDOFF.md)

## 使用者可以預期什麼

ADE 管理收件、任務範圍、去重與結果。個人和公司工作區都把 AI 分析交給原有的 OpenCode。換模型或預設 Agent 時只改 OpenCode。ADE 不寫入模型、伺服器或工具設定，不會從舊訂閱環境搬移登入資料。

| 值班動作 | 何時使用 OpenCode | 結果 |
|---|---|---|
| 收到本人未結 Jira Ticket | 公司清單完整、指派有效、環境已核准且自動調查開啟時，首批符合條件的 Ticket 也依序初查 | 先顯示提醒和等待狀態。調查紀錄與對話指向同一份結果 |
| Uptime Kuma 監控 | 巡檢發現新異常、來源完整且自動調查開啟時派工。公司仍須核准 | 持續異常不逐輪重查。恢復後停止採用過期結果 |
| 按「請 AI 調查」、指定單一 Ticket 分析或追問 | 通過來源核對後由主 Agent 建立一份任務 | 只有同一 Ticket、同一來源版本和相同環境可延續前次調查。明確重新調查可重新開始 |
| 一般提問、SOP、跨案分析 | 進入 AI 分析的問題交給 OpenCode，各自使用獨立工作階段 | 可依需要載入既有 Skill 和 MCP。未指定案件的一般問題不附加範例或最近看過的 Ticket |
| 重新列出、巡檢讀值、工作總覽、查狀態、每日總結、本機指令 | 在平台處理，不呼叫模型 | 來源摘要、進度或清單不算 AI 查證。範例 Ticket 也不自動外送 |
| 回覆 User、轉回或結案 | 由值班人員核對影響與證據 | 值班人員透過 Jira 公開回覆 User 並依公司規定處理。ADE 只登記回覆後的跟進 |

自動初查延續 [V2.83 的來源、排程及撤回規則](Oncall-ADE-Spec-v2.83.md#派工與上下文)。範例工作區、合成多來源演練與正式公司派單的授權範圍各自獨立。重複抑制限同一工作區。調查失敗或取消後，需由人員判斷是否重查。一次派工可以包含多次模型及工具呼叫。

## 如何接入現有環境

1. 用平常值班的帳號確認 OpenCode 的 Agent、模型供應端、登入與唯讀工具。公司需在 OpenCode 全域或預設 Agent 設定可在送出前識別的模型。個人未固定模型時可由 OpenCode 在已連線的模型中選擇。
2. ADE 使用既有安裝，另起一個只監聽本機的 OpenCode 服務。預設工作目錄是使用者家目錄。若 Skill、MCP 或 Agent 來自專案，請將啟動 ADE 的環境變數 `ADE_OPENCODE_DIR` 指向日常查案專案的絕對路徑。多套安裝可指定 `ADE_OPENCODE_BIN`。請確認桌面捷徑取得同一組設定，變更後完整重啟。
3. 開啟「設定 → 查案環境 → 查看查案環境與指定路徑」。核對執行檔、工作目錄、預設 Agent、模型、已載入的 Skill 和 MCP 連線。工具出現在清單，只代表環境可見。用核准的測試 Ticket 核對實際工具與證據，無需在 ADE 再填一份模型金鑰。
4. 公司以受管啟動環境提供 `ADE_APPROVED_OPENCODE_FINGERPRINT`。先由管理者確認實際帳號、模型去向、可自動查案的範圍和 MCP 端點唯讀限制。環境識別相符才可送查。模型、專案、授權、Skill 或設定變動後重新核對。沒有核准、識別不符或無法確認公司預設模型時不送出問題。
5. 打開測試 Ticket 核對畫面上的 OpenCode Agent 和實際模型，並比對本輪工具依據。若只有清單或來源摘要，先檢查啟用狀態、核准與來源新鮮度。執行 `--doctor` 只能查看設定摘要，無法驗證模型與 MCP 連線。

OpenCode 設定可參考官方的[模型選擇](https://opencode.ai/docs/models/)、[Agent Skills](https://opencode.ai/docs/skills/)及 [MCP 伺服器](https://opencode.ai/docs/mcp-servers/)。桌面程序會繼承一般 OpenCode 環境，並移除子程序中的 `ADE_*` 變數。MCP 所需授權應由 OpenCode 或受管環境提供。

## 設定相容性

個人工作區預設 `"opencode": true`。設為 `false` 時預設進入「來源摘要」，不啟動自動 AI 分析。舊 `chatgpt` 是相同旗標的別名，兩個鍵擇一即可。已選擇停用者維持原選擇。舊手動 OpenCode 紀錄可檢視。個人來源摘要模式仍可明確選用手動 OpenCode 查案。

公司保留 `company` 區段與原清單工作區。以下為合成示例，實際值由公司提供。

```json
{
  "company": {
    "mcp_port": 3100,
    "assigned": { "workspace": "oncall-lab", "tool": "my_open_tickets" }
  },
  "kuma_port": 3001,
  "kuma_interval": 30
}
```

- [公司清單 MCP](../contracts/CONTRACTS.md#v279-公司未結工單清單) 只讀本人 Ticket，由 ADE 使用 `ADE_COMPANY_MCP_TOKEN`。查案工具由 OpenCode 管理。兩者分開核對。
- 舊有有效的 `analysis_engine: "gateway"`、`model_port`、`model`、`skill_path`、`read_tools` 仍可讀取。分析一律走 OpenCode。舊模型代理、`ADE_COMPANY_MODEL_TOKEN` 及訂閱專用執行環境不再用於分析。升級不刪除使用者的資料。
- 使用公司設定時，個人旗標無法繞過公司核准。來源摘要模式不派發自動 AI 初查。沒有可用的 OpenCode 時仍可巡檢、收單、查看進度。

## 驗收契約

- [派工](../../apps/desktop/src-tauri/src/model/analysis.rs)只傳一次任務。[送查協定](../../apps/desktop/src-tauri/src/native/protocol.rs)只送訊息識別與文字，省略模型和 Agent。以實際回傳的身分核對環境與工作階段。同一輪混用不同模型即拒收。
- 既有工具權限只會收緊。ADE 不替使用者按下授權。單一 Ticket 的證據須能在本輪工具輸出找到，載入 Skill 或讀到 Jira 標題都不足以完成查案。不得把查不到的內容補成調查結果。監控與跨案可引用授權範圍內的本輪讀值。
- 在隔離環境分別測試個人 OpenCode 自選、專案 Agent 覆寫、公司舊設定、未核准、重啟和來源異常。驗證標準是實際使用的模型、工具、結果歸屬及派工次數。對話內容的正確性另由公司以核准資料評估。
