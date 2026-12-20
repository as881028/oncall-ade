use serde::{Deserialize, Serialize};
use std::{
    env,
    fs::{self, File},
    io::{self, Write},
    os::unix::fs::OpenOptionsExt,
    path::{Path, PathBuf},
    sync::OnceLock,
};

#[derive(Serialize, Deserialize, Debug)]
#[serde(default, deny_unknown_fields)]
pub struct Profile {
    // Existing opt-outs remain offline. This flag only enables the native
    // integration, it never selects a provider or a model.
    #[serde(alias = "chatgpt")]
    pub opencode: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub updates: Option<crate::updates::Config>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub company: Option<crate::model::company::Config>,
    runtime_dir: Option<PathBuf>,
    // Accepted only for V2.8 compatibility. Never select or start a provider from disk.
    #[serde(rename = "local_model", skip_serializing)]
    _legacy_model: Option<String>,
    kuma_port: Option<u16>,
    kuma_interval: u64,
}
impl Default for Profile {
    fn default() -> Self {
        Self {
            opencode: true,
            updates: None,
            company: None,
            runtime_dir: None,
            _legacy_model: None,
            kuma_port: None,
            kuma_interval: 30,
        }
    }
}
static PROFILE: OnceLock<Profile> = OnceLock::new();
pub fn current() -> &'static Profile {
    PROFILE.get_or_init(Profile::default)
}
pub fn company() -> Option<&'static crate::model::company::Config> {
    if cfg!(test)
        || (crate::testing()
            && !(env::var("ADE_COMPANY_TEST").as_deref() == Ok("1")
                && env::var_os("ADE_PROFILE").is_some()
                && crate::model::enabled()))
    {
        return None;
    }
    current().company.as_ref()
}
fn home() -> PathBuf {
    PathBuf::from(env::var_os("HOME").expect("需要 HOME"))
}
impl Profile {
    fn parse(data: &str) -> Result<Self, String> {
        let p: Self = serde_json::from_str(data)
            .map_err(|e| format!("設定格式或欄位錯誤，行 {} 欄 {}", e.line(), e.column()))?;
        if p.runtime_dir.as_ref().is_some_and(|d| !d.is_absolute()) {
            return Err("runtime_dir 需要絕對路徑".into());
        }
        if p.kuma_port == Some(0) || !(30..=60).contains(&p.kuma_interval) {
            return Err("Kuma 連接埠或間隔無效，間隔應為 30 到 60 秒".into());
        }
        if let Some(c) = &p.company {
            c.validate()?;
        }
        Ok(p)
    }
}
pub fn startup() -> Result<bool, String> {
    let mode = env::args_os().nth(1).unwrap_or_default();
    let explicit = env::var_os("ADE_PROFILE").map(PathBuf::from);
    if crate::testing() && explicit.is_none() {
        if mode == "--init-profile" || mode == "--doctor" {
            return Err("測試模式請指定 ADE_PROFILE".into());
        }
        return Ok(false);
    }
    let path = explicit.unwrap_or_else(|| {
        env::var_os("XDG_CONFIG_HOME")
            .map(PathBuf::from)
            .filter(|d| d.is_absolute())
            .unwrap_or_else(|| home().join(".config"))
            .join("oncall-ade/profile.json")
    });
    if !path.is_absolute() {
        return Err("ADE_PROFILE 需要絕對路徑".into());
    }
    let err = |e: io::Error| format!("{} {e}", path.display());
    if mode == "--init-profile" {
        fs::create_dir_all(path.parent().ok_or("設定路徑無效")?).map_err(err)?;
        let mut file = File::options()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&path)
            .map_err(err)?;
        writeln!(
            file,
            "{}",
            serde_json::to_string_pretty(&Profile::default()).unwrap()
        )
        .map_err(err)?;
        println!("{}", path.display());
        return Ok(true);
    }
    let profile = match fs::read_to_string(&path) {
        Ok(data) => Profile::parse(&data).map_err(|e| format!("{} {e}", path.display()))?,
        Err(e) if e.kind() == io::ErrorKind::NotFound && env::var_os("ADE_PROFILE").is_none() => {
            Profile::default()
        }
        Err(e) => return Err(err(e)),
    };
    if mode == "--doctor" {
        println!(
            "設定 {}，Kuma {}，間隔 {} 秒",
            path.display(),
            profile
                .kuma_port
                .map(|v| v.to_string())
                .unwrap_or_else(|| "未設定".into()),
            profile.kuma_interval
        );
        let version: String = rusqlite::Connection::open_in_memory()
            .and_then(|db| db.query_row("SELECT sqlite_version()", [], |row| row.get(0)))
            .map_err(|_| "SQLite 記憶體自檢失敗")?;
        println!("OK 平台 · SQLite {version}");
        println!("桌面更新{}，未測試連線", crate::updates::diagnose(&profile));
        if let Some(company) = &profile.company {
            if company.analysis_engine == "gateway" {
                println!("舊 gateway 設定已改由 OpenCode 分析，不會連線至舊模型代理");
            }
            let approval = env::var("ADE_APPROVED_OPENCODE_FINGERPRINT")
                .is_ok_and(|s| s.len() == 64 && s.bytes().all(|c| c.is_ascii_hexdigit()));
            println!(
                "公司分析經由 OpenCode，{}。派工前才核對環境",
                if approval {
                    "已設定核准指紋"
                } else {
                    "尚未設定有效核准指紋"
                }
            );
            println!(
                "公司 Ticket 清單{}，未測試連線",
                if company.assigned.is_some() {
                    "已設定"
                } else {
                    "未設定"
                }
            );
        }

        println!(
            "預設模式 {}，未測試連線",
            if profile.company.is_some() {
                "公司 OpenCode（由 OpenCode 選擇模型）"
            } else if profile.opencode {
                "OpenCode（由 OpenCode 選擇模型）"
            } else {
                "來源摘要"
            }
        );
        return Ok(true);
    }
    PROFILE.set(profile).unwrap();
    Ok(false)
}
pub fn kuma_port() -> Option<std::ffi::OsString> {
    current().kuma_port.map(|n| n.to_string().into())
}
pub fn interval() -> String {
    current().kuma_interval.to_string()
}

pub fn lock(dir: &Path) -> io::Result<Option<File>> {
    let file = File::options()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .mode(0o600)
        .open(dir.join("instance.lock"))?;
    match file.try_lock() {
        Ok(()) => Ok(Some(file)),
        Err(fs::TryLockError::WouldBlock) => Ok(None),
        Err(fs::TryLockError::Error(e)) => Err(e),
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validate() {
        let p=Profile::parse(r#"{"local_model":"another:8b","kuma_port":3001,"kuma_interval":60,"runtime_dir":"/tmp/my tools"}"#).unwrap();
        assert!(serde_json::to_value(&p)
            .unwrap()
            .get("local_model")
            .is_none());
        assert_eq!(p.runtime_dir.as_deref(), Some(Path::new("/tmp/my tools")));
        assert!(p.opencode);
        assert!(!Profile::parse(r#"{"chatgpt":false}"#).unwrap().opencode);
        assert!(Profile::parse(r#"{"chatgpt":true}"#).unwrap().opencode);
        assert!(!Profile::parse(r#"{"opencode":false}"#).unwrap().opencode);
        assert!(Profile::parse(r#"{"opencode":true,"chatgpt":false}"#).is_err());
        for bad in [
            r#"{"kuma_port":0}"#,
            r#"{"kuma_interval":61}"#,
            r#"{"runtime_dir":"."}"#,
            r#"{"token":"secret"}"#,
        ] {
            assert!(Profile::parse(bad).is_err())
        }
    }
}
