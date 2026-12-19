# Ubuntu 桌面版建置與驗收

使用者指定 Ubuntu，試跑基線暫採 Ubuntu Desktop 24.04 LTS。尚待確認公司實際版本、CPU 架構及 Wayland / X11。此版是本機合成演練，請勿輸入公司原文、帳號或憑證。

平台不需額外安裝模型或 OpenCode。安裝後執行 `oncall-ade --doctor`，再以 `node tests/platform-smoke.cjs /usr/bin/oncall-ade` 驗證隔離的桌面工作區。

## 建置

在目標架構的 Ubuntu 桌面，以一般使用者在 repo 根目錄執行。需要 Git、Node.js 24（含 npm 和 node:sqlite）、Rust stable（含 Cargo 與 rustfmt）。系統套件參照 [Tauri Linux 建置需求](https://v2.tauri.app/start/prerequisites/)。

```sh
sudo apt update
sudo apt install build-essential dpkg-dev pkg-config libwebkit2gtk-4.1-dev libssl-dev libxdo-dev libayatana-appindicator3-dev librsvg2-dev libsqlite3-dev libnotify-bin fonts-noto-cjk
ADE_TEST_VISIBLE=1 ADE_WINDOW_TESTS=1 sh scripts/verify.sh
sh scripts/package-ubuntu.sh
sudo apt install ./apps/desktop/src-tauri/target/release/oncall-ade-demo_$(dpkg --print-architecture).deb
oncall-ade
```

打包不會安裝套件。若只需試跑，可直接執行 apps/desktop/src-tauri/target/release/oncall-ade。只開一個正常執行的實例。測試使用獨立目錄並停用系統通知。ADE_TEST_VISIBLE=1 只在測試目錄模式下生效。

## Ubuntu 待實機驗證

- 從應用程式清單啟動。確認繁體中文、輸入法、Enter 送出、文字選取及建議回覆複製。剪貼簿 API 不可用時應自動選取文字供手動複製。
- Ctrl+F 搜尋案件、Ctrl+, 開設定。關閉視窗最小化，工作列可恢復，Ctrl+Q 或設定內「結束程式並停止巡檢」完整結束。核對實際桌面管理器行為。
- 開啟桌面通知，確認 /usr/bin/notify-send 透過使用者桌面工作階段送達。僅顯示事件類型與筆數。檢查勿擾模式及鎖屏，系統阻擋通知時仍可在對話查看。
- 開始 Runner 演練後最小化並等待約一分鐘。還原後確認超標與恢復。另測休眠及 VPN 中斷，缺樣不得視為恢復。
- SQLite 預設位於 ~/.local/share/local.oncall.ade.desktop/investigations.sqlite，若自訂 XDG_DATA_HOME 則依其位置。Ubuntu 不依賴 macOS 鑰匙圈。本機回饋演練沿用 ADE_DEMO_KEY，預設關閉。
- 內部整合另驗證 GitLab、Jira、OpenCode、Skill、MCP 與個人 AI Proxy 權限，確認不會以共用主機代為連線。

## V2.10 手動驗證

快速迭代期間，從 GitHub Actions 手動啟動流程，在 Ubuntu 24.04 使用 Node 24 與 Rust stable 執行 sh scripts/verify.sh。六個情境均使用來源證據。透過 Xvfb 和 D-Bus 驗證雙程序互斥、異常重啟與無模型桌面流程。沒有自管模型工作。實體桌面、安裝與系統通知另行驗收。
