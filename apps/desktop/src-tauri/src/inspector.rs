//! Inspection commands exit before Tauri, profile loading and workspace startup.
pub(crate) mod live;
use crate::{native, now};
use live::Query;
use serde_json::Value;
use std::io::Read;

const HELP: &str = r#"Oncall ADE 本機查案
  oncall-ade --inspect                 啟動桌面並開啟本次安全診斷和本機查詢
  oncall-ade diag [--follow]           讀取安全診斷，加 --follow 只印有變化的調查
  oncall-ade card OPS-401              讀取目前三行卡和查證狀態
  oncall-ade probe OPS-401 sop         從 stdin 離線核對一份工具輸出，可改用 history 或 current
  oncall-ade probe OPS-401             從 stdin 離線核對多筆工具及選填回答
  oncall-ade preview OPS-401           從 stdin 在現有案件副本預覽，須含 answer

多筆格式　{"tools":[{"tool":"desk_ticket","input":{"id":"OPS-401"},"output":"服務延遲"}],"answer":{"conclusion":"待核對","evidence":["服務延遲"]}}
角色取自 ADE_OPENCODE_REFERENCE_TOOLS。probe 只假設本案已指派，無法證明實際權限。
結束碼 0 有判定、1 驗證停止、2 無法判定。正文請走標準輸入。"#;

const LIMIT: usize = 1024 * 1024;
fn input() -> Result<String, String> {
    let mut raw = String::new();
    std::io::stdin()
        .take(LIMIT as u64 + 1)
        .read_to_string(&mut raw)
        .map_err(|_| "需要 UTF-8 輸入")?;
    if raw.len() > LIMIT || raw.is_empty() {
        return Err("標準輸入需為 1 到 1048576 bytes".into());
    }
    Ok(raw)
}
fn command(args: &[String]) -> Result<Value, String> {
    match args {
        [op, id] | [op, id, _] if op == "probe" => {
            let t = now();
            let mut b = native::probe::isolated(id, t)?;
            native::probe::replay(
                &mut b,
                id,
                t,
                &input()?,
                args.get(2).map(String::as_str),
                false,
            )
        }
        [op, id] if op == "card" => live::request(Query::Card(id.clone())),
        [op, id] if op == "preview" => live::request(Query::Preview(id.clone(), input()?)),
        [op] if op == "diag" => live::request(Query::Diagnostics),
        _ => Err("指令格式錯誤，請參閱 oncall-ade --help".into()),
    }
}
pub(crate) fn opted_in() -> bool {
    std::env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("--inspect"))
}
pub(crate) fn cli() {
    if opted_in() && std::env::args_os().nth(2).is_some() {
        eprintln!("請單獨使用 --inspect 啟動桌面，另開終端機執行查詢。");
        std::process::exit(2);
    }
    if !std::env::args_os().nth(1).is_some_and(|a| {
        matches!(
            a.to_str(),
            Some("probe" | "card" | "diag" | "preview" | "--help" | "--version")
        )
    }) {
        return;
    }
    let Some(args) = std::env::args_os()
        .skip(1)
        .map(|a| a.into_string().ok())
        .collect::<Option<Vec<_>>>()
    else {
        eprintln!("參數需要 UTF-8");
        std::process::exit(2)
    };
    if args == ["--version"] {
        println!("oncall-ade {}", env!("CARGO_PKG_VERSION"));
        std::process::exit(0)
    }
    if args == ["--help"] {
        println!("{HELP}");
        std::process::exit(0)
    }
    if args == ["diag", "--follow"] {
        if let Err(e) = follow() {
            eprintln!("{e}");
            std::process::exit(2)
        }
        std::process::exit(0)
    }
    match command(&args) {
        Ok(report) => {
            println!("{report}");
            std::process::exit(if report["validation"] == "stopped" {
                1
            } else {
                0
            })
        }
        Err(e) => {
            eprintln!("{e}");
            std::process::exit(2)
        }
    }
}

// Only an active terminal follows the bounded in-memory ring. Do not
// repeatedly print unchanged runs, or mistake ring eviction for a new run.
fn follow() -> Result<(), String> {
    use std::io::Write;
    let mut seen = crate::diagnostics::Cursor::new();
    let mut first = true;
    loop {
        let response = live::request(Query::Follow(seen))?;
        let (next, delta): (crate::diagnostics::Cursor, Value) =
            serde_json::from_value(response).map_err(|_| "診斷格式不符")?;
        let enabled = delta["enabled"] == true;
        if first || !enabled || delta["runs"].as_array().is_some_and(|r| !r.is_empty()) {
            if writeln!(std::io::stdout(), "{delta}").is_err() || !enabled {
                return Ok(());
            }
        }
        seen = next;
        first = false;
        std::thread::sleep(std::time::Duration::from_secs(1));
    }
}
