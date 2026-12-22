# Desktop operational acceptance — second phase

這是測試碼交付，不是產品修正。產品基線為公開 v2.97.16 `b3d0ef1d88d64c4bc896fa34d61d5b6b2cbb05fd`；接續第一版測試 commit `1ba2f3830aa6774325a247aaa10dd105ad12595e`。不改安全條件、不推 main、不部署。

新增 **45 組：10 PASS、35 FAIL**。其中 **9 個中性對照全部 PASS**；36 個術語驗收為 **1 PASS、35 FAIL**。沒有 HARNESS_ERROR，也沒有把未送到模型的術語問題標成 PASS。

原有 64 組重跑仍為 **5 PASS、59 FAIL**。合計 109 組（含 9 個中性對照）為 **15 PASS、94 FAIL**；兩個驗收命令均退出 1。標準 Rust 448 PASS／0 FAIL／10 ignored，標準桌面 34 PASS／exit 0，另外列示，不能代表術語需求完成。

## 重播

先依專案既有方式離線建置此分支的 macOS App（`sh scripts/package-demo.sh`，可用 `ADE_APP_OUT` 指定暫存位置）。使用 Node 22、Cargo 與已安裝的 OpenCode 1.19.6。

```sh
node tests/operational-acceptance/run.cjs '/absolute/path/Oncall ADE.app/Contents/MacOS/oncall-ade'
node tests/operational-acceptance/desktop-entries.cjs '/absolute/path/Oncall ADE.app/Contents/MacOS/oncall-ade'
```

第二個命令可追加 `route index` 單獨重播；index 0 是中性對照，1–4 依序為 Azure token 更新失敗、API key 輪替、authorization 設定錯誤、Kubernetes Secret 已過期。完整命令逐一跑完所有組合，任何 FAIL 或測試執行錯誤都非零退出；每次輸出獨立暫存紀錄與 results.json。第一個命令仍保留第一階段的未驗範圍提示，其桌面缺口由本矩陣更新。

## 實測矩陣

| 實際桌面入口 | 中性 | Azure token | API key | authorization | Kubernetes Secret | 術語失敗階段 |
|---|---|---|---|---|---|---|
| 手動查案按鈕／本案來源 | PASS | FAIL | FAIL | FAIL | FAIL | evidence |
| 同案追問 | PASS | FAIL | FAIL | FAIL | FAIL | dispatch |
| 失敗問題重新編輯／送出 | PASS | FAIL | FAIL | FAIL | FAIL | dispatch |
| 一般問答 | PASS | FAIL | FAIL | FAIL | FAIL | dispatch |
| SOP 問答入口 | PASS | FAIL | FAIL | FAIL | FAIL | dispatch |
| 跨案比較 | PASS | FAIL | FAIL | FAIL | FAIL | dispatch |
| 監控查案按鈕／量測來源 | PASS | FAIL | FAIL | FAIL | FAIL | reply |
| 個人模式問答 | PASS | FAIL | FAIL | FAIL | FAIL | dispatch |
| 回饋作為已登錄歷史參考 | PASS | FAIL | FAIL | FAIL | PASS | reply |

`dispatch`：已用實際送出按鈕操作，畫面出現拒絕且待測模型回合為 0。追問先完成一次中性查案；重試先產生一次合成模型失敗，再實際點「重新編輯」。這些準備回合從 testedTurnsObserved 扣除，不當作待測問題已送出。

`evidence`：已實際呼叫模型、收到對應分析，但含術語的本案來源沒有進入可核對引文。即使其他監控引文或原始文字仍在，仍判 FAIL。

`reply`：回覆／來源未達完整驗收。監控另記 sourcePresentAtModel：術語量測名稱未在實際模型來源中保留；fixture 不用外部已知術語假裝模型看過它。回饋失敗則記錄實際既有參考狀態，不猜底層 matcher。

## 入口與來源證據

- WebView 使用真正的查案按鈕、composer、重新編輯按鈕；只透過既有 action/read 觀察。沒有直接呼叫後端分析來假裝按鈕通過。公司／個人模式在 UI 明確斷言。
- 每組使用新 HOME／SQLite，只種測試偏好，不種分析結果。中性對照要求同輪完整分析、下一步及畫面可見；需要本案來源的路徑另要求正確引文。模型是本機合成 provider，但由實際安裝 OpenCode 呼叫，非預填 UI。
- 追問在 provider 端核對原回合存在於同一模型對話；一般／SOP／比較／監控核對實際 worker。計數 modelTurnsObserved 是觀察到的調查回合，不是工具循環內每次 HTTP 呼叫數。
- 回饋使用產品已支持、明確登錄為 history 的唯讀搜尋 summary 契約。畫面須有真實來源產生的 ARCH-901 參考標記、完整分析、下一步與獨立本案引文；歷史內容不能變成本案證據。此流程可能依現有設計保持尚未驗證／待人工審閱，並不要求冒充已驗證。
- 原有秘密哨兵、跨案／錯誤 session、來源冒充、歷史升格證據、取消／重開與無寫回負控全部保留。每個新桌面案例也核對 outbox 為空、隔離 profile 未變與測試 workers 結束。

## 未驗與限制

第一版列的八組桌面缺口已用九條路徑覆蓋（追問與重試分開）。這不是「全部術語已通過」：失敗入口已能從 UI 重現。仍未驗真實公司資料、公司模型／MCP、Windows/Linux，以及不同於已支持 summary 契約的未知廠商回饋格式；沒有憑空擴張 schema。

新程式只在既有 native UI 測試入口及合成 fixture 啟用。正常 App 路由、權限、目的地、privacy/scope 規則、保存行為、原文顯示與歷史標記均未修改。ADE 的回條檢查仍在 OpenCode 執行之後；不能藉此聲稱上游從未接收或保存受限內容。

開發過程曾有測試接線錯誤（下一步獨立欄位、重試按鈕 selector、Kuma DB 路徑、續談問題識別及參考結果容器）與過弱的「任一引文」斷言。均修正在測試側；舊結果作廢，不納入上述統計。最終全部中性對照通過後才採用術語結果。

最終 runner 另將不符合預期的子程序退出碼或缺少 profile／worker 清理確認判為 HARNESS_ERROR。加上此檢查後，45 組重新跑完，結果完全一致；沒有以 UI PASS 掩蓋清理失敗。
