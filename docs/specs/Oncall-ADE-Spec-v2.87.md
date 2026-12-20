# V2.87　OpenCode 與 ADE 同題查案

v2.87.0 沿用 [V2.86 的初判及案件保護](Oncall-ADE-Spec-v2.86.md)和 [V2.85 的安裝方式](Oncall-ADE-Spec-v2.85.md)。驗收時比較值班人員最後能讀到的判斷、證據、限制、處理步驟和回覆草稿。

## 查案行為

1. 工作區把一張 Ticket 的任務交給既有 OpenCode。由 OpenCode 決定模型與 Agent。要求回覆草稿時，將未送出的草稿另起一行附在下一步。人工核對後才能依公司流程公開回覆 User。
2. 在等待這次回答時，讀取同一工作階段訊息的 GET 若遇 HTTP 逾時，保留原工作階段與訊息識別碼，重新檢查任務是否有效，並在原有 180 秒等待期限內繼續讀取。每次 HTTP 讀取仍有自身上限，在途請求和停止程序可能花額外時間。不能因讀取慢就重送問題。權限拒絕、錯誤回覆、取消、轉派及逾期保留原有停止條件。
3. 允許本案工具夾帶受限形式的歷史摘要供初判參考。授權須由公司 MCP 服務端管理。工具輸入必須只含一個明確指向本案的識別欄位，工具輸出的最外層也須識別為本案。其他單號只可出現在可分離的 `history` 摘要項目，項目僅有有效的 `key` 及簡短、通過範圍與隱私檢查的 `summary`。必須另有可從本案核對的引文，並且模型回覆仍須通過單案範圍與隱私檢查。
4. 歷史摘要從可採用的證據移除。上述情況只給人工確認的初判，即使有本案引文也維持 `blocked`，不可覆核、轉回或沿用該輪 OpenCode 上下文。若帶有他案詳細欄位或無法核對請求，沿用原有隔離方式，僅列出本案可分離的片段或顯示受阻原因。
5. 回答提到授權「是否」過期時，區分疑問句和憑證賦值。顯示副本仍需通過完整隱私檢查。保留原始資料、工具輸入與其他欄位的保護。

## 可重複的真實模型對照

以下測試會使用個人 ChatGPT 訂閱額度。僅可使用 repo 內虛構資料，禁止改放公司資料。它不屬於日常自動測試。預設使用本機 macOS 上已登入的獨立 OpenCode 訂閱設定、OpenCode 1.19.6、Node 24 以及本機 Rust 建置工具。登入必須是單一 OpenAI OAuth，缺少登入時會停止。測試目錄中的 OpenCode 指定相同模型以利對照，日常 ADE 設定維持原狀。

在 repo 根目錄使用下列命令。每個命令只跑一張 Ticket 的一個入口。模型可能多步查詢，六輪會消耗訂閱額度。結果路徑須為新檔。

```sh
set -e
out=$(mktemp -d)
for id in LAB-701 LAB-702 LAB-703; do
  for route in direct ade; do
    node tests/opencode-comparison/compare.cjs --use-subscription "$route" "$id" "$out/$route-$id.json"
  done
done
node tests/opencode-comparison/report.cjs "$out/review.html" "$out"/*.json
printf '%s\n' "$out/review.html"
```

- 直接組執行 OpenCode CLI。ADE 組從合成指派清單建立 Ticket，經主 Agent 預約、OpenCode 工作階段、工具查詢、採用結果，從重開的 SQLite 核對對話與 Ticket。兩組使用相同問題和工具資料。ADE 另有正式的派工提示、來源時間及結構化回答要求。
- 每次使用新目錄、獨立工作階段、唯讀 Skill 和本機 stdio MCP。僅使用既有 OpenCode OAuth，不讀 Codex 登入，不繼承 API 金鑰。停止時檢查本輪程序及清除暫存目錄。輸出檔只供本機檢閱，請勿提交。
- 報告會比對工具與狀態，回答品質需逐題人工檢閱。只保留原文片段而沒有結論、工具失敗卻聲稱已確認、或 User 草稿未帶回，均應記為缺失。可用初判和可覆核結果分開計數。

[本輪結果](../reports/v2.87.html) · [測試資料](../../tests/opencode-comparison/cases.cjs) · [唯讀 MCP](../../tests/opencode-comparison/desk.cjs) · [內部複驗](../handoff/INTERNAL_HANDOFF.md)
