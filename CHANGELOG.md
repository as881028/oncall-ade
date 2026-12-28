# Oncall ADE 版本紀錄

Git 使用附註標籤 v主版.次版 或 v主版.次版.修訂版。從 V1.6 起每版一起更新規格、驗收結果、HTML 報告及套件版號，再將標籤指向該版最終 commit。已交付的標籤保持原位。

| Tag | 可回看的變更 | 驗證範圍 |
| --- | --- | --- |
| v2.99.4 | [工單先看重點](docs/reports/v2.99.4.html) | 用台灣常用說法提示下一步。分開查看草稿和查詢紀錄，核對全選、複製與切換工單。[規格](docs/specs/Oncall-ADE-Spec-v2.99.md) · [驗收紀錄](docs/validation/v2.99.4.md) |
| v2.99.3 | [避免漏接 OpenCode 回覆](docs/reports/v2.99.3.html) | 核對同輪送達、最終文字和會話權限。暫時失敗只重讀，不重送。[規格](docs/specs/Oncall-ADE-Spec-v2.99.md) · [調查與複驗](docs/validation/v2.99.3.md) |
| v2.99.2 | [完整保留 OpenCode 回覆](docs/reports/v2.99.2.html) | 逐字顯示與複製，重開後依權限讀取。查詢紀錄分開顯示工具狀態與本案依據。[規格](docs/specs/Oncall-ADE-Spec-v2.99.md) · [回傳機制與驗收](docs/validation/v2.99.2.md) |
| v2.99.1 | [新派單自動初查](docs/reports/v2.99.1.html) | 新派單依序送查，主對話提示確認服務狀態，詳情顯示給報單人的原文。[規格](docs/specs/Oncall-ADE-Spec-v2.99.md) · [驗收](docs/validation/v2.99.1.md) |
| v2.99.0 | [給 USER 的回覆](docs/reports/v2.99.0.html) | 右側顯示與複製 OpenCode 最終原文，收起本輪依據，追問時保留並排閱讀。[規格](docs/specs/Oncall-ADE-Spec-v2.99.md) · [驗收](docs/validation/v2.99.0.md) |
| v2.98.0 | [一句話提示與右側詳情](docs/reports/v2.98.0.html) | 預覽保留草稿，插話後先消除追問歧義，移除自動繁簡轉換。[規格](docs/specs/Oncall-ADE-Spec-v2.98.md) · [驗收](docs/validation/v2.98.0.md) |
| v2.97.27 | [等待人工補充時繼續查案](docs/reports/v2.97.27.html) | 單案待答釋出工作位置，回到原會話。相同任務依序與切單各 5 次模型請求。互動工具須明確啟用。[規格](docs/specs/Oncall-ADE-Spec-v2.97.md) · [驗收與用量](docs/validation/v2.97.27.md) |
| v2.97.26 | [用指令查診斷、工具輸出與卡片](docs/reports/v2.97.26.html) | [操作手冊](docs/handoff/INSPECTION_CLI.md) · 逐筆比對 7 組合成預覽與實際調查，16 次權限檢查，保留原文與案件範圍規則。[規格](docs/specs/Oncall-ADE-Spec-v2.97.md) · [驗收](docs/validation/v2.97.26.md) |
| v2.97.25 | [追蹤通知與重查結果](docs/reports/v2.97.25.html) | 找回六種追蹤原因及手動重查結果，移除無效篩選與閒置查詢。原文卡合併讀取，逐案核對。含前後量測與回退。[規格](docs/specs/Oncall-ADE-Spec-v2.97.md) · [驗收](docs/validation/v2.97.25.md) |
| v2.97.24 | [移除敏感詞過濾](docs/reports/v2.97.24.html) | 提問、來源、引文與回答都依內容結構及案件範圍處理。完整原文先顯示，另列核對紀錄。已核對的結論及引文可能含敏感值。[規格](docs/specs/Oncall-ADE-Spec-v2.97.md) · [驗收](docs/validation/v2.97.24.md) |
| v2.97.23 | [原文顯示與未驗證回覆保存](docs/reports/v2.97.23.html) | OpenCode 原文逐字顯示。未驗證內容只在本機暫存。修正 SOP 文字誤判、排序欄位及重複鍵檢查。[規格](docs/specs/Oncall-ADE-Spec-v2.97.md) · [驗收](docs/validation/v2.97.23.md) |
| v2.97.22 | [工單引用 SOP 時保留分析](docs/reports/v2.97.22.html) | 已登錄 SOP 的本文、純文字和列表摘要不再套用敏感詞掃描。90 個合成組合通過，多案展開仍有間歇逾時。[規格](docs/specs/Oncall-ADE-Spec-v2.97.md) · [驗收](docs/validation/v2.97.22.md) |
| v2.97.21 | [顯示完整 OpenCode 原文](docs/reports/v2.97.21.html) | 逐字顯示與證據核對分開，驗證八個入口的 48 題及含敏感字串的原文。[規格](docs/specs/Oncall-ADE-Spec-v2.97.md) · [測試結果](docs/validation/v2.97.21.md) |
| v2.97.18 | [自有程序群組清理](docs/validation/v2.97.18.md) | 主程序先退出、MCP 子程序存活的合成重現與實際桌面回歸 |
| v2.97.17 | [維運分析與本案證據](docs/validation/v2.97.17.md) | 明確分析通道、SOP／比較／追問重試、來源繫結引文；合成桌面與負控 |
| v2.97.16 | [歷史搜尋參考標記](docs/validation/v2.97.16.md) | 本輪已登錄搜尋的逐列 ID／摘要繫結；記憶體標記與本案證據分開 |
| v2.97.15 | [SOP 容量與引文提示](docs/validation/v2.97.15.md) | 已登錄正文 32 KiB；未核對引文與原文分開呈現；保留來源及資料保護 |
| v2.97.14 | [原創小烏鴉圖示](docs/audits/v2.97.14-crow-icon.md) | 向量來源、各平台圖示、實際 macOS bundle 與 favicon；不改值班流程 |
| v2.97.13 | [同輪執行進度](docs/audits/v2.97.13-visible-opencode-progress.md) | 正常工單階段、工具分類狀態與 ADE 量測時間；依實際分支區分收單與查案錯誤，不新增模型呼叫 |
| v2.97.12 | [依回條區分結果](docs/audits/v2.97.12-observed-receipt-status.md) | 來源應用層失敗、截斷／上游限制、ADE 等待逾時各自呈現，不新增 prompt |
| v2.97.11 | [正常查案呈現原文](docs/audits/v2.97.11-normal-final-text.md) | 收單、派工、送出前置合成修補；正常畫面逐字呈現綁定 final，證據判定另列。 |
| v2.97.10 | [本機開發預覽](docs/audits/v2.97.10-local-final-preview.md) | Debug 明確啟用後原樣顯示本輪最終文字；僅記憶體、尚未驗證，正式預設不變。 |
| v2.97.9 | [參考狀態敘述誤判修補](docs/audits/v2.97.9-reference-operational-prose.md) | 已登錄 SOP／歷史狀態敘述的 P002 合成重現、完整草稿與敏感反例驗證。 |
| v2.97.8 | [保留未驗證回覆與終止狀態](docs/audits/v2.97.8-unverified-draft.md) | 安全零引文草稿、固定安全失敗提示、桌面重開與敏感／跨案保護。 |
| v2.97.7 | [SOP 正文格式與有界額度](docs/audits/v2.97.7-sop-result-body.md) | 已登錄 SOP 的 result 純文字、全文保護及 4/14 KiB 桌面合成驗證；E001 不變。 |
| v2.97.6 | [拒絕欄位與規則診斷](docs/audits/v2.97.6-field-rules.md) | 實際拒絕分支、安全欄位佔位、固定規則碼與桌面複製驗證。 |
| v2.97.5 | [可選安全診斷](docs/audits/v2.97.5-safe-diagnostics.md) | 固定階段、原因與隨機 run ID；設定開關、重查及複製 smoke，無原始資料。 |
| v2.97.4 | [參考表示法修補](docs/audits/v2.97.4-reference-representation.md) | 已登錄 history/SOP 的 URL、percent、JSON escape 合成驗證；公司待驗。 |
| v2.97.3 | [來源路徑稽核](docs/audits/v2.97.3-source-paths.md) | 隔離完成回條中的 MCP 錯誤，保留其他本案證據；合成矩陣與桌面重開驗證。 |
| v2.97.2 | [參考來源隔離與診斷](docs/reports/v2.97.2.html) | 合成 feedback/SOP 正反例、混合來源與桌面重開；公司格式尚待確認。 |
| v2.97.1 | [歷史搜尋欄位相容](docs/reports/v2.97.1.html) | 僅放寬核准歷史搜尋資料列，保留本案與隱私邊界。 |
| v2.97.0 | [在值班對話選一張 Ticket](docs/reports/v2.97.html) | 四種狀態收在對話上方。展開清單不送查，點一張才提問。核對調查進度、跨案草稿與重複派工。 [規格](docs/specs/Oncall-ADE-Spec-v2.97.md) |
| v2.96.0 | [四種狀態與三行初查](docs/reports/v2.96.html) | 精簡首頁預設展開「待我處理」，「AI 調查中」「等待回覆」「已完成」各列件數。點三行卡片回原案查證與覆核。 [規格](docs/specs/Oncall-ADE-Spec-v2.96.md) |
| v2.95.0 | [從回覆草稿開啟 Jira 原案](docs/reports/v2.95.html) | 設定 Jira 入口後，工程師可從草稿直接開啟原案，核對後親自公開回覆。一般問答與 SOP 保留下一步，跟進結束後仍能辨認後續公開留言。 [規格](docs/specs/Oncall-ADE-Spec-v2.95.md) |
| v2.94.0 | [中斷後找回新留言與原案](docs/reports/v2.94.html) | 已收進來、尚未登記回覆的 Ticket 有他人新增公開留言時，可從異動摘要和工作總覽回到原案，核對時間與上次判斷。 [規格](docs/specs/Oncall-ADE-Spec-v2.94.md) |
| v2.93.0 | [每日總結接回跨日待辦](docs/reports/v2.93.html) | 今天最新的每日總結會提醒先前登記、現在仍需處理的 Ticket。點「查看全部回覆後待辦」可回原案，無須重新查詢模型。 [規格](docs/specs/Oncall-ADE-Spec-v2.93.md) |
| v2.92.0 | [辨認公司公開留言與中斷後的待辦](docs/reports/v2.92.html) | 公司清單可選擇附上公開留言事件。本人留言保留既有跟進，能核對的其他人公開留言提醒回原案。原本的清單格式仍可使用。 [規格](docs/specs/Oncall-ADE-Spec-v2.92.md) |
| v2.91.0 | [切換 Ticket 後接續追問](docs/reports/v2.91.html) | 在同一視窗切換 Ticket、清單與設定時，對話及詳情各自保留追問。清單會標示哪張 Ticket 還有詳情草稿。 [規格](docs/specs/Oncall-ADE-Spec-v2.91.md) |
| v2.90.0 | [保留 OpenCode 自然文字與 Markdown](docs/reports/v2.90.html) | 能核對本案讀取紀錄時，即使模型沒有逐字引用，也能閱讀通過檢查的 AI 初判、限制與未送出草稿。初判不會自動進入覆核。 [規格](docs/specs/Oncall-ADE-Spec-v2.90.md) |
| v2.89.0 | [精簡值班畫面](docs/reports/v2.89.html) | 預設只顯示值班對話、全部待辦、監控事件和設定。需要排程、歷史或篩選時，在「設定」開啟「顯示進階功能」。每個工作區會記住選擇。 [規格](docs/specs/Oncall-ADE-Spec-v2.89.md) |
| v2.88.0 | [區分歷史搜尋、SOP 與本案證據](docs/reports/v2.88.html) | 隔離的 OpenCode 與合成 MCP 驗證關鍵字查詢、待核對初判、草稿、範圍及重啟。[內部 Agent 任務單](docs/handoff/V2.88_INTERNAL_AGENT.md) · [規格](docs/specs/Oncall-ADE-Spec-v2.88.md) |
| v2.87.0 | [OpenCode 與 ADE 同題查案](docs/reports/v2.87.html) | ChatGPT 訂閱與本機唯讀 MCP 的三案對照。修正進度讀取逾時、歷史摘要造成初判消失、授權問題語句誤判。[規格及重跑方式](docs/specs/Oncall-ADE-Spec-v2.87.md) |
| v2.86.0 | [區分 AI 初判、證據與失敗原因](docs/reports/v2.86.html) | 合成 OpenCode 驗證引文正規化、受限資料、跨案保護、零引文顯示、重啟及 MCP 初始化。[規格](docs/specs/Oncall-ADE-Spec-v2.86.md) |
| v2.85.0 | [公司工作區直接使用 OpenCode](docs/reports/v2.85.html) | 移除 ADE 環境指紋與人工核准。驗證公司自動派工、OpenCode 選模、來源保護、追問與舊紀錄升級。[規格](docs/specs/Oncall-ADE-Spec-v2.85.md) |
| v2.84.0 | [所有 AI 分析沿用既有 OpenCode](docs/reports/v2.84.html) | macOS arm64 與 OpenCode 1.19.6。使用合成服務驗證自選模型、專案 Agent 覆寫、全域 Skill 和 MCP、舊設定升級、初查與重啟去重。公司正式環境待驗。[規格與升級](docs/specs/Oncall-ADE-Spec-v2.84.md) |
| v2.83.1 | [Ubuntu 中文組字預覽](docs/reports/v2.83.1.html) | Ubuntu 24.04 ARM64、X11 虛擬桌面。新酷音與兩種拼音實測，確認主對話與找案可組字、選字及貼上。公司桌面和 Wayland 待驗。[輸入法排查](docs/validation/ubuntu.md#中文輸入) |
| v2.83.0 | [公司 Ticket 和監控事件自動初查](docs/reports/v2.83.html) | 已用 OpenCode 1.19.6、合成公司模型、Skill 與 MCP 驗證接單、告警、單案、跨案、一般問答、SOP、重啟及撤權。公司正式權限待驗。[規格](docs/specs/Oncall-ADE-Spec-v2.83.md) |
| v2.82.0 | [對話和按鈕共用 Ticket 調查](docs/reports/v2.82.html) | macOS arm64 合成公司服務。四個入口各一筆主 Agent 派工、MCP 取證與子 Agent 回覆。核對 Ticket 進度、覆核、取消、重啟及重複提交。公司路由與正式資料待驗。[規格](docs/specs/Oncall-ADE-Spec-v2.82.md) |
| v2.81.0 | [從主對話交給既有 OpenCode 查案](docs/reports/v2.81.html) | macOS arm64、OpenCode 1.19.6，合成終端機與桌面取證一致。雙案並行、同輪追問、取消、重啟核對、覆核、改派與設定保留通過。正式權限及公司來源待內驗。[架構](docs/planning/ONCALL_ENVIRONMENT.md) |
| v2.80.0 | [從 GitLab 查看版本說明與安裝更新](docs/reports/v2.80.html) | 本機 GitLab CE 私有專案完成 3 條 macOS arm64 升級、重啟、舊版備份、查證中與 4 項失敗保護。公司 Runner、正式簽章及 Ubuntu 桌面仍待驗證。[部署手冊](docs/handoff/GITLAB_UPDATES.md) |
| v2.79 | [在工作總覽查看指派給自己的公司工單](docs/reports/v2.79.html) | macOS arm64 建置與簽章、本機合成 MCP、兩次 SQLite 重啟、Rust 274 項、隔離 OpenCode、18 題離線回放、Node 171 項、原型 9 項及多來源演練通過。清單測試零模型呼叫、零外部寫入。未驗證正式公司服務或 Ubuntu。 |
| v2.78 | [從查證回答直接查看最新公開留言](docs/reports/v2.78.html) | macOS arm64 建置與簽章、Node 167 項、原型 9 項、Rust 261 項、18 題離線回放、隔離 OpenCode、七組桌面回歸及多來源演練通過。測試程序已關閉。未呼叫 ChatGPT，未驗證正式公司 Jira、模型、Skill、MCP 或 Ubuntu。 |
| v2.77 | [看留言時直接回到工單，需要判斷時才派工](docs/reports/v2.77.html) | macOS arm64 建置與簽章、Node 167 項、原型 9 項、Rust 258 項、18 題離線回放、隔離 OpenCode、七組桌面回歸及多來源演練通過。ChatGPT 訂閱新舊版各四題，測試程序已關閉。公司介面僅以本機回環測試，未驗證正式 Jira、公司模型、Skill、MCP 或 Ubuntu。 |
| v2.76 | [在原單和狀態卡查看最新公開留言](docs/reports/v2.76.html) | macOS arm64 建置與簽章、Node 167 項、原型 9 項、Rust 257 項、十四題離線回放、隔離 OpenCode、七組桌面回歸及多來源演練通過。測試程序已關閉。本輪未呼叫 ChatGPT，未驗證 Ubuntu、公司模型、Skill、MCP 或正式 Jira。 |
| v2.75 | [直接問助手回覆後的進度](docs/reports/v2.75.html) | macOS arm64 建置與簽章、Node 167 項、原型 9 項、Rust 251 項、十四題離線回放、隔離 OpenCode、七組桌面回歸及多來源演練通過。ChatGPT 實測新舊版各三題。未驗證 Ubuntu 或正式公司模型、Skill、MCP 與 Jira。 |
| v2.74 | [回覆後有其他人留言，直接在待辦看見](docs/reports/v2.74.html) | macOS arm64 建置與簽章、Node 165 項、原型 9 項、Rust 251 項、十一題離線回放、隔離 OpenCode、七組桌面回歸及多來源演練通過。未呼叫 ChatGPT，未驗證 Ubuntu 或正式公司模型、Skill、MCP 與 Jira。 |
| v2.73 | [看出哪些提醒指向同一張工單](docs/reports/v2.73.html) | macOS arm64 建置與簽章、Node 164 項、原型 9 項、Rust 247 項、十一題離線回放、隔離 OpenCode、七組桌面回歸及多來源演練通過。未呼叫 ChatGPT，未驗證 Ubuntu 或正式公司模型、Skill、MCP 與 Jira。 |
| v2.72 | [問單案進度時直接看既有調查](docs/reports/v2.72.html) | macOS arm64 建置與簽章、Node 161 項、Rust 247 項、十一題離線回放、隔離 OpenCode 驗收、十五組桌面回歸及多來源演練通過。實際 ChatGPT 測試涵蓋原版一題和新版四題。未執行 Ubuntu 或正式公司模型、Skill、MCP 與 Jira 驗收。 |
| v2.71 | [從工單查看追問結果，再回到原稿](docs/reports/v2.71.html) | macOS arm64 建置與簽章、Node 159 項、Rust 242 項、七題離線回放、隔離 OpenCode 驗收、九組追問桌面情境及十四組桌面回歸通過。成功回覆來自本機平台，失敗回執來自隔離測試。未呼叫 ChatGPT，未驗證 Ubuntu 或正式公司模型、Skill、MCP 與 Jira。 |
| v2.70 | [處理別張工單後直接找回追問結果](docs/reports/v2.70.html) | macOS arm64 建置與簽章、Node 158 項、Rust 242 項、七題離線回放、隔離 OpenCode 驗收、六組追問桌面情境及十四組桌面回歸通過。成功回覆使用本機平台，失敗回執使用隔離測試。本版未呼叫 ChatGPT，未驗證 Ubuntu 或正式公司模型、Skill、MCP 與 Jira。 |
| v2.69 | [從長對話找回等待中的追問與回覆](docs/reports/v2.69.html) | macOS arm64 建置與簽章、Node 154 項、Rust 240 項、七題離線回放、隔離 OpenCode 驗收、兩組追問桌面驗收及十四組桌面回歸通過。本版使用本機平台及合成工單，未呼叫 ChatGPT，未驗證 Ubuntu 或正式公司模型、Skill、MCP 與 Jira。 |
| v2.68 | [在對話頂端區分調查份數與待辦件數](docs/reports/v2.68.html) | macOS arm64 建置與簽章、Node 150 項、Rust 237 項、七題離線回放、隔離 OpenCode 驗收、十一組桌面回歸及兩條覆核路徑通過。共用工單和斷線以合成資料在 WebView 回放。本版未呼叫 ChatGPT，未實測 Ubuntu 或正式公司模型、Skill、MCP 與 Jira。 |
| v2.67 | [從調查結果連續處理待辦](docs/reports/v2.67.html) | macOS arm64 建置與簽章、Node 148 項、Rust 237 項、OpenCode 隔離驗收、七題查詢回放、兩條桌面操作路徑、十一組桌面回歸及多來源演練通過。ChatGPT 實測三題查詢，未驗證正式公司模型、Skill、MCP、Jira 或 Ubuntu。 |
| v2.66 | [手動查證完成後直接找回結果](docs/reports/v2.66.html) | macOS arm64 建置與簽章、Node 143 項、Rust 237 項、OpenCode 隔離驗收、六題離線回放、兩組手動查證、九組桌面回歸和多來源演練通過。本階段未使用 ChatGPT 訂閱，未連正式公司模型、Skill、MCP 或 Jira，未在 Ubuntu 執行。 |
| v2.65 | [剛才查的單，結果出來了嗎？](docs/reports/v2.65.html) | macOS arm64 建置和簽章、Node 139 項、Rust 234 項、OpenCode 隔離驗收、ChatGPT 六題、兩組結果清單桌面驗收、六組既有桌面回歸及多來源演練通過。未連正式公司模型、Skill、MCP 或 Jira，未在 Ubuntu 執行。 |
| v2.64 | [還有哪些單在查？](docs/reports/v2.64.html) | macOS arm64 建置與簽章、Node 132 項、Rust 234 項、OpenCode 隔離測試、ChatGPT 五題、調查清單桌面驗收、六組既有桌面回歸和多來源演練通過。未連正式公司模型、Skill、MCP 或 Jira，未在 Ubuntu 執行。 |
| v2.63 | [在優先工單旁核對未讀異動](docs/reports/v2.63.html) | 核對同一筆異動並回到優先建議，實測從 5 次點擊減為 3 次。驗證到期、同組未讀與重啟。 |
| v2.62 | [回到對話先看最要緊的一件](docs/reports/v2.62.html) | 四張合成工單的兩條路徑實測，找齊三份資訊從 5 次點擊減為 1 次。實際 ChatGPT 四題均選對查詢。 |
| v2.61 | [從對話找回寫到一半的工單](docs/reports/v2.61.html) | 實際 ChatGPT 三題均選對查詢，桌面驗證返回原欄位、本人留言、來源失效與重啟。 |
| v2.60 | [接續改寫中的轉回草稿](docs/reports/v2.60.html) | 同組工單可分別找回改寫。來源中斷撤下失效內容，本人留言後先核對跟進，完成登記即移除入口。 |
| v2.59 | [找回被急件打斷的覆核筆記](docs/reports/v2.59.html) | 兩張急件插入後，找回原案由 2 次點擊減為 1 次。核對關聯工單、重啟與來源異常。 |
| v2.58 | [從工單接續優先建議](docs/reports/v2.58.html) | 從優先建議直接接續下一件，保留原工單的覆核筆記與對話草稿。 |
| v2.57 | [現在先處理哪一件？](docs/reports/v2.57.html) | 實測已讀急件、延後、來源異常與共用查證，保留原編號與草稿。ChatGPT 分別選出單件建議與優先清單。 |
| v2.56 | [跨日找出回覆後仍需處理的工單](docs/reports/v2.56.html) | 回覆後待辦跨日期查詢與定位，核對改期、撤銷、重啟和改派。ChatGPT 實測兩種查詢。 |
| v2.55 | [在每日總結核對已登記的外部回覆](docs/reports/v2.55.html) | 當日回覆依工單最新登記分組，支援狀態篩選、翻頁與返回。實測 13 張工單，撤銷與改派後剩 11 張。 |
| v2.54 | [在同一頁接續處理下一件待辦](docs/reports/v2.54.html) | 三件工單點擊對照、同頁順序、未送出的筆記、新留言、來源中斷及關聯工單焦點。 |
| v2.53 | [用清單編號查詢工單與告警](docs/reports/v2.53.html) | 12 張工單跨頁查詢、草稿換頁、主 Agent 忙碌、改派、清單移除及本機監控整合。 |
| v2.52 | [分開查看共用調查與工單待辦](docs/reports/v2.52.html) | 單張狀態、共用調查、告警恢復、來源中斷、跟進、改派及舊查詢轉換。 |
| v2.51 | [從原工作總覽核對目前待辦](docs/reports/v2.51.html) | macOS 驗證跨頁覆核、跟進改期、重新列出、舊版清單、關聯工單與來源中斷。 |
| v2.50 | [這張單還缺哪一步才能轉回？](docs/reports/v2.50.html) | macOS 驗證單案查詢、關聯告警、改派、來源中斷、本人留言與回覆跟進。 |
| v2.49 | [哪些工單可以轉回](docs/reports/v2.49.html) | macOS 驗證五種工單狀態、長對話編輯、即時清單、重啟、來源失效與跟進。 |
| v2.48 | [在工單旁查看最新異動](docs/reports/v2.48.html) | macOS 驗證同單連續更新、實際到期、已結束工單定位及本機監控整合。 |
| v2.47 | [逐件查看待處理的未讀](docs/reports/v2.47.html) | macOS 驗證連續查看、到期篩選與讀後新異動，保留其他未讀及草稿。 |
| v2.46 | [回到對話，先看哪張未讀工單](docs/reports/v2.46.html) | macOS arm64 驗證同組重查優先、延後與恢復、切頁返回覆核及僅顯示摘要。定位保留未讀和草稿。 |
| v2.45 | [從排程調整外部回覆跟進](docs/reports/v2.45.html) | macOS arm64 三次啟動驗證提前跟進和重新計時。合成 Jira 新留言會阻止舊操作，原回覆登記和未讀保留。 |
| v2.44 | [從排程直接調整稍後提醒](docs/reports/v2.44.html) | macOS arm64 實測改期、重排、回待辦與編輯中到期。同單追蹤和其他工單的回覆跟進均保留。 |
| v2.43 | [集中查看值班排程](docs/reports/v2.43.html) | macOS arm64 建置與簽章、Rust 197 項、獨立 OpenCode 測試 1 項、前端資料測試 53 項、混合排程與桌面重啟驗證通過。 |
| v2.42 | [關聯工單可分開標為已讀](docs/reports/v2.42.html) | macOS arm64 建置與簽章、Rust 195 項、獨立 OpenCode 測試 1 項、前端資料測試 46 項、單筆已讀與到期更新驗證通過。 |
| v2.41 | [從未讀異動找回到期提醒](docs/reports/v2.41.html) | macOS arm64 建置與簽章、Rust 190 項、獨立 OpenCode 測試 1 項、前端資料測試 46 項、到期未讀與群組已讀驗證通過。 |
| v2.40 | [自行指定待辦提醒時間](docs/reports/v2.40.html) | macOS arm64 建置與簽章、Rust 183 項、獨立 OpenCode 測試 1 項、前端資料測試 46 項、一分鐘實際到期、桌面重啟與本機多來源驗證通過。 |
| v2.39 | [單案追問前查看最近查證](docs/reports/v2.39.html) | macOS arm64 建置與簽章、Rust 175 項、獨立 OpenCode 測試 1 項、前端資料測試 42 項、草稿復原與本機多來源驗證通過。 |
| v2.38 | [從每日總結找回已查過的問題](docs/reports/v2.38.html) | macOS arm64 建置與簽章、Rust 175 項、獨立 OpenCode 測試 1 項、前端資料測試 33 項、桌面重啟與本機多來源驗證通過。 |
| v2.37 | [每日總結列出當日查證與解除告警](docs/reports/v2.37.html) | macOS arm64 建置與簽章、Rust 172 項、獨立 OpenCode 測試 1 項、前端資料測試 27 項、桌面重啟與本機多來源驗證通過。 |
| v2.36 | [查證失敗後可取回原問題再編輯](docs/reports/v2.36.html) | macOS arm64 建置與簽章、Rust 168 項、獨立 OpenCode 測試 1 項、前端資料測試 22 項、手動重新提問與本機多來源驗證通過。 |
| v2.35 | [從稍後回來的查證結果找回原問題](docs/reports/v2.35.html) | macOS arm64 建置與簽章、Rust 162 項、獨立 OpenCode 測試 1 項、前端資料測試 19 項、42 張工單的對話導覽與本機多來源驗證通過。 |
| v2.34 | [主 Agent 查證時仍能在對話管理工作](docs/reports/v2.34.html) | macOS arm64 建置與簽章、Rust 156 項、獨立 OpenCode 測試 1 項、前端資料測試 19 項、隔離桌面和本機多來源驗證通過。 |
| v2.33 | [定時追蹤到期後回報結果與缺口](docs/reports/v2.33.html) | macOS arm64 建置與簽章、Rust 151 項、獨立 OpenCode 測試 1 項、前端資料測試 19 項、追蹤到期與重啟、多來源整合驗證通過。 |
| v2.32 | [直接在案件設定定時追蹤](docs/reports/v2.32.html) | macOS arm64 建置與簽章、Rust 144 項、獨立 OpenCode 測試 1 項、前端資料測試 19 項、桌面和本機多來源驗證通過。 |
| v2.31 | [回覆後直接從定時查證改為等待更新](docs/reports/v2.31.html) | macOS arm64 建置與簽章、Rust 140 項、獨立 OpenCode 測試 1 項、前端資料測試 19 項、桌面和本機多來源驗證通過。 |
| v2.30 | [直接在值班對話找案](docs/reports/v2.30.html) | macOS arm64 建置與簽章、19 項前端資料測試、24 筆可見案件的鍵盤操作、獨立桌面和本機多來源驗證通過。 |
| v2.29 | [在舊查證回覆標出後續進度](docs/reports/v2.29.html) | macOS arm64 建置及簽章、Rust 136 項、獨立 OpenCode 測試 1 項、前端資料測試 14 項、桌面與本機多來源驗證通過。 |
| v2.28 | [分開保留每張工單的追問草稿](docs/reports/v2.28.html) | macOS arm64 建置及簽章、Rust 135 項、獨立 OpenCode 測試 1 項、覆核資料測試 7 項、桌面與本機多來源驗證通過。 |
| v2.27 | [在覆核欄核對查證依據](docs/reports/v2.27.html) | macOS arm64 建置與簽章、7 組資料選擇測試、獨立桌面、380 像素窄視窗及本機多來源驗證通過。 |
| v2.26 | [來源恢復後的補查提醒](docs/reports/v2.26.html) | macOS arm64 建置與簽章、Rust 129 項、獨立 OpenCode 模擬測試 1 項、平台操作、每日總結和本機多來源驗證通過。 |
| v2.25 | [待辦排序與每日總結](docs/reports/v2.25.html) | macOS arm64 建置及簽章通過。Rust 120 項、獨立 OpenCode 模擬測試 1 項、23 件桌面分頁、平台流程與多來源整合通過。 |
| v2.24 | [從查證回覆直接定位工單](docs/reports/v2.24.html) | macOS arm64 建置、簽章、獨立桌面、多來源整合與長對話定位通過。未使用 ChatGPT 訂閱。 |
| v2.23 | [先看查證結論與下一步](docs/reports/v2.23.html) | macOS arm64 建置、簽章、桌面、ChatGPT 跨案查證及多來源整合通過。Rust 115 項、獨立 OpenCode 測試 1 項、橋接替身 10 項通過。 |
| v2.22 | [本人留言與工單跟進](docs/reports/v2.22.html) | macOS arm64 建置、簽章、獨立桌面與多來源整合通過。Rust 112 項、獨立 OpenCode 測試 1 項、橋接替身 8 項通過。 |
| v2.21 | [查證期間先看來源資料](docs/reports/v2.21.html) | macOS arm64 建置、簽章、桌面、ChatGPT 實測與多來源整合通過。Rust 103 項、獨立 OpenCode 服務測試 1 項、橋接 8 項全部通過。 |
| v2.20 | [回覆後的工單跟進](docs/reports/v2.20.html) | macOS arm64 建置、簽章、桌面與多來源整合通過。Rust 98 項、橋接替身 7 項通過，略過 1 項需獨立 OpenCode 服務的測試。 |
| v2.19 | [回到對話時的未讀快報](docs/reports/v2.19.html) | macOS arm64 建置、簽章、型別檢查、桌面流程及多來源整合通過。Rust 93 項通過，略過 1 項需獨立 OpenCode 服務的測試。 |
| v2.18 | [告警恢復後的工單覆核](docs/reports/v2.18.html) | macOS arm64 建置、簽章、桌面操作和多來源整合通過。Rust 91 項通過，略過 1 項需獨立 OpenCode 服務的測試。 |
| v2.17 | [對話工作區簡化](docs/reports/v2.17.html) | macOS arm64 建置與簽章、型別檢查、桌面操作、兩種視窗尺寸與多來源整合通過。Rust 88 項通過，略過 1 項需獨立 OpenCode 服務的測試。 |
| v2.16 | [告警觀察與介入提醒](docs/reports/v2.16.html) | macOS arm64 建置與簽章、桌面操作及實際監控服務整合通過。Rust 88 項通過，略過 1 項需獨立 OpenCode 服務的測試。 |
| v2.15 | [異動摘要與定時比對](docs/reports/v2.15.html) | macOS arm64 建置、簽章、型別檢查與離線桌面流程通過。Rust 85 項通過，略過 1 項需獨立 OpenCode 服務的測試。 |
| v2.14 | [主動待辦與稍後提醒](docs/reports/v2.14.html) | macOS arm64 建置、簽章、型別檢查與離線桌面流程通過。Rust 80 項通過，略過 1 項需獨立 OpenCode 服務的測試。 |
| v2.13 | [公司模型、Skill 與唯讀 MCP 接入準備](docs/reports/v2.13.html) | macOS arm64 建置、簽章、27 項模型模組測試及離線桌面流程通過。未連公司服務，未跑 Ubuntu。 |
| v2.12 | [工單覆核與建議轉回](docs/reports/v2.12.html) | 覆核相關本機測試與前端建置通過。未操作外部工單。 |
| v2.11 | [完整工作清單與接續追問](docs/reports/v2.11.html) | 兩項本機查詢測試、橋接語法與前端建置通過。自然語言路由用替身驗證。 |
| v2.10.1 | [訂閱實測與案件脈絡修正](docs/reports/v2.10.1.html) | 六次訂閱呼叫、23 項本機模組測試與 Kuma 恢復複驗。未使用公司資料。 |
| v2.10 | [ChatGPT 主 Agent 與按需派工](docs/reports/v2.10.html) | macOS 打包完成，快速迭代未執行測試 |
| v2.9 | [獨立值班平台與可替換執行介面](docs/reports/v2.9.html) | 無模型桌面、六項值班情境、來源隔離、跨案關聯及恢復 |
| v2.8.1 | [Ubuntu 虛擬桌面驗證修正](docs/reports/v2.8.html) | Ubuntu 24.04 建置、桌面雙程序與異常重啟通過 |
| v2.8 | [個人設定、環境健檢與單一實例](docs/reports/v2.8.html) | 雙程序互斥、異常重啟、六項情境、共用來源回歸 |
| v2.7 | [共用工作區與跨來源事件關聯](docs/reports/v2.7.html) | 共用派工、恢復提醒、來源隔離、Jira 限流、重啟去重 |
| v2.6 | [Uptime Kuma 主動巡檢](docs/reports/v2.6.html) | 真實 Kuma、本機 Qwen 派工、重複故障、監控中斷、恢復與重啟 |
| v2.5 | [主 Agent 派工與上下文管理](docs/reports/v2.5.html) | 三個執行角色、單案隔離、工作區模型設定、本機六案及桌面驗收 |
| v2.0 | [OpenCode 值班調查與案件記憶](docs/reports/v2.0.html) | 本機 7B 推理、403 與 200 對照、追問、案件檢索與通知導覽 |
| v1.9 | [值班對話與事件工具](docs/reports/v1.9.html) | 預覽時間線、設定頁發送、重開與工作區隔離 |
| v1.8 | [值班工作區](docs/reports/v1.8.html) | 移除測試控制，分離工作區資料庫及外部注入 |
| v1.7.1 | [介面用語與本機情境](docs/reports/v1.7.1.html) | 收合本機操作，新增文案檢查，保留原有歷史紀錄 |
| v1.7 | [多來源實測](docs/reports/v1.7.html) | 本機 Uptime Kuma、Grafana、Prometheus，模擬 Jira Cloud API |
| v1.6 | [主聊天接收 Session 與子代理提問](docs/reports/v1.6.html) | macOS 桌面演練、OpenCode 1.3.0 本機合成模型，Ubuntu 與公司介面待驗 |
| v1.5 | [接續追問與跨案比較](docs/reports/v1.5.html) | 本機規則，a47c58a |
| v1.4 | [值班對話與主動調查](docs/reports/v1.4.html) | 合成派單及服務告警，69e07e1 |
| v1.3 | [Runner Queue 主動巡檢](docs/reports/v1.3.html) | 本機取樣及恢復，f23fbff |
| v1.2 | [桌面工作區與 Phase 0–7](docs/reports/index.html) | 取 V1.3 前最後的單人值班版本，dbd13ee |
| v1.1 | [整合評審規格](docs/specs/Oncall-ADE-Spec-v1.1.md) | 最早保存的原型快照，d6b0811 |
| v1.0 | [原始規格](docs/specs/Oncall-ADE-Spec-v1.0.md) | 只有同一份初始 Git 快照，d6b0811 |

v1.0–v1.5 為本次回溯補標。最早兩份規格同時進入 Git，無法重建兩套獨立程式。舊標籤沿用當時檔案及打包版號。
