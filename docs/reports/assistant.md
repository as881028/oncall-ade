# 值班助手階段報告

[現行規格與後續順序](../specs/Oncall-ADE-Spec-v2.1.md)

## v2.0-baseline ｜開發前盤點

基準為 v2.0（a4b54ba）加主工作樹既有的監控修正、本機 SOP、模型模板、情境與打包驗證。另一路 sim/runner-live 未合入。遠端 CI 未觸發。依 [首次驗證紀錄](../validation/2026-12-19-oncall.md)，6 個情境曾通過，但 OC-01 由程式代答，無法據此推斷模型品質。此標籤僅供復現。下一階段拆開流程與回答品質的驗收。

## v2.1 ｜調查邊界

刪除模型橋接層的 Runner 固定建議、Harbor 特例與跨案回答改寫。保留模型原意、欄位格式、空回覆重試與本次來源。合成資料對應仍限本機演練。

macOS arm64，以現有鎖定相依套件執行 TypeScript、esbuild、cargo fmt、cargo build、cargo test（44 通過、3 個獨立整合測試預設忽略）、模型模板 2 項通過。sh scripts/oncall-scenarios.sh 經 OpenCode 與 qwen2.5:7b 實跑 32.08 秒，流程六項通過。原問句的 QUALITY 檢查 OC-02、05 通過，OC-01 沒有明確回答是否重跑，OC-03 沒有說明因果證據不足。不可把流程通過解讀為 AI 判斷正確。下階段處理忙碌時的指令與排隊。

## v2.2 ｜工作控制

同一聊天頁顯示工作量，支援工作總覽、查狀態、重查及取消標準調查。單一背景推理工作者，管理指令繞過模型，一題之外最多排 8 題。中斷後提示重新提問。取消只使結果失效，不承諾遠端中止。未綁定公司 Session。

macOS arm64，cargo test 46 通過、3 項獨立整合預設忽略。模板 2 項、型別、打包前端、Rust 格式與建置通過。首次佇列測試發現失敗追問改變最近對象，修正後通過。首次 node tests/model-smoke.cjs 因工作總覽含 HARBOR-403 提早滿足舊文字條件，資料庫驗證失敗。限定 OpenCode 回答並增加訊息順序與空佇列驗證後，隔離 Tauri 視窗、SQLite、真模型複測通過。下階段加入有限期追蹤與日結。

## v2.3 ｜追蹤與每日總結

「定時追蹤」先填入可修改的指令，送出後建立有截止時間的排程。每案限一筆，每筆最多 24 次。工作區保存排程，忙碌略過、逾期停止，睡眠後不大量補跑。停止後續排程不取消當前調查。「每日總結」依本機午夜統計現存紀錄，跨日未結工作另列並可開啟。日結不以模型判定案件完成，不統計採用率或已轉回件數。

### 驗收結果

- macOS arm64，本機合成資料。TypeScript、esbuild、cargo fmt、cargo build（debug 及 release）、git diff --check 通過。cargo test --locked 49 通過，3 項預設忽略。排程測試使用可控時間驗證忙碌、跨時段、序列化、取消、結案與到期，未做全天耐久測試。
- node tests/core.test.cjs、node tests/ui-copy.cjs、node --test tests/phase0.test.cjs tests/model-template.test.cjs 通過。node tests/model-smoke.cjs 驗證隱藏 Tauri 視窗內工作總覽、日結、送出並停止追蹤、通知導覽、SOP、追問、草稿及 SQLite 狀態。
- sh scripts/package-demo.sh 實跑平台六案，35.87 秒全通過。macOS Demo.app 本機簽章驗證成功。OC-01 只摘要排隊資訊，OC-03 將缺乏證據說成無直接關係，兩項 QUALITY 失敗。OC-02、05 通過關鍵詞檢查，仍需人工核對。OC-07、08 為資料與狀態測試。
- 沿用現有 node_modules，環境沒有 npm，未跑 npm ci 全新安裝、完整 verify.sh、Ubuntu 與遠端 CI。未測正式內網、實際 Jira 轉回或個人 OpenCode 接續。

### 下一關

在核准的內網測試站核對公司 Skill、MCP、Session 和實際可見的工具事件。先驗唯讀調查與撤權，再驗允許寫入的 Jira 沙盒。結案與轉回仍需人工，沒有對外送出。參見 [移植計畫](../handoff/INTERNAL_HANDOFF.md)。
