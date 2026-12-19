use serde::{Deserialize, Serialize};
use std::{
    env,
    fs::{self, File},
    io::{self, Write},
    os::unix::fs::{OpenOptionsExt, PermissionsExt},
    path::{Path, PathBuf},
    sync::OnceLock,
};

#[derive(Serialize, Deserialize, Debug)]
#[serde(default, deny_unknown_fields)]
pub struct Profile {
    runtime_dir: Option<PathBuf>,
    pub local_model: String,
    kuma_port: Option<u16>,
    kuma_interval: u64,
}
impl Default for Profile {
    fn default() -> Self {
        Self {
            runtime_dir: None,
            local_model: "qwen2.5:7b".into(),
            kuma_port: None,
            kuma_interval: 30,
        }
    }
}
static PROFILE: OnceLock<Profile> = OnceLock::new();
pub fn current() -> &'static Profile {
    PROFILE.get_or_init(Profile::default)
}
fn home() -> PathBuf {
    PathBuf::from(env::var_os("HOME").expect("需要 HOME"))
}
impl Profile {
    pub fn root(&self) -> PathBuf {
        self.runtime_dir
            .clone()
            .unwrap_or_else(|| home().join(".local/share/oncall-ade/runtime"))
    }
    pub fn label(&self) -> &str {
        if self.local_model == "qwen2.5:7b" {
            "Qwen 2.5 7B"
        } else {
            &self.local_model
        }
    }
    fn parse(data: &str) -> Result<Self, String> {
        let p: Self = serde_json::from_str(data)
            .map_err(|e| format!("設定格式或欄位錯誤，行 {} 欄 {}", e.line(), e.column()))?;
        if p.runtime_dir.as_ref().is_some_and(|d| !d.is_absolute()) {
            return Err("runtime_dir 需要絕對路徑".into());
        }
        if !regex::Regex::new(r"^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}:[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$")
            .unwrap()
            .is_match(&p.local_model)
        {
            return Err("local_model 需要名稱與標籤，例如 qwen2.5:7b".into());
        }
        if p.kuma_port == Some(0) || !(30..=60).contains(&p.kuma_interval) {
            return Err("Kuma 連接埠或間隔無效，間隔應為 30 到 60 秒".into());
        }
        Ok(p)
    }
    fn doctor(&self) -> io::Result<()> {
        let root = self.root();
        println!("runtime {}", root.display());
        let mut ok = true;
        for name in ["node", "opencode", "engine/ollama"] {
            let path = root.join(name);
            let executable = path
                .metadata()
                .is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0);
            let pass = executable
                && (name != "node"
                    || std::process::Command::new(&path)
                        .args([
                            "-e",
                            "process.exit(+process.versions.node.split('.')[0]>=22?0:1)",
                        ])
                        .env_clear()
                        .status()
                        .is_ok_and(|s| s.success()));
            println!("{} {name}", if pass { "OK" } else { "FAIL" });
            ok &= pass;
        }
        let manifest = root
            .join("models/manifests/registry.ollama.ai/library")
            .join(self.local_model.replace(':', "/"));
        println!(
            "{} {}",
            if manifest.is_file() { "OK" } else { "FAIL" },
            self.local_model
        );
        if !ok || !manifest.is_file() {
            return Err(io::Error::other(
                "請確認 Node 22+、OpenCode、Ollama 與本機模型",
            ));
        }
        Ok(())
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
        profile.doctor().map_err(|e| e.to_string())?;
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
        assert_eq!(p.label(), "another:8b");
        assert_eq!(p.root(), Path::new("/tmp/my tools"));
        for bad in [
            r#"{"kuma_port":0}"#,
            r#"{"kuma_interval":61}"#,
            r#"{"runtime_dir":"."}"#,
            r#"{"local_model":"../foo:x"}"#,
            r#"{"token":"secret"}"#,
        ] {
            assert!(Profile::parse(bad).is_err())
        }
    }
}
