# Oncall ADE 值班工作平台
[值班助手規格與開發順序](docs/specs/Oncall-ADE-Spec-v2.1.md) · [階段報告](docs/reports/assistant.md)

## V2.0 本機值班 Agent

第一次開啟會自動調查 GitLab Runner 排隊、PromoteWorkflow 發布與 Harbor 讀取失敗。資料是本機範例，調查、回覆建議與追問由 OpenCode 1.3.0 搭配 Ollama 的 Qwen 2.5 7B 產生。請勿輸入公司資料、個資或憑證。

新機請先完成[模型環境設定](docs/specs/Oncall-ADE-Spec-v2.0.md)。可在「設定 → 事件工具」恢復 Harbor 讀取並重查同一張單，再追問「REL-4827 前後的 HTTP 狀態碼有什麼不同？」。通知可以直接開啟相關案件。外部 [OpenCode 待回覆介面](docs/contracts/opencode-v1.6.md) 獨立運作。

[畫面及驗證報告](docs/reports/v2.0.html) · [版本紀錄](CHANGELOG.md) · [開發總覽](docs/reports/index.html) · [Ubuntu 驗收](docs/validation/ubuntu.md)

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

## 值班助手 v2.2

在本機模型演練的「值班對話」按「工作總覽」或直接輸入指令。使用「查狀態 CI-3142」「重查 CI-3142」「取消調查 CI-3142」，也可先打單號。管理指令只處理指定案件的標準調查，不呼叫模型。取消會捨棄這輪結果，不能立即終止已經送出的推理。一般問題循序執行，除了目前的問題可多排 8 題，重啟會提示未完成。未支援的自然語言問題只作諮詢，請以工作管理回執確認是否執行。
