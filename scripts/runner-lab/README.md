# CI-3142 本機值班演練

在此 worktree 的 repo 根目錄執行 `sh scripts/runner-lab.sh`。開啟終端顯示的 127.0.0.1 網址。按 Ctrl+C 結束服務，重新啟動即可重置。所有分頁共用同一場演練，請使用單一分頁。問答只在頁面顯示，服務保留最近兩個問題，重新整理頁面不會重置服務。

使用 [V2.0 本機模型環境](../../docs/specs/Oncall-ADE-Spec-v2.0.md) 的 Node、OpenCode 與 Ollama，直接呼叫此分支的 model.cjs。獨立的本機網頁以合成快照模擬資料來源，依問題關鍵字挑選指標、日誌及演練手冊。不讀寫桌面程式資料庫，不連公司服務。僅限合成問題。DNS 故障與 RB-17 均為虛構。回答可能有誤，請展開查證來源核對。

| 切換情境 | 提問 | 查證重點 |
| --- | --- | --- |
| 故障 | 現在 GitLab 狀況如何 | 排隊 42 件，離線 5 台 |
| 故障 | 為什麼離線 | DNS 解析失敗 |
| 故障 | 查詢修復離線 Runner 的 SOP | RB-17 心跳、DNS、測試建置 |
| 部分恢復 | 還有什麼問題未解決 | 排隊 13 件，仍離線 3 台 |
| 監控中斷 | 目前排隊幾件 | HTTP 503，無法確認 |
| 恢復 | 現在狀況如何 | 排隊 0 件，可用 5 台 |

情境由操作者切換，問答期間鎖定快照。HTTP 503 是合成的監控資料。尚未涵蓋真正的 GitLab API、權限、網路故障、桌面案件路由或通知。

## 驗證

在 repo 根目錄執行以下指令。最後一項實際載入模型，輸出可能略有不同。

```sh
export PATH="$HOME/.local/share/oncall-ade/runtime:$PATH"
node tests/runner-http.cjs
node tests/runner-lab.cjs
node tests/runner-lab.cjs --model
```
