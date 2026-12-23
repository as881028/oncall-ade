//! Read-only, per-user Unix socket. Bound only by an explicitly opted-in GUI.
//! Only the main WebView projects cards. No reads through a second SQLite connection.
use crate::{diagnostics, final_receipt, model, native, now, App, Board};
use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    fs::{self, DirBuilder},
    io::{Read, Write},
    net::Shutdown,
    os::unix::{
        fs::{DirBuilderExt, FileTypeExt, MetadataExt},
        net::{UnixListener, UnixStream},
    },
    path::PathBuf,
    sync::{mpsc, Arc},
    time::Duration,
};
use tauri::Manager;

const NO_DESKTOP: &str = "無法連到本機 ADE。請在相同帳號以 oncall-ade --inspect 啟動桌面。";
const UNAVAILABLE: &str = "無法核對此案的可見性、來源或目前狀態";
const NOT_READY: &str = "無法取得目前的桌面卡片，請等主視窗就緒再試";
const TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Serialize, Deserialize)]
pub(super) enum Query {
    Diagnostics,
    Follow(diagnostics::Cursor),
    Card(String),
    Preview(String, String),
}
type Reply = Result<Value, String>;
fn socket(create: bool) -> Result<PathBuf, String> {
    let root = std::env::var_os("ADE_TEST_HOME")
        .or_else(|| std::env::var_os("HOME"))
        .ok_or(NO_DESKTOP)?;
    let dir = PathBuf::from(root).join(".oncall-ade-inspect");
    if !dir.is_absolute() {
        return Err(NO_DESKTOP.into());
    }
    if create {
        if let Err(e) = DirBuilder::new().mode(0o700).create(&dir) {
            if e.kind() != std::io::ErrorKind::AlreadyExists {
                return Err("無法建立本機診斷目錄".into());
            }
        }
    }
    let info = fs::symlink_metadata(&dir).map_err(|_| NO_DESKTOP)?;
    if !info.is_dir() || info.uid() != unsafe { libc::geteuid() } || info.mode() & 0o077 != 0 {
        return Err("本機診斷目錄必須由本人持有，權限為 0700".into());
    }
    Ok(dir.join("v1.sock"))
}
fn exchange(stream: &mut UnixStream, data: &[u8]) -> std::io::Result<()> {
    stream.set_write_timeout(Some(TIMEOUT))?;
    stream.write_all(data)?;
    stream.shutdown(Shutdown::Write)
}
fn read(stream: &UnixStream, limit: usize) -> Result<Vec<u8>, String> {
    let mut bytes = Vec::new();
    stream
        .set_read_timeout(Some(TIMEOUT))
        .map_err(|_| NO_DESKTOP)?;
    stream
        .take((limit + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|_| NO_DESKTOP)?;
    if bytes.len() > limit {
        return Err("本機檢查資料過大".into());
    }
    Ok(bytes)
}
pub(super) fn request(q: Query) -> Reply {
    let mut s = UnixStream::connect(socket(false)?).map_err(|_| NO_DESKTOP)?;
    exchange(&mut s, &serde_json::to_vec(&q).map_err(|_| NO_DESKTOP)?).map_err(|_| NO_DESKTOP)?;
    serde_json::from_slice(&read(&s, 2 * super::LIMIT)?).map_err(|_| NO_DESKTOP)?
}

pub(crate) struct Listener(PathBuf);
impl Drop for Listener {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}
pub(crate) fn start(app: &tauri::App, state: Arc<App>) -> Result<Listener, String> {
    let path = socket(true)?;
    if let Ok(info) = fs::symlink_metadata(&path) {
        if !info.file_type().is_socket()
            || !matches!(UnixStream::connect(&path), Err(e) if e.kind() == std::io::ErrorKind::ConnectionRefused)
        {
            return Err("本機檢查端點已使用或無法確認".into());
        }
        fs::remove_file(&path).map_err(|_| NO_DESKTOP)?;
    }
    let socket = UnixListener::bind(&path).map_err(|_| "無法開啟本機檢查端點")?;
    let guard = Listener(path);
    let window = app.get_webview_window("main").ok_or(NOT_READY)?;
    diagnostics::safe_diagnostics(Some(true));
    std::thread::Builder::new()
        .name("ade-inspect".into())
        .spawn(move || {
            for conn in socket.incoming() {
                let Ok(mut stream) = conn else { break };
                let reply = read(&stream, 6 * super::LIMIT + 256)
                    .and_then(|buf| {
                        serde_json::from_slice::<Query>(&buf).map_err(|_| "檢查請求無效".into())
                    })
                    .and_then(|q| inspect(&state, &window, q));
                if let Ok(bytes) = serde_json::to_vec(&reply) {
                    let _ = exchange(&mut stream, &bytes);
                }
            }
        })
        .map_err(|_| "本機檢查無法啟動")?;
    Ok(guard)
}

fn visible(b: &Board, id: &str, t: u64) -> bool {
    b.model.enabled
        && b.config.onboarded
        && !b.unconfirmed.cases.contains_key(id)
        && b.cases.get(id).is_some_and(|c| {
            c.id == id
                && !c.unlisted
                && model::control::visible(c)
                && if c.alert {
                    !b.unknown
                        && b.monitor_error.is_empty()
                        && b.kuma.as_ref().is_some_and(|k| k.fresh(b.sample, t))
                } else {
                    native::source(b, id, t).is_some()
                }
        })
}
// Send just the inputs needed by shiftCard and caseStatus. Only an
// explicitly linked owner can supply shared investigation state.
fn projection(b: &Board, id: &str, t: u64) -> Result<Board, String> {
    let c = b.cases.get(id).ok_or(UNAVAILABLE)?;
    let mut view = Board::default();
    view.cases.insert(id.to_owned(), c.clone());
    if b.unified {
        if let Some(root) = c
            .signal
            .as_ref()
            .and_then(|s| b.cases.get(&s.owner))
            .filter(|r| model::control::visible(r) && !r.unlisted)
        {
            if root.id != id {
                view.cases.insert(root.id.clone(), root.clone());
            }
        }
    }
    view.unified = b.unified;
    view.assignments.clone_from(&b.assignments);
    view.unknown = b.unknown;
    view.sample = b.sample;
    view.kuma.clone_from(&b.kuma);
    view.jira_error.clone_from(&b.jira_error);
    view.monitor_error.clone_from(&b.monitor_error);
    view.model.enabled = b.model.enabled;
    view.model.company = b.model.company;
    view.model.initial_paused = b.model.initial_paused;
    view.model.cloud_chat = b.model.cloud_chat;
    view.model.executing.clone_from(&b.model.executing);
    view.model.questions = model::human::views(b, Some(id), t);
    if model::ticket::queued(b, c, t) {
        view.model.initial_queue.push(id.into());
    }
    Ok(view)
}
fn inspect(app: &App, window: &tauri::WebviewWindow, q: Query) -> Reply {
    let (id, input) = match q {
        Query::Diagnostics => return Ok(json!(diagnostics::safe_diagnostics(None))),
        Query::Follow(seen) if seen.len() <= 20 => {
            return Ok(json!(diagnostics::changed_runs(&seen)))
        }
        Query::Card(id) => (id, None),
        Query::Preview(id, raw) if raw.len() <= super::LIMIT => (id, Some(raw)),
        _ => return Err("請求超出上限".into()),
    };
    let lease = diagnostics::enabled_generation().ok_or("安全診斷已關閉")?;
    let t = now();
    let (baseline, preview, reset, epoch) = {
        let b = app.board.lock().map_err(|_| UNAVAILABLE)?;
        if id.len() > 128 || !visible(&b, &id, t) {
            return Err(UNAVAILABLE.into());
        }
        // A read needs only the selected case and its visible incident owner.
        // Only a simulated dispatch needs an isolated copy of the full queue.
        (
            projection(&b, &id, t)?,
            input.map(|raw| (raw, b.clone())),
            b.model.reset_at,
            b.comment_epoch,
        )
    };
    let (simulated, mut report) = if let Some((raw, original)) = preview {
        let mut view = original.clone();
        let result = native::probe::replay(&mut view, &id, t, &raw, None, true)?;
        crate::reconcile_board(&original, &mut view, t, false);
        (Some(projection(&view, &id, t)?), result)
    } else {
        (
            None,
            json!({"scope":"live","version":env!("CARGO_PKG_VERSION")}),
        )
    };

    if !final_receipt::main_window(window) {
        return Err(NOT_READY.into());
    }
    // Encode data separately from the constant program, including arbitrary
    // case titles, model text, quotes and control characters.
    let view = simulated.as_ref().unwrap_or(&baseline);
    let data = serde_json::to_vec(&(view, &id, t)).map_err(|_| NOT_READY)?;
    let encoded = base64::engine::general_purpose::STANDARD.encode(data);
    let (tx, rx) = mpsc::channel();
    window
        .eval_with_callback(format!("window.__adeCard('{encoded}')"), move |s| {
            let _ = tx.send(s);
        })
        .map_err(|_| NOT_READY)?;
    let output = rx
        .recv_timeout(Duration::from_secs(3))
        .map_err(|_| NOT_READY)?;
    let card: Value = serde_json::from_str(&output).map_err(|_| NOT_READY)?;
    if card["id"] != id || !card["system"].is_string() {
        return Err(NOT_READY.into());
    }
    // No lock while waiting for JS. Recheck against the live host before release.
    let b = app.board.lock().map_err(|_| UNAVAILABLE)?;
    if diagnostics::enabled_generation() != Some(lease)
        || !visible(&b, &id, now())
        || baseline
            .cases
            .iter()
            .any(|(key, case)| b.cases.get(key) != Some(case))
        || b.model.reset_at != reset
        || b.comment_epoch != epoch
    {
        return Err(UNAVAILABLE.into());
    }
    report["card"] = card;
    report["at"] = json!(t);
    Ok(report)
}
