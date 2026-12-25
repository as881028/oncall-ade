mod adapters;
mod agent;
mod attention;
mod commands;
mod diagnostics;
mod domain;
mod feedback;
mod final_receipt;
mod inspector;
mod jira;
mod kuma;
mod model;
mod native;
mod notify;
mod observation;
mod preview;
mod privacy;
mod profile;
mod requests;
mod review;
mod skills;
mod sources;
mod storage;
mod unified;
mod updates;
mod watch;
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
// Apply the same order at startup and after every committed workspace transition.
fn reconcile_board(before: &Board, after: &mut Board, t: u64, restart: bool) -> notify::Brief {
    native::reconcile(after, t, restart);
    model::dispatch::expire_scope(after, t);
    model::ticket::reconcile(after, t);
    model::progress::refresh(after, t);
    model::recovery::capture(before, after, t);
    review::reconcile(after, t);
    sources::comments::reconcile(before, after, t, restart);
    observation::reconcile(before, after, t, restart);
    model::recovery::group(after, t);
    let mut brief = model::changes::record(before, after, t);
    model::final_text::reconcile(after);
    // One feed can fail even when another advances the sample timestamp.
    if !restart
        && after.model.enabled
        && ((!before.unknown && after.unknown)
            || (before.monitor_error.is_empty() && !after.monitor_error.is_empty())
            || (before.jira_error.is_empty() && !after.jira_error.is_empty()))
    {
        brief.add("來源異常");
    }
    brief
}
impl App {
    fn change(&self, f: impl FnOnce(&mut Board) -> Result<(), String>) -> Result<(), String> {
        self.commit(f, |_| ())
    }

    // Only operator actions need a snapshot of the exact committed revision.
    fn commit<T>(
        &self,
        f: impl FnOnce(&mut Board) -> Result<(), String>,
        read: impl FnOnce(&Board) -> T,
    ) -> Result<T, String> {
        let mut current = self.board.lock().map_err(|_| "狀態鎖定")?;
        let mut next = current.clone();
        f(&mut next)?;
        let brief = reconcile_board(&current, &mut next, now(), false);
        storage::save(&self.path, &mut next, Some(&current))?;
        let messages = notify::take(&mut next, brief);
        let enabled = next.config.native;
        let opt_in = enabled && !current.config.native;
        *current = next;
        let result = read(&current);
        drop(current);
        if opt_in && !testing() {
            notify::authorize(true)
        }
        if enabled {
            notify::send(messages)
        }
        Ok(result)
    }

    // Match the command to work it created under the same lock. A poll or an
    // automatic job may advance the workspace before the caller sees the reply.
    fn operator_action(
        &self,
        op: &str,
        id: &str,
        apply: impl FnOnce(&mut Board) -> Result<(), String>,
    ) -> Result<Board, String> {
        let mut requested = None;
        let mut interrupted = None;
        let mut result = self.commit(
            |b| {
                let before = (b.model.generation, b.agent.serial);
                let active = model::progress::active_question(b);
                apply(b)?;
                requested = model::progress::requested(b, op, id, before);
                interrupted = active.filter(|_| model::progress::interrupts(b, op, id, before.1));
                Ok(())
            },
            Board::clone,
        )?;
        // Both receipts are private to the successful caller. Recheck the
        // question after reconciliation, which can revoke it or promote a queue entry.
        result.model.requested = requested;
        Ok(model::progress::with_question_links(result, interrupted))
    }
}
#[tauri::command]
fn history_page(
    state: tauri::State<Arc<App>>,
    before: Option<i64>,
    id: Option<String>,
) -> Result<Vec<serde_json::Value>, String> {
    storage::history(&state.path, before, id.as_deref())
}
#[tauri::command]
fn action(
    state: tauri::State<Arc<App>>,
    op: String,
    id: String,
    value: String,
    opened: Option<u64>,
) -> Result<Board, String> {
    if op == "read" {
        return state
            .board
            .lock()
            .map(|mut b| {
                model::final_text::reconcile_live(&mut b);
                model::progress::with_question_links(b.clone(), None)
            })
            .map_err(|_| "狀態鎖定".into());
    }
    state.operator_action(&op, &id, |b| {
        if b.model.company && matches!(op.as_str(), "reply" | "proof" | "correction" | "personal") {
            return Err("公司模式請經人工覆核，於 Jira 回覆 User 後登記跟進".into());
        }
        if op == "standard"
            && b.model.enabled
            && b.model.cloud_chat
            && (b.kuma.is_some() || !b.cases.get(&id).is_some_and(|c| c.alert))
            && b.model.analysis_engine == "opencode"
        {
            if b.cases.get(&id).is_some_and(|c| c.alert) {
                return model::request_alert(b, &id, &value, now());
            }
            return model::ticket::investigate(b, &id, &value, now());
        }
        if op == "investigate" {
            return model::ticket::investigate(b, &id, &value, now());
        }
        if op == "ask_case" {
            if opened.is_some_and(|at| b.cases.get(&id).map(|c| c.opened) != Some(at)) {
                return Err("案件已更新，請重新選擇追問對象".into());
            }
            return model::dispatch::submit_case(b, &id, &value, now());
        }
        if op == "ask_shift" {
            return model::control::ask_shift(b, &id, &value, now());
        }
        if b.model.enabled {
            if matches!(op.as_str(), "agent" | "ask_analysis" | "local_command") {
                model::workspace::check_draft(b, &id)?;
            }
            match op.as_str() {
                "notify_completed" => {
                    b.config.notify_completed = value.parse().map_err(|_| "通知設定無效")?;
                    return Ok(());
                }
                "observe" | "take_back" => {
                    return observation::select(b, &id, &value, op == "observe", now())
                }
                "snooze" | "resume_prompt" => {
                    return attention::defer(b, &id, &value, op == "snooze", now())
                }
                "remind_prompt" => return attention::remind_prompt(b, &id, &value, now()),
                "daily" => {
                    return model::follow::daily(b, value.parse().map_err(|_| "無效日期")?, now())
                }
                "list_page" => return model::workspace::navigate(b, &id, &value, now()),
                "ack_case" => return model::changes::acknowledge_case(b, &id, &value),
                "ack_group" => return model::changes::acknowledge_group(b, &id, &value),
                "ack_changes" => return model::changes::acknowledge(b, &id),
                "set_follow" => return model::follow::update(b, &id, &value, now()),
                "track_reply" => return review::track_reply(b, &id, &value, now()),
                "confirm_review" => return review::confirm(b, &id, &value, now()),
                "answer_question" => return model::human::decide(b, &id, &value, now()),
                "chat_model" => return model::dispatch::select_model(b, &value),
                "local_command" => return model::control::local_command(b, &value, now()),
                "cancel_standard" => return model::control::cancel_standard(b, &id, &value, now()),
                "ask_retry" => return model::dispatch::submit_retry(b, &id, &value, now()),
                "agent" => return model::dispatch::submit(b, &value, now()),
                "ask_analysis" => return model::dispatch::submit_analysis(b, &value, now()),
                "agent_reset" => {
                    if !b.model.question.is_empty() || model::human::waiting(b) {
                        return Err("請等待提問完成再清除接續".into());
                    }
                    b.model.reset_at = b.agent.serial;
                }
                _ => {}
            }
        }
        if fixtures()
            || (preview::enabled()
                && matches!(
                    op.as_str(),
                    "agent"
                        | "auto"
                        | "standard"
                        | "personal"
                        | "related"
                        | "reply"
                        | "correction"
                        | "cancel"
                        | "watch_check"
                ))
        {
            return b.apply(&op, &id, &value, now());
        }
        match op.as_str() {
            "auto" => {
                b.config.auto = !b.config.auto;
                b.model.initial_paused = false;
            }
            "team" | "native" | "advanced_ui" | "agent_reset" => {
                return b.apply(&op, &id, &value, now())
            }
            "agent" if b.cases.is_empty() => {
                privacy::check_text(&value)?;
                if value.trim().is_empty() {
                    return Err("請輸入問題".into());
                }
                b.agent.say(
                    now(),
                    value.trim(),
                    "值班狀態",
                    if sources::source_lab() {
                        "目前僅接收來源通知，請查看上方的最新結果。"
                    } else {
                        "目前無法查詢 Jira 或監控資料。可在「通知與來源」查看連線狀態。"
                    }
                    .into(),
                    vec![],
                );
            }
            "agent" => return b.apply(&op, &id, &value, now()),
            _ => return Err("此工作區不支援這項操作".into()),
        }
        Ok(())
    })
}
#[tauri::command]
fn send_preview(state: tauri::State<Arc<App>>, event: String) -> Result<(), String> {
    if !preview::enabled() || profile::current().company.is_some() {
        return Err("此工作區無法發送預覽事件".into());
    }
    if state.board.lock().map_err(|_| "狀態鎖定")?.kuma.is_some() {
        return Err("巡檢工作區只接受 Uptime Kuma 的監控資料".into());
    }
    state.change(|b| match event.as_str() {
        "recheck" if b.model.enabled => model::recheck(b, now()),
        "assignment" => b.apply("demo_assign", "", "", now()),
        "outage" => b.apply("demo_outage", "", "", now()),
        "queue" => b.start_watch("30", "10", now()),
        _ => Err("未知事件".into()),
    })?;
    Ok(())
}
fn visible_test() -> bool {
    testing() && std::env::var("ADE_TEST_VISIBLE").as_deref() == Ok("1")
}
#[tauri::command]
fn quit_desktop(app: tauri::AppHandle) {
    if !testing() {
        app.exit(0);
    }
}
#[tauri::command]
fn smoke_done(app: tauri::AppHandle, failure: Option<String>) {
    if std::env::var_os("ADE_TEST_HOME").is_some() {
        if let Some(reason) = failure {
            eprintln!("ADE smoke failed: {}", reason.lines().next().unwrap_or(""));
            app.exit(1);
            return;
        }
        let hidden = app
            .webview_windows()
            .values()
            .all(|w| matches!(w.is_visible(), Ok(false)) && matches!(w.is_focused(), Ok(false)));
        let visible = visible_test();
        let shown = app
            .get_webview_window("main")
            .is_some_and(|w| matches!(w.is_visible(), Ok(true)));
        if (visible && !shown) || (!visible && !hidden) {
            app.exit(1);
            return;
        }
        println!(
            "ADE smoke passed ({})",
            if visible { "visible" } else { "hidden" }
        );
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
#[tauri::command]
fn fixtures() -> bool {
    testing()
        && !preview::enabled()
        && !sources::source_lab()
        && std::env::var_os("ADE_EMPTY_WORKSPACE").is_none()
}
fn schedule(state: Arc<App>) {
    std::thread::spawn(move || loop {
        let t = now();
        let due = state.board.lock().is_ok_and(|b| {
            b.config.onboarded
                && (t >= b.next_jira
                    || model::follow::due(&b, t)
                    || (b.watch.next != 0 && t >= b.watch.next)
                    || t >= b.next_monitor
                    || b.cases.values().any(|c| {
                        !b.model.enabled
                            && (Board::ready_to_compare(c)
                                || c.sessions
                                    .values()
                                    .any(|s| s.state == "running" && s.due <= t))
                    }))
        });
        if due {
            if let Err(e) = state.change(|b| {
                if !b.model.enabled {
                    b.compare_saved(t);
                }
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
        let (batch, cursor) = {
            let Ok(b) = state.board.lock() else { break };
            if !b.config.feedback {
                continue;
            }
            (
                b.pending
                    .iter()
                    .take(50)
                    .map(|row| b.feedback_event(row))
                    .collect::<Vec<_>>(),
                b.cursor,
            )
        };
        let res = feedback::exchange(&batch, cursor);
        let _ = state.change(|b| {
            if !b.config.feedback {
                return Ok(());
            }
            match res {
                Ok(body) => {
                    b.feedback_error.clear();
                    b.pending
                        .retain(|r| !batch.iter().any(|sent| sent["key"] == r["key"]));
                    for row in &batch {
                        if row["kind"] == "closed" {
                            if let Some(id) = row["id"].as_str() {
                                b.acknowledged.push(id.into())
                            }
                        }
                    }
                    b.cursor = body["cursor"].as_i64().unwrap_or(b.cursor);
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
    inspector::cli();
    match profile::startup() {
        Ok(true) => return,
        Ok(false) => {}
        Err(e) => {
            eprintln!("{e}");
            std::process::exit(2)
        }
    }
    let hidden = testing() && !visible_test();
    let mut context = tauri::generate_context!();
    if visible_test() {
        for window in &mut context.config_mut().app.windows {
            window.title = "Oncall ADE · 自動測試".into();
        }
    }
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
        .setup(|app| {
            // Wry disables inline preedit on WebKitGTK. Restore it on the
            // existing context so the desktop still owns the IME and keymap.
            #[cfg(target_os = "linux")]
            if let Some(main) = app.get_webview_window("main") {
                if let Err(error) = main.with_webview(|view| {
                    use webkit2gtk::{InputMethodContextExt, WebViewExt};
                    if let Some(context) = view.inner().input_method_context() {
                        context.set_enable_preedit(true);
                    }
                }) {
                    eprintln!("無法啟用輸入法組字預覽：{error}");
                }
            }
            let dir = if let Some(dir) = std::env::var_os("ADE_TEST_HOME") {
                PathBuf::from(dir)
            } else {
                app.path().app_data_dir()?
            };
            std::fs::create_dir_all(&dir)?;
            let Some(lock) = profile::lock(&dir)? else {
                if inspector::opted_in() {
                    eprintln!("值班系統已在執行，未改動其設定。若 diag 無法連線，請在工作完成後完整退出並以 --inspect 重開。");
                    std::process::exit(2)
                }
                eprintln!("值班系統已在執行，請開啟原視窗");
                std::process::exit(0)
            };
            app.manage(lock);
            let native = Arc::new(native::Hub::default());
            app.manage(native.clone());
            let enterprise = profile::company().is_some();
            let dir = if enterprise {
                if !model::enabled() || std::env::var_os("ADE_WORKSPACE_SOURCES").is_some() {
                    return Err("公司模式不支援實驗來源或其他啟動模式".into());
                }
                let mut path = dir.join("company");
                if let Some(source) = profile::company().and_then(|c| c.assigned.as_ref()) {
                    path = path.join(format!("assigned-{}", source.workspace));
                }
                std::fs::create_dir_all(&path)?;
                path
            } else {
                dir
            };
            let kuma = kuma::Config::read()?;
            app.manage(sources::comments::Reader::new(
                kuma.as_ref().and_then(|cfg| cfg.workspace.as_ref()),
            ));
            let path = if let Some(cfg) = &kuma {
                if cfg.workspace.is_some() {
                    dir.join(format!("workspace-{}.sqlite", cfg.port))
                } else {
                    dir.join(format!("kuma-{}.sqlite", cfg.port))
                }
            } else {
                dir.join(if model::enabled() {
                    "investigations.sqlite"
                } else if preview::enabled() {
                    "preview.sqlite"
                } else if fixtures() {
                    "demo.sqlite"
                } else {
                    "workspace.sqlite"
                })
            };
            let mut board = storage::load(&path)?;
            if board.config.native && !testing() {
                notify::authorize(false)
            }
            let previous = board.clone();
            board.config.onboarded = true;
            if model::enabled() {
                if let Some(cfg) = &kuma {
                    cfg.prepare(&mut board);
                }
                model::prepare(&mut board, now())
            } else if preview::enabled() {
                preview::prepare(&mut board, now())?
            } else if fixtures() {
                board.tick(now());
            }
            let brief = reconcile_board(&previous, &mut board, now(), true);
            drop(previous);
            storage::save(&path, &mut board, None)?;
            let messages = notify::take(&mut board, brief);
            if board.config.native {
                notify::send(messages);
            }
            let state = Arc::new(App {
                board: Mutex::new(board),
                path,
            });
            if inspector::opted_in() {
                match inspector::live::start(app, state.clone()) {
                    Ok(guard) => {
                        app.manage(guard);
                    }
                    Err(message) => {
                        eprintln!("{message}");
                        std::process::exit(2);
                    }
                }
            }
            if model::enabled() {
                attention::start(state.clone());
                if let Some(cfg) = profile::company().filter(|c| c.assigned.is_some()) {
                    model::company::assigned::start(state.clone(), cfg);
                }
            }
            if let Some(cfg) = kuma {
                model::start(state.clone(), native.clone());
                kuma::start(state.clone(), cfg);
            } else if sources::source_lab() {
                sources::start(state.clone())
            } else if preview::enabled() {
                if model::enabled() {
                    model::start(state.clone(), native.clone())
                }
                if !enterprise {
                    schedule(state.clone());
                }
            } else if fixtures() {
                schedule(state.clone());
                upload(state.clone());
            }
            app.manage(requests::start(state.clone()));
            app.manage(state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            action,
            diagnostics::safe_diagnostics,
            final_receipt::opencode_final_text,
            final_receipt::opencode_final_texts,
            native::native_route,
            native::native_status,
            native::native_final_text,
            model::final_text::opencode_reply,
            native::native_action,
            native::native_check,
            native::native_ui_test,
            updates::update_info,
            updates::check_update,
            updates::install_update,
            updates::update_scenario,
            send_preview,
            sources::source_lab,
            sources::rendered,
            sources::comments::preview_reply,
            requests::inbox,
            model::human::ticket_question,
            history_page,
            jira::open_jira_ticket,
            testing,
            test_feedback,
            fixtures,
            notify::notification_status,
            quit_desktop,
            smoke_done
        ])
        .build(context)
        .expect("ADE startup failed");
    #[cfg(target_os = "macos")]
    if hidden {
        app.set_activation_policy(tauri::ActivationPolicy::Prohibited);
    }
    app.run(move |handle, event| {
        if matches!(event, tauri::RunEvent::Exit) {
            handle.state::<Arc<native::Hub>>().shutdown();
        }
        #[cfg(any(target_os = "macos", target_os = "linux"))]
        if !testing() {
            match event {
                tauri::RunEvent::WindowEvent {
                    label,
                    event: tauri::WindowEvent::CloseRequested { api, .. },
                    ..
                } => {
                    if let Some(window) = handle.get_webview_window(&label) {
                        #[cfg(target_os = "macos")]
                        let background = window.hide();
                        #[cfg(target_os = "linux")]
                        let background = window.minimize();
                        if background.is_ok() {
                            api.prevent_close();
                        }
                    }
                }
                #[cfg(target_os = "macos")]
                tauri::RunEvent::Reopen { .. } => {
                    if let Some(window) = handle.get_webview_window("main") {
                        let _ = window.show();
                        let _ = window.set_focus();
                    }
                }
                _ => {}
            }
        }
    });
}

#[cfg(test)]
mod tests;
