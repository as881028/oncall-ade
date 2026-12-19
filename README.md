# Oncall ADE 值班工作平台

## V1.7.1 介面用語

「值班對話」右上角的「本機情境」預設收合。待回覆的問題仍直接出現在標題列。一般啟動沿用本機資料與規則。[介面更新報告](docs/reports/v1.7.1.html)

## V1.7 多來源實測

已建置 release 版後，從 repo 根目錄執行 `sh scripts/source-lab.sh`。預設隱藏視窗，想看對話可用 `ADE_TEST_VISIBLE=1 sh scripts/source-lab.sh`。首次執行會下載工具。測試結束自動停止服務。一般開啟 App 仍為原有合成演練。

[實測報告](docs/reports/v1.7.html) · [重跑與驗收範圍](docs/specs/Oncall-ADE-Spec-v1.7.md) · [版本紀錄](CHANGELOG.md)

## V1.6 子代理待回覆清單

在「值班對話」展開「本機情境」，點「新增提問」，可分別處理主調查、子代理及下一層代理的問題。預設純演練。選用 OpenCode 1.3.0 時，卡片會真的回覆本機服務，請先閱讀連線限制。

[HTML 報告](docs/reports/v1.6.html) · [規格](docs/specs/Oncall-ADE-Spec-v1.6.md) · [OpenCode 測試及連線](docs/contracts/opencode-v1.6.md) · [版本紀錄](CHANGELOG.md)

## V1.5 主 Agent

[跨案演練報告](docs/reports/v1.5.html) · [V1.5 規格](docs/specs/Oncall-ADE-Spec-v1.5.md)

在同一個聊天框直接問「付款逾時跟 API 延遲有關嗎？」或先後詢問兩個事件，再問「這兩件事情有關係嗎？」。主 Agent 會保留目前脈絡。遇到多個可能對象才需澄清。此版用本機規則及合成樣本，尚未使用公司 AI。

## V1.4 值班對話

[對話演練報告](docs/reports/v1.4.html) · [V1.4 規格](docs/specs/Oncall-ADE-Spec-v1.4.md) · [Ubuntu 建置與驗收](docs/validation/ubuntu.md)

正式目標是 Ubuntu Desktop。第一頁為「值班對話」。展開「本機情境」，試試「新增派單」與「服務中斷」，在個別訊息追問，或問「目前有哪些待辦？」。調查使用固定樣本，建議回覆可編輯及複製，不自動送出。Runner 圖表在側欄的「主動巡檢」。

[主動巡檢 V1.3](docs/specs/Oncall-ADE-Spec-v1.3.md) · [Runner Queue 演練報告](docs/reports/v1.3.html)

[開發報告總覽](docs/reports/index.html) · [V1.2 規格](docs/specs/Oncall-ADE-Spec-v1.2.md) · [進度表](docs/planning/BACKLOG.md) · [公司內驗](docs/handoff/INTERNAL_HANDOFF.md)

## macOS 桌面演練版

從 repo 根目錄開啟本機已建置的應用，或先依[外部驗證紀錄](docs/validation/external-desktop.md)重建。應用和測試資料庫不提交 Git。

```sh
open "apps/desktop/src-tauri/target/release/Oncall ADE Demo.app"
open docs/reports/index.html
```

1. 選擇團隊，點「進入工作區」。在「主動巡檢」點「開始巡檢」。約 25 秒後查證、45 秒確認回落。可切到「全部待辦」查看 DEMO-101 並追問。關閉視窗會留在背景，點 Dock 圖示返回，⌘Q 完全結束。
2. 選擇個人獨立查證，等待比對結果。每個 sprint 由一人值班。隔天回到原單，核對最新告警後接續追問。
3. 設定裡可切換來源失聯、20 件告警、Jira 缺頁、日誌撤權及 Skill 更新。練習單 PRACTICE-1 由使用者自行啟動。
4. 本機 SQLite 在 macOS 應用程式支援目錄 local.oncall.ade.desktop 下。請只開一個實例。這是單人合成演練，請勿輸入任何真實案件、密鑰或個資。

### 本機演練控制

- 設定可選擇 macOS 原生通知。預設關閉，只顯示事件類型和筆數。授權由本人操作。
- 「縮短逾時上限」將下一次調查的時間預算改為 2 秒。取消或逾時後仍能檢視部分結果，未完成回答不列入評估。
- 歷史頁可輸入案件 ID 查詢，每次讀取最多 50 筆。舊資料庫在首次啟動以交易遷移至 v3，請先正常結束舊版，避免新舊程式同時寫入。
- 驗證腳本預設只執行無視窗測試。另啟用桌面整合測試時，測試視窗隱藏、不搶焦點，並停用原生通知。

### 選用本機回饋服務

在同一個終端工作階段執行以下命令。先關閉已開啟的桌面程式。演練用隨機金鑰只傳給這兩個程序。此範例在桌面退出後停止自己啟動的服務。

```sh
(
  export ADE_DEMO_KEY="$(node -p 'require("node:crypto").randomBytes(32).toString("hex")')"
  node services/feedback/server.mjs &
  service_pid=$!
  trap 'kill "$service_pid" 2>/dev/null || true' EXIT
  "apps/desktop/src-tauri/target/release/Oncall ADE Demo.app/Contents/MacOS/oncall-ade"
)
```

在設定勾選回傳，既有及新增合成紀錄會送到 127.0.0.1:47831。歷史與評估頁可查看結果。服務預設使用執行目錄的 demo.sqlite。測試服務不具備企業認證，請勿對外開放。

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
