# 值班助手階段報告

[現行規格與後續順序](../specs/Oncall-ADE-Spec-v2.1.md)

## v2.0-baseline ｜開發前盤點

基準為 v2.0（a4b54ba）加主工作樹既有的監控修正、本機 SOP、模型模板、情境與打包驗證。另一路 sim/runner-live 未合入。遠端 CI 未觸發。依 [首次驗證紀錄](../validation/2026-12-19-oncall.md)，6 個情境曾通過，但 OC-01 由程式代答，無法據此推斷模型品質。此標籤僅供復現。下一階段拆開流程與回答品質的驗收。

## v2.1 ｜調查邊界

刪除模型橋接層的 Runner 固定建議、Harbor 特例與跨案回答改寫。保留模型原意、欄位格式、空回覆重試與本次來源。合成資料對應仍限本機演練。

macOS arm64，以現有鎖定相依套件執行 TypeScript、esbuild、cargo fmt、cargo build、cargo test（44 通過、3 個獨立整合測試預設忽略）、模型模板 2 項通過。sh scripts/oncall-scenarios.sh 經 OpenCode 與 qwen2.5:7b 實跑 32.08 秒，流程六項通過。原問句的 QUALITY 檢查 OC-02、05 通過，OC-01 沒有明確回答是否重跑，OC-03 沒有說明因果證據不足。不可把流程通過解讀為 AI 判斷正確。下階段處理忙碌時的指令與排隊。
