# v2.4 ｜單次訂閱提問與模型對照

沿用 [值班助手規格](Oncall-ADE-Spec-v2.1.md)。目標是用相同資料比較回答能力，保持背景工作成本可預期。Qwen 2.5 7B 仍是預設、排程與自動調查模型。ChatGPT 訂閱只供使用者明確指定的單一對話問題，自 v2.4.1 起由獨立的 OpenCode 1.19.6 執行 GPT-6.1 Sol，本機 Qwen 保持 OpenCode 1.3.0。沒有 API key 備援，不能把模型文字當成已經執行的操作。

## 操作與資料範圍

1. 先完成 [本機模型環境](Oncall-ADE-Spec-v2.0.md)。另將可信來源、符合平台的 OpenCode 1.19.6 原生執行檔安裝至 `~/.local/share/oncall-ade/runtime/opencode-1.19.6`，保留原本的 `opencode`。在 repo 根目錄執行 `sh scripts/chatgpt-login.sh`，或加上 `headless` 使用裝置碼。由 OpenCode 在專屬使用者目錄完成 ChatGPT OAuth。不要將授權碼或憑證貼到專案、日誌或對話中。
2. 在「值班對話」的「本次提問」選擇 ChatGPT，確認傳送範圍後再送出。使用合成資料，禁止輸入公司資訊。雲端會收到當次問題、相關案件摘要及查證資料，不附先前的聊天問答。多案問題可能涵蓋數個案件。指令與本機 SOP 直接在 ADE 處理。
3. 送出即回到 Qwen。訂閱提問不可加入等待中的追問佇列。每次建立獨立橋接程序，僅送一個 OpenCode message，不進行二次規劃或格式重試。95 秒到期關閉。訂閱請求失敗仍回到本機，失敗訊息與模型來源都在對話中。OpenCode 內部網路重試和實際扣額依服務端為準。
4. OpenCode 訂閱設定與其本機儲存位於 `~/.local/share/oncall-ade/runtime/subscription`，不讀取 Codex CLI 登入資料。結束程序不等同撤銷登入。若需登出，執行 `sh scripts/chatgpt-login.sh logout` 並在 OpenCode 選擇 OpenAI。
5. 本機 CI、打包、啟動及定時重查均不自動執行訂閱 A/B。重開不恢復訂閱選擇或重送中斷的問題。

## 驗收

- 用 Rust 單元測試驗證手動限定、重複領取、背景工作、重啟與排隊隔離。透過模型橋接測試驗證非 OAuth 拒絕、單次呼叫及格式錯誤停止。用桌面測試切換選項與還原，不在桌面測試中送出訂閱提問。
- 以 tests/assistant-ab.cjs 產生 8 個助手問題與 4 個 OC 查單問題，固定原文、時間、案件及證據。兩組獨立執行，每組上限 12 題，每題開新 Session。輸出 JSONL 的 id 與 sha 必須逐筆相同。模型格式錯誤保留失敗列，結束碼非零。服務錯誤立即停止。禁止為提高分數重抽。
- 單獨執行 `node tests/assistant-ab.cjs qwen`。經授權後才可執行 `node tests/assistant-ab.cjs subscription --use-subscription`。以實際輸出比對案件涵蓋、時間與環境邊界、是否捏造已操作，以及延遲和模型回報用量。這是對同一份證據的文字判斷測試，不驗 MCP、真正委派或寫單。OC-07、08 為監控狀態測試，不重複發到雲端。
