# 值班系統架構與 OpenCode 查案

**[V2.88 公司模式](../specs/Oncall-ADE-Spec-v2.88.md)**　ADE 主動收件、管理進度與證據。新 Ticket 或 Kuma 異常符合條件就自動初查。單案、跨案、手冊、監控與一般提問都交給值班人員日常使用的 OpenCode，使用現有的公司模型、Skill 和唯讀 MCP。

**公司導入基準為 V2.80。** Jira 提供 Ticket，Uptime Kuma 提供監控狀態。設定完成後，ADE 主動讀取這兩個來源，值班人員在工作區查證及覆核，並在 Jira 公開回覆 User。本文以提出 Ticket、需要收到處理結果的人為 User。實際收件人與結案規則要和公司 Jira 管理者確認。

**從 V2.80 升級**　原本的公司清單代理繼續供應本人未結 Ticket。請在設定核對日常使用的 OpenCode 和模型路由，確認工具唯讀和自動初查權限。ADE 直接派工，無須登記環境識別碼。OpenCode 暫時無法使用時，收件、清單和提醒仍可運作。

[公司接入查核單](../handoff/V2.80_INTERNAL_REVIEW.md) · [V2.80 版本說明](../reports/v2.80.html) · [V2.81 規格](../specs/Oncall-ADE-Spec-v2.81.md) · [D13 架構決議](DECISIONS.md)

## 誰負責什麼

### 系統如何發現需要處理的事

下圖顯示 V2.88 公司模式的預設資料流。實際連線、模型及工具範圍仍須公司驗證。

```mermaid
flowchart TD
    User["User 提出問題"] --> Jira["Jira Ticket"]
    Jira -->|本人未結清單| List["公司唯讀 MCP"]
    List -->|每輪結束後等 30 秒| Board["ADE 工作區與本機 SQLite"]
    Service["受監控服務"] --> Kuma["Uptime Kuma"]
    Kuma -->|每 30 至 60 秒讀取 metrics| Board
    Board -->|新 Ticket、異常、恢復、到期| Staff["ADE 提醒值班人員"]
    Staff -->|對話提問或按請 AI 調查| Agent["主 Agent 確認查證範圍"]
    Staff -->|查狀態| View["平台從工作區列出結果"]
    Board -->|首次取得可調查的 Ticket 或新告警| Agent
    Agent -->|核對指派與來源版本，排除重複派工| Worker["OpenCode 獨立任務"]
    Worker -->|依原有設定選擇 Agent 與模型| AI["公司模型依 Skill 按需讀取唯讀 MCP"]
    Staff -->|來源摘要模式| Summary["平台讀取已載入資料"]
    Summary --> Human["值班人員核對影響與處理狀態"]
    AI -->|工具完成，引文無法核對| Issue["原 Ticket 顯示安全初判或受阻原因"]
    Issue -->|限縮範圍後手動重查| Staff
    AI -->|本輪可核對的依據| Report["調查結果、證據、缺口與下一步"]
    Report -->|指定單一 Ticket| Ticket["更新對話與同一筆 Ticket 調查"]
    Ticket --> Human
    Report -->|監控事件| Human
    Human -->|有 Ticket 且已確認解決| Reply["值班人員在 Jira 公開回覆 User"]
    Reply --> Next["轉回 User、等待確認或依流程結案"]
    Human -->|僅監控事件| Alert["追蹤異常或確認恢復"]
```

| 誰 | 負責的事 | 需要另外確認 |
|---|---|---|
| Jira 與公司唯讀 MCP | 按值班人員身分回傳本人未結 Ticket，ADE 偵測新增、更新與撤下 | 公司若用團隊 Queue、共用帳號或 Filter，須另定收單範圍。清單不含完整留言或結案歷程。 |
| Uptime Kuma | 提供監控狀態。ADE 從本機端點讀取 `/metrics` 的 `monitor_status`，記錄異常與恢復 | 未知或斷線時保留事件。監控恢復不代表 User 已恢復。桌面完全結束後須靠公司共用告警通道。 |
| ADE 桌面 | 管理來源時間、工作總覽、提醒、定時追蹤、每日總結和本機紀錄 | 同時看見兩筆資料仍須核對服務、環境與事件身分，不能直接推定同一原因。 |
| ADE 主 Agent 和 OpenCode | ADE 綁定任務、確認來源及派工。OpenCode 使用公司模型，按需取證。單案結果回到原 Ticket。 | 同一事件持續異常不重送。每次調查可有多個模型步驟。缺證據、失效與無法派工都不能宣稱已解決。 |
| 值班人員 | 核對影響、編輯回覆、確認是否已送出，依公司流程轉回、追蹤或結案 | User 是提出 Ticket 的人。由 Jira 工作流程及通知設定決定回覆是否對 User 可見。 |
| GitLab 發布端 | 提供 ADE 版本說明與簽章更新套件，使用者確認後安裝 | GitLab 發布新版與讀取 GitLab Runner 監控資料是兩個獨立功能。 |

**其他來源的範圍**　[多來源演練](../specs/Oncall-ADE-Spec-v2.7.md)曾以 Grafana 查詢 Prometheus，並整合 Jira 測試 API、GitLab Runner 與 Harbor 範例。公司模式禁止同時使用 `ADE_WORKSPACE_SOURCES`。若要納入其他監控，先分清哪些需要主動巡檢、哪些只在查案時透過公司 MCP 查詢。演練的跨來源關聯與去重尚待公司資料驗證。

### Ticket 處理到回覆 User

```mermaid
flowchart TD
    Review["值班人員核對證據及 User 實際影響"] --> Ready{"可以回覆處理結果嗎？"}
    Ready -->|仍有異常或缺資料| More["繼續查證，必要時回覆進度或請 User 補充"]
    More --> Review
    Ready -->|確認影響解除| Draft["核對或編輯給 User 的回覆草稿"]
    Draft --> Send["值班人員在 Jira 公開回覆"]
    Send --> Verify{"已核對回覆對象、可見性與通知結果嗎？"}
    Verify -->|未確認| Check["核對送出結果，避免重複留言"]
    Check --> Verify
    Verify -->|已確認| User["User 可查看處理結果"]
    User --> Decide{"依公司流程決定下一步"}
    Decide -->|需 User 確認| Await["轉回 User 或等待回覆，設定跟進"]
    Await -->|仍有問題| More
    Await -->|確認解決| Close["在 Jira 核對結案條件與最終狀態"]
    Decide -->|已符合結案條件| Close
```

**「待人工覆核」還需要查什麼？**　V2.80 公司模式下，Ticket 的「開始查證」可只取得[來源更新時間、服務與標題](../../apps/desktop/src-tauri/src/unified.rs)。值班人員還要核對服務和 User 的實際使用情況。指定 Ticket 追問公司模型可以補充證據，但聊天回答本身無法解鎖草稿。ADE 會[檢查標準調查結果、來源時效、Ticket 異動與持續中的關聯告警](../../apps/desktop/src-tauri/src/review.rs)。

**目前由人員送出**　通過上述檢查後，值班人員在「確認影響解除並準備草稿」填寫實際核對結果。草稿可編輯及複製。公司在本機提供 [Jira 原案入口](../specs/Oncall-ADE-Spec-v2.95.md)時，工程師可從草稿旁開啟同一張 Ticket，親自核對瀏覽器中的帳號、可見範圍及收件對象。開啟頁面不會傳送草稿、留言或登記跟進。值班人員在 Jira 實際送出後，若 Ticket 仍在本人工作區並符合條件，可用「已在外部回覆」登記跟進。這項登記只影響本機提醒。V2.81 OpenCode 的「確認已覆核」只記錄這一次查案已閱，沒有自動完成標準調查的影響覆核、送出回覆、轉派或結案。

**結案以 Jira 為準**　Ticket 移出本人未結清單可能是改派、撤權或結案。若轉回 User 後仍需追蹤，應向 Jira 管理者確認可查的狀態與通知來源。現在的清單不能單獨證明公開回覆已送達或 Ticket 已結案。若自己留言也會改變 `updated`，下一輪同步可能讓原本的覆核、草稿或跟進期限失效。試點時應分別核對值班人員留言與 User 回覆後的結果。

## 開發版的單案引文

在 v2.97.27 之後的開發版，同一輪的已登錄手冊及歷史搜尋仍只能提供參考。若本案工具另有可獨立核對的引文，系統可保存這些引文、顯示固定說明並沿用人工覆核流程。模型原文在本機暫存，後續提問使用新的會話。詳見[驗收與限制](../validation/receipt-admission.md)。

## V2.88 如何分派與核對結果

- [排程與單案綁定](../../apps/desktop/src-tauri/src/model/ticket.rs)在當前工作區選出符合條件的待查 Ticket，先保存調查狀態，再送出單一任務。Kuma 先完成整輪狀態更新，再安排新異常初查。
- [執行與採用結果](../../apps/desktop/src-tauri/src/model/analysis.rs)在送出、等待及回傳時核對任務、指派和來源。[OpenCode 介面](../../apps/desktop/src-tauri/src/native/ticket.rs)核對環境與實際模型，單案才可接續該案 Session。一般、跨案、手冊與監控各用獨立 Session。
- 個人與公司 AI 都經由 OpenCode。[送查內容](../../apps/desktop/src-tauri/src/native/protocol.rs)只指定訊息識別與任務文字。模型及 Agent 由 OpenCode 選擇。舊 gateway 和訂閱專用環境停止使用。OpenCode 無法連線時暫停初查，來源摘要和本機指令仍可使用。跨機協同、端點唯讀與正式帳號權限仍須另外驗證。

- [內部 Agent](../handoff/V2.88_INTERNAL_AGENT.md)依公司實際工具名稱在 ADE 啟動環境登錄歷史搜尋和 SOP。單案查詢時，符合格式的參考資料可以幫助模型判讀，只有本案工具可以提供引文。使用參考結果的初判不能直接覆核或轉回 User。未登錄的搜尋混入他案仍會受阻。
- [引文核對](../../apps/desktop/src-tauri/src/native/protocol/observations.rs)只承認當輪可核對的連續片段。具備安全初判且引文不足時在原處顯示，阻止覆核與自動重送。有其他案件全文時，只能提供可分離的本案片段。若僅附帶簡短歷史摘要且工具請求、輸出均指向本案，可保留有本案引文支持的初判，仍不開放覆核。

## 歷史版本怎麼查案

以下記錄舊版本設計。V2.85 已移除環境指紋和核准步驟。

- **V2.82 主 Agent**　[單一 Ticket 的派工](../../apps/desktop/src-tauri/src/model/ticket.rs)把值班人員選定的 Ticket、來源版本與調查輪次綁在一起。按鈕按下時先保留該輪，普通提問等主 Agent 確認派工才建立調查。背景排程會避開正在處理的 Ticket。結果依訊息序號對應，切換畫面不會重送。這裡更新的是 ADE 的本機調查狀態，沒有變更 Jira 狀態。
- **V2.82 的資料範圍**　一般調查依對話模式走公司代理或獨立訂閱。公司代理可選一項已授權的唯讀 MCP 工具。公司模式不提供個人訂閱。原生 OpenCode 的登入與設定仍由下方手動入口使用，兩個入口不能同時派工調查同一張 Ticket。

- **V2.80 公司模式**　ADE 透過這台電腦上的公司代理，向公司模型與核准的 MCP 工具查詢。可另讀一份核准的 Markdown 手冊。這條路徑沒有載入使用者終端機的整套 OpenCode 設定。
- **V2.81 另加手動入口**　值班人員按「交給 OpenCode」會先得到一份待送出的問題草稿。首次開啟 Ticket 的 OpenCode 分頁或手動檢查環境時，ADE 會在這台電腦啟動已安裝的 OpenCode，沿用原有登入、模型、Skill 與 MCP。公司模式仍須先核准該環境。按「開始查案」才送出問題。每張 Ticket 各有獨立對話，ADE 不會借用最近的私人對話。

```mermaid
flowchart TD
    Ask["V2.81 主對話或 Ticket 詳情"] --> Draft["值班人員確認 Ticket 與查案問題"]
    Check["開啟 OpenCode 分頁或檢查環境"] --> Start["ADE 在這台電腦啟動已安裝的 OpenCode"]
    Start -->|沿用原有登入與設定| Gate["ADE 核對指派、資料時間與公司核准環境"]
    Draft -->|手動送出| Gate
    Gate -->|記錄派工| RecordTask["每張 Ticket 使用自己的對話"]
    RecordTask --> A["Ticket A 的本輪對話"]
    RecordTask --> B["Ticket B 的本輪對話"]
    A --> Tools["OpenCode 沿用既有模型、Skill、MCP 與登入"]
    B --> Tools
    Tools --> Match["ADE 按對話與訊息核對工具結果"]
    Match --> View["每張 Ticket 分別顯示證據與建議"]
    View -->|追問| Draft
    View -->|人工覆核| Record["記錄已閱，由值班人員接續核對與回覆"]
```

### V2.81 手動查案的實作紀錄

- [主 Agent 分派](../../apps/desktop/src-tauri/src/model/dispatch.rs)解析目前草稿及工作總覽。`native_route` 只回傳 Ticket 編號和問題。`native_status` 只讀取摘要。`native_check` 檢查環境。由 `native_action` 處理查案、追問、核對原任務、取消及覆核。
- [任務管理](../../apps/desktop/src-tauri/src/native/mod.rs)沿用工作區的變更鎖及 SQLite 交易。`investigations` 獨立保存每案的輪次、派工序號、來源摘要雜湊、環境識別、對話及訊息綁定。一般工作區序列化會略過此資料。前端只取得可見案件的公開狀態。背景執行緒負責連線，等待工具回應期間不鎖住其他 Ticket。
- [本機服務](../../apps/desktop/src-tauri/src/native/runtime.rs)按需啟動既有 OpenCode 的 `serve`，使用隨機本機連接埠與一次性憑證。驗證未授權要求被拒絕，停用 HTTP 代理與轉址。服務只供本次 ADE 使用。重新檢查或離開程式時關閉自己開的程序群組。既有的其他 OpenCode 服務和個人對話保持原狀。
- [訊息與證據](../../apps/desktop/src-tauri/src/native/protocol.rs)建立專屬 Session，送出前保存訊息識別碼，再以 `prompt_async` 派工。以本輪工具事件更新進度。核對完成訊息的父訊息、實際 Agent 和模型，且不得含可辨識的其他案件。原始工具回傳只在記憶體內比對。ADE 保留核對過的摘錄與工具名稱。OpenCode 自身的對話留存依既有安裝規則處理。
- [工作區](../../apps/desktop/src/OpenCode.tsx)將草稿按 Ticket 及版本分開。公司工作區重啟須先取得一致的本人清單，核對原任務時只讀取既有訊息。來源中斷、設定變更或撤權時不自動補送。
- V2.81 的原生 OpenCode 入口只接受值班人員針對 Ticket 手動送出的問題。監控告警仍走既有流程。原有公司代理、隔離訂閱、外部待答入口均保留，派工失敗不會切換路徑。

取消先前規劃的獨立 OpenCode 安裝包、oncall-environment 發布庫與定時同步。ADE 不複製或覆寫個人設定、不匯入模型金鑰，也不替使用者更新 Skill。既有公司派單、監控與來源核對維持原有資料邊界，OpenCode 的查案權限不等於 ADE 的派單讀取權限。

## V2.81 初次使用與模型選擇

1. 在「設定／查案環境」偵測本機 OpenCode 路徑與版本。桌面程式找不到終端機中的安裝時，允許選取既有執行檔。避免依賴使用者當下所在的專案目錄。
2. 透過 OpenCode 核對實際生效的預設 Agent、Provider、模型、必要 Skill 和 MCP 可用性。任意目錄可查案是使用情境，設定來源仍須驗證，尤其是終端機啟動腳本、環境變數及登入狀態。無法核對的項目顯示「待確認」。
3. 預設沿用 OpenCode 的模型選擇。ADE 不指定另一個模型或要求重填 Token。若結果與手動查案不同，列出可核對的差異，先用合成練習單驗證公司允許的路由，禁止靜默切換至個人訂閱。
4. 檢查後顯示「僅可手動查案」或「需完成設定」及具體原因。缺少環境時提供公司既有安裝、授權指引與重新檢查入口。仍可使用已授權的案件瀏覽、監控和提醒。

## V2.81 如何保護對話與權限

- **只有 ADE 開的 OpenCode 程序接受這次派工**。ADE 在這台電腦啟動已安裝的 OpenCode，兩者只透過 127.0.0.1 通訊。每次啟動會產生一組臨時憑證，ADE 會確認沒有憑證的請求被拒絕。這組憑證只保護兩個程式之間的通訊。公司帳號登入由 OpenCode 沿用，實際可讀範圍由公司代理及工具服務決定。
- **案件隔離**。用公司、本人、來源、案件 ID 和調查輪次綁定 ADE 建立的 Session。新案與第二輪各自建立，同輪追問核對歸屬後接續。禁止借用最近開啟的對話或讀取無關歷史。取消只作用於該任務。
- **權限**。先開放手動查案。跨機自動派工維持停用，未來開放前須通過 A09。本機自動查案須證明執行層能限制主 Agent、子 Agent 及工具的有效權限。只允許核准的唯讀工具，禁止自動批准權限請求、任意指令及外部寫入。無法隔離時停用自動派工，必要時回到原本手動 OpenCode 流程。
- **環境變更**。記錄可取得的執行版本、實際模型、Agent、Skill 版本與證據時間，不保存密鑰。能鎖定版本時由 OpenCode 維持。若同輪無法確認一致性，提示使用者另開新輪，保留前次結果。撤權或案件改派後停止接續，拒收失效結果。
- **失聯**。逾時、重啟或連線中斷時先核對原任務。狀態不明不自動重送。缺少資料時明列缺口。對話、日誌與錯誤訊息不得帶入連線憑證。

## 實作與驗收順序

原有訂閱模式使用隔離設定。[外部待回覆介面](../contracts/opencode-v1.6.md)僅接手待答項目，[公司代理](../specs/Oncall-ADE-Spec-v2.13.md)另有查證路徑。三者均未證明可完整沿用個人 OpenCode。新入口需明確選路，同一任務只送一條路徑。

| 階段 | 驗收方式 | 通過條件 |
|---|---|---|
| P0 連線 | 從任意目錄手動查合成單，再從桌面啟動 ADE 查同一題 | 核對 Agent、模型、Skill、MCP 和授權，確認設定檔未改。另測未安裝、缺權限和不相容版本 |
| P3 手動查案 | 同時查兩案、跨兩項工具取證、追問及取消，其間保留個人對話 | 無串案、不干擾個人工作。比對工具證據與結論，斷線重啟不重送 |
| P4 自動派工 | 測試工具越權、子 Agent、改派、撤權及來源中斷 | 不能證明唯讀時不自動派工，其他已授權的值班功能仍可用 |
| P7 上線 | 已可手動查案者首次安裝 ADE，另測模型或 Skill 中途切換 | 無須重填查案設定，能識別不一致並安全重新開輪。以至少 30 張舊案盲評手動與 ADE 查案品質 |

公司試點須先確認支援的 OpenCode 版本、連線模式、實際生效設定的可見範圍與權限隔離能力。本機通過項目及未驗證項目見 [V2.81 報告](../reports/v2.81.html)。
