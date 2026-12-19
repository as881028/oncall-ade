# V2.6 ｜Uptime Kuma 主動巡檢

承接 [V2.5 派工與上下文](Oncall-ADE-Spec-v2.5.md)。桌面程式主動讀取本機 Uptime Kuma 2.5.13 的 /metrics。無需 Webhook，無接收端，無 Token 儀表板。Kuma 模式只使用本機 Qwen 和獨立 SQLite，隔離演練、訂閱與公司系統。

## 啟動與邊界

完成 [本機模型安裝](Oncall-ADE-Spec-v2.0.md) 後，先完全結束舊版。以安全方式將本機 Kuma 專用的 Authorization 值（含 Basic 前綴）放入 ADE_KUMA_AUTH，避免把密碼寫入指令列或專案。未設定憑證時嘗試匿名讀取。從 repo 根目錄啟動：

```sh
ADE_KUMA_PORT=3001 ADE_KUMA_INTERVAL=30 "apps/desktop/src-tauri/target/release/Oncall ADE Demo.app/Contents/MacOS/oncall-ade"
```

限 IPv4 loopback，固定 GET /metrics，停用代理及重新導向。一般模式間隔 30–60 秒，預設 30 秒。立即查一次，每次完成後才計算下次間隔。不同連接埠分開保存。未指定連接埠維持原工作區。單一連接埠應固定對應同一套 Kuma。只適用本機測試或受控轉送，尚未提供遠端 TLS 或公司登入。測試資料不得包含公司機密。

## 事件與驗收

- 依 monitor_id 解析 monitor_status，顯示監控名稱及目前狀態。不保存原始 metrics、URL、其他標籤或授權標頭。只讀取匯出狀態，不能從中推斷 HTTP 回應碼、心跳新鮮度或根因。
- 0 建立事件。開啟自動調查時經 V2.5 委派監控角色，僅傳本案狀態。持續 0 不重複派工。重啟重新巡檢，已完成的事件不重派，中斷的調查須再次看到異常才重啟。
- 1 關閉對應未結事件，保留記錄，聊天通知並沿用系統通知偏好。丟棄遲到調查。日後再次異常建立新事件。正常和恢復本身不呼叫模型。
- 連線失敗、格式錯誤、狀態不明、重複 ID 或項目消失不能作為恢復依據。只在可用性轉換時提示，避免洗版。
- 實測以本機真實 Kuma 監控可切換 HTTP 200/503 的合成服務。驗證桌面聊天、模型查證證據、連續故障去重與恢復。另以離線測試驗證重啟、來源中斷及多項目隔離。

## 重現整合測試

先建置前端及 release 執行檔，準備本機 Qwen。執行以下命令啟動暫時的 Kuma、HTTP 端點及獨立桌面工作區。測試使用 1 秒巡檢間隔、2 秒探測間隔及 5 秒讀取逾時。會暫停本輪專用的 Kuma 程序以重現監控失聯，結束時自動停止服務並移除暫存資料。首次下載沿用 [來源測試環境](Oncall-ADE-Spec-v1.7.md)。

```sh
ADE_KUMA_LAB=1 sh scripts/source-lab.sh
```

加入 ADE_TEST_VISIBLE=1 可看見測試視窗。這個測試入口是暫時性質，平常使用請依前面的啟動方式連到指定連接埠。未提供自動安裝常駐服務，桌面程式完全結束後停止巡檢。
