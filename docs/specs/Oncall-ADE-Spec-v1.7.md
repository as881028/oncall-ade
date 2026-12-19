# V1.7｜多來源實測

## 驗收目標

在工程師的電腦用獨立服務測試「沒有開單，ADE 也能先發現異常」。驗收點為實際桌面聊天紀錄中的文字。一般啟動保持既有演練，不啟動服務。測試模式隔離 SQLite、禁止原生通知，隱藏視窗並停用既有合成排程。

## 在已建置的電腦重跑

在 repo 根目錄執行。第一次會用 curl、tar、shasum 下載並校驗固定版本，使用內附的 Node 22.22.0 和 npm 安裝 Kuma。需要可用的網路，預留約 2 GB。macOS arm64 已驗證，Ubuntu x86_64 仍需有圖形桌面的實機驗證。不能在公開主機對外啟用。

```sh
sh scripts/source-lab.sh
# 想看逐步出現的對話時
ADE_TEST_VISIBLE=1 sh scripts/source-lab.sh
```

若沒有 release 執行檔，先依 [桌面建置說明](../validation/external-desktop.md) 準備相依套件，進入 apps/desktop 執行 npm ci、npm run build，再進入 src-tauri 執行 cargo build --release --locked。也可用 ADE_LAB_BINARY 指定已編譯的 V1.7 執行檔絕對路徑。

- 快取位於 XDG_CACHE_HOME 或 ~/.cache 下的 oncall-ade/sources-1.7-平台。只保留工具。每輪在暫存目錄建立新的工作區、隨機測試密碼與動態 loopback 連接埠。正常結束、SIGINT 或 SIGTERM 時移除本輪工作區並停止子程序。
- services/source-lab/run.cjs 建立測試端點、設定三套服務與改變輸入。桌面 Rust 在同時有 ADE_TEST_HOME 和 ADE_SOURCE_LAB 時才啟用，固定 GET 至 127.0.0.1，禁用代理與重新導向，不接收外部 URL。只把解析後的訊息放入記憶體。React 在訊息實際出現後回報步驟，測試程式才改變下一個條件。
- 預設輪詢間隔 1.4 秒，單一請求上限 2 秒。測試用暫時管理員帳密只供隔離服務使用。正式整合必須改為唯讀最小權限、受管憑證與來源白名單。

## 來源與限制

| 來源 | 驗收 | 尚未覆蓋 |
| --- | --- | --- |
| Uptime Kuma 2.5.13 | 真實 HTTP monitor 每 2 秒探測合成付款端點。桌面讀取 /metrics，按名稱與 URL 選取唯一 monitor_status。測試另以 Socket.IO 核對 503 和 200。 | /metrics 沒有每筆 heartbeat 的時間戳，尚未驗證監控程序卡住但仍回舊狀態。 |
| Grafana OSS 12.3.1 + Prometheus 3.5.0 | Prometheus 每秒抓合成 exporter。ADE 經 Grafana datasource proxy 查過去 6 秒的 ade_runner_queue，限定 job 和 pool，採唯一且新鮮的序列。數值大於 20 提醒，斷樣保留異常，收到有效低值才回落。 | 非真實 CI Runner，門檻與快速取樣僅供測試。未使用 Grafana Alerting。 |
| Jira Cloud API 模擬 | GET /rest/api/3/search/jql 僅接受指定查詢及測試身分。驗證無單、LAB-101 派單、429 和 Retry-After 秒數、恢復後不重複通知。 | 單頁單案。未接 Atlassian、OAuth、公司欄位、分頁或 webhook。 |
| 值班對話 | 依探測結果組合回覆建議，未送出。 | 未啟用真實模型、自由對話或自主根因分析。OpenCode 另跑 V1.6 測試。 |

[Jira Cloud 搜尋介面](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-search/) · [Uptime Kuma 版本](https://github.com/louislam/uptime-kuma/releases/tag/2.5.13) · [Grafana 下載](https://grafana.com/grafana/download/12.3.1?edition=oss) · [Prometheus 版本](https://github.com/prometheus/prometheus/releases/tag/v3.5.0)
