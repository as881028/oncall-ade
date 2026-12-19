# V2.13　公司模型、Skill 與唯讀 MCP 接入準備

透過獨立公司設定，以本機代理查證並回傳證據。

## 啟用與隔離

無 company 欄位時延用 V2.10 訂閱設定。建議以 ADE_PROFILE 指向另一份絕對路徑的 JSON 檔案，避免誤載個人設定。公司模式優先，沿用單一實例鎖，工作資料存於 company 子目錄，不載入範例工單，不允許切換個人訂閱。使用不同公司環境時需分開應用程式資料目錄。公司與一般模式均可選平台摘要。

```json
{
  "chatgpt": false,
  "company": {
    "model_port": 8100,
    "model": "approved-model",
    "skill_path": "/opt/oncall/SKILL.md",
    "mcp_port": 8200,
    "read_tools": ["ticket_status"]
  }
}
```

- 使用可信的本機代理，模型只連 127.0.0.1 的 /v1/chat/completions。代理負責上游驗證、權限、加密和稽核。透過執行環境注入 ADE_COMPANY_MODEL_TOKEN，啟用 MCP 時另需 ADE_COMPANY_MCP_TOKEN。禁止將憑證寫入設定檔。用 --doctor 檢查設定，不會驗證上游授權。
- Skill 可省略，僅讀取指定絕對路徑的 Markdown，最多 4096 bytes。查證限前 1200 字以內，不執行程式。公司查詢與證據可能留存在本機，請遵循資料保存規範。
- MCP 可整組省略。支援 [Streamable HTTP](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports) 的無狀態 JSON 子集，路徑 /mcp。使用 2025-06-18，無 SSE、工作階段或分頁。每次最多呼叫一項[工具](https://modelcontextprotocol.io/specification/2025-06-18/server/tools)，須列在最多八項的清單中，標示 readOnlyHint 為真，拒絕明示破壞性工具。只傳 question 字串，限文字結果。標記不能保證唯讀，代理端仍須限制權限。
- 無 Kuma 時可用 MCP 按提問查證，查詢結果不會自動匯入工單。工作總覽只統計工作區已載入的案件。新監控異常查證失敗保留來源摘要，不改用其他模型。暫不支援公司模式與多來源實驗環境並用。

## 驗收

本機替身以虛構問題驗證主 Agent、初始化、工具清單、指定工具查詢、查證子 Agent 與證據回傳。驗證設定錯誤與未列入工具會被拒絕。實際公司端仍須確認代理、授權、工具格式、資料使用範圍與模型效果。
