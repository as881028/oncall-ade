//! Explicit local debug preview only. Raw text never enters Board or storage.
use crate::{domain::Board, model, now, App};
use serde::Serialize;
use std::{
    cell::Cell,
    sync::{Arc, Mutex},
};
#[derive(Default)]
struct Store {
    serial: u64,
    armed: String,
    record: Option<Record>,
}
struct Record {
    serial: u64,
    id: String,
    generation: u64,
    updated: u64,
    assignee: String,
    source: String,
    epoch: Option<u64>,
    reset: u64,
    parts: Option<Vec<String>>,
}
static STORE: Mutex<Store> = Mutex::new(Store {
    serial: 0,
    armed: String::new(),
    record: None,
});
thread_local! { static CONTEXT:Cell<Option<u64>> = const { Cell::new(None) }; }
fn available() -> bool {
    cfg!(debug_assertions) && std::env::var("ADE_LOCAL_FINAL_PREVIEW").as_deref() == Ok("1")
}
#[derive(Serialize)]
pub struct View {
    available: bool,
    enabled: bool,
    parts: Option<Vec<String>>,
    generation: Option<u64>,
}
fn authorized(b: &Board, id: &str) -> bool {
    b.model.enabled
        && b.model.cloud_chat
        && model::dispatch::native_target(b, id, "查案", None, now()).is_ok()
}
fn current_record(b: &Board, r: &Record) -> bool {
    authorized(b, &r.id)
        && b.model.reset_at == r.reset
        && b.cases.get(&r.id).is_some_and(|c| {
            c.comment_epoch == r.epoch
                && c.updated == r.updated
                && c.assignee == r.assignee
                && c.source_version == r.source
                && c.sessions
                    .get("standard")
                    .is_some_and(|v| v.generation == r.generation)
        })
}
fn capture_record(s: &mut Store, serial: Option<u64>, id: Option<&str>, parts: Vec<String>) {
    if let Some(r) = s
        .record
        .as_mut()
        .filter(|r| Some(r.serial) == serial && Some(r.id.as_str()) == id)
    {
        r.parts = Some(parts);
    }
}
fn finish_record(s: &mut Store, serial: Option<u64>) {
    if let Some(r) = s.record.as_mut().filter(|r| Some(r.serial) == serial) {
        if r.parts.is_none() {
            r.parts = Some(Vec::new());
        }
    }
}
#[tauri::command]
pub fn local_final_preview(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Arc<App>>,
    id: String,
    enabled: Option<bool>,
) -> Result<View, String> {
    let url = window.url().map_err(|_| "本機預覽不可用")?;
    if window.label() != "main"
        || !((url.scheme() == "tauri" && url.host_str() == Some("localhost"))
            || (matches!(url.scheme(), "http" | "https")
                && url.host_str() == Some("tauri.localhost")))
    {
        return Err("本機預覽不可用".into());
    }
    let b = state.board.lock().map_err(|_| "本機預覽不可用")?;
    let mut s = STORE.lock().map_err(|_| "本機預覽不可用")?;
    if !available() {
        s.armed.clear();
        s.record = None;
        return Ok(View {
            available: false,
            enabled: false,
            parts: None,
            generation: None,
        });
    }
    if enabled == Some(false) && s.armed == id {
        s.armed.clear();
        s.record = None;
    }
    if enabled == Some(true) {
        if !authorized(&b, &id) {
            return Err("請先核對本案與目前權限".into());
        }
        s.serial += 1;
        s.armed = id.clone();
        s.record = None;
    }
    if !s.armed.is_empty() && !authorized(&b, &s.armed) {
        s.armed.clear();
        s.record = None;
    }
    if s.record.as_ref().is_some_and(|r| !current_record(&b, r)) {
        s.record = None;
    }
    Ok(View {
        available: true,
        enabled: !id.is_empty() && s.armed == id,
        generation: s
            .record
            .as_ref()
            .filter(|r| r.id == id)
            .map(|r| r.generation),
        parts: s
            .record
            .as_ref()
            .filter(|r| r.id == id)
            .and_then(|r| r.parts.clone()),
    })
}
pub struct Context;
impl Drop for Context {
    fn drop(&mut self) {
        let serial = CONTEXT.with(|c| c.replace(None));
        if let Ok(mut s) = STORE.lock() {
            finish_record(&mut s, serial);
        }
    }
}
pub fn begin(app: &Arc<App>, id: Option<&str>, manual: bool) -> Context {
    CONTEXT.with(|c| c.set(None));
    if !available() {
        return Context;
    }
    let Ok(b) = app.board.lock() else {
        return Context;
    };
    let Ok(mut s) = STORE.lock() else {
        return Context;
    };
    s.serial += 1;
    s.record = None;
    if let Some(id) = id.filter(|id| s.armed == *id) {
        if authorized(&b, id) && manual {
            if let Some(c) = b.cases.get(id) {
                if let Some(session) = c.sessions.get("standard") {
                    let serial = s.serial;
                    s.record = Some(Record {
                        serial,
                        id: id.into(),
                        generation: session.generation,
                        updated: c.updated,
                        assignee: c.assignee.clone(),
                        source: c.source_version.clone(),
                        epoch: c.comment_epoch,
                        reset: b.model.reset_at,
                        parts: None,
                    });
                    CONTEXT.with(|c| c.set(Some(serial)));
                }
            }
        }
    }
    Context
}
pub fn recording() -> bool {
    available() && CONTEXT.with(|c| c.get().is_some())
}
pub fn capture(id: Option<&str>, parts: Vec<String>) {
    if !available() {
        return;
    }
    let serial = CONTEXT.with(|c| c.get());
    if let Ok(mut s) = STORE.lock() {
        capture_record(&mut s, serial, id, parts);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn record() -> Record {
        Record {
            serial: 7,
            id: "CASE-1".into(),
            generation: 3,
            updated: 1,
            assignee: "demo".into(),
            source: "synthetic".into(),
            epoch: Some(2),
            reset: 0,
            parts: None,
        }
    }
    #[test]
    fn old_or_other_case_receipt_cannot_replace_current_preview() {
        let mut s = Store {
            record: Some(record()),
            ..Default::default()
        };
        capture_record(&mut s, Some(6), Some("CASE-1"), vec!["old".into()]);
        capture_record(&mut s, Some(7), Some("CASE-2"), vec!["other".into()]);
        assert!(s.record.as_ref().unwrap().parts.is_none());
        capture_record(&mut s, Some(7), Some("CASE-1"), vec![" current\n".into()]);
        finish_record(&mut s, Some(7));
        assert_eq!(
            s.record.as_ref().unwrap().parts,
            Some(vec![" current\n".into()])
        );
        s.record = None;
        capture_record(&mut s, Some(7), Some("CASE-1"), vec!["late".into()]);
        assert!(s.record.is_none());
    }
    #[test]
    fn no_text_is_terminal_but_an_old_completion_cannot_finish_new_request() {
        let mut s = Store {
            record: Some(record()),
            ..Default::default()
        };
        finish_record(&mut s, Some(6));
        assert!(s.record.as_ref().unwrap().parts.is_none());
        finish_record(&mut s, Some(7));
        assert_eq!(s.record.as_ref().unwrap().parts, Some(Vec::new()));
    }
    #[test]
    fn preview_is_revoked_on_authorization_revision_or_session_change() {
        let r = record();
        let mut b = Board::default();
        b.model.enabled = true;
        b.model.cloud_chat = true;
        b.cases.insert(
            r.id.clone(),
            crate::domain::Case {
                id: r.id.clone(),
                updated: r.updated,
                assignee: r.assignee.clone(),
                source_version: r.source.clone(),
                comment_epoch: r.epoch,
                sessions: [(
                    "standard".into(),
                    crate::domain::Session {
                        generation: r.generation,
                        ..Default::default()
                    },
                )]
                .into(),
                ..Default::default()
            },
        );
        assert!(current_record(&b, &r));
        for change in 0..10 {
            let mut other = b.clone();
            let c = other.cases.get_mut(&r.id).unwrap();
            match change {
                0 => other.model.enabled = false,
                1 => other.model.cloud_chat = false,
                2 => c.closed = true,
                3 => c.unlisted = true,
                4 => c.assignee = "other".into(),
                5 => c.updated += 1,
                6 => c.source_version = "changed".into(),
                7 => c.sessions.get_mut("standard").unwrap().generation += 1,
                8 => other.model.reset_at += 1,
                _ => c.comment_epoch = Some(3),
            }
            assert!(!current_record(&other, &r), "change {change}");
        }
    }
}
