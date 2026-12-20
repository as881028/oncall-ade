# 用 GitLab 發布與驗收桌面更新

值班人員只要在「設定 → 應用程式更新」查看新版說明，選擇「稍後」或「安裝更新」。開啟自動檢查時，程式啟動及每 6 小時會檢查一次，在背景下載並驗證新版。也可手動按「檢查更新」。查證或提問尚未完成時無法安裝。安裝前請另存未送出的草稿，安裝完成後完整結束程式再重開，確認「目前執行版本」。

本機 GitLab CE 19.7 私有專案已驗證 macOS Apple 晶片的發布和讀取。公司 HTTPS、正式簽章、公司 Runner 及 Ubuntu 安裝需在目標環境另驗。以下網址、專案編號與路徑為範例。命令從專案根目錄執行，使用 Node.js 22.22 或更新版本。

## 一次性準備

建立專用 GitLab 專案，啟用套件登錄，先建立至少一個提交。範例使用 `main`。本機 HTTP 演練只允許 `127.0.0.1` 加明確連接埠，正式環境使用可直接存取 API 的 HTTPS 網址。網址不含帳密、`/api/v4` 或專案路徑。

| 使用者 | 本機實測權限 | 配發方式 |
| --- | --- | --- |
| 發布人員 | Maintainer 及 `api` | 由密鑰管理工具注入 `ADE_GITLAB_TOKEN`。CI 可使用 `CI_JOB_TOKEN`，須另確認 Runner 權限。 |
| 值班人員 | Reporter 及 `read_api` | 各自使用唯讀 Token，放在 `token_file`。自動驗收可注入 `ADE_UPDATE_GITLAB_TOKEN`。 |

發布簽章與 GitLab 授權分開管理。在受保護的簽章主機建立一次 Ed25519 金鑰，私鑰須留在專案與發布目錄之外。將公鑰透過可信管道配發至桌面和發布工作。後續版本沿用同一把私鑰。

```sh
umask 077
mkdir -p "$HOME/.config/oncall-ade-signing"
node scripts/release-feed.cjs keygen "$HOME/.config/oncall-ade-signing/release.pem"
```

保存輸出的 64 位十六進位公鑰，供後續步驟設定 `ADE_UPDATE_PUBLIC_KEY`。金鑰產生指令拒絕覆寫原檔。禁止將 Token 或私鑰放進 Git、網址、命令參數、安裝包或 CI 產物。

### 配發桌面設定

首次部署時，先用核准的安裝方式安裝支援更新的版本。將下列 `updates` 合併至個人的 `$XDG_CONFIG_HOME/oncall-ade/profile.json`，未指定 XDG 時為 `$HOME/.config/oncall-ade/profile.json`。若已指定 `ADE_PROFILE`，修改該絕對路徑的檔案。替換範例中的網址、數字 Project ID、公鑰及 Token 檔案絕對路徑，保留原本的公司和個人設定。

```json
{
  "updates": {
    "source": "http://127.0.0.1:8929",
    "gitlab_project": 42,
    "public_key": "替換為發布人員配發的64位十六進位公鑰",
    "token_file": "/Users/demo/.config/oncall-ade/update.token",
    "automatic": true
  }
}
```

`token_file` 只存放 Token 本身，使用本人擁有的普通檔案，權限 `0600`，不可為符號連結。桌面設定不展開 `$HOME` 或波浪號。若改用環境變數 `ADE_UPDATE_GITLAB_TOKEN`，省略 `token_file`。要只允許手動檢查，設 `automatic` 為 `false`。重新啟動桌面後確認能取得版本說明。

## 每次發布

### 1. 更新版本和說明

選擇更高的三段版號，例如 `2.81.0`。將 [releases.json](../../apps/desktop/releases.json) 的新記錄放在最前面，保留舊版。`title` 最多 100 字，`changes` 填 1 至 12 項，每項最多 300 字。簡述值班人員能做什麼、操作有何改變。

```json
{
  "version": "2.81.0",
  "title": "在工作總覽查看提醒",
  "changes": ["從工單直接查看下次提醒的時間。"]
}
```

同步修改 `apps/desktop/src-tauri/Cargo.toml` 的套件版本及同目錄 `tauri.conf.json` 的 `version`。在已安裝 Rust stable 和平台建置依賴的主機，更新並核對 `Cargo.lock` 中 `oncall-ade` 版本，檢查異動後連同版本說明一起保存。

```sh
(cd apps/desktop && npm ci --no-audit --no-fund --ignore-scripts && npm run build)
(cd apps/desktop/src-tauri && cargo check && cargo pkgid --locked)
node --test tests/release-feed.cjs tests/publish-gitlab.cjs
```

### 2. 原生打包與簽署

macOS Apple 晶片的完整範例如下。先確認 `$HOME/.config/oncall-ade-signing/release.pem` 已存在。預設建置目錄為 `apps/desktop/src-tauri/target/release`。下列 shell 變數供後續步驟在同一工作階段沿用。

```sh
VERSION=$(node -p "require('./apps/desktop/releases.json')[0].version")
OUT=apps/desktop/src-tauri/target/release
FEED="$HOME/.local/share/oncall-ade-feed/$VERSION"
sh scripts/package-macos.sh
node scripts/release-feed.cjs publish \
  --key "$HOME/.config/oncall-ade-signing/release.pem" --out "$FEED" \
  "macos-aarch64=$OUT/oncall-ade-$VERSION-macos-aarch64.pkg"
```

- macOS 預設使用本機臨時 App 簽章，套件未簽。正式發行依公司流程設定 `ADE_MACOS_APP_IDENTITY` 和 `ADE_MACOS_INSTALLER_IDENTITY`，完成所需公證後再產生更新清單。Intel 使用 `macos-x86_64`。
- Ubuntu 依[建置說明](../validation/ubuntu.md)在目標架構執行 `sh scripts/package-ubuntu.sh`。將 `oncall-ade-demo_amd64.deb` 配給 `linux-x86_64`，`oncall-ade-demo_arm64.deb` 配給 `linux-aarch64`。
- 多平台發行時，將同一版的所有成品集中至簽章主機，**同一次** `publish` 傳入所有 `平台=檔案`。每份上限 256 MiB。只交付當版套件和已簽章的 `latest.json`。缺少某平台時，該平台無法安裝這一版。

### 3. 發布到 GitLab

先在本機測試專案執行。由受保護的環境提供 `ADE_GITLAB_TOKEN` 及 `ADE_UPDATE_PUBLIC_KEY`，只將已簽署的目錄交給發布人員。下列命令會寫入指定專案，請先核對目的地與來源提交。正式發布時改用公司網址、專案編號與已確認的提交 SHA。

```sh
GITLAB_URL=http://127.0.0.1:8929
PROJECT_ID=42
node scripts/publish-gitlab.cjs --url "$GITLAB_URL" --project "$PROJECT_ID" \
  --feed "$FEED" --ref main
```

發布工具檢查簽章和檔案內容，先上傳到 Generic Package Registry 的 `oncall-ade/<版號>/`，讀回核對後才建立 `v<版號>` Release，附上更新說明及套件連結。若標籤已存在，先確認其目標提交。失敗時用原目錄重跑可補齊缺檔。禁止同版改內容、回頭發舊版或同時發布多版。

若採用 CI，在專案的 `.gitlab-ci.yml` 加入下列參照。這是[發布工作範例](../../scripts/gitlab-release.yml)，尚未在公司 Runner 實測。

```yaml
include:
  - local: /scripts/gitlab-release.yml
```

專案須提供 `deploy` 階段、可用的 Node 22 執行環境，以及較早階段產生的同一條管線產物 `release-feed/`。可用 `ADE_RELEASE_FEED` 改目錄。設定 `ADE_UPDATE_PUBLIC_KEY`，使用受保護的 `vX.Y.Z` 標籤觸發，且版號須相符。簽章私鑰僅提供給簽章工作。

## 桌面升級驗收

僅對本機隔離的 GitLab 測試專案執行。備妥支援更新和測試流程的舊版 macOS App，在 `OLD_APP` 指定該 `.app` 的路徑，確認最新 Release 正是上面的 `VERSION`。使用測試專案的唯讀 `ADE_UPDATE_GITLAB_TOKEN`。測試會複製舊版、建立暫存工作區，結束時清除。

```sh
(
  set -e
  for scenario in upgrade busy offline denied signature
  do
    node tests/gitlab-desktop.cjs --app "$OLD_APP" \
      --url "$GITLAB_URL" --project "$PROJECT_ID" \
      --public-key "$ADE_UPDATE_PUBLIC_KEY" --version "$VERSION" \
      --scenario "$scenario"
  done
)
```

- `upgrade` 核對新版提示、說明、「稍後」、安裝、簽章、舊版備份和重開，確認新版能讀取原工單、偏好和對話。
- 加上 `--token-file` 時，驗收工具會將唯讀憑證寫入權限為 `0600` 的暫存檔。子程序只會收到檔案位置。測試結束即清除。
- `busy` 驗證有提問進行時，按鈕和主程式均拒絕安裝。
- `offline`、`denied`、`signature` 分別驗證斷線、拒絕授權、公鑰不符，重試後也不能改動原程式。`tamper` 需另備專用測試來源，讓套件與簽章清單的雜湊不符。請勿改寫正式套件。
- 有寫入權限的個人 macOS App 可直接替換，畫面會顯示舊版備份位置。受管理的安裝位置可能交給系統安裝程式處理。Ubuntu 需完成系統套件安裝。兩者均應重開後檢查版號。若公司需要撤回，暫停部署並以更高版號發布修正版。舊 App 備份不含資料庫。

### 排查

| 現象 | 處理 |
| --- | --- |
| 401、403 或找不到專案 | 確認唯讀 Token 仍有效、檔案權限及 Project ID，並確認成員能讀取 Release 和套件。 |
| 連線失敗或轉址 | 確認 HTTPS 憑證、VPN、GitLab 基底網址和套件直接下載。實測 CE 19.7 的 `permalink/latest` 在已有 Release 時回傳 302。程式直接查 `releases?order_by=released_at&sort=desc&per_page=1`，不攜帶 Token 跟隨轉址。 |
| 簽章、版本或套件不符 | 停止安裝，核對部署公鑰、Release 標籤、`latest.json` 及套件是否屬同批成品。請勿關閉驗證。 |
