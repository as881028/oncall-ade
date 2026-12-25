// One authenticated, loopback-only OpenCode instance, using the operator's
// normal HOME. Never serialize server responses or child credentials into ADE.
use super::Environment;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::Value;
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
pub(crate) const RUNTIME_UNAVAILABLE: &str = "送出前無法讀取 OpenCode 環境";

fn environment_read(path: &str) -> bool {
    matches!(
        path,
        "global/health" | "path" | "config" | "agent" | "provider"
    )
}
const INVALID: &str = "OpenCode 回傳格式或版本不相容，請確認現有安裝";
const UNKNOWN: &str = "待確認";

pub(super) struct Runtime {
    reply_context: std::sync::Arc<super::reply_lifetime::Context>,
    reply_paths: Vec<PathBuf>,
    child: std::sync::Arc<Mutex<Option<Child>>>,
    path: PathBuf,
    endpoint: String,
    authorization: String,
    http: ureq::Agent,
    pub(super) directory: PathBuf,
}

fn binary_name(name: &str) -> bool {
    matches!(name, "opencode" | "opencode.exe")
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
        return executable(&p).then_some(p).ok_or_else(|| {
            "請提供本機可信的 opencode、opencode.exe 或 opencode-版本號執行檔絕對路徑".into()
        });
    }
    find_in(&env::var_os("PATH").unwrap_or_default(), home)
}

fn find_in(search: &std::ffi::OsStr, home: &Path) -> Result<PathBuf, String> {
    env::split_paths(search)
        .chain([
            home.join(".opencode/bin"),
            home.join(".local/bin"),
            home.join(".bun/bin"),
            PathBuf::from("/opt/homebrew/bin"),
            PathBuf::from("/usr/local/bin"),
            PathBuf::from("/usr/bin"),
        ])
        .flat_map(|dir| ["opencode", "opencode.exe"].map(|name| dir.join(name)))
        // Reuse only the executable, never the separate subscription profile.
        .chain([home.join(".local/share/oncall-ade/runtime/opencode-1.19.6")])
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

impl Runtime {
    pub(super) fn start(path: Option<&str>) -> Result<Self, String> {
        super::references::configured()?;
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
        for p in config_paths(&home, &dir) {
            check_config(&p)?;
        }
        let directory = dir.canonicalize().map_err(|_| "請確認 OpenCode 工作目錄")?;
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
        let mut reply_paths = config_paths(&home, &directory);
        reply_paths.insert(home.join(".local/share/opencode/auth.json"));
        if let Some(data) = env::var_os("XDG_DATA_HOME") {
            reply_paths.insert(PathBuf::from(data).join("opencode/auth.json"));
        }
        let service = Self {
            reply_context: Default::default(),
            reply_paths: reply_paths.into_iter().collect(),
            child: std::sync::Arc::new(Mutex::new(Some(child))),
            path,
            endpoint,
            directory,
            authorization: format!("Basic {auth}"),
            http: ureq::Agent::config_builder()
                .proxy(None)
                .max_redirects(0)
                .http_status_as_error(false)
                .timeout_global(Some(Duration::from_secs(10)))
                .build()
                .into(),
        };
        service.reply_context.watch(&service.child);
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

    // None means a transient failure during a read or an uncertain
    // prompt acknowledgement. Only GETs may be retried.
    fn call(&self, path: &str, body: Option<&Value>) -> Result<Option<Value>, String> {
        if self
            .child
            .lock()
            .map_err(|_| OFF)?
            .as_mut()
            .is_none_or(|child| !matches!(child.try_wait(), Ok(None)))
        {
            return Err(OFF.into());
        }
        let path = path.trim_start_matches('/');
        let url = format!("{}/{path}", self.endpoint);
        let loading_mcp = path == "mcp" && body.is_none();
        let auth = self.authorization.as_str();
        let response = match body {
            Some(v) => self
                .http
                .post(url)
                .header("Authorization", auth)
                .send_json(v),
            // The first MCP inventory may start every configured server.
            // Preserve the short deadline for all other reads and writes.
            None if loading_mcp => self
                .http
                .get(url)
                .header("Authorization", auth)
                .config()
                .timeout_global(Some(Duration::from_secs(180)))
                .build()
                .call(),
            None => self.http.get(url).header("Authorization", auth).call(),
        };
        let session_read = body.is_none() && path.starts_with("session/");
        let reconcilable = session_read
            || (body.is_none() && environment_read(path))
            || (body.is_some() && path.ends_with("/prompt_async"));
        let interrupted = |error: &ureq::Error| {
            use std::io::ErrorKind::*;
            let transient = |kind| {
                matches!(
                    kind,
                    TimedOut
                        | Interrupted
                        | WouldBlock
                        | UnexpectedEof
                        | ConnectionReset
                        | ConnectionAborted
                        | BrokenPipe
                )
            };
            reconcilable
                && match error {
                    ureq::Error::Timeout(_) | ureq::Error::BodyStalled => true,
                    ureq::Error::Io(err) => transient(err.kind()),
                    ureq::Error::Json(err) => {
                        err.is_eof() || err.io_error_kind().is_some_and(transient)
                    }
                    _ => false,
                }
        };
        let mut response = match response {
            Ok(response) => response,
            Err(ref err) if interrupted(err) => return Ok(None),
            Err(ureq::Error::Timeout(_)) if loading_mcp => {
                return Err("OpenCode 初始化 MCP 超過 180 秒，請檢查工具連線後重新檢查環境".into())
            }
            Err(_) => return Err(OFF.into()),
        };
        match response.status().as_u16() {
            408 | 500 | 502..=504 if reconcilable => Ok(None),
            429 if reconcilable && body.is_none() => Ok(None),
            204 => Ok(Some(Value::Null)),
            404 if loading_mcp => Ok(Some(Value::Null)),
            200..=203 => {
                let reader = response.body_mut().with_config().limit(32 * 1024 * 1024);
                let result = if session_read && path.ends_with("/message") {
                    reader
                        .read_json::<super::source_json::Messages>()
                        .map(|m| m.0)
                } else {
                    reader.read_json()
                };
                match result {
                    Ok(value) => Ok(Some(value)),
                    Err(ref err) if interrupted(err) => Ok(None),
                    Err(_) => Err(INVALID.into()),
                }
            }
            401 | 403 => Err("OpenCode 未授權此次操作，請重新檢查".into()),
            _ => Err(OFF.into()),
        }
    }

    pub(super) fn poll_session(&self, path: &str) -> Result<Option<Value>, String> {
        self.call(path, None)
    }

    pub(super) fn submit_prompt(&self, path: &str, body: &Value) -> Result<bool, String> {
        self.call(path, Some(body)).map(|v| v.is_some())
    }

    pub(super) fn get(&self, path: &str) -> Result<Value, String> {
        if let Some(value) = self.call(path, None)? {
            return Ok(value);
        }
        if !environment_read(path.trim_start_matches('/')) {
            return Err(OFF.into());
        }
        // No dispatch yet. Retry this one read, without relying on cached
        // configuration, retrying explicit denials or reissuing the prompt.
        thread::sleep(Duration::from_millis(350));
        self.call(path, None)?
            .ok_or_else(|| RUNTIME_UNAVAILABLE.into())
    }

    pub(super) fn post(&self, path: &str, body: &Value) -> Result<Value, String> {
        self.call(path, Some(body))
            .and_then(|v| v.ok_or_else(|| OFF.into()))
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
        self.reply_context.close();
        if let Some(mut child) = self.child.lock().unwrap_or_else(|e| e.into_inner()).take() {
            if matches!(child.try_wait(), Ok(None)) {
                // This child is the leader of its own group. Reap only our
                // server and its descendants, never another OpenCode instance.
                let group = -(child.id() as i32);
                unsafe {
                    libc::kill(group, libc::SIGTERM);
                }
                // Keep the leader unreaped throughout the grace period: its
                // exit does not prove that MCP descendants have exited, and
                // reserving its PID prevents signalling a reused group ID.
                // Always finish escalation for this owned group before reaping.
                thread::sleep(Duration::from_millis(500));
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
    (!s.is_empty() && s.len() <= 160 && !s.chars().any(char::is_control)).then_some(s)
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

fn inspect(config: &Value, agents: &Value, providers: &Value) -> Result<Environment, String> {
    let agents = agents.as_array().ok_or(INVALID)?;
    let mut info = Environment::default();
    // Never grant a tool. Only honor an explicit operator opt-in on Ticket sessions.
    info.questions = config["permission"]["question"] == "allow";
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
    // implicit selection. Otherwise let OpenCode choose a connected model.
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
    Ok(info)
}

fn inspect_skills(info: &mut Environment, skills: &Value) {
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
}

fn inspect_mcp(info: &mut Environment, mcp: &Value) {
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
}

impl Runtime {
    // The Hub owns this snapshot until the next explicit environment check.
    // A cold start must finish before the first session can be created.
    pub(super) fn inspect_installation(&self) -> Result<Environment, String> {
        let mut info = self.probe()?;
        inspect_skills(&mut info, &self.get("skill").unwrap_or(Value::Null));
        inspect_mcp(&mut info, &self.get("mcp")?);
        Ok(info)
    }

    // Retain the live model, agent and sharing checks on every turn.
    pub(super) fn reply_lease(&self) -> Option<super::reply_lifetime::Lease> {
        self.reply_context.next_request();
        self.reply_context.lease(self.reply_paths.clone())
    }
    pub(super) fn probe(&self) -> Result<Environment, String> {
        let result = self.probe_observed();
        if result.is_err() {
            self.reply_context.advance();
        }
        result
    }
    fn probe_observed(&self) -> Result<Environment, String> {
        let version = self.health()?;
        let location = self.get("path")?;
        let config = self.get("config")?;
        let agents = self.get("agent")?;
        let providers = self.get("provider")?;
        self.reply_context
            .observe(&serde_json::json!([location, config, agents, providers]));
        let mut info = inspect(&config, &agents, &providers)?;
        info.reference_tools = super::references::configured()?.clone();
        info.version = version;
        info.path = self.path.to_string_lossy().into_owned();

        info.directory = location["directory"].as_str().ok_or(INVALID)?.into();
        Ok(info)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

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
    fn detects_migrations_without_editing_jsonc() {
        let dir = env::temp_dir().join(format!("ade-profile-{}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        let file = dir.join("opencode.jsonc");
        let bad = r#"{/* "$schema":"invalid" */ "provider":{"$schema":"nested"} }"#;
        fs::write(&file, bad).unwrap();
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
        fs::remove_file(file).unwrap();
        fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn prefers_effective_primary_and_discloses_only_public_names() {
        let mut info = inspect(
            &json!({"model":"personal/another","default_agent":"ops"}),
            &json!([{"name":"build","mode":"primary"},{"name":"ops","mode":"primary",
                "model":{"providerID":"internal","modelID":"analyst"}}]),
            &json!({"all":[{"id":"internal","key":"private-value","models":{"analyst":{}}}],
                "connected":["internal"]}),
        )
        .unwrap();
        inspect_skills(
            &mut info,
            &json!([{"name":"read-case","content":"private-value"},{"name":"secret"}]),
        );
        inspect_mcp(
            &mut info,
            &json!({"docs":{"status":"connected"},"jira":{"status":"needs_auth","error":"private-value"}}),
        );
        assert!(info.connected);
        assert_eq!(info.agent, "ops");
        assert_eq!(info.model, "internal/analyst");
        assert_eq!(info.skills, ["read-case", "secret"]);
        assert!(label("bad\nlabel").is_none());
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
            let env = inspect(&config, &agents, &providers).unwrap();
            assert!(!env.connected);
            assert!(env.warnings.iter().any(|s| s.contains("自動分享")));
        }
    }

    #[test]
    fn workspaces_can_defer_model_choice_to_connected_opencode_providers() {
        let providers = json!({
            "connected":["local"],
            "all":[{"id":"local","models":{"a":{},"org/b":{},"bad":null}},
                {"id":"other","models":{"not-connected":{}}}]
        });
        let agents = json!([{"mode":"primary","name":"build"}]);
        let probe = |config: Value| inspect(&config, &agents, &providers).unwrap();
        for config in [
            json!({}),
            json!({"permission":{"*":"allow"}}),
            json!({"permission":{"question":"ask"}}),
            json!({"permission":{"question":"deny"}}),
        ] {
            assert!(!probe(config).questions);
        }
        assert!(probe(json!({"permission":{"question":"allow"}})).questions);
        let dynamic = probe(json!({}));
        assert_eq!(
            *dynamic.dynamic_models,
            BTreeSet::from(["local/a".into(), "local/org/b".into()])
        );
        assert!(!serde_json::to_string(&dynamic).unwrap().contains("local/a"));
        assert!(dynamic.ready().is_ok());
        for invalid in [
            json!({"share":"auto"}),
            json!({"model":"unknown"}),
            json!({"model":"other/not-connected"}),
            json!({"model":"local/missing"}),
            json!({"default_agent":"unknown"}),
        ] {
            assert!(probe(invalid).ready().is_err());
        }
        let pinned = probe(json!({"model":"local/a"}));
        assert!(pinned.dynamic_models.is_empty());
        assert!(pinned.ready().is_ok());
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
            let info = inspect(&config, &agents, &providers).unwrap();
            assert!(!info.connected);
            assert!(!info.warnings.is_empty());
        }
    }
}

#[cfg(test)]
mod startup_tests;
