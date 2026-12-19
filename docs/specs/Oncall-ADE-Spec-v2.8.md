# V2.8 個人值班環境

每位值班者使用自己的 OS 帳戶，在 macOS 或 Ubuntu 啟動桌面程式。沿用 V2.7 工作區與事件關聯，不建中央帳號、排班、權限分級或跨機鎖。關閉視窗仍在背景執行，完全退出才停止巡檢。多人在不同主機同時巡檢相同來源仍可能重複派工。

## 驗收條件

1. 新機能獨立建置桌面程式，不需先下載模型。可連結既有本機工具，重跑不覆蓋。離線健檢列出 Node、OpenCode、Ollama 和模型缺項，不啟動推論。
2. 個人 JSON 設定可指定 runtime、Ollama 模型與本機 Kuma 連接埠及間隔。未設定沿用 V2.7。設定頁顯示生效的模型，訂閱模式仍需手動選取。測試與個人資料隔離。拒絕未知欄位及無效設定，認證資訊不寫入設定檔。
3. 同一資料目錄只有一個桌面程序可讀寫工作區、輪詢或派工。以 OS 檔案鎖保護，正常退出和意外中止均可重啟。不同資料目錄能獨立運作。
4. 以兩個程序驗證互斥、異常退出及重啟，執行平台、六項值班情境與共用來源回歸。Tag 觸發 Ubuntu 平台驗證，模型驗證使用獨立執行環境。

本版維持既有 Skill 驗章及 OpenCode 工具限制。公司 MCP、正式來源授權與自訂 Skill 匯入另行驗證。

## 個人安裝與設定

建置使用 Rust stable 1.89 以上、Node 24 和 npm。macOS 在 apps/desktop 執行 npm ci --ignore-scripts 後回到專案根目錄執行 sh scripts/package-demo.sh。Ubuntu 參照[平台驗收](../validation/ubuntu.md)。套件不含推論服務或模型。

準備 Node 22 以上、相容的 OpenCode 1.3.0、Ollama 和已下載的 qwen2.5:7b。預設從 PATH 找工具，模型庫採 OLLAMA_MODELS 或 ~/.ollama/models。若使用包裝腳本或自行安裝，請提供可在隔離環境執行的原生檔完整路徑。可參考[本機模型設定](Oncall-ADE-Spec-v2.0.md)。

```sh
sh scripts/link-local-model.sh
# 或 sh scripts/link-local-model.sh /absolute/node /absolute/opencode /absolute/ollama /absolute/models
app="apps/desktop/src-tauri/target/release/oncall-ade"
"$app" --init-profile
"$app" --doctor
```

Ubuntu 安裝後可將 app 設為 /usr/bin/oncall-ade。初始化只建立新檔，權限 0600，既有檔案不覆蓋。預設位置 ~/.config/oncall-ade/profile.json。可透過 XDG_CONFIG_HOME 指定設定根目錄，或用 ADE_PROFILE 指定完整絕對檔名。完全退出並重開後生效。

```json
{
  "runtime_dir": null,
  "local_model": "qwen2.5:7b",
  "kuma_port": null,
  "kuma_interval": 30
}
```

- runtime_dir 留空值 null 時使用 ~/.local/share/oncall-ade/runtime。自訂時填絕對路徑，連結和登入腳本需傳入相同的 ADE_RUNTIME_DIR。local_model 採 Ollama 的名稱與標籤，另選模型時連結腳本需傳入對應 ADE_LOCAL_MODEL。其他模型的回答格式、速度與品質仍需另驗。
- kuma_port 為 null 時不主動連線。設定為 1 到 65535 會巡檢本機回環位址。間隔 30 到 60 秒。ADE_KUMA_PORT 和 ADE_KUMA_INTERVAL 優先於檔案，認證沿用 ADE_KUMA_AUTH。共用來源實驗由啟動器指定服務連接埠。不要把密鑰寫入 JSON。
- 健檢只檢查設定、Node 版本、可執行檔與模型 manifest。實際驗證推論使用 node tests/model-smoke.cjs 加上執行檔路徑。自動測試指定 ADE_TEST_HOME 時忽略預設個人設定，只有明確傳入 ADE_PROFILE 才載入。
- 同一應用資料目錄下的 instance.lock 由程序全程持有。鎖檔留在原處，請勿手動刪除。第二次啟動會退出，終端機顯示提示。升級前先退出未支援鎖的舊版。不同資料目錄互不鎖定。
