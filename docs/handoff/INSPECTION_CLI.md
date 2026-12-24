# 用本機指令查案

從 v2.97.26 起，直接使用桌面版內的 `oncall-ade`。每次換樣本只需改標準輸入。指令輸出 JSON，`--help` 列出用法，`--version` 確認版本。

## 先試一份 SOP，不必啟動桌面

Ubuntu 套件的指令是 `/usr/bin/oncall-ade`。macOS 可在解壓目錄的每個終端機先執行下列指令，或改用實際安裝路徑。

```sh
export PATH="$PWD/Oncall ADE.app/Contents/MacOS:$PATH"
oncall-ade --version
```

```sh
printf '%s' '{"result":"ABC-123"}' | oncall-ade probe OPS-401 sop
printf '%s' '{"result":"ABC123"}'  | oncall-ade probe OPS-401 sop
oncall-ade probe OPS-401 sop < sop.txt
```

目前開發版兩筆都會得到 `validation=passed`、`reference=references`，結束碼 0。手冊正文不決定查詢對象，也不會成為本案證據。v2.97.27 發行檔在第一筆會回傳 `S001` 和結束碼 1。

單份檢查可把 `sop` 換成 `history` 或 `current`。輸入應為工具原始輸出，保留重複鍵、跳脫和換行。這個捷徑假設工具角色已知，以本案 ID 或固定關鍵字「服務延遲」當查詢參數。要查實際參數、工具名稱或多份輸出的影響，請使用下方完整回合。

## 讀診斷和目前卡片

在原有工作環境啟動一次桌面。若桌面已開啟，先試 `oncall-ade diag`。無法連線時，待工作告一段落再完整退出，以原有設定重開。不要在正式環境覆蓋既有工具登錄。

```sh
oncall-ade --inspect
```

用同一個作業系統帳號另開終端機，等主視窗就緒。照常查案，無需再定時按鈕。

```sh
oncall-ade diag
oncall-ade diag --follow
# Ctrl-C 結束追蹤後，或另開終端機
oncall-ade card OPS-401
```

- `diag` 讀取本次啟用後仍在記憶體的安全診斷。每次最多保留最近 20 輪，每輪最多 96 筆事件。無法追溯關閉前或未啟用時的調查。
- `--follow` 先印快照，之後每秒查一次，只在有變化時印出變動調查的完整紀錄，每行一份 JSON。依 `run_id` 更新同一輪，勿將每行當成一次新派工。看 `first_failure` 和 `events` 的階段、原因、欄位和規則。匿名診斷不含工單編號或工具正文。
- `card` 按完整單號取目前可讀案件的標題、三行卡片、進度、狀態與可用的核對摘要。與桌面共用 `shiftCard` 及 `caseStatus`。需保留主視窗。資料過期、撤權、換案或無法確認來源時停止，沒有本機舊檔備援。逐字回答仍在桌面的「OpenCode 本輪原文」。

## 試算同一張單收到這輪回答後的卡片

把下列合成資料存成 `turn.json`。按順序提供該輪全部工具與回答。測試範例使用已登錄為 `sop` 的 `desk_manual`。

```json
{
  "tools": [
    {"tool":"desk_ticket","input":{"id":"OPS-401"},"output":"OPS-401 工單延遲"},
    {"tool":"desk_manual","input":{"keywords":"服務延遲"},"output":{"result":"ABC-123"}}
  ],
  "answer": {
    "conclusion":"請核對服務端的變更時序",
    "evidence":["OPS-401 工單延遲"],
    "gaps":[],
    "next":"比對部署時段"
  }
}
```

```sh
# 僅此合成範例為離線指令設定工具用途
ADE_OPENCODE_REFERENCE_TOOLS='{"desk_manual":"sop"}' oncall-ade probe OPS-401 < turn.json

# 已用 --inspect 啟動、登錄相同用途且有這張單的桌面
oncall-ade preview OPS-401 < turn.json
oncall-ade card OPS-401
```

| 指令 | 判定依據 | 適用範圍 |
| --- | --- | --- |
| `probe` | 假設只有本案且已指派，讀本次指令環境的工具登錄 | 可省略回答只核對工具。無法證明實際指派或權限 |
| `preview` | 在桌面當下的案件副本中執行手動查證與採用流程，沿用桌面啟動時的工具登錄 | 要有完整回答與可手動查證的有效工單。忙碌或無法建立查證時會失敗 |
| `card` | 桌面當下的實際案件 | 可用來和預覽或之後實際查證的結果比對 |

一般文字只對照工作區已有的完整單號。用 `probe OPS-401` 時，敘述中的 `OPS-402` 只是文字。若桌面已有這張單，`preview OPS-401` 就會辨識出另一案，回覆仍會收件，證據待核對。若工具查詢欄位直接指定 `OPS-402`，兩種模式都不會把它當作 `OPS-401` 的證據。

每個工具需有名稱、物件型別的 `input`，以及 `output`（字串、物件或陣列）或 `error` 字串。需要保留精確格式或重複鍵時，把原始輸出及回答各自作為 JSON 字串。外層 JSON 不允許重複鍵。每次 stdin 限 UTF-8、1 MiB，完整回合最多 64 個工具。核對 `roles` 是否符合實際用途，未登錄工具一般按 `current_read` 處理。公司設定請參考[工具辨識與登錄](V2.88_INTERNAL_AGENT.md)。

**判讀方式**

請分開核對回覆、參考來源與本案引文。即使 `adoption=verified`，同輪的手冊也可能因資料格式而被隔離。檢查 `reference`、`rules`、`evidence_count` 及卡片狀態，並比對本輪原文。開發版取消長整數門檻。一般文字中的百分比字串無須成功解碼，明確指定的工具目標仍須通過解碼和案件範圍核對。

- 結束碼 0 表示已取得結果。先檢查 `tool_failed`、`reference` 與 `rules`。`validation=passed` 仍可能有工具錯誤或資料已被隔離（`quarantined`）。
- 完整回合先看 `validation`，再看 `adoption`。開發版將收到回答和建立查證紀錄分開處理。即使無法建立紀錄，仍可讀取同一輪的原文。只有工具的指令仍單獨檢查來源。
- `source_eligible=false` 表示工具來源無法通過範圍或結構檢查。結合 `rules` 查看原因。`true` 仍可能只有參考資料或工具自己的失敗訊息。
- `verified` 對應卡片 `done`，代表有可核對的本案證據。`unverified` 對應 `received`，表示已收到回覆，未建立可覆核的工單結果。上方合成回合會得到 `verified` 和 `evidence_count=1`，其中採用的是工單工具的引文。手冊及混合來源的模型判斷不寫入工單。`rejected` 表示回合本身出錯。預覽只操作副本。
- 結束碼 1 表示驗證停止，JSON 仍可讀。查看 `reason` 和 `rules`。結束碼 2 表示無法判定，請看標準錯誤。遇到資料異動請重查。
- 重播從工具回傳與最終回答開始。模型未來會說什麼、實際網路、登入、工具執行、查案期間的案件異動和完成時間都無法由樣本預知。只有當輸入、設定、來源和案件狀態相同時才適合比對。

## 停用及資料邊界

查詢指令不呼叫模型、不派工、不寫回 Jira 或原案。使用 `--inspect` 會啟動平時的桌面，原有排程仍按設定運作。同一帳號的本機程式能透過私有目錄 `~/.oncall-ade-inspect/` 下的 Unix socket 查詢，未開放網路連接埠。卡片與終端輸出可能包含案件內容，僅在核准環境操作。正文走標準輸入，勿把真實資料、憑證或紀錄貼入命令列或提交到 Git。

在桌面關閉安全診斷即清除紀錄、結束追蹤並停止提供卡片。完整結束桌面後不加 `--inspect` 啟動，即不建立查詢端點。詳見[實測、重現步驟和回退](../validation/v2.97.26.md)。
