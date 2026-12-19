# V2.0 本機 OpenCode 值班調查

## 使用方式

第一次打開，請等候 GitLab Runner 排隊、PromoteWorkflow 發布失敗和 Harbor 拒絕讀取的調查完成。可問「REL-4827 卡在哪裡？」、「GitLab 排隊和 Harbor 有關嗎？」。在「設定 → 事件工具」按「恢復 Harbor 讀取並重查」，再問「REL-4827 前後的 HTTP 狀態碼有什麼不同？」。

收到新資料時會看到值班對話和最近通知。點案件通知檢視原始觀察，展開「查了哪些資料？」可比對模型說法。回覆草稿可編輯、複製，送出前請人工確認。沒有 Jira 寫入或變更服務的權限。

## 查詢 SOP

在值班對話或案件內輸入「幫我查 SOP」或「查處理手冊」。桌面程式直接讀取本機範例，列出摘要、來源和適用範圍，不經模型改寫。接著可問「有哪些步驟？」、「給我全文」或「還有嗎？」。改問事件狀態會回到模型調查。

目前只有 SOP-STAGE-7 的摘要「核對延遲與樣本時間」，沒有公司文件庫、完整手冊或服務專用 SOP。查詢 Harbor 等服務時會說明這項限制。查證建議不代表正式操作程序。

## 回答模板

工單、告警與 Runner 調查依序顯示「現況、依據、影響、下一步」。依據直接列出本次查到的來源與原文，方便核對數量及 HTTP 狀態碼。工單另有給開單者的回覆草稿。主對話追問使用「回答、依據、下一步」，由模型摘錄與問題相關的證據。

模板只檢查格式。請核對模型對影響範圍與原因的判斷，尤其是跨系統或跨時間的比較。

## 新機第一次設定

版本庫與桌面安裝包不含推理引擎、模型權重或登入資料。使用者目錄需要 Node.js 22 以上、OpenCode 1.3.0 原生執行檔、Ollama 和已下載的 qwen2.5:7b 模型目錄。macOS arm64 測試使用 Node.js 24、Ollama 0.40.24。Ubuntu 需改用 Linux 原生版本。先在核准環境取得軟體與權重。以下範例假設 Ollama 已在該使用者的家目錄儲存模型，所有執行檔皆為絕對路徑。

```sh
sh scripts/link-local-model.sh "$(command -v node)" /absolute/opencode /absolute/ollama "$HOME/.ollama/models"
```

腳本只建立符號連結，不覆蓋既有 runtime。OpenCode 與 Ollama 必須能獨立啟動，不能使用倚賴全域 npm 或登入 shell 的包裝腳本。若服務管理員另有模型目錄，請指定使用者可讀取的目錄。模型資料夾需含 manifests 和 blobs。應用程式從 ~/.local/share/oncall-ade/runtime 啟動專用程序。缺少元件、版本錯誤、模型回覆失敗時，按「重新查證」可重試，不提供備用罐頭答案。

## 桌面與資料邊界

- 日常預覽使用 investigations.sqlite。舊版 preview.sqlite 和 demo.sqlite 不會混入新調查。保留歷史版本的自動化測試，測試環境與本機推理分開。
- 主程序排程與背景調查分離。逐件推理，優先處理已送出的追問。取消後不採用遲來的結果，當下推理可能仍會跑完。若程序中斷，未完成的調查需重新啟動。
- 一次請求建立一個 OpenCode Session。第一步詢問模型要查哪些來源，桌面橋接程式限定可用的來源名稱，合併必要觀察後回傳資料。第二步由同一 Session 產生結論和草稿。模型按模板回傳 JSON。若格式錯誤或缺少必填內容（包括工單草稿），請模型重新填寫一次，仍不完整則回報調查失敗。來源選擇與查讀由 ADE 協調，沒有讓模型操作 shell 或讀取任意檔案。
- 案件、監控數值、發布流程是本機範例。GitLab、Harbor、PromoteWorkflow、Azure DevOps 有主要情境。Nexus、DevVM 只提供單筆查詢，OSS 保留原名並回報缺資料。服務依賴僅供測試。公司模型、正式資料源和企業權限仍須內驗。
- OpenCode 只接本機 Ollama。兩者監聽 loopback，OpenCode 使用每次啟動產生的密碼。Ollama 端點沒有獨立驗證，限單人可信工作站測試。模型工具權限預設拒絕，外部 Session 提問和授權橋接另由 ADE_OC_ROOTS 啟動。該模式、來源實驗與 ADE_EMPTY_WORKSPACE 均停用預覽推理。此版沒有把公司或多來源實驗資料送入模型。
- OpenCode 臨時目錄在橋接程序正常結束後清理。中途強制關機可能留下檔案。案件與追問在本機 SQLite 保留，未加密，不輸入公司原文或憑證。

## 記憶與驗收

從 SQLite 載入案件後，依編號、系統、時間、是否詢問過去事件以及近期對象挑選最多三件。每張卡帶最近兩次觀察摘要，再取最多兩輪相關對話。歷史上下文最多 1,200 個字元，另加本次問題、指令與本次來源資料。主對話保留最近 32 輪，案件查證紀錄獨立保存。這是關鍵字與規則檢索，過去事件仍可能漏查，指定單號最準確。模型也可能誤判關聯，請核對證據。

```sh
ADE_WINDOW_TESTS=1 sh scripts/verify.sh
node tests/model-smoke.cjs
node tests/opencode-smoke.cjs /absolute/opencode
cd apps/desktop/src-tauri
cargo test --locked model::tests::real_model -- --ignored --nocapture
```

基本套件與真模型測試分開執行。真模型驗收檢查同一工單在 403、200 兩種觀察下的回覆、後續問題與重開資料庫後的歷史檢索。另見 [HTML 報告](../reports/v2.0.html)。
