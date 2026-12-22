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
| 回傳 feedback | id、service、description、question、sop、history、sampledAt、log、answer、toolResult、error、skill、runtime | 保留事件範圍的原文及 IP，排除憑證與案件外個資。P5 補齊兩輪、追問、補查、成效、版本與耗時等第 6 節欄位 |

V2.97.24 的合成範例依用途投影欄位，原樣傳回字串。未知用途或非字串型別會收到固定錯誤訊息。此離線範例不會判斷文字是否適合外送。正式資料仍須遵守環境核准的用途及權限。

| 實測介面 | 已知限制或失敗行為 | 後續處理 |
|---|---|---|
| Tauri 2.13.1、rusqlite 0.37.0、SQLite 3.54.0 | 探針寫入或讀取失敗時命令回錯，無成功確認 | 正式程式須提示儲存錯誤，不宣稱已保存 |
| 原型 Jira、Grafana 記憶體介面 | 無分頁或來源完整性保證，沒有正式告警 API | P2 先確認範圍與新鮮度，失敗保留舊資料和時間 |
| OpenCode mock@1、training@1.0.0 | 停用後拒絕追問且不新增假回答。未驗證真實工具事件 | 不相容時保留案件與監控瀏覽，提供人工 OpenCode 路徑。Session 不明不重送 |

## V2.79 公司未結工單清單

[公司設定](../specs/Oncall-ADE-Spec-v2.79.md)的 `company.assigned` 指定清單工具和工作區。工具名稱限 1 到 64 個英數字、點、底線或連字號，與模型能使用的 `read_tools` 不得同名，忽略大小寫。工具只由桌面程式呼叫。代理須依已驗證的帳號與來源決定工作區，僅回傳本人未結工單，並在伺服器端限制為唯讀。

沿用 [V2.13 本機代理](../specs/Oncall-ADE-Spec-v2.13.md)。桌面程式對 `http://127.0.0.1:<mcp_port>/mcp` 送出帶有 Bearer 憑證的 JSON-RPC 請求，使用 MCP `2025-06-18`，停用轉址與代理轉送。只支援無工作階段的 JSON 回應，每份回應上限 128 KiB，不處理 SSE 或分頁。

1. `initialize` 確認協定版本及 `tools` 能力。`notifications/initialized` 須回 HTTP 202。
2. `tools/list` 中指定工具必須恰好出現一次。`annotations.readOnlyHint` 須為 `true`，若有 `destructiveHint` 須為 `false`。`inputSchema.type` 須為 `object`，`properties`、`required` 可省略或為空。
3. `tools/call` 只送設定中的工具名稱及 `arguments: {}`。不傳問題、帳號、篩選式或現有工單。下列為合成的 `result` 範例。

```json
{
  "isError": false,
  "structuredContent": {
    "workspace": "assigned-lab",
    "complete": true,
    "total": 1,
    "issues": [
      {
        "id": "OPS-101",
        "title": "付款失敗",
        "service": "payments",
        "severity": 3,
        "opened": 1700000000,
        "updated": 1700000060,
        "assigned_to_me": true,
        "open": true
      }
    ]
  }
}
```

- `structuredContent` 及各筆 Ticket 的必要欄位必須完整，除下方選填的 activity 外不接受額外欄位。`complete` 須為真，`total` 須等於陣列長度且最多 250 筆。只有完整回應中的 `total: 0` 和 `issues: []` 能確認清單為空。
- 單號須唯一，符合 `^[A-Z][A-Z0-9_]*-[1-9][0-9]*$`，最長 64 字元，保留 `KUMA-` 給監控。標題、服務各限 1 到 160 字元，禁止首尾空白及控制字元，不按詞彙排除。嚴重度為 1 到 5 的整數。`opened`、`updated` 皆為 Unix 秒，須符合 `0 < opened <= updated <= 主機目前時間`。
- 每筆的 `assigned_to_me` 和 `open` 須為真。工作區不符或明示他人持有時，優先撤下公司清單，即使回應同時不完整。改派或結案時，代理應從下一份完整清單移除該工單。
- 同一單號的建立時間保持不變。更新時間不得倒退，標題、服務或嚴重度變化須有更新的時間。任一筆格式或版本衝突時整批不套用。桌面利用已確認的清單判斷異動，不把被移除的項目記成由值班人員結案。

### V2.92 公開留言事件（選填）

既有八欄 Ticket 可直接使用。只在公司工具能依登入身分核對版本及公開留言者時，於單筆 `issues[]` 加入下列 `activity`。不增加查詢參數，不另寫入 Jira。

```json
{
  "activity": {
    "from": 1700000000,
    "through": 1700000060,
    "complete": true,
    "events": [
      {"kind":"comment_added", "actor":"other", "verified_actor":true, "public":true, "created":1700000058}
    ]
  }
}
```

- `from` 為上一版的 `updated`，`through` 等於本版 `updated`，時間均為 Unix 秒。完整區間為左開右閉。事件必須是物件，至少一筆。不可附加留言正文、帳號或其他欄位。錯型或多餘欄位會使快照檢查失敗。
- 只在新舊版本確實銜接、標題與服務及嚴重度未變，且區間內每一筆都是已確認作者的公開新增留言時分類。工具有缺漏、其他異動或無法核對時省略此欄，ADE 按一般內容更新處理。不得從顯示名稱或留言文字推測作者。
- `self` 是目前登入者。`other` 是確定的其他人，可能包含同事。僅本人留言會保留原本跟進或提醒核對是否已公開回覆。等待中若有其他人公開留言且留言時間嚴格晚於本機登記，改列待重新確認並說明原因。公司清單只有事件資訊，沒有留言預覽。

- [V2.94 登記回覆前的留言](../specs/Oncall-ADE-Spec-v2.94.md)沿用同一份公司清單。已收過這張 Ticket，且沒有本機回覆登記時，若區間可核對，顯示最後一則他人公開留言的時間。這項提示只適用於當版，與登記後跟進、預覽權限和第一代評價分開。首次收單、版本不連續及混有其他異動的區間不可套用。

- [V2.95 連續留言](../specs/Oncall-ADE-Spec-v2.95.md)在先前的回覆跟進已結束、仍有本機登記時，則另外核對歷史登記時間一致，且最新他人公開留言嚴格晚於登記。沿用同一份 activity，僅顯示當版留言提示，不會重開等待或授予預覽權限。

### V2.95 開啟 Jira 原案（公司本機選填）

- 由本機設定 `company.assigned.jira_browse_url` 提供經核准的 HTTPS 前綴，例如 `https://jira.example.invalid/jira/browse`。不得把網址或帳號加進 MCP 清單。詳見[設定與驗證](../specs/Oncall-ADE-Spec-v2.95.md)。
- 桌面只接收 `can_open_jira` 可用旗標。使用者按「開啟 Jira」時，`open_jira_ticket` 只收 `id`、`opened`、`version`。主機核對目前公司清單、指派、建立時間及目前版本後，啟動系統瀏覽器。不接受前端傳入目的網址。操作成功僅表示已要求系統開啟，不證明頁面可讀、已送出或已結案。

## V2.88 分析與收件分工

- `company.assigned` 與 `mcp_port` 只供 ADE 讀取本人清單。所有分析經由現有 OpenCode。`analysis_engine: "gateway"` 只供升級讀取。傳入 OpenCode 的 `prompt_async` 僅含 `messageID` 及文字 `parts`，省略 `agent` 和 `model`。依回傳身分核對 Agent 和實際模型。個人和公司都可由 OpenCode 自行選模。ADE 只核對本輪回覆與工作階段，不另登記或比對環境指紋。[設定與升級](../specs/Oncall-ADE-Spec-v2.85.md)
- [調查契約](../specs/Oncall-ADE-Spec-v2.83.md)要求本次結論、引文、缺口與下一步。單案依據需在當輪成功查詢的工具輸出中連續吻合，允許空白、全半形 ASCII 及 JSON 跳脫差異。跨案或監控可引用本次提供的狀態。一般問答及手冊不用提供事件證據。
- 初查和手動派工使用同一筆標準調查。主機保留案件、代次及來源綁定。`sent.automatic` 與 `turn.automatic` 標記自動初查。僅介面查詢時提供 `model.initial_queue`，不可由模型指定派工對象。使用者確認回覆僅記錄本機跟進。

- [V2.86 回答狀態](../specs/Oncall-ADE-Spec-v2.86.md)以選填的 `issue` 保存受阻原因。無可採用引文的案件保留 `blocked`，初判不進入 `turns`、覆核或追問工作階段。舊紀錄不需要補欄位。

- [V2.87 歷史摘要](../specs/Oncall-ADE-Spec-v2.87.md)只接受單案輸入與輸出均綁定本案，且已分離的歷史項目僅有編號與安全摘要。僅供人工確認，不得當作本案引文。讀取同輪訊息逾時可繼續等候，禁止重送模型問題。

- [V2.88 參考工具](../specs/Oncall-ADE-Spec-v2.88.md)允許內部 Agent 在本機透過 `ADE_OPENCODE_REFERENCE_TOOLS` 對應實際工具名稱與 `history` 或 `sop`。單案關鍵字搜尋不要求回傳本案編號。參考輸出全部排除於本案證據，另有本案引文時才可保留安全初判。只分類回傳資料，服務端權限不變。

## V2.80 桌面更新

應用程式更新使用獨立的 GitLab Release 和 Generic Package Registry，與公司工單、模型及 Skill 分開授權。版本說明由 [releases.json](../../apps/desktop/releases.json) 提供，採三段數字版號。[更新規格](../specs/Oncall-ADE-Spec-v2.80.md) 和 [發布手冊](../handoff/GITLAB_UPDATES.md) 說明安裝、金鑰配發及驗收。

| 介面 | 輸入與回應 |
| --- | --- |
| `update_info` | 由主程式回傳內建版本說明、平台名稱、是否已設定及是否自動檢查。 |
| `check_update` | 無參數。已是最新回傳 `null`，有新版時只在驗證、暫存完成後交付 `{version,title,changes}`。錯誤不視為最新。 |
| `install_update` | 只接受剛才顯示的 `version`。重新讀取發布記錄並驗證套件、核對工作狀態。回傳安裝結果或系統安裝提示。 |
| `latest.json` | `payload` 為 UTF-8 JSON 字串，`signature` 為其 Ed25519 簽章的十六進位表示。內容含 `product`、`release` 與逐平台 `packages`，每份套件提供 `size` 位元組數及 `sha256`。 |

## 桌面合成介面

### Jira 公開留言的異動證據

本機[來源演練](../../services/source-lab/run.cjs)在查詢結果的每張工單上選擇性提供 `oncallActivity`。此欄位由唯讀介面整理。正式公司來源仍須確認能取得完整的異動區間、可信的登入者與公開範圍。

| 欄位 | 約定 |
| --- | --- |
| `from`、`through` | 同一張工單上次成功讀取的版本及本次 `updated`，以原始字串比對。時刻必須前進 |
| `complete`、`events` | `true` 和完整非空的區間事件。只提供最後一筆、部分頁面或變更種類不明時，無法證明他人留言 |
| 事件的 `kind`、`public` | 每筆均為 `comment_added`、`true`。任一筆為內部備註、編輯或包含未定義欄位，沿用一般更新 |
| `actor`、`verifiedActor` | 與登入帳號同一識別空間的穩定帳號 ID，且來源已核對身分才給 `true`。演練只核對合成帳號。不得以顯示名稱或內文填補 |
| `created` | 每筆留言的實際新增時間，必須在 `(from, through]`。時間用 RFC 3339，也接受 Jira 緊湊時區偏移 |

保留原有單筆本人公開留言格式。缺少逐筆時間和身分核對的舊格式無法證明他人曾留言。留言異動證據只保存登記秒數、可核對的最近一筆他人公開留言秒數和版本區間。詳細判定與撤下條件見 [V2.74 規格書](../specs/Oncall-ADE-Spec-v2.74.md)。

### 按需核對公開留言

本機合成來源另提供 `GET /oncall/jira/{id}/public-comment`。只允許主機指定的回環服務、現有讀取身分和 `LAB-` 加純數字的單號。沿用上述完整頁格式，限一張仍指派給目前使用者的未結工單。僅此介面在一筆事件上提供純文字 `body`。排除本人後，該事件須是以完整時間精度判定的唯一最新公開留言。若多人並列最新、位置不符、頁面不完整或原文無法安全顯示，拒絕整次預覽。

桌面指令 `preview_reply` 接收單號、原登記與版本證據、該單本次可讀期間的序號。讀取前後均比對本機範圍。中途失效再恢復時會重新編號，舊畫面不能重用。序號不授予權限。原文只在開啟的唯讀視窗呈現，排除於輪詢、工作區歷史與 Agent 輸入之外。詳見 [V2.76 規格書](../specs/Oncall-ADE-Spec-v2.76.md)。

### 對話中的留言查詢

只想查看單一工單的最新留言時，兩種主 Agent 都可以回傳 `{"query":"case_status"}`。主機只採用查詢名稱，以送出時指定的唯一可見單號顯示現況。模型附帶的單號、留言、工具呼叫或派工要求不會改變這次查詢。單號不明確時提示補充，關聯告警不能代替原單。是否能預覽由當前工作區判定，查詢本身不會發送留言讀取請求。

要求解讀、判斷或擬定處置時沿用既有派工介面。公開留言預覽不提供給主 Agent 或子 Agent。無法取得原文時，由查證結果指出資料缺口。詳見 [V2.77 規格書](../specs/Oncall-ADE-Spec-v2.77.md)。

### 從查證回答核對目前留言

主機只在傳給視窗的工作區副本產生 `model.answer_comments`。鍵為回答的訊息編號，值為目前可核對的工單 ID。這份對照不寫入 SQLite，重新載入也不採用儲存資料夾帶的舊對照。對話重設、來源不可用或無合格回答時省略。它只控制顯示入口，不能代替 `preview_reply` 的讀取驗證。

送出時僅指定一張單，主機重新核對單號、可見性、問答順序與該工單的 Jira 依據後才會提供入口。共用調查可同時包含告警。不能只憑關聯、標題、回答文字或同服務名稱推測目標。視窗另核對目前版本、回覆登記與可讀期間，顯示最新留言時間。此預覽獨立於該回答的原始查證依據。詳見 [V2.78 規格書](../specs/Oncall-ADE-Spec-v2.78.md)。

### 來源與回饋

[桌面 Rust](../../apps/desktop/src-tauri/src/adapters.rs) 以 Jira.page、Monitor.snapshot、Investigator.ask 分離合成來源。這些同步介面限定演練，正式版需要可取消的串流及獨立工具事件。監控來源約定只有完整、新鮮且範圍相符的清單才可回成功。舊原型 health 判斷不適用正式告警決策。

[本機 API](../../services/feedback/server.mjs) 僅接受帶演練身分的 /v1/records。POST 使用 key、id、time、kind、data，回傳相同 key 的 ack。每個身分及 key 對應一份內容，重送相同內容可重取 ack，不同內容回 409。GET 依演練身分回傳 events、scores、revisions、metrics。時間為 Unix 秒。預設停用。金鑰僅供 loopback 演練，禁止填公司憑證。

- analysis 記錄 Session、輪次、Skill、模型、取樣證據與合成回答，不附操作員的問題。comparison 為第二輪保存後另行產生。failure 記錄失敗狀態。
- reply 供人工補登實質公開回覆。V2.97.24 在桌面計算與首輪標準答案是否相同，傳送 samePlan、public 和 substantive，服務不再接收 reply.text。proof 保存合成成效參照。correction 供人工更正採用狀態。closed 只代表演練中的結案或恢復。
- 回傳失敗保留同一識別碼。服務按事件順序重建歷程。正式實作需由授權來源判定結案、檢查可見性及決定實際保留政策。

## 增量同步與資料檢查

GET /v1/records?after=N 的 N 為該演練身分上次收到的游標，首次查詢從 0 開始。回應最多 50 筆事件，並傳回 cursor。另一名使用者原本看不到的事件，在案件結束時取得新可見序號。評價摘要與歷程各回傳最近 100 筆，總指標涵蓋全部可見案件。切換服務資料庫或身分時須使用獨立本機測試資料夾，不沿用舊游標。

V2.97.24 桌面與演練服務只檢查[文字長度、控制字元及巢狀結構](../../apps/desktop/src-tauri/src/privacy.rs)等格式條件。事件另核對欄位、型別和演練身分，未授權事件不送出。桌面對舊版尚未送出的問題和回覆採用相同的欄位投影。已保存的歷程不回溯修改。驗證資料見[共用合成案例](../../tests/privacy-cases.json)。公司模式不使用此演練服務。
