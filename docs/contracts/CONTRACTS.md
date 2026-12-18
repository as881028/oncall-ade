# Adapter contracts

## 現有可執行契約（adapters.js）

| Port | 介面 | 回傳／行為 |
| --- | --- | --- |
| JiraAdapter | list() | Ticket[]：id、title、service、owner、description；mock 全為 stage/Open |
| GrafanaAdapter | list() | Service[]：id、name、env、team、sample ISO/null、failed、slow、error |
| GrafanaAdapter | scenario(kind) | 演練專用；failure/stale/missing/error/recover，回傳健康判定 |
| OpenCodeAdapter | session(caseId) | 每案獨立 session；id、caseId、skill、runtime、messages、draft |
| OpenCodeAdapter | ask(ticket, question) | 沿用 Session，追加固定模板，失敗拋錯且不追加假結果 |
| health | health(service, now?) | status、reasons；新鮮必要故障 > Unknown > Degraded > Healthy |

目前使用同步記憶體 adapter，供離線 UI 使用。正式 port 應改為 Promise/事件流，不可將同步 mock 當成網路介面的效能模型。

## 正式整合需要新增的契約

- Jira：list({cursor,jql,since,signal}) -> {items,nextCursor,observedAt,complete}；完整成功才推進水位；429 遵循 retryAfter，失敗保留舊快取並標示時間。無 comment/transition/write 方法。
- Monitoring：snapshot({serviceIds,signal}) -> {services,events,observedAt}；每個必要檢查包含 status、sampledAt、expiresAt、source、error。來源告警獨立於取樣過期，保留 confirmed severity；不可只把現有 failed 布林當正式告警。
- OpenCode：ensureSession({caseId,environment,skillVersion})、ask({sessionId,question,context,signal})、events(sessionId)、cancel(sessionId)、status(sessionId)。先驗證真實 Runtime API，不猜命令列旗標。
- Evidence：{id,source,reference,sampledAt,availability,claimIds}；已確認事實、假設、反證、缺口分開儲存，UI 顯示時間與來源。
- Store：Ticket cache、Session mapping、Draft、Audit；以 case/environment 隔離。Tauri 側 SQLite 存索引和版本，秘密只存在 OS keychain。重啟核對 session，未知狀態標示 interrupted，不能自動重送。
- Capability：read-only allowlist 必須在工具/程序層強制；UI 按鈕隱藏不是安全邊界。拒絕 write、exec、deployment、comment、transition。公司 MCP adapter 只能提供批准的查詢能力。
- Error：{kind:permission|unavailable|timeout|rate_limit|incompatible|cancelled,retryAfter?,message,operationId}。拒絕/失敗不生成假證據。

設定注入：service catalog、JQL、team、runtime compatibility、skill manifest、read-only allowlist 由公司核准配置提供；repo 不存端點、token 或個資。正式網路連線須替換 index.html 的 connect-src 'none'，僅放行批准目的地；保留離線模式作回歸基準。

## Phase 0 欄位契約草案

依 [V1.2](../specs/Oncall-ADE-Spec-v1.2.md) 第 5、6、8 節。[合成範例](../../probes/phase0/fields.cjs) 只驗證下列文字欄位，未接入產品或真實資料流。D04 尚待公司確認。

| 用途 | 合成測試涵蓋欄位 | 正式接入條件 |
|---|---|---|
| 模型 model | id、service、description、question、sop、history、sampledAt、log | 按工具權限與案件範圍取必要片段。確認 IP、日誌可送 AI Proxy 的範圍。第二輪排除本案答案與同事分析 |
| 交接 handoff | id、summary、gaps、next、owner、reference | 僅供人工檢視。排除敏感資料、原始日誌與未核准連結，工程師確認後自行送出 |
| 回傳 feedback | id、service、description、question、sop、history、sampledAt、log、answer、toolResult、error、skill、runtime | 保留事件範圍的原文及 IP，排除憑證與案件外個資。P5 補齊兩輪、追問、補查、成效、版本與耗時等第 6 節欄位 |

合成範例丟棄未列欄位，未知用途、非字串或疑似含憑證時拒絕整筆，錯誤不含原文。正式端遇到不明格式須停止該次傳送，顯示缺口，不能把敏感原文寫到失敗佇列。可安全排除後才重新產生可傳內容。範例關鍵字可能誤攔或漏攔，未涵蓋無標記密鑰、編碼、自由文字個資、巢狀結果逐欄處理及完整 IP 辨識。不得直接用於正式放行。

| 實測介面 | 已知限制或失敗行為 | 後續處理 |
|---|---|---|
| Tauri 2.13.1、rusqlite 0.37.0、SQLite 3.54.0 | 探針寫入或讀取失敗時命令回錯，無成功確認 | 正式程式須提示儲存錯誤，不宣稱已保存 |
| 原型 Jira、Grafana 記憶體介面 | 無分頁或來源完整性保證，沒有正式告警 API | P2 先確認範圍與新鮮度，失敗保留舊資料和時間 |
| OpenCode mock@1、training@1.0.0 | 停用後拒絕追問且不新增假回答。未驗證真實工具事件 | 不相容時保留案件與監控瀏覽，提供人工 OpenCode 路徑。Session 不明不重送 |
