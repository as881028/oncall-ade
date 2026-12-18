# Phase 0 外部驗證報告

2026-12-18。P0-01 通過，P0-06 合成測試通過。整體階段待[公司內驗](../handoff/PHASE0_INTERNAL.md)。未連線公司系統、使用公司資料或實際送出任何案件。

## 建置環境

macOS 27.3 arm64，Apple Command Line Tools 27.3、Apple clang 21.0.0、macOS SDK 27.3。Node 24.24.0、npm 11.6.2、React 與 React DOM 19.2.4、esbuild 0.25.12。Rust 與 Cargo 1.100.1、Tauri 2.13.1、rusqlite 0.37.0、SQLite 3.54.0。

本機沒有啟用系統開發工具。本次在暫存目錄解開 Apple 工具套件並指定 SDK、編譯器與 linker，使用隔離 Rust 工具鏈及 npm，未修改系統預設。重建需提供上述工具及圖形桌面。初次缺少 Tauri 預設圖示，已補入專用圖示。此為 debug 探針，未驗證正式安裝包、簽章、資料遷移及其他作業系統。

## 重跑方式

從 repo 根目錄執行。首次建置需取得公開套件。若使用自訂 Cargo 目標目錄，請先改回預設 target/。

```sh
node tests/core.test.cjs
node --test tests/phase0.test.cjs
cd probes/phase0
npm ci --ignore-scripts --no-audit --no-fund
npm run build
cargo build --locked
node restart.cjs
```

[桌面探針](../../probes/phase0/src/main.rs) 和[合成測試](../../tests/phase0.test.cjs) 分開執行。測試腳本使用新暫存資料夾，兩次啟動同一執行檔後清除此測試資料夾。

| 驗證 | 實測結果 | 證據界線 |
|---|---|---|
| P0-01 | React 呼叫 Rust，SQLite 寫入並計數，React 再回傳確認。兩個獨立程序分別輸出 launches=1 和 launches=2 | 驗證 WebView、IPC 與跨程序持久化，未驗證電腦重開機 |
| 合成調查 | 原型 Jira 選案，按服務取合成 SOP、歷史單及監控樣本，將證據送入 mock 提問。同案追加追問，另案隔離。停用 mock 後訊息數不增 | 無舊後端或回饋服務依賴。模板回答不代表模型理解證據或實際查詢成功 |
| P0-06 | 三用途欄位測試保留允許的測試 IP，交接排除日誌。五種文字位置各測五種模擬憑證，全部拒絕且不回顯。未知用途及巢狀型別拒絕 | 僅合成樣本，正式欄位與例外見[契約](../contracts/CONTRACTS.md) |
| 回歸 | 原型 9 項通過，新增 Node 測試 3 項通過 | 不含內部端到端驗收 |

P1 可先依合成契約設計。P0-02 至 P0-05、P0-07、P0-06 公司部分及整合驗收仍待執行。
