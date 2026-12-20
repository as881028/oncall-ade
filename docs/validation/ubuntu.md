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

## 中文輸入

V2.83.1 起在 Linux 的既有 WebKitGTK 視窗開啟組字預覽。打開「找案」測試，這個欄位只做本機搜尋。先切到中文、輸入「中文」並選字，再測貼上。確認候選窗位置、字串、焦點與取消功能。主對話另驗證組字中的 Enter 不會送出。測試期間避免輸入公司資料。

### 若其他程式可打中文，只有 ADE 叫不出候選字

1. 確認側欄版本。先另存未送出的草稿，確認此刻可以暫停巡檢，再用 Ctrl+Q 或在設定結束程式。Linux 關閉視窗只會最小化，已開著的實例不會套用下次的啟動參數。
2. 用平常使用 ADE 的桌面帳號執行下列查核。空值可能代表桌面自動選擇。終端機與桌面圖示的環境可能不同，這些值僅供比對。

```sh
printf 'session=%s GTK_IM_MODULE=%s XMODIFIERS=%s\n' "$XDG_SESSION_TYPE" "$GTK_IM_MODULE" "$XMODIFIERS"
dpkg-query -W ibus-gtk3 fcitx5-frontend-gtk3
```

3. 沿用公司原本的啟動環境，依正在使用的輸入法只選一行試跑。若執行檔未在 PATH，請替換為原來的完整路徑。這個測試不會寫入桌面設定。兩套模組不需要同時安裝。

```sh
# IBus，例如 IBus 新酷音
env GTK_IM_MODULE=ibus oncall-ade
# Fcitx 5
env GTK_IM_MODULE=fcitx oncall-ade
```

4. 若只在指定模組後成功，請核對 ADE 原本的啟動器與對應的 GTK 3 模組。若使用 Wayland，另測 `env -u GTK_IM_MODULE oncall-ade`，讓桌面自行選擇。不建議直接改全域設定。請保留 Ubuntu 版本、ADE 版本、桌面類型、輸入法與啟動方式，以便比對。不要提供完整環境變數、原始案件或登入內容。

參考 [Ubuntu 的 IBus GTK 3 套件](https://packages.ubuntu.com/noble/ibus-gtk3) 與 [Fcitx 的 Wayland 說明](https://fcitx-im.org/wiki/Using_Fcitx_5_on_Wayland)。

### 可重現的 Ubuntu X11 鍵盤測試

在隔離的 Ubuntu 24.04 測試環境執行。測試使用獨立 HOME、Xvfb、D-Bus、剪貼簿與無模型設定。以系統 Python 讀取無障礙介面上的實際文字，並用 xdotool 操作原生視窗。每次只啟動指定的輸入法。從 repo 根目錄執行，亦可把執行檔換成已安裝的版本。

```sh
sudo apt install xvfb xauth dbus-x11 xdotool xclip at-spi2-core libatk-adaptor python3-pyatspi fonts-noto-cjk ibus ibus-gtk3 ibus-chewing ibus-libpinyin fcitx5 fcitx5-frontend-gtk3 fcitx5-chinese-addons
bin=apps/desktop/src-tauri/target/debug/oncall-ade
/usr/bin/python3 tests/ubuntu_ime.py "$bin" chewing
/usr/bin/python3 tests/ubuntu_ime.py "$bin" libpinyin
/usr/bin/python3 tests/ubuntu_ime.py "$bin" fcitx
```

[實測紀錄與候選窗截圖](../reports/v2.83.1.html)涵蓋 X11。實際桌面的候選窗定位、Wayland、不同縮放倍率與桌面圖示啟動仍需另外確認。

## Ubuntu 待實機驗證

- 從應用程式清單啟動。確認繁體中文、輸入法、Enter 送出、文字選取及建議回覆複製。剪貼簿 API 不可用時應自動選取文字供手動複製。
- Ctrl+F 搜尋案件、Ctrl+, 開設定。關閉視窗最小化，工作列可恢復，Ctrl+Q 或設定內「結束程式並停止巡檢」完整結束。核對實際桌面管理器行為。
- 開啟桌面通知，確認 /usr/bin/notify-send 透過使用者桌面工作階段送達。僅顯示事件類型與筆數。檢查勿擾模式及鎖屏，系統阻擋通知時仍可在對話查看。
- 開始 Runner 演練後最小化並等待約一分鐘。還原後確認超標與恢復。另測休眠及 VPN 中斷，缺樣不得視為恢復。
- SQLite 預設位於 ~/.local/share/local.oncall.ade.desktop/investigations.sqlite，若自訂 XDG_DATA_HOME 則依其位置。Ubuntu 不依賴 macOS 鑰匙圈。本機回饋演練沿用 ADE_DEMO_KEY，預設關閉。
- 內部整合另驗證 GitLab、Jira、OpenCode、Skill、MCP 與個人 AI Proxy 權限，確認不會以共用主機代為連線。

## V2.10 手動驗證

快速迭代期間，從 GitHub Actions 手動啟動流程，在 Ubuntu 24.04 使用 Node 24 與 Rust stable 執行 sh scripts/verify.sh。六個情境均使用來源證據。透過 Xvfb 和 D-Bus 驗證雙程序互斥、異常重啟與無模型桌面流程。沒有自管模型工作。實體桌面、安裝與系統通知另行驗收。
