# OpenCode 1.3.0 本機提問介面

## 先用隔離環境驗收

一般啟動只會顯示「模擬提問」。要驗證真實 HTTP 介面，在已安裝 Node 24、Rust、桌面建置相依且 Cargo 已完成離線快取的 Mac 或 Ubuntu 上執行下列命令。傳入可信的 1.3.0 執行檔絕對路徑。

```sh
node tests/opencode-smoke.cjs /absolute/path/to/opencode
```

腳本建立一次性 HOME、工作資料夾、隨機密碼及兩個 loopback 服務。測試模型只回傳固定工具呼叫。OpenCode 建立三層 Session，子層請求 read、孫層詢問環境。Rust 測試拒絕子層、驗證舊卡失效、回答孫層 Stage，最後確認孫層完成。此測試由 Node 單獨啟動，例行 cargo test 將它標成 ignored。沒有驗證模型是否會自行委派任務。

## 選用連線

只供隔離測試。使用專用、啟用 Basic 認證且僅監聽 127.0.0.1 的 OpenCode 1.3.0。先從同一工作目錄的 OpenCode 取得根 Session ID，由啟動程式向 ADE 程序注入下列環境變數。macOS 需直接啟動 App 內 Contents/MacOS/oncall-ade，先退出舊程序。Ubuntu 執行 oncall-ade。不要在 Git、shell 歷史或截圖中保留 Basic 值。

| 變數 | 內容 |
| --- | --- |
| ADE_OC_ROOTS | 例如 `{"ses_example":"OPS-123","ses_other":"OPS-456"}`，最多 32 個根。名稱使用英文、數字、底線、連字號。必須是可信任的本機案件對照。 |
| ADE_OC_PORT | 專用服務的 TCP 連接埠 |
| ADE_OC_BASIC | 由啟動器提供 Base64(username:password)，不含 Basic 前綴，視同明文密碼。 |

未提供 ROOTS 或使用 ADE_TEST_HOME 時只跑演練。實際連線模式只接手待答項目，其他聊天、派單與監控仍用合成資料。停用時移除三個變數並重新啟動。ADE 不代管服務、建立正式根 Session 或修改工具設定。請在專用服務預先限制工具、可見目錄與模型，尤其覆核子代理的實際權限。ADE 無法攔截 OpenCode 已經允許的工具。

## 路由與限制

- 每輪間隔約三秒。GET /global/health 確認版本，GET /question、/permission 讀待答清單，各類最多 64 筆。GET /session/{id} 回溯 parentID，單輪快取，根以外最多 12 層。無綁定的樹不進畫面。請使用專用實例，清單 API 會在本機程序內讀取該服務可見的請求。
- 每張卡以類型、案件、路徑和原始內容的 SHA-256 識別。送出前重新列舉。相同類別的重複 ID、連線失敗或版本不符停止處理。可識別的敏感資料、過長字串和異常路徑略過並顯示提示。長路徑有機會誤判，留在原服務處理。
- POST /question/{id}/reply 傳 `{"answers":[["Stage"]]}`，每題一個陣列。略過送 /question/{id}/reject。POST /permission/{id}/reply 只傳 once 或 reject。僅單一絕對路徑、有限字元的 read 可按兩次核准。這是對 OpenCode 所列模式的一次授權，未解析符號連結或檔案內容。
- V1 POST 以 request ID 定址。重新核對與寫入間仍有競爭窗口。不可假設多個客戶端能原子授權。使用單一操作端，逾時先到原服務查證。父層取消後以伺服器仍列出的請求為準。重開會重新讀取尚在服務上的問題，未送草稿和演練卡不保存。
- [OpenCode Agents](https://opencode.ai/docs/agents/) 說明子代理邊界。[新版 API](https://opencode.ai/docs/build/api) 已有不同的表單與權限路由。此版依 [1.3.0 SDK 型別](https://unpkg.com/@opencode-ai/sdk@1.3.0/dist/v2/gen/types.gen.d.ts) 實作，其他版本需獨立測試。
