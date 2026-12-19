# V2.7 ｜共用工作區與跨來源事件關聯

承接 [V2.6](Oncall-ADE-Spec-v2.6.md)。同一個 Board、SQLite、主 Agent、聊天與每日總結同時處理 Uptime Kuma、Grafana / Prometheus、Jira 測試 API、GitLab Runner 與 Harbor 發布範例。保留原有單一來源測試。工作區只執行本機 Qwen，主動唯讀查詢，不回寫外部系統。

## 派工決策

- 來源保留自己的 ID、服務、環境、異常類型、首次觀測時間與結案狀態。相同來源 ID 重送只更新觀測值。
- 主 Agent 以本機程式核對不同來源的服務、環境、異常類型。首次觀測相差不超過 15 分鐘且只有一個相符的未結調查，才沿用該調查。這是工作分組，無法證明共同根因。資訊不完整、候選不唯一或無相符事件時分開處理。禁止用題號、回答關鍵詞或時間接近單獨決定關聯。
- 每組只自動排一次標準調查，晚到訊號保留為可追溯的來源，下一次追問可看到更新後的組內證據。保留手動重查。來源中斷不判定恢復。恢復時僅結束來源告警，提醒人工核對仍未結的關聯單，不自動轉回。
- 真實測試環境使用 Kuma 監控名稱作服務識別，Jira 測試欄位提供服務、環境與異常類型。Grafana 透過 Prometheus 取得 lab 池排隊量。GitLab 與 Harbor 使用本機測試資料。

## 驗收

以真實 Kuma、Grafana、Prometheus 和本機 Qwen 在同一桌面執行。製造付款故障、晚到 Jira、Runner 排隊及獨立發布問題。核對 SQLite 中的來源、調查數量及恢復後工單狀態。反向到達、多候選、缺欄位、時間越界、環境不同、重啟及再次故障以離線案例驗證。另跑既有六案，平台與模型品質分開報告。

## 操作方式

先安裝 [Qwen 環境](Oncall-ADE-Spec-v2.0.md) 並建置 release。從專案根目錄執行 `sh scripts/shared-workspace.command`，macOS 也可雙擊這個檔案。腳本沿用[來源測試環境](Oncall-ADE-Spec-v1.7.md)，開啟 Kuma、Grafana、Prometheus、測試 API 與桌面程式。直接開啟既有 Demo.app 仍是原本的單機工作區。

在啟動用終端機輸入以下指令控制本機測試資料。桌面視窗使用同一個聊天入口。互動模式每 30 秒巡檢，請等待上一個訊號出現後再輸入下一個，避免短暫狀態被略過。

| 指令 | 來源變化 |
| --- | --- |
| down | 付款 API 回傳 503，由 Kuma 探測 |
| jira | 加入付款 API 待辦 |
| queue | 透過 Prometheus 與 Grafana 觀察 Runner 排隊升高 |
| gitlab | 加入 GitLab 建置等待回報 |
| up | 付款 API 與佇列恢復，保留未結工單 |

完全結束該桌面程式後，腳本清理當輪服務。自動驗證使用 `ADE_SHARED_LAB=1 sh scripts/source-lab.sh`，獨立暫存目錄及一秒間隔，不需要操作視窗。檢查最終仍為三次自動派工，另以一題明確追問核對組內證據。聊天使用獨立的「系統關聯」欄位呈現實際關聯，不依賴模型重述。模型若完整照抄欄位提示則視為格式失敗，單次追問不自動重送。

## 連線與儲存

共用模式沿用 ADE_KUMA_PORT 及 ADE_KUMA_AUTH，另由啟動程序在 ADE_WORKSPACE_SOURCES 傳入本機來源設定，包含 service、grafana 連接埠與 jira_auth、grafana_auth。只支援 127.0.0.1 的測試介面。認證值不入資料庫。資料庫為 workspace-連接埠.sqlite。同一套固定來源重啟需沿用 Kuma 連接埠，互動腳本每輪動態配置連接埠，不會匯入既有資料。單獨啟動 Kuma 或舊版工作區仍可用。

GitLab 和 Harbor 經本機 /observations 供應測試資料。Grafana 範圍限 lab 池，Jira 替身限 LAB 專案、單頁、目前測試身分。識別欄位需由來源提供，沒有自由文字根因推斷。同源不同 ID 不自動合併。同一組每個來源至多一筆。已結束告警不重用。關聯是派工判斷，與人工確認關聯分開保存。
