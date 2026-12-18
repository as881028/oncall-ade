mod adapters;
mod commands;
mod domain;
mod feedback;
mod skills;
mod storage;
use domain::Board;
use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::Manager;
struct App {
    board: Mutex<Board>,
    path: PathBuf,
}
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}
impl App {
    fn change(&self, f: impl FnOnce(&mut Board) -> Result<(), String>) -> Result<Board, String> {
        let mut current = self.board.lock().map_err(|_| "狀態鎖定")?;
        let mut next = current.clone();
        f(&mut next)?;
        storage::save(&self.path, &mut next)?;
        *current = next.clone();
        Ok(next)
    }
}
#[tauri::command]
fn action(
    state: tauri::State<Arc<App>>,
    op: String,
    id: String,
    value: String,
) -> Result<Board, String> {
    if op == "read" {
        return state
            .board
            .lock()
            .map(|b| b.clone())
            .map_err(|_| "狀態鎖定".into());
    }
    state.change(|b| b.apply(&op, &id, &value, now()))
}
#[tauri::command]
fn smoke_done(app: tauri::AppHandle) {
    if std::env::var_os("ADE_TEST_HOME").is_some() {
        println!("ADE smoke passed");
        app.exit(0)
    }
}
#[tauri::command]
fn test_feedback() -> bool {
    testing() && std::env::var_os("ADE_TEST_FEEDBACK").is_some()
}
#[tauri::command]
fn testing() -> bool {
    std::env::var_os("ADE_TEST_HOME").is_some()
}
fn schedule(state: Arc<App>) {
    std::thread::spawn(move || loop {
        let t = now();
        let due = state.board.lock().is_ok_and(|b| {
            b.config.onboarded
                && (t >= b.next_jira
                    || t >= b.next_monitor
                    || b.cases.values().any(|c| {
                        Board::ready_to_compare(c)
                            || c.sessions
                                .values()
                                .any(|s| s.state == "running" && s.due <= t)
                    }))
        });
        if due {
            if let Err(e) = state.change(|b| {
                b.compare_saved(t);
                b.tick(t);
                Ok(())
            }) {
                eprintln!("scheduler: {e}")
            }
        }
        std::thread::sleep(Duration::from_millis(500));
    });
}
fn upload(state: Arc<App>) {
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(5));
        let batch = {
            let Ok(b) = state.board.lock() else { break };
            if !b.config.feedback {
                continue;
            }
            b.pending.iter().take(50).cloned().collect::<Vec<_>>()
        };
        let res = feedback::exchange(&batch);
        let _ = state.change(|b| {
            if !b.config.feedback {
                return Ok(());
            }
            match res {
                Ok(body) => {
                    b.feedback_error.clear();
                    b.pending
                        .retain(|r| !batch.iter().any(|sent| sent["key"] == r["key"]));
                    b.history = body["events"].as_array().cloned().unwrap_or_default();
                    b.history
                        .retain(|r| !b.cleared.iter().any(|id| r["id"] == *id));
                    b.report = body;
                    b.report["events"] = serde_json::Value::Null;
                }
                Err(e) => b.feedback_error = e,
            }
            Ok(())
        });
    });
}
fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let dir = if let Some(dir) = std::env::var_os("ADE_TEST_HOME") {
                PathBuf::from(dir)
            } else {
                app.path().app_data_dir()?
            };
            std::fs::create_dir_all(&dir)?;
            let path = dir.join("demo.sqlite");
            let mut board = storage::load(&path)?;
            board.tick(now());
            storage::save(&path, &mut board)?;
            let state = Arc::new(App {
                board: Mutex::new(board),
                path,
            });
            schedule(state.clone());
            upload(state.clone());
            app.manage(state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            action,
            testing,
            test_feedback,
            smoke_done
        ])
        .run(tauri::generate_context!())
        .expect("ADE startup failed")
}

#[cfg(test)]
mod tests;
