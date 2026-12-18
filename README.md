# Oncall ADE — portable read-only MVP

可攜式、零外部依賴的離線演練。所有資料皆為合成；不讀公司資料、憑證或舊後端，不執行案件中的命令，不寫 Jira、不部署、不派工。常駐監控由共用平台負責。

## 啟動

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

## 架構狀態

規格目標為 React + Tauri/Rust + SQLite。本版先交付原生瀏覽器 JS 的可執行互動原型，**不是已完成的 Tauri/React 應用**。保留來源、契約與合成資料供內部 AI 移植；未加入假的 Rust/React 空殼。

此目錄為 Git 根目錄。僅推送至核准的內部 repository。請勿把憑證、真實案件、內網日誌提交到 repo。
