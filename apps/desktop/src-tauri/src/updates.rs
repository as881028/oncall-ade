//! Desktop releases are independent of model, MCP and ticket data. Only this
//! host chooses the feed, platform and package name. The WebView may request
//! installation of the version the operator has actually been shown.
use crate::{profile, App, Board};
#[cfg(target_os = "macos")]
mod macos;
#[cfg(test)]
mod tests;
mod transport;
use ed25519_dalek::{Signature, VerifyingKey};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs::{self, File, OpenOptions},
    io::{self, Write},
    os::unix::fs::{DirBuilderExt, OpenOptionsExt},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{Arc, Mutex},
};

const CURRENT: &str = env!("CARGO_PKG_VERSION");
const NOTES: &str = include_str!("../../releases.json");
const INVALID: &str = "更新資訊格式不符，請聯絡發布人員。";
const CONFIG: &str = "請確認更新來源及發布公鑰設定。";
const OFFLINE: &str = "無法讀取更新來源，請確認連線或共用資料夾後重試。";
const SIGNATURE: &str = "版本說明的發布簽章無效，已停止更新。";
const CORRUPT: &str = "套件與發布記錄不符，已停止更新。請重新檢查版本。";
const DISK: &str = "無法儲存更新套件，請確認磁碟空間及權限。";
const BUSY: &str = "目前有調查或追問進行中，請完成後再更新。";
const CHANGED: &str = "可用版本已變動，請重新檢查更新。";
const DENIED: &str = "更新來源拒絕存取，請確認 GitLab 授權。";
const UPDATING: &str = "更新作業正在進行，請稍候。";
const MAX_PACKAGE: u64 = 256 * 1024 * 1024;
type Result<T> = std::result::Result<T, String>;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Config {
    source: String,
    public_key: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    gitlab_project: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    token_file: Option<PathBuf>,
    #[serde(default = "enabled")]
    automatic: bool,
}
fn enabled() -> bool {
    true
}

#[derive(Clone, PartialEq, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Release {
    version: String,
    title: String,
    changes: Vec<String>,
}
#[derive(Serialize)]
pub struct Info {
    releases: Vec<Release>,
    platform: &'static str,
    configured: bool,
    automatic: bool,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Envelope {
    payload: String,
    signature: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Manifest {
    product: String,
    release: Release,
    packages: BTreeMap<String, Package>,
}
#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
struct Package {
    size: u64,
    sha256: String,
}
#[derive(Debug, PartialEq)]
struct Offer {
    release: Release,
    package: Package,
}

// A single update may be pending even when the settings view is unmounted.
static OFFER: Mutex<Option<Offer>> = Mutex::new(None);

fn platform() -> (&'static str, &'static str, &'static str) {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("macos", "aarch64") => ("macos-aarch64", "macOS · Apple 晶片", "pkg"),
        ("macos", "x86_64") => ("macos-x86_64", "macOS · Intel", "pkg"),
        ("linux", "aarch64") => ("linux-aarch64", "Ubuntu · arm64", "deb"),
        ("linux", "x86_64") => ("linux-x86_64", "Ubuntu · x86_64", "deb"),
        _ => ("", "此平台尚未支援更新", ""),
    }
}

fn version(s: &str) -> Result<[u32; 3]> {
    let mut parts = s.split('.');
    let mut numbers = [0; 3];
    for n in &mut numbers {
        let part = parts.next().ok_or(INVALID)?;
        *n = part.parse::<u32>().map_err(|_| INVALID)?;
        if n.to_string() != part {
            return Err(INVALID.into());
        }
    }
    if parts.next().is_some() {
        return Err(INVALID.into());
    }
    Ok(numbers)
}
fn valid_text(s: &str, max: usize) -> bool {
    !s.is_empty() && s.trim() == s && s.chars().count() <= max && !s.chars().any(char::is_control)
}
impl Release {
    fn validate(&self) -> Result<[u32; 3]> {
        if !valid_text(&self.title, 100)
            || !(1..=12).contains(&self.changes.len())
            || !self.changes.iter().all(|s| valid_text(s, 300))
        {
            return Err(INVALID.into());
        }
        version(&self.version)
    }
}

fn hex<const N: usize>(s: &str) -> Option<[u8; N]> {
    if s.len() != N * 2 || !s.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let mut bytes = [0; N];
    for (i, byte) in bytes.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&s[2 * i..2 * i + 2], 16).ok()?;
    }
    Some(bytes)
}

fn configured(profile: &profile::Profile) -> Option<Config> {
    profile.updates.clone().or_else(|| {
        if crate::testing() {
            return None;
        }
        Some(Config {
            source: option_env!("ADE_UPDATE_SOURCE")?.into(),
            public_key: option_env!("ADE_UPDATE_PUBLIC_KEY")?.into(),
            gitlab_project: option_env!("ADE_UPDATE_GITLAB_PROJECT")
                .map(|p| p.parse().unwrap_or(0)),
            token_file: None,
            automatic: true,
        })
    })
}

pub fn diagnose(profile: &profile::Profile) -> &'static str {
    match configured(profile) {
        None => "尚未設定",
        Some(cfg) if cfg.key().is_ok() => "已設定",
        Some(_) => "設定有誤",
    }
}

impl Config {
    fn key(&self) -> Result<VerifyingKey> {
        self.validate_source()?;
        let key =
            VerifyingKey::from_bytes(&hex(&self.public_key).ok_or(CONFIG)?).map_err(|_| CONFIG)?;
        if key.is_weak() {
            return Err(CONFIG.into());
        }
        Ok(key)
    }

    fn offer(&self) -> Result<Option<Offer>> {
        let key = self.key()?;
        let mut bytes = Vec::new();
        let latest = self.latest_version()?;
        self.fetch(latest.as_deref(), "latest.json", 64 * 1024, &mut bytes)?;
        let envelope: Envelope = serde_json::from_slice(&bytes).map_err(|_| INVALID)?;
        let signature = Signature::from_bytes(&hex(&envelope.signature).ok_or(SIGNATURE)?);
        key.verify_strict(envelope.payload.as_bytes(), &signature)
            .map_err(|_| SIGNATURE)?;
        let mut feed: Manifest = serde_json::from_str(&envelope.payload).map_err(|_| INVALID)?;
        if feed.product != "local.oncall.ade.desktop" {
            return Err(INVALID.into());
        }
        let release = feed.release;
        if latest.is_some_and(|v| v != release.version) {
            return Err(CHANGED.into());
        }
        if release.validate()? <= version(CURRENT)? {
            return Ok(None);
        }
        let package = feed
            .packages
            .remove(platform().0)
            .ok_or("有新版，但尚未提供這台電腦適用的安裝套件。")?;
        if !(1..=MAX_PACKAGE).contains(&package.size) || hex::<32>(&package.sha256).is_none() {
            return Err(INVALID.into());
        }
        Ok(Some(Offer { release, package }))
    }
}

#[tauri::command]
pub fn update_scenario() -> String {
    if crate::testing() {
        std::env::var("ADE_UPDATE_SCENARIO").unwrap_or_default()
    } else {
        String::new()
    }
}

#[tauri::command]
pub fn update_info() -> Result<Info> {
    let releases: Vec<Release> = serde_json::from_str(NOTES).map_err(|_| INVALID)?;
    if releases.first().is_none_or(|r| r.version != CURRENT) {
        return Err(INVALID.into());
    }
    for r in &releases {
        r.validate()?;
    }
    let cfg = configured(profile::current());
    Ok(Info {
        releases,
        platform: platform().1,
        configured: cfg.is_some(),
        automatic: cfg.is_some_and(|c| c.automatic),
    })
}

fn idle(b: &Board) -> Result<()> {
    if crate::native::busy(b)
        || !b.model.question.is_empty()
        || !b.model.queued.is_empty()
        || b.model.executing.is_some()
        || b.cases
            .values()
            .any(|c| c.sessions.values().any(|s| s.state == "running"))
    {
        return Err(BUSY.into());
    }
    Ok(())
}

fn location(app: &App) -> Result<PathBuf> {
    let dir = app.path.parent().ok_or(DISK)?.join("updates");
    if !dir.try_exists().map_err(|_| DISK)? {
        fs::DirBuilder::new()
            .mode(0o700)
            .create(&dir)
            .map_err(|_| DISK)?;
    }
    if !dir.symlink_metadata().is_ok_and(|meta| meta.is_dir()) {
        return Err(DISK.into());
    }
    Ok(dir)
}

impl Offer {
    fn name(&self) -> String {
        let (platform, _, ext) = platform();
        format!("oncall-ade-{}-{platform}.{ext}", self.release.version)
    }
    fn verify(&self, path: &Path) -> Result<()> {
        if !path
            .symlink_metadata()
            .is_ok_and(|m| m.is_file() && m.len() == self.package.size)
        {
            return Err(CORRUPT.into());
        }
        let mut hash = Sha256::new();
        let mut file = File::open(path).map_err(|_| DISK)?;
        if io::copy(&mut file, &mut hash).map_err(|_| DISK)? != self.package.size
            || !self
                .package
                .sha256
                .eq_ignore_ascii_case(&format!("{:x}", hash.finalize()))
        {
            return Err(CORRUPT.into());
        }
        Ok(())
    }
    fn stage(&self, cfg: &Config, dir: &Path) -> Result<()> {
        let name = self.name();
        let path = dir.join(&name);
        if self.verify(&path).is_ok() {
            return Ok(());
        }
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let tmp = dir.join(format!(".{name}.{}-{nonce}.part", std::process::id()));
        let mut file = OpenOptions::new()
            .create_new(true)
            .write(true)
            .mode(0o600)
            .open(&tmp)
            .map_err(|_| DISK)?;
        let result = (|| {
            cfg.fetch(
                Some(&self.release.version),
                &name,
                self.package.size,
                &mut file,
            )?;
            file.sync_all().map_err(|_| DISK)?;
            drop(file);
            self.verify(&tmp)?;
            fs::rename(&tmp, &path).map_err(|_| DISK)?;
            Ok(())
        })();
        if result.is_err() {
            let _ = fs::remove_file(tmp);
        }
        result
    }
}

fn check(app: &App) -> Result<Option<Release>> {
    let mut offered = OFFER.try_lock().map_err(|_| UPDATING)?;
    *offered = None;
    let cfg = configured(profile::current()).ok_or(CONFIG)?;
    let Some(offer) = cfg.offer()? else {
        return Ok(None);
    };
    offer.stage(&cfg, &location(app)?)?;
    let release = offer.release.clone();
    *offered = Some(offer);
    Ok(Some(release))
}

fn install(app: &App, requested: &str) -> Result<String> {
    let mut offered = OFFER.try_lock().map_err(|_| UPDATING)?;
    let previous = offered
        .as_ref()
        .filter(|p| p.release.version == requested)
        .ok_or(CHANGED)?;
    let ready = || {
        let b = app.board.lock().map_err(|_| BUSY)?;
        idle(&b)
    };
    ready()?;
    // Refresh the signed offer in case of a withdrawal during a long shift.
    // Never hold the workspace lock during network I/O or downloads.
    let cfg = configured(profile::current()).ok_or(CONFIG)?;
    if cfg.offer()?.as_ref() != Some(previous) {
        return Err(CHANGED.into());
    }
    let path = location(app)?.join(previous.name());
    previous.verify(&path)?;
    ready()?;
    let result = apply(&path, requested)?;
    *offered = None;
    Ok(result)
}

fn apply(path: &Path, requested: &str) -> Result<String> {
    #[cfg(target_os = "macos")]
    {
        let running = std::env::current_exe().map_err(|_| DISK)?;
        if crate::testing() {
            let root = std::env::var_os("ADE_TEST_HOME")
                .map(PathBuf::from)
                .ok_or(CONFIG)?;
            if update_scenario() != "upgrade"
                || running != root.join("Oncall ADE.app/Contents/MacOS/oncall-ade")
            {
                return Err(CONFIG.into());
            }
        }
        match macos::apply(path, requested, &running) {
            Err(e) if e == macos::INSTALLER_NEEDED && !crate::testing() => {}
            result => return result,
        }
    }
    if crate::testing() {
        return Err(CONFIG.into());
    }
    let opener = if cfg!(target_os = "macos") {
        "/usr/bin/open"
    } else {
        "/usr/bin/xdg-open"
    };
    if Command::new(opener)
        .arg(path)
        .env_remove("ADE_UPDATE_GITLAB_TOKEN")
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|s| s.success())
    {
        return Ok(format!("已開啟 V{requested} 套件。請在系統安裝程式中完成安裝，再結束並重新開啟應用程式。套件位置 {}",path.display()));
    }
    Err(format!(
        "無法啟動系統安裝程式。已驗證的套件位於 {}",
        path.display()
    ))
}

#[tauri::command]
pub async fn check_update(state: tauri::State<'_, Arc<App>>) -> Result<Option<Release>> {
    let app = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || check(&app))
        .await
        .map_err(|_| OFFLINE)?
}
#[tauri::command]
pub async fn install_update(state: tauri::State<'_, Arc<App>>, version: String) -> Result<String> {
    let app = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || install(&app, &version))
        .await
        .map_err(|_| DISK)?
}
