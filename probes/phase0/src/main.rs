use rusqlite::Connection;
use std::{env, fs, path::PathBuf};
use tauri::Manager;

#[tauri::command]
fn probe(app: tauri::AppHandle) -> Result<i64, String> {
    let dir = match env::var_os("ADE_PROBE_DIR") {
        Some(path) => PathBuf::from(path),
        None => app.path().app_data_dir().map_err(|e| e.to_string())?,
    };
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let db = Connection::open(dir.join("probe.sqlite")).map_err(|e| e.to_string())?;
    db.execute_batch("CREATE TABLE IF NOT EXISTS launches(id INTEGER PRIMARY KEY);")
        .map_err(|e| e.to_string())?;
    db.execute("INSERT INTO launches DEFAULT VALUES", [])
        .map_err(|e| e.to_string())?;
    db.query_row("SELECT COUNT(*) FROM launches", [], |row| row.get(0))
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn confirm(app: tauri::AppHandle, count: i64) {
    println!("React confirmed SQLite launches={count}");
    if env::var_os("ADE_PROBE_DIR").is_some() {
        app.exit(0);
    }
}

fn main() {
    println!("SQLite {}", rusqlite::version());
    let hidden = env::var_os("ADE_PROBE_DIR").is_some();
    let mut context = tauri::generate_context!();
    if hidden {
        for window in &mut context.config_mut().app.windows {
            window.visible = false;
            window.focus = false;
            window.focusable = false;
            window.skip_taskbar = true;
            window.background_throttling =
                Some(tauri::utils::config::BackgroundThrottlingPolicy::Disabled);
        }
    }
    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder.activate_ignoring_other_apps(!hidden);
    let mut app = builder
        .invoke_handler(tauri::generate_handler![probe, confirm])
        .build(context)
        .expect("Phase 0 desktop probe failed");
    #[cfg(target_os = "macos")]
    if hidden {
        app.set_activation_policy(tauri::ActivationPolicy::Prohibited);
    }
    app.run(|_, _| {});
}
