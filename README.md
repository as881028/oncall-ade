# Oncall ADE 值班工作平台

[V2.24 規格書](docs/specs/Oncall-ADE-Spec-v2.24.md) · [階段報告](docs/reports/v2.24.html) · [開發順序](docs/planning/ROADMAP.md) · [Ubuntu 驗收](docs/validation/ubuntu.md) · [歷史版本](CHANGELOG.md)

預設使用既有 ChatGPT 訂閱當主 Agent。一般問題由主 Agent 回覆，需要查證時派給獨立的案件、監控或跨案子 Agent。新監控告警在開啟自動調查時可觸發一次訂閱查證。例行巡檢、工作總覽、每日總結及初始範例由平台處理。請只使用獲准外送的資料。

派工查證時，原對話先顯示「本次送查資料」，可以展開或收合。資料尚未核對，請等正式回覆再判斷。查證期間可先輸入下一題，或從工作總覽查看其他工作。

查證完成後先看「結論」與「下一步」。還缺關鍵證據時會多一列「待確認」。展開「查證依據」可核對當時送查的資料，每張單旁會顯示目前狀態。點單號可直接前往該單的覆核、草稿、跟進或重查位置，再按「回到原訊息」返回。定位不會執行重查或送出回覆。無模型模式、舊版訊息和一般問答沿用原有顯示。

工作總覽可分頁查看所有已載入的未結案件。點單號即可在對話內查看查證結果，再按「回到原訊息」返回清單。頂端「追蹤」可管理排程，「更多」可查看每日總結、各類工作及來源狀態。

回到對話時若有新異動，助手會整理目前未讀的重點。按「異動摘要」依事件查看、定位覆核或標為已讀。按「逐筆摘要」或直接輸入「異動摘要」可在對話中保留分頁清單。

多來源工作區會把關聯工單列在告警恢復訊息內。來源齊全且符合條件時，按「待人工覆核」即可在原處確認影響、複製轉回草稿。告警復發或來源失效時會撤下建議，系統不會自動送出或轉單。公司環境請使用[獨立設定與本機代理](docs/specs/Oncall-ADE-Spec-v2.13.md)，啟用後無法切換到個人訂閱。

在外部回覆後，按「已在外部回覆，等待更新」並設定跟進時間。複製草稿不會登記已回覆。輸入「等待更新」查看清單，到期或工單有其他更新時會提醒。若本機 Jira 測試來源能確認只有你新增的一筆公開留言，會保留草稿或原跟進時間。無法確認時仍提醒。完全結束程式後，下次啟動才檢查逾期。

## 快速建置

使用 Node 24、npm、Rust stable 與平台建置工具。初次建置需取得相依套件。快速迭代期間保留手動驗證流程。

```sh
(cd apps/desktop && npm ci --ignore-scripts)
# macOS
sh scripts/package-demo.sh
# Ubuntu
# sh scripts/package-ubuntu.sh
```

- 執行 --init-profile 可建立個人設定檔，原有設定可沿用。Kuma 巡檢使用 kuma_port 和 kuma_interval。詳見[設定與延伸介面](docs/specs/Oncall-ADE-Spec-v2.10.md)。
- 已有 release 建置時，執行 sh scripts/shared-workspace.command 啟動共用工作區。使用 down、jira、queue、gitlab、up 控制測試來源。已派 Jira 工單可用 `update` 只改更新時間、`self-comment` 模擬本人留言、`mixed-comment` 模擬報單人與本人先後留言。完全結束程式才會停止服務。自動回歸使用 ADE_SHARED_LAB=1 sh scripts/source-lab.sh。
- 訂閱使用原有 OpenCode 1.19.6 專用環境。設定頁可切換「來源摘要」，或在個人設定加入 `"chatgpt": false` 停用預設訂閱。無模型模式仍可使用工作區與本機操作。

### macOS 啟動

先完全結束舊版，再從 repo 根目錄開啟已建置的應用。為相容既有路徑，沿用原本的檔名。[外部建置說明](docs/validation/external-desktop.md)

```sh
open "apps/desktop/src-tauri/target/release/Oncall ADE Demo.app"
```

本機調查使用 `investigations.sqlite`，重開會保留案件。若要不載入範例，完全結束後執行 `ADE_EMPTY_WORKSPACE=1 "apps/desktop/src-tauri/target/release/Oncall ADE Demo.app/Contents/MacOS/oncall-ade"`。這個模式和設定 ADE_OC_ROOTS 的模式使用 `workspace.sqlite`，都會停用事件工具。舊版 `preview.sqlite`、`demo.sqlite` 保留原檔，不會載入既有測試案件、回傳佇列或通知偏好。請在設定重新選擇團隊及通知偏好。關閉視窗後仍在背景，⌘Q 完全結束。

### 從外部提供測試資料

- 完成 release 建置後，執行 `ADE_TEST_VISIBLE=1 sh scripts/source-lab.sh`。腳本在獨立視窗啟動相同的工作區，經過真實 Uptime Kuma、Grafana、Prometheus 和本機 Jira API 替身送入事件。第一次需要下載工具。流程結束自動關閉，移除該輪工作目錄。省略 ADE_TEST_VISIBLE 即可在背景測試。[操作說明](docs/specs/Oncall-ADE-Spec-v1.7.md)
- 執行 `ADE_WINDOW_TESTS=1 sh scripts/verify.sh` 驗證乾淨啟動與隔離資料庫。另由測試流程注入提問、派單、告警及 Runner 樣本，檢查追問和回饋補傳。測試使用臨時 ADE_TEST_HOME，請勿設定為日常工作目錄。
- 預覽以本機資料更新監控與派單，不啟動回饋上傳。

## 保留的瀏覽器原型

以下說明只適用於 prototype/。可離線開啟，不使用桌面程式的 SQLite 或回饋服務。

在 Mac 從本 repo 根目錄執行

```sh
open prototype/index.html
```

或以 Finder 雙擊 prototype/index.html。無 CDN、套件安裝或 HTTP 服務需求。啟動後選「執行離線驗證」可跑 9 個核心檢查。可使用的 Node 環境也可執行 `node tests/core.test.cjs`。

## 操作

1. 服務健康：切換 API 故障、資料過期、無資料、查詢失敗及恢復；Unknown 不關閉原事件，恢復更新同一事件。
2. Jira 待辦：開啟 DEMO-101，開始調查、追問與編輯草稿；切換 DEMO-102 再回來，Session 與草稿隔離。
3. 關閉 OpenCode mock 可用：新調查失敗但案件仍可瀏覽，既有結果保留。
4. 新人 Doctor：看設定缺口，再開啟 PRACTICE-1 完成練習。

Session 與草稿只在本頁記憶體保存，重整即清除。日期以 ISO UTC 顯示。mock 回覆是固定模板，不具有真實推理能力。

## 目錄與可替換邊界

- [V1.1 整合評審稿](docs/specs/Oncall-ADE-Spec-v1.1.md) 與[分析及回饋需求](docs/specs/ANALYSIS_AND_FEEDBACK.md) 描述待實作功能。
- `docs/specs/Oncall-ADE-Spec-v1.0.md`：從 Library 全文讀取結果保存的規格文字，非已驗證原始 bytes 下載。
- `prototype/adapters.js`：健康判定與 Jira、Grafana、OpenCode mock ports。無網路或系統呼叫。
- `prototype/app.js`：離線 UI、Session 操作及驗證入口。
- `docs/handoff/INTERNAL_HANDOFF.md`：內部 AI 接手機制與遷移順序。
- `docs/contracts/CONTRACTS.md`：目前 port 契約與未實作擴充點。
- `tests/core.test.cjs`：可重現核心驗證。
- `docs/validation/2026-12-18.md`：本次實際驗證與未驗證範圍。

僅推送至核准的內部 repository。請勿把憑證、真實案件、內網日誌提交到 repo。

## 值班助手指令

在範例工作區的「值班對話」按「工作總覽」或直接輸入指令。使用「查狀態 CI-3142」「重查 CI-3142」「取消調查 CI-3142」，也可先打單號。管理指令只處理指定案件的標準調查，不呼叫模型。取消會捨棄這輪結果，不能立即終止已經送出的推理。一般問題循序執行，除了目前的問題可多排 8 題，重啟會提示未完成。無模型時一般問題僅彙整可取得的來源，請以工作管理回執確認是否執行。

## 告警觀察

在「值班對話」對已查證且巡檢正常運作的告警按「有變化再提醒」，或輸入「幫我盯 KUMA-1」。輸入「觀察中」查看清單，按「現在接回」或輸入「停止觀察 KUMA-1」可回到待處理。請使用實際單號。

助手沿用原有巡檢，不另派調查。監控、關聯資料或查證狀態改變，以及來源中斷或程式重開時會交回給你。告警解除則顯示恢復訊息，相關工單仍需人工覆核。桌面通知沿用個人開關，一般查證結果保留在應用內，需要時可另行開啟完成通知。

## 異動摘要

在值班對話按「異動摘要」或輸入「未讀異動」，查看新派單、升級、查證結果變動與恢復。同案多次更新合併成一列。點單號可回到對話比對前後證據。「標示本頁已讀」只清除這一頁顯示的版本，之後收到的新變動仍會保留。未讀狀態與實際工單狀態分開。

## 主動待辦與稍後提醒

在「值班對話」上方點選待辦，直接跳到案件訊息、覆核欄位或轉回草稿。可展開其他待辦，也可按「10 分鐘後」暫緩提示。「現在處理」會取消延後。告警升級與工單更新會重新提示。來源不完整或相關告警尚未解除時，不會提示可以覆核。

稍後提醒只調整本機提示，不發出模型請求，也不啟動新的查證。要讓系統定期重查案件，請使用下方的定時追蹤。

## 定時追蹤與每日總結

- 在案件訊息按「定時追蹤」，編輯預填指令後送出。例如「追蹤 CI-3142 每 10 分鐘 共 60 分鐘」。第一次於 10 分鐘後，截止前最多比對 5 次。依已取得的來源摘要判斷，結果相同且工單未變時不重開調查，資料不完整時提示略過原因。追蹤列顯示下次與截止時間。可按「停止追蹤」或輸入「停止追蹤 CI-3142」。
- 每案一筆排程，間隔至少一分鐘，期限最長一天，每筆最多 24 次。已在調查時跳過。重開後仍在期限內最多補一次。取消某一輪與停止未來追蹤是不同操作。
- 按「每日總結」或輸入「今日總結」。按電腦當地午夜至目前統計工作區保留的案件建立時間與調查完成輪次，排除 SOP、聊天和未完成的調查。未結清單包含以前的案件，最多列 20 件。這是當下的統計快照，重新產生才會更新。
- 僅本機合成演練。未接公司 Skill、MCP、正式 Jira 寫入，請勿輸入公司資料。驗收與限制見 [階段報告](docs/reports/assistant.md)。
