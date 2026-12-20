// One authenticated, loopback-only OpenCode instance, using the operator's
// normal HOME. Never serialize server responses or child credentials into ADE.
use super::Environment;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeSet,
    env, fs,
    io::{BufRead, BufReader, Read},
    net::TcpListener,
    os::unix::{fs::MetadataExt, process::CommandExt},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{mpsc, Mutex},
    thread,
    time::Duration,
};

const OFF: &str = "無法核對 OpenCode 連線，請重新檢查環境";
const INVALID: &str = "OpenCode 回傳格式或版本不相容，請確認現有安裝";
const CHANGED: &str = "OpenCode 設定、授權或 Skill 已更新，請重新檢查環境後另開新輪";
const UNKNOWN: &str = "待確認";

pub(super) struct Runtime {
    child: Mutex<Option<Child>>,
    path: PathBuf,
    endpoint: String,
    authorization: String,
    http: ureq::Agent,
    watched: BTreeSet<PathBuf>,
    baseline: [u8; 32],
    skills: Mutex<Option<[u8; 32]>>,
}

fn binary_name(name: &str) -> bool {
    name == "opencode"
        || name.strip_prefix("opencode-").is_some_and(|v| {
            v.split('.').count() == 3
                && v.split('.')
                    .all(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
        })
}

fn executable(path: &Path) -> bool {
    let allowed = |p: &Path| {
        p.file_name()
            .and_then(|s| s.to_str())
            .is_some_and(binary_name)
    };
    path.is_absolute()
        && allowed(path)
        && path.canonicalize().is_ok_and(|target| allowed(&target))
        && path.metadata().is_ok_and(|m| {
            m.is_file()
                && m.mode() & 0o111 != 0
                && m.mode() & 0o002 == 0
                && (m.uid() == 0 || m.uid() == unsafe { libc::geteuid() })
        })
}

fn find(path: Option<&str>, home: &Path) -> Result<PathBuf, String> {
    if let Some(p) = path
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .or_else(|| env::var_os("ADE_OPENCODE_BIN").map(PathBuf::from))
    {
        return executable(&p)
            .then_some(p)
            .ok_or_else(|| "請提供本機可信的 opencode 或 opencode-版本號執行檔絕對路徑".into());
    }
    let search = env::var_os("PATH").unwrap_or_default();
    let mut candidates = env::split_paths(&search)
        .map(|p| p.join("opencode"))
        .collect::<Vec<_>>();
    candidates.extend([
        home.join(".opencode/bin/opencode"),
        home.join(".local/bin/opencode"),
        home.join(".bun/bin/opencode"),
        PathBuf::from("/opt/homebrew/bin/opencode"),
        PathBuf::from("/usr/local/bin/opencode"),
        PathBuf::from("/usr/bin/opencode"),
        // Reuse only the executable, never the separate subscription profile.
        home.join(".local/share/oncall-ade/runtime/opencode-1.19.6"),
    ]);
    candidates
        .into_iter()
        .find(|p| executable(p))
        .ok_or_else(|| "找不到 OpenCode，請確認既有安裝或指定執行檔".into())
}

fn config_paths(home: &Path, dir: &Path) -> BTreeSet<PathBuf> {
    let global = env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| home.join(".config"))
        .join("opencode");
    let mut paths = BTreeSet::from([global.join("config"), global.join("config.json")]);
    let mut add = |base: &Path| {
        for name in ["opencode.json", "opencode.jsonc"] {
            paths.insert(base.join(name));
        }
    };
    add(&global);
    if let Some(p) = env::var_os("OPENCODE_CONFIG_DIR") {
        add(&dir.join(p));
    }
    add(&home.join(".opencode"));
    if !matches!(
        env::var("OPENCODE_DISABLE_PROJECT_CONFIG").as_deref(),
        Ok("1" | "true")
    ) {
        for base in dir.ancestors() {
            add(base);
            add(&base.join(".opencode"));
        }
    }
    if let Some(p) = env::var_os("OPENCODE_CONFIG") {
        paths.insert(dir.join(p));
    }
    paths
}

// OpenCode 1.19.6 rewrites existing config files without a $schema when
// loading them. Refuse that migration before spawning, including JSONC files.
fn check_config(path: &Path) -> Result<(), String> {
    const ERROR: &str = "無法確認 OpenCode 設定檔的 $schema，請先在終端機確認原有設定並完成初始化";
    let metadata = match fs::metadata(path) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(_) => return Err(ERROR.into()),
    };
    // The legacy TOML file named "config" would be migrated and removed.
    if !metadata.is_file()
        || path.file_name().is_some_and(|n| n == "config")
        || metadata.len() > 4 * 1024 * 1024
    {
        return Err(ERROR.into());
    }
    let s = fs::read_to_string(path).map_err(|_| ERROR)?;
    // Retain strings (including URLs) verbatim while dropping JSONC comments.
    let tokens = regex::Regex::new(r#"(?s)"(?:[^"\\]|\\.)*"|//[^\r\n]*|/\*.*?\*/"#).unwrap();
    let plain = tokens.replace_all(&s, |c: &regex::Captures| {
        if c[0].starts_with('"') {
            c[0].to_owned()
        } else {
            " ".into()
        }
    });
    let trailing = regex::Regex::new(r#"(?s)"(?:[^"\\]|\\.)*"|,\s*([}\]])"#).unwrap();
    let json = trailing.replace_all(&plain, |c: &regex::Captures| {
        c.get(1).unwrap_or(c.get(0).unwrap()).as_str().to_owned()
    });
    let parsed: Value =
        serde_json::from_str(json.trim_start_matches('\u{feff}')).map_err(|_| ERROR)?;
    parsed["$schema"]
        .as_str()
        .filter(|s| !s.is_empty())
        .map(|_| ())
        .ok_or_else(|| ERROR.into())
}

// Only stat the OpenCode credential stores, never read or copy them. A
// refresh cannot be distinguished from a change of account by metadata, so
// both invalidate the current authorization, including across app restarts.
fn credential_paths(home: &Path) -> [PathBuf; 2] {
    let data = env::var_os("XDG_DATA_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| home.join(".local/share"))
        .join("opencode");
    [data.join("auth.json"), data.join("mcp-auth.json")]
}

fn file_stamp(paths: &BTreeSet<PathBuf>) -> [u8; 32] {
    let mut digest = Sha256::new();
    for path in paths {
        digest.update(path.as_os_str().as_encoded_bytes());
        digest.update([0]);
        if let Ok(m) = path.metadata() {
            for part in [
                m.ino(),
                m.size(),
                m.mode() as u64,
                m.mtime() as u64,
                m.mtime_nsec() as u64,
            ] {
                digest.update(part.to_le_bytes());
            }
        }
    }
    digest.finalize().into()
}

// In-memory OpenCode configuration can replace the command or URL behind
// an unchanged MCP name. Cover the overlay without exporting its contents.
// Keep existing approvals valid for the normal file-only profile.
fn runtime_stamp(paths: &BTreeSet<PathBuf>, overlay: Option<&std::ffi::OsStr>) -> [u8; 32] {
    let files = file_stamp(paths);
    match overlay.map(std::ffi::OsStr::as_encoded_bytes) {
        None | Some(b"" | b"{}") => files,
        Some(bytes) => Sha256::new()
            .chain_update(files)
            .chain_update(b"\0OPENCODE_CONFIG_CONTENT\0")
            .chain_update(bytes)
            .finalize()
            .into(),
    }
}

impl Runtime {
    pub(super) fn start(path: Option<&str>) -> Result<Self, String> {
        let home = env::var_os("HOME")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .ok_or(OFF)?;
        let dir = env::var_os("ADE_OPENCODE_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|| home.clone());
        if !dir.is_absolute() || !dir.is_dir() {
            return Err("請確認 OpenCode 工作目錄".into());
        }
        let path = find(path, &home)?;
        let mut watched = config_paths(&home, &dir);
        for p in &watched {
            check_config(p)?;
        }
        watched.insert(path.clone());
        watched.extend(credential_paths(&home));
        let baseline = runtime_stamp(&watched, env::var_os("OPENCODE_CONFIG_CONTENT").as_deref());
        let mut bytes = [0u8; 32];
        fs::File::open("/dev/urandom")
            .and_then(|mut f| f.read_exact(&mut bytes))
            .map_err(|_| OFF)?;
        let password = STANDARD.encode(bytes);
        let auth = STANDARD.encode(format!("opencode:{password}"));
        // Explicitly choose an ephemeral port. OpenCode --port 0 prefers 4096.
        let port = TcpListener::bind(("127.0.0.1", 0))
            .and_then(|s| s.local_addr())
            .map_err(|_| OFF)?
            .port();
        let endpoint = format!("http://127.0.0.1:{port}");
        let mut command = Command::new(&path);
        for (key, _) in env::vars_os() {
            if key.as_encoded_bytes().starts_with(b"ADE_") {
                command.env_remove(key);
            }
        }
        // Prevent creation of a default global config in an uninitialized
        // profile. An empty overlay leaves existing configuration unchanged.
        if env::var_os("OPENCODE_CONFIG_CONTENT").is_none() {
            command.env("OPENCODE_CONFIG_CONTENT", "{}");
        }
        let mut child = command
            .args([
                "serve",
                "--hostname",
                "127.0.0.1",
                "--port",
                &port.to_string(),
                "--mdns=false",
            ])
            .current_dir(dir)
            .env("OPENCODE_SERVER_USERNAME", "opencode")
            .env("OPENCODE_SERVER_PASSWORD", password)
            .env("OPENCODE_DISABLE_AUTOUPDATE", "1")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .process_group(0)
            .spawn()
            .map_err(|_| "無法啟動指定的 OpenCode")?;
        let stdout = child.stdout.take().expect("piped stdout");
        let service = Self {
            child: Mutex::new(Some(child)),
            path,
            endpoint,
            watched,
            baseline,
            skills: Mutex::new(None),
            authorization: format!("Basic {auth}"),
            http: ureq::Agent::config_builder()
                .proxy(None)
                .max_redirects(0)
                .http_status_as_error(false)
                .timeout_global(Some(Duration::from_secs(10)))
                .build()
                .into(),
        };
        // Never attach to a different local server that won a port race.
        let banner = format!("opencode server listening on {}", service.endpoint);
        let (tx, rx) = mpsc::channel();
        thread::spawn(move || {
            let mut out = BufReader::new(stdout);
            for line in out.by_ref().take(64 * 1024).lines().map_while(Result::ok) {
                if line.trim() == banner {
                    let _ = tx.send(());
                    break;
                }
            }
            drop(tx);
            let _ = std::io::copy(&mut out, &mut std::io::sink());
        });
        rx.recv_timeout(Duration::from_secs(20))
            .map_err(|_| "OpenCode 未能啟動本機服務，請檢查安裝與版本")?;
        // Verify this server actually enforces authentication before using it.
        if service
            .http
            .get(format!("{}/global/health", service.endpoint))
            .call()
            .map_err(|_| OFF)?
            .status()
            != 401
        {
            return Err("OpenCode 缺少本機連線保護，已停止查案".into());
        }
        service.health()?;
        Ok(service)
    }

    fn call(&self, path: &str, body: Option<&Value>) -> Result<Value, String> {
        if self
            .child
            .lock()
            .map_err(|_| OFF)?
            .as_mut()
            .is_none_or(|child| !matches!(child.try_wait(), Ok(None)))
        {
            return Err(OFF.into());
        }
        let url = format!("{}/{}", self.endpoint, path.trim_start_matches('/'));
        let auth = self.authorization.as_str();
        let mut response = match body {
            Some(v) => self
                .http
                .post(url)
                .header("Authorization", auth)
                .send_json(v),
            None => self.http.get(url).header("Authorization", auth).call(),
        }
        .map_err(|_| OFF)?;
        match response.status().as_u16() {
            204 => Ok(Value::Null),
            200..=203 => response
                .body_mut()
                .with_config()
                .limit(32 * 1024 * 1024)
                .read_json()
                .map_err(|_| INVALID.into()),
            401 | 403 => Err("OpenCode 未授權此次操作，請重新檢查".into()),
            _ => Err(OFF.into()),
        }
    }

    pub(super) fn get(&self, path: &str) -> Result<Value, String> {
        self.call(path, None)
    }

    pub(super) fn post(&self, path: &str, body: &Value) -> Result<Value, String> {
        self.call(path, Some(body))
    }

    fn health(&self) -> Result<String, String> {
        let health = self.get("global/health")?;
        health["version"]
            .as_str()
            .filter(|v| {
                health["healthy"] == true
                    && v.starts_with("1.")
                    && binary_name(&format!("opencode-{v}"))
            })
            .map(str::to_owned)
            .ok_or_else(|| INVALID.into())
    }

    pub(super) fn shutdown(&self) {
        if let Some(mut child) = self.child.lock().unwrap_or_else(|e| e.into_inner()).take() {
            if matches!(child.try_wait(), Ok(None)) {
                // This child is the leader of its own group. Reap only our
                // server and its descendants, never another OpenCode instance.
                let group = -(child.id() as i32);
                unsafe {
                    libc::kill(group, libc::SIGTERM);
                }
                for _ in 0..20 {
                    thread::sleep(Duration::from_millis(25));
                    if let Ok(Some(_)) = child.try_wait() {
                        return;
                    }
                }
                unsafe {
                    libc::kill(group, libc::SIGKILL);
                }
                let _ = child.wait();
            }
        }
    }
}

impl Drop for Runtime {
    fn drop(&mut self) {
        self.shutdown();
    }
}

pub(super) fn label(s: &str) -> Option<&str> {
    (!s.is_empty()
        && s.len() <= 160
        && !s.chars().any(char::is_control)
        && crate::privacy::check_text(s).is_ok())
    .then_some(s)
}

// On a personal installation OpenCode may choose the model at prompt time
// from e.g. recent usage. Do not infer a default from the first provider.
// Keep only safe identifiers advertised by connected providers.
fn connected_models(providers: &Value) -> BTreeSet<String> {
    let mut models = BTreeSet::new();
    let Some(connected) = providers["connected"].as_array() else {
        return models;
    };
    for row in providers["all"].as_array().into_iter().flatten() {
        let Some(provider) = row["id"].as_str().and_then(label) else {
            continue;
        };
        if provider.contains('/') || !connected.iter().any(|id| id == provider) {
            continue;
        }
        if let Some(catalog) = row["models"].as_object() {
            for (name, model) in catalog {
                if model.is_object() && label(name).is_some() {
                    models.insert(format!("{provider}/{name}"));
                }
            }
        }
    }
    models
}

fn inspect(
    config: &Value,
    agents: &Value,
    providers: &Value,
    skills: &Value,
    mcp: &Value,
) -> Result<Environment, String> {
    let agents = agents.as_array().ok_or(INVALID)?;
    let mut info = Environment::default();
    // /agent puts the effective default first. An explicitly configured
    // primary agent can override the installation-wide model.
    let primary = agents.iter().find(|a| {
        matches!(a["mode"].as_str(), Some("primary" | "all"))
            && a["hidden"] != true
            && config["default_agent"]
                .as_str()
                .is_none_or(|name| a["name"] == name)
    });
    info.agent = primary
        .and_then(|a| a["name"].as_str())
        .and_then(label)
        .unwrap_or(UNKNOWN)
        .into();
    let model = match primary.map(|a| &a["model"]) {
        Some(Value::Null) => config["model"].as_str().map(str::to_owned),
        Some(v) => v["providerID"]
            .as_str()
            .zip(v["modelID"].as_str())
            .map(|(p, m)| format!("{p}/{m}")),
        None => None,
    };
    info.model = model
        .as_deref()
        .and_then(|s| s.split_once('/'))
        .filter(|(p, m)| label(p).is_some() && label(m).is_some())
        .map(|(provider, model)| {
            info.connected = info.agent != UNKNOWN
                && providers["connected"]
                    .as_array()
                    .is_some_and(|v| v.iter().any(|p| p == provider))
                && providers["all"].as_array().is_some_and(|v| {
                    v.iter()
                        .any(|p| p["id"] == provider && p["models"][model].is_object())
                });
            format!("{provider}/{model}")
        })
        .unwrap_or_else(|| UNKNOWN.into());
    // An invalid or disconnected explicit setting must never become an
    // implicit selection. The company gate additionally requires a fixed
    // effective route to be known in OpenCode before data leaves ADE.
    if info.agent != UNKNOWN
        && primary.is_some_and(|agent| agent["model"].is_null())
        && config["model"].is_null()
    {
        info.dynamic_models = connected_models(providers).into();
        if !info.dynamic_models.is_empty() {
            info.connected = true;
            info.model = "由 OpenCode 選擇".into();
        }
    }
    if config["share"] == "auto" || config["autoshare"] == true {
        info.connected = false;
        info.warnings
            .push("OpenCode 會自動分享對話，已停用查案。請先核對原有分享設定".into());
    } else if !info.connected {
        info.warnings
            .push("無法確認預設 Agent、模型或供應商連線，請先核對 OpenCode 設定與登入".into());
    } else {
        info.warnings
            .push("供應商已連線，實際模型及工具使用情況可在調查完成後核對".into());
    }
    if let Some(rows) = skills.as_array() {
        info.skills = rows
            .iter()
            .filter_map(|s| s["name"].as_str().and_then(label).map(str::to_owned))
            .collect();
        info.skills.sort();
        if info.skills.len() != rows.len() {
            info.warnings.push("部分 Skill 名稱無法顯示".into());
        }
    } else {
        info.warnings.push("Skill 清單待確認".into());
    }
    if let Some(rows) = mcp.as_object() {
        for (name, row) in rows {
            let status = match row["status"].as_str() {
                Some(
                    s @ ("connected"
                    | "disabled"
                    | "failed"
                    | "needs_auth"
                    | "needs_client_registration"),
                ) => s,
                _ => UNKNOWN,
            };
            info.mcp
                .push(format!("{} ({status})", label(name).unwrap_or(UNKNOWN)));
            if status != "connected" && status != "disabled" {
                info.warnings
                    .push("部分 MCP 尚無法連線，請在 OpenCode 核對授權".into());
            }
        }
        info.warnings.dedup();
        info.mcp.sort();
    } else {
        info.warnings.push("MCP 連線狀態待確認".into());
    }
    Ok(info)
}

impl Runtime {
    pub(super) fn probe(&self) -> Result<Environment, String> {
        let version = self.health()?;
        let location = self.get("path")?;
        let config = self.get("config")?;
        let agents = self.get("agent")?;
        let providers = self.get("provider")?;
        let skills = self.get("skill").unwrap_or(Value::Null);
        let mcp = self.get("mcp").unwrap_or(Value::Null);
        let mut info = inspect(&config, &agents, &providers, &skills, &mcp)?;
        info.version = version;
        info.path = self.path.to_string_lossy().into_owned();

        // A running server may cache config and skills. Stop reusing it on
        // a local file change even if the API still returns the old version.
        if runtime_stamp(
            &self.watched,
            env::var_os("OPENCODE_CONFIG_CONTENT").as_deref(),
        ) != self.baseline
        {
            return Err(CHANGED.into());
        }
        let mut files = BTreeSet::new();
        let home = location["home"].as_str().ok_or(INVALID)?;
        let dir = location["directory"].as_str().ok_or(INVALID)?;
        info.directory = dir.into();
        let global = location["config"].as_str().ok_or(INVALID)?;
        let mut skill_ids = BTreeSet::new();
        for skill in skills.as_array().into_iter().flatten() {
            if let Some(p) = skill["location"].as_str().map(Path::new) {
                if p.is_absolute() && [home, dir, global].iter().any(|base| p.starts_with(base)) {
                    files.insert(p.to_path_buf());
                }
            }
            skill_ids.insert(Sha256::digest(skill.to_string()).to_vec());
        }
        let stamp = file_stamp(&files);
        let mut initial = self.skills.lock().map_err(|_| OFF)?;
        if *initial.get_or_insert(stamp) != stamp {
            return Err(CHANGED.into());
        }
        // Only the digest crosses the runtime boundary. Do not include
        // auth headers/keys, MCP error text, or the server's ephemeral port.
        let provider = info.model.split_once('/').map_or("", |(p, _)| p);
        let route = &config["provider"][provider];
        let mut digest = Sha256::new();
        digest.update(self.baseline);
        digest.update(stamp);
        for id in skill_ids {
            digest.update(id);
        }
        // Preserve existing fixed-model approvals. For dynamic selection,
        // a changed set of connected models invalidates any continuation.
        for model in info.dynamic_models.iter() {
            digest.update(model.as_bytes());
            digest.update([0]);
        }
        digest.update(
            serde_json::json!([
                info.path,
                info.version,
                info.agent,
                info.model,
                info.connected,
                info.mcp,
                home,
                dir,
                global,
                location["worktree"],
                config["username"],
                config["permission"],
                config["agent"][&info.agent]["permission"],
                route["npm"],
                route["options"]["baseURL"],
            ])
            .to_string(),
        );
        info.fingerprint = format!("{:x}", digest.finalize());
        Ok(info)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn changed_mcp_overlay_invalidates_approval_without_migrating_file_profiles() {
        let files = BTreeSet::new();
        let first = r#"{"mcp":{"desk":{"command":["first"]}}}"#;
        let second = r#"{"mcp":{"desk":{"command":["second"]}}}"#;
        let stamp = |overlay: &str| runtime_stamp(&files, Some(overlay.as_ref()));
        assert_eq!(file_stamp(&files), runtime_stamp(&files, None));
        assert_eq!(file_stamp(&files), stamp("{}"));
        assert_ne!(stamp(first), stamp(second));
        assert_ne!(stamp(first), stamp("{}"));
    }

    #[test]
    fn explicit_binary_never_falls_back_or_runs_a_shell() {
        let base = Path::new("/");
        for p in [
            "opencode",
            "opencode-1.19.6",
            "/bin/sh",
            "/bin/bash",
            "/bin/opencode-;id",
        ] {
            assert!(find(Some(p), base).is_err());
        }
        assert!(binary_name("opencode"));
        assert!(binary_name("opencode-1.19.6"));
        assert!(!binary_name("opencode-1.19.6.sh"));
    }

    #[test]
    fn detects_migrations_without_editing_jsonc_and_tracks_changes() {
        let dir = env::temp_dir().join(format!("ade-profile-{}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        let file = dir.join("opencode.jsonc");
        let paths = BTreeSet::from([file.clone()]);
        let initial = file_stamp(&paths);
        let bad = r#"{/* "$schema":"invalid" */ "provider":{"$schema":"nested"} }"#;
        fs::write(&file, bad).unwrap();
        let modified = file_stamp(&paths);
        assert_ne!(initial, modified);
        assert!(check_config(&file).is_err());
        assert_eq!(fs::read_to_string(&file).unwrap(), bad);
        let good = r#"{
            // User settings
            "$schema":"https://opencode.ai/config.json",
            "model":"local/analyst", /* trailing comma */
        }"#;
        fs::write(&file, good).unwrap();
        assert!(check_config(&file).is_ok());
        assert_eq!(fs::read_to_string(&file).unwrap(), good);
        assert_ne!(file_stamp(&paths), modified);
        fs::remove_file(file).unwrap();
        fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn prefers_effective_primary_and_discloses_only_public_names() {
        let info = inspect(
            &json!({"model":"personal/another","default_agent":"ops"}),
            &json!([{"name":"build","mode":"primary"},{"name":"ops","mode":"primary",
                "model":{"providerID":"internal","modelID":"analyst"}}]),
            &json!({"all":[{"id":"internal","key":"private-value","models":{"analyst":{}}}],
                "connected":["internal"]}),
            &json!([{"name":"read-case","content":"private-value"},{"name":"secret"}]),
            &json!({"docs":{"status":"connected"},"jira":{"status":"needs_auth","error":"private-value"}})
        ).unwrap();
        assert!(info.connected);
        assert_eq!(info.agent, "ops");
        assert_eq!(info.model, "internal/analyst");
        assert_eq!(info.skills, ["read-case"]);
        assert_eq!(info.mcp, ["docs (connected)", "jira (needs_auth)"]);
        assert!(!serde_json::to_string(&info)
            .unwrap()
            .contains("private-value"));
    }

    #[test]
    fn auto_sharing_prevents_case_dispatch_even_on_a_connected_provider() {
        let agents = json!([{"mode":"primary","name":"build"}]);
        let providers = json!({"connected":["internal"],
            "all":[{"id":"internal","models":{"analyst":{}}}]});
        for config in [
            json!({"model":"internal/analyst","share":"auto"}),
            json!({"model":"internal/analyst","autoshare":true}),
        ] {
            let env = inspect(&config, &agents, &providers, &json!([]), &json!({})).unwrap();
            assert!(!env.connected);
            assert!(env.warnings.iter().any(|s| s.contains("自動分享")));
        }
    }

    #[test]
    fn removing_credentials_invalidates_the_previous_stamp() {
        let dir = env::temp_dir().join(format!("ade-auth-{}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        let file = dir.join("auth.json");
        let paths = BTreeSet::from([file.clone()]);
        fs::write(&file, "{}").unwrap();
        let active = file_stamp(&paths);
        assert_eq!(active, file_stamp(&paths));
        fs::remove_file(file).unwrap();
        assert_ne!(active, file_stamp(&paths));
        fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn only_personal_profiles_can_defer_model_choice_to_connected_opencode_providers() {
        let providers = json!({
            "connected":["local"],
            "all":[{"id":"local","models":{"a":{},"org/b":{},"bad":null}},
                {"id":"other","models":{"not-connected":{}}}]
        });
        let agents = json!([{"mode":"primary","name":"build"}]);
        let probe = |config: Value| {
            let mut info = inspect(&config, &agents, &providers, &json!([]), &json!({})).unwrap();
            info.fingerprint = "synthetic".into();
            info
        };
        let dynamic = probe(json!({}));
        assert_eq!(
            *dynamic.dynamic_models,
            BTreeSet::from(["local/a".into(), "local/org/b".into()])
        );
        assert!(!serde_json::to_string(&dynamic).unwrap().contains("local/a"));
        assert!(super::super::authorized(false, &dynamic).is_ok());
        assert!(super::super::authorized(true, &dynamic)
            .unwrap_err()
            .contains("預設模型"));
        for invalid in [
            json!({"share":"auto"}),
            json!({"model":"unknown"}),
            json!({"model":"other/not-connected"}),
            json!({"model":"local/missing"}),
            json!({"default_agent":"unknown"}),
        ] {
            assert!(super::super::authorized(false, &probe(invalid)).is_err());
        }
        let pinned = probe(json!({"model":"local/a"}));
        assert!(pinned.dynamic_models.is_empty());
        assert!(super::super::authorized(false, &pinned).is_ok());
    }

    #[test]
    fn unrelated_provider_and_inferred_defaults_cannot_authorize_a_query() {
        let agents = json!([{"mode":"subagent","name":"worker"},{"mode":"primary","name":"build"}]);
        let providers = json!({"connected":["unrelated"],"default":{"internal":"analyst"},
            "all":[{"id":"internal","models":{"analyst":{}}}]});
        for config in [
            json!({}),
            json!({"model":"internal/analyst"}),
            json!({"model":"bad"}),
            json!({"default_agent":"worker"}),
        ] {
            let info = inspect(&config, &agents, &providers, &Value::Null, &Value::Null).unwrap();
            assert!(!info.connected);
            assert!(!info.warnings.is_empty());
        }
    }
}
