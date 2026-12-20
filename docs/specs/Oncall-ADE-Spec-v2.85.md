# V2.85　直接使用現有 OpenCode

**2026-12-20 · v2.85.0**　[階段報告](../reports/v2.85.html) · [架構與分工](../planning/ONCALL_ENVIRONMENT.md) · [公司接手清單](../handoff/INTERNAL_HANDOFF.md)

## 本版決定

ADE 完全移除 OpenCode 環境指紋。程式不再計算、顯示、保存或比對該識別碼，沒有選配開關。舊啟動環境裡的核准變數不再生效。升級後可直接使用現有 OpenCode，無須登記、複製識別碼或先按「檢查環境」。

公司和個人採用相同的模型選擇方式。ADE 將任務交給 OpenCode，沿用其預設 Agent、登入、Skill 和 MCP。OpenCode 可使用專案指定的模型，也可在沒有固定模型時自行選擇。ADE 不再依登入檔時間、設定檔修改時間或 Skill 清單變化決定能否送查。

## 使用與升級

1. 在啟動 ADE 的環境使用平常查案的 OpenCode。預設工作目錄為使用者家目錄。若 Agent、Skill 或 MCP 由專案提供，將 `ADE_OPENCODE_DIR` 設成該目錄的絕對路徑。多套安裝可用 `ADE_OPENCODE_BIN` 指定執行檔。
2. 保留原本的公司設定、Jira 清單 MCP 與 Kuma 連線。公司資料可能在首輪收單後立即送往 OpenCode。使用公司資料前，確認這套 OpenCode 可用的模型服務、帳號及工具權限符合公司要求。需要先看清單時，可使用「來源摘要」或關閉自動調查。
3. 完全結束舊版再啟動新版。需要排查時，「設定 → 查案環境」可以查看執行檔、工作目錄、Agent、模型、Skill 與 MCP。按「檢查環境」只查連線及設定，實際模型與工具使用情況以調查紀錄為準。
4. 舊工作區若顯示「自動初查已暫停」，成功手動重查一張 Ticket，或把自動調查關閉再開啟，即可恢復後續初查。已有失敗或取消紀錄的案件需要手動重查，升級不重送舊問題。

公司設定範例如下。下列工具名稱與連接埠為合成測試值。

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

[清單 MCP](../contracts/CONTRACTS.md#v279-公司未結工單清單) 使用 `ADE_COMPANY_MCP_TOKEN` 讀取本人未結 Ticket。查案工具權限交由 OpenCode 與服務端管理。舊公司 gateway 設定可載入，ADE 不會直接呼叫舊模型代理。個人工作區可用 `"opencode": false` 預設進入來源摘要。

## 派工與保護

| 操作 | 可觀察的行為 |
|---|---|
| 新 Jira Ticket、Kuma 新異常 | 來源完整且已開啟自動調查時，主 Agent 依序派工。重複輪詢不重送。首批符合條件的 Ticket 也會初查 |
| 按鈕、追問、跨案、SOP 與一般問題 | 經同一套 OpenCode。模型由 OpenCode 決定。使用實際回覆核對本輪 Agent、模型、工具及證據 |
| 查狀態、工作總覽與來源摘要 | 由本機處理，不必啟動模型。OpenCode 連線異常時仍可收單與巡檢 |
| 沒有可用模型，或模型服務拒絕請求 | 暫停後續初查，保留原因，不改走其他模型代理，不藉由重啟自動重送 |
| 追問、取消與恢復 | 核對 Ticket 指派、來源版本、工作區、OpenCode 對話與訊息歸屬。工作目錄不同時不沿用其他專案的對話。撤權、取消或來源過期後不採用舊結果 |
| 覆核及回覆 | 保留唯讀工作階段限制，ADE 不代為允許工具權限。值班人員核對證據後透過 Jira 公開回覆 User，依公司流程轉回或結案 |

## 驗收方式

以隔離的 OpenCode、合成模型與唯讀工具執行。公司流程涵蓋未固定模型、專案覆寫模型、供應端不可用、HTTP 401、初查、手動重查、跨案、SOP 和重啟。驗證依據包括服務端收到的請求、工具輸出、畫面與 SQLite。舊版的調查紀錄與追問資料需能讀取，重新序列化時不得保留舊環境欄位。

```sh
bin=apps/desktop/src-tauri/target/debug/oncall-ade
sh scripts/test-native-opencode.sh --company "$bin"
sh scripts/test-native-opencode.sh --personal "$bin"
sh scripts/test-native-opencode.sh --desktop "$bin"
```
