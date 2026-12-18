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
