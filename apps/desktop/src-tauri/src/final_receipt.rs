pub(crate) mod progress;
// Live final text. A settled reply has a separate local SQLite record.
// Neither path exports text through Board, diagnostics or writeback.
use crate::{domain::Board, model, now, App};
use serde::Serialize;
use std::{
    cell::Cell,
    collections::BTreeMap,
    sync::{Arc, Mutex},
};
// Only retained in memory. Every read is authorized against the current board.
#[derive(Clone, PartialEq)]
pub(crate) struct FinalText {
    text: Arc<str>,
    lifetime: crate::native::reply_lifetime::Lease,
    pub(crate) completion: Option<Completion>,
    pub(crate) source_failed: bool,
}
#[derive(Clone, PartialEq, Serialize, serde::Deserialize)]
pub(crate) struct FinalView {
    pub(crate) text: String,
    pub(crate) completion: Option<Completion>,
    pub(crate) source_failed: bool,
}
impl From<&FinalText> for FinalView {
    fn from(value: &FinalText) -> Self {
        Self {
            text: value.text().to_owned(),
            completion: value.completion,
            source_failed: value.source_failed,
        }
    }
}
impl FinalText {
    pub(crate) fn new(
        text: &str,
        lifetime: crate::native::reply_lifetime::Lease,
        completion: Option<Completion>,
        source_failed: bool,
    ) -> Self {
        Self {
            text: text.into(),
            lifetime,
            completion,
            source_failed,
        }
    }
    pub(crate) fn current(&self) -> bool {
        !self.text.is_empty() && self.lifetime.current()
    }
    pub(crate) fn text(&self) -> &str {
        &self.text
    }
    #[cfg(test)]
    pub(crate) fn fixture(text: &str) -> Self {
        Self::new(
            text,
            crate::native::reply_lifetime::Lease::fixture(),
            Some(Completion::Complete),
            false,
        )
    }
}

#[derive(Default)]
struct Store {
    serial: u64,
    records: BTreeMap<String, Record>,
}
struct Record {
    serial: u64,
    id: String,
    generation: u64,
    updated: u64,
    assignee: String,
    source: String,
    fingerprint: String,
    epoch: Option<u64>,
    reset: u64,
    revision: Option<u64>,
    parts: Option<Vec<String>>,
    detail: Option<Arc<str>>,
    history_labels: Vec<String>,
    verified_quotes: Vec<crate::native::VerifiedQuote>,
    sent: bool,
    finished: bool,
    received: bool,
    automatic: bool,
    interruption: Option<&'static str>,
    completion: Option<Completion>,
    source_failed: bool,
    progress: progress::Progress,
}
static STORE: Mutex<Store> = Mutex::new(Store {
    serial: 0,
    records: BTreeMap::new(),
});
thread_local! {static CONTEXT:Cell<Option<u64>> = const {Cell::new(None)};}
#[derive(Serialize)]
pub struct View {
    revision: Option<u64>,
    parts: Option<Vec<String>>,
    history_labels: Vec<String>,
    verified_quotes: Vec<crate::native::VerifiedQuote>,
    generation: Option<u64>,
    state: &'static str,
    completion: Option<Completion>,
    source_failed: bool,
    progress: Option<progress::View>,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Completion {
    Complete,
    Length,
    ContentFilter,
    Unconfirmed,
}
impl Completion {
    pub(crate) fn from_finish(finish: &str) -> Option<Self> {
        match finish {
            "stop" => Some(Self::Complete),
            "length" => Some(Self::Length),
            "content-filter" => Some(Self::ContentFilter),
            _ => None,
        }
    }
}
// Facts from the same metadata-validated receipt only. No payload enters Board.
pub(crate) fn receipt_details(completion: Option<Completion>, source_failed: bool) {
    let serial = CONTEXT.with(|c| c.get());
    if let Ok(mut s) = STORE.lock() {
        if let Some(r) = s.records.values_mut().find(|r| Some(r.serial) == serial) {
            r.completion = completion;
            r.source_failed = source_failed;
        }
    }
}
fn update_progress(f: impl FnOnce(&mut progress::Progress)) {
    let serial = CONTEXT.with(|c| c.get());
    if let Ok(mut s) = STORE.lock() {
        if let Some(r) = s.records.values_mut().find(|r| Some(r.serial) == serial) {
            f(&mut r.progress);
        }
    }
}
pub(crate) fn unconfirmed() {
    update_progress(|p| p.unconfirmed());
}
pub(crate) fn phase(phase: progress::Phase) {
    update_progress(|p| p.phase(phase));
}
pub(crate) fn fail(reason: progress::Reason) {
    update_progress(|p| p.fail(reason));
}
pub(crate) fn tools(counts: BTreeMap<progress::Category, progress::Counts>) {
    update_progress(|p| p.tools(counts));
}
fn authorized(b: &Board, id: &str) -> bool {
    b.model.enabled
        && b.model.cloud_chat
        && b.model.analysis_engine == "opencode"
        && model::dispatch::native_target(b, id, "查案", None, now()).is_ok()
}
fn current_record(b: &Board, r: &Record) -> bool {
    authorized(b, &r.id)
        && crate::native::source(b, &r.id, now()).as_deref() == Some(r.fingerprint.as_str())
        && b.model.reset_at == r.reset
        && b.cases.get(&r.id).is_some_and(|c| {
            c.comment_epoch == r.epoch
                && c.updated == r.updated
                && c.assignee == r.assignee
                && c.source_version == r.source
                && c.sessions
                    .get("standard")
                    .is_some_and(|v| v.generation == r.generation && v.state != "cancelled")
        })
}
fn capture_record(s: &mut Store, serial: Option<u64>, id: Option<&str>, parts: Vec<String>) {
    if let Some(r) = id
        .and_then(|id| s.records.get_mut(id))
        .filter(|r| Some(r.serial) == serial)
    {
        r.detail = None;
        // One revision per capture, even when the same investigation updates.
        s.serial += 1;
        r.revision = Some(s.serial);
        r.parts = Some(parts);
        r.received = true;
    }
}
fn finish_record(s: &mut Store, serial: Option<u64>) {
    if let Some(r) = s.records.values_mut().find(|r| Some(r.serial) == serial) {
        r.finished = true;
        r.progress.finish();
        if r.parts.is_none() {
            r.parts = Some(Vec::new());
        }
    }
}
fn receipt_state(r: &Record) -> &'static str {
    if r.received {
        if r.parts
            .as_ref()
            .is_some_and(|p| p.iter().any(|s| !s.is_empty()))
        {
            "received"
        } else {
            "no_text"
        }
    } else if !r.finished {
        if r.sent {
            "waiting_after_send"
        } else {
            "waiting_before_send"
        }
    } else if let Some(reason) = r.interruption {
        reason
    } else if r.sent {
        "after_send"
    } else {
        "before_send"
    }
}
pub fn sent() {
    let serial = CONTEXT.with(|c| c.get());
    if let Ok(mut s) = STORE.lock() {
        if let Some(r) = s.records.values_mut().find(|r| Some(r.serial) == serial) {
            r.sent = true;
        }
    }
}
pub fn interrupted(reason: &'static str) {
    let serial = CONTEXT.with(|c| c.get());
    if let Ok(mut s) = STORE.lock() {
        if let Some(r) = s.records.values_mut().find(|r| Some(r.serial) == serial) {
            r.interruption = Some(reason);
        }
    }
}
pub(crate) fn main_window(window: &tauri::WebviewWindow) -> bool {
    window.label() == "main"
        && window.url().is_ok_and(|url| {
            (url.scheme() == "tauri" && url.host_str() == Some("localhost"))
                || (matches!(url.scheme(), "http" | "https")
                    && url.host_str() == Some("tauri.localhost"))
        })
}

// The revision is only a cache validator. Authorization, generation, source
// and cancellation are rechecked before calling this on every refresh.
fn read_parts(record: Option<&Record>, known: Option<u64>) -> (Option<u64>, Option<Vec<String>>) {
    let Some(r) = record else {
        return (None, None);
    };
    let unchanged = known.is_some() && known == r.revision;
    (r.revision, if unchanged { None } else { r.parts.clone() })
}
#[tauri::command]
pub fn opencode_final_text(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Arc<App>>,
    id: String,
    generation: u64,
    known_revision: Option<u64>,
) -> Result<View, String> {
    with_records(&window, &state, |b, s| {
        view(b, s, &id, generation, known_revision)
    })
}

// One cleanup per refresh. Never carry a permission decision into the next one.
#[tauri::command]
pub fn opencode_final_texts(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Arc<App>>,
    queries: Vec<(String, u64, Option<u64>)>,
) -> Result<Vec<(String, View)>, String> {
    with_records(&window, &state, |b, s| {
        queries
            .into_iter()
            .map(|(id, generation, known_revision)| {
                let answer = view(b, s, &id, generation, known_revision);
                (id, answer)
            })
            .collect()
    })
}

fn with_records<T>(
    window: &tauri::WebviewWindow,
    state: &App,
    read: impl FnOnce(&Board, &Store) -> T,
) -> Result<T, String> {
    if !main_window(window) {
        return Err("本案回覆不可用".into());
    }
    let b = state.board.lock().map_err(|_| "本案回覆不可用")?;
    let mut s = STORE.lock().map_err(|_| "本案回覆不可用")?;
    s.records.retain(|_, r| current_record(&b, r));
    Ok(read(&b, &s))
}

fn view(b: &Board, s: &Store, id: &str, generation: u64, known_revision: Option<u64>) -> View {
    if !authorized(b, id) {
        return View {
            revision: None,
            parts: None,
            history_labels: Vec::new(),
            verified_quotes: Vec::new(),
            generation: None,
            state: "unavailable",
            completion: None,
            source_failed: false,
            progress: None,
        };
    }
    let cancelled = b
        .cases
        .get(id)
        .and_then(|c| c.sessions.get("standard"))
        .is_some_and(|v| v.generation == generation && v.state == "cancelled");
    let r = s.records.get(id).filter(|r| r.generation == generation);
    if r.is_none() && !cancelled {
        if let Some(saved) = model::final_text::saved_ticket(b, id, generation) {
            // Live revisions start at one. A restored row is immutable for
            // this generation; recheck its owner on every refresh.
            return View {
                revision: Some(0),
                parts: (known_revision != Some(0)).then(|| vec![saved.reply.text.clone()]),
                generation: Some(generation),
                state: "saved",
                completion: saved.reply.completion,
                source_failed: saved.reply.source_failed,
                progress: saved.progress.clone(),
                history_labels: Vec::new(),
                verified_quotes: Vec::new(),
            };
        }
    }
    let (revision, parts) = read_parts(r, known_revision);
    View {
        generation: r.map(|r| r.generation),
        completion: r.and_then(|r| r.completion),
        source_failed: r.is_some_and(|r| r.source_failed),
        progress: r.map(|r| r.progress.view()),
        revision,
        parts,
        history_labels: r.map(|r| r.history_labels.clone()).unwrap_or_default(),
        verified_quotes: r.map(|r| r.verified_quotes.clone()).unwrap_or_default(),
        state: if cancelled {
            "interrupted"
        } else {
            r.map(receipt_state).unwrap_or("not_retained")
        },
    }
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
pub fn begin(app: &Arc<App>, id: Option<&str>) -> Context {
    CONTEXT.with(|c| c.set(None));
    let Ok(b) = app.board.lock() else {
        return Context;
    };
    let Ok(mut s) = STORE.lock() else {
        return Context;
    };
    s.records.retain(|_, r| current_record(&b, r));
    if let Some(id) = id {
        s.records.remove(id);
        if authorized(&b, id) {
            if let Some(c) = b.cases.get(id) {
                if let Some(session) = c.sessions.get("standard") {
                    s.serial += 1;
                    let serial = s.serial;
                    s.records.insert(
                        id.into(),
                        Record {
                            serial,
                            id: id.into(),
                            generation: session.generation,
                            updated: c.updated,
                            assignee: c.assignee.clone(),
                            source: c.source_version.clone(),
                            fingerprint: crate::native::source(&b, id, now()).unwrap_or_default(),
                            epoch: c.comment_epoch,
                            reset: b.model.reset_at,
                            revision: None,
                            parts: None,
                            detail: None,
                            history_labels: Vec::new(),
                            verified_quotes: Vec::new(),
                            sent: false,
                            finished: false,
                            received: false,
                            automatic: b.model.automatic(),
                            interruption: None,
                            completion: None,
                            source_failed: false,
                            progress: progress::Progress::new(),
                        },
                    );
                    CONTEXT.with(|c| c.set(Some(serial)));
                }
            }
        }
    }
    Context
}
pub fn recording() -> bool {
    CONTEXT.with(|c| c.get().is_some())
}
pub fn capture(id: Option<&str>, parts: Vec<String>) {
    let serial = CONTEXT.with(|c| c.get());
    if let Ok(mut s) = STORE.lock() {
        capture_record(&mut s, serial, id, parts);
    }
}
fn label_record(s: &mut Store, serial: Option<u64>, mut labels: Vec<String>) {
    if let Some(r) = s.records.values_mut().find(|r| Some(r.serial) == serial) {
        labels.truncate(8);
        r.history_labels = labels;
    }
}

// No content supplied by the model reaches this method. Same serial-bound
// memory record as final text; revoked/replaced/reloaded records lose labels.
pub(crate) fn history_labels(labels: Vec<String>) {
    let serial = CONTEXT.with(|c| c.get());
    if let Ok(mut s) = STORE.lock() {
        label_record(&mut s, serial, labels);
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
            fingerprint: String::new(),
            epoch: Some(2),
            reset: 0,
            revision: None,
            parts: None,
            detail: None,
            history_labels: Vec::new(),
            verified_quotes: Vec::new(),
            sent: false,
            finished: false,
            received: false,
            automatic: false,
            interruption: None,
            completion: None,
            source_failed: false,
            progress: progress::Progress::new(),
        }
    }
    #[test]
    fn cached_text_is_never_resent_or_reused_on_a_new_capture() {
        let mut s = Store::default();
        s.records.insert("CASE-1".into(), record());
        let raw = vec!["  原文\r\n".repeat(10000), "token=fixture  ".into()];
        capture_record(&mut s, Some(7), Some("CASE-1"), raw.clone());
        let (revision, first) = read_parts(s.records.get("CASE-1"), None);
        assert_eq!(first, Some(raw));
        assert!(revision.is_some());
        assert_eq!(
            read_parts(s.records.get("CASE-1"), revision),
            (revision, None)
        );
        assert_eq!(read_parts(None, revision), (None, None));
        capture_record(&mut s, Some(7), Some("CASE-1"), vec!["changed".into()]);
        let (next, second) = read_parts(s.records.get("CASE-1"), revision);
        assert_ne!(next, revision);
        assert_eq!(second, Some(vec!["changed".into()]));
    }
    #[test]
    fn old_or_other_case_receipt_cannot_replace_current_preview() {
        let mut s = Store {
            records: [("CASE-1".into(), record())].into(),
            ..Default::default()
        };
        capture_record(&mut s, Some(6), Some("CASE-1"), vec!["old".into()]);
        capture_record(&mut s, Some(7), Some("CASE-2"), vec!["other".into()]);
        assert!(s.records.get("CASE-1").unwrap().parts.is_none());
        capture_record(&mut s, Some(7), Some("CASE-1"), vec![" current\n".into()]);
        finish_record(&mut s, Some(7));
        assert_eq!(
            s.records.get("CASE-1").unwrap().parts,
            Some(vec![" current\n".into()])
        );
        s.records.clear();
        capture_record(&mut s, Some(7), Some("CASE-1"), vec!["late".into()]);
        assert!(s.records.is_empty());
    }
    #[test]
    fn verified_quotes_are_case_and_serial_bound_and_disappear_on_replacement() {
        let mut s = Store {
            records: [("CASE-1".into(), record())].into(),
            ..Default::default()
        };
        quote_record(
            &mut s,
            Some(6),
            vec![crate::native::VerifiedQuote::fixture("CASE-1")],
        );
        assert!(s.records["CASE-1"].verified_quotes.is_empty());
        quote_record(
            &mut s,
            Some(7),
            vec![crate::native::VerifiedQuote::fixture("CASE-2")],
        );
        assert!(s.records["CASE-1"].verified_quotes.is_empty());
        quote_record(
            &mut s,
            Some(7),
            vec![crate::native::VerifiedQuote::fixture("CASE-1")],
        );
        assert_eq!(s.records["CASE-1"].verified_quotes.len(), 1);
        s.records.insert(
            "CASE-1".into(),
            Record {
                serial: 8,
                ..record()
            },
        );
        quote_record(
            &mut s,
            Some(7),
            vec![crate::native::VerifiedQuote::fixture("CASE-1")],
        );
        assert!(s.records["CASE-1"].verified_quotes.is_empty());
        s.records.clear();
        quote_record(
            &mut s,
            Some(8),
            vec![crate::native::VerifiedQuote::fixture("CASE-1")],
        );
        assert!(s.records.is_empty());
    }
    #[test]
    fn reference_labels_obey_the_same_serial_and_reset_boundary() {
        let mut s = Store {
            records: [("CASE-1".into(), record())].into(),
            ..Default::default()
        };
        label_record(&mut s, Some(6), vec!["OLD-1".into()]);
        assert!(s.records["CASE-1"].history_labels.is_empty());
        label_record(&mut s, Some(7), vec!["ARCH-901".into()]);
        assert_eq!(s.records["CASE-1"].history_labels, ["ARCH-901"]);
        s.records.insert(
            "CASE-1".into(),
            Record {
                serial: 8,
                ..record()
            },
        );
        label_record(&mut s, Some(7), vec!["ARCH-901".into()]);
        assert!(s.records["CASE-1"].history_labels.is_empty());
        s.records.clear();
        label_record(&mut s, Some(8), vec!["ARCH-901".into()]);
        assert!(s.records.is_empty());
    }

    #[test]
    fn no_text_is_terminal_but_an_old_completion_cannot_finish_new_request() {
        let mut s = Store {
            records: [("CASE-1".into(), record())].into(),
            ..Default::default()
        };
        finish_record(&mut s, Some(6));
        assert!(s.records.get("CASE-1").unwrap().parts.is_none());
        finish_record(&mut s, Some(7));
        assert_eq!(s.records.get("CASE-1").unwrap().parts, Some(Vec::new()));
    }
    fn active_record() -> (Board, Record) {
        let mut r = record();
        let mut b = Board::default();
        b.model.enabled = true;
        b.model.cloud_chat = true;
        b.model.analysis_engine = "opencode".into();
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
        r.fingerprint = crate::native::source(&b, &r.id, now()).unwrap();
        (b, r)
    }

    #[test]
    fn revoking_one_case_clears_only_its_text_and_restoring_access_does_not_replay_it() {
        let (mut b, r) = active_record();
        let (_, mut other) = active_record();
        other.id = "CASE-10".into();
        other.serial += 1;
        let mut case = b.cases[&r.id].clone();
        case.id = other.id.clone();
        b.cases.insert(case.id.clone(), case);
        other.fingerprint = crate::native::source(&b, &other.id, now()).unwrap();
        let mut s = Store::default();
        for rec in [r, other] {
            let (key, serial) = (rec.id.clone(), rec.serial);
            s.records.insert(key.clone(), rec);
            capture_record(&mut s, Some(serial), Some(&key), vec![key.clone()]);
        }
        let read = |id, store: &Store, board: &Board| view(board, store, id, 3, None).parts;
        assert_eq!(read("CASE-1", &s, &b).unwrap(), ["CASE-1"]);
        b.cases.get_mut("CASE-1").unwrap().unlisted = true;
        s.records.retain(|_, r| current_record(&b, r));
        assert!(read("CASE-1", &s, &b).is_none());
        assert_eq!(read("CASE-10", &s, &b).unwrap(), ["CASE-10"]);
        assert!(view(&b, &s, "CASE-10", 4, None).parts.is_none());
        b.cases.get_mut("CASE-1").unwrap().unlisted = false;
        assert!(read("CASE-1", &s, &b).is_none());
    }

    #[test]
    fn restored_ticket_requires_current_source_and_round_even_for_cached_reads() {
        let (mut b, r) = active_record();
        b.config.onboarded = true;
        b.cases
            .get_mut(&r.id)
            .unwrap()
            .sessions
            .get_mut("standard")
            .unwrap()
            .state = "received".into();
        let raw = "  密碼相關說明\n  HTTP 403  ";
        model::final_text::save_ticket(
            &mut b,
            &r.id,
            r.generation,
            FinalView {
                text: raw.into(),
                completion: Some(Completion::Unconfirmed),
                source_failed: true,
            },
            false,
            r.progress.settled_view(),
        );
        let s = Store::default();
        let read = |b: &Board, gen, rev| view(b, &s, &r.id, gen, rev);
        assert_eq!(read(&b, r.generation, None).parts.unwrap(), [raw]);
        Arc::get_mut(b.saved_replies.values_mut().next().unwrap())
            .unwrap()
            .restored = true;
        let result = read(&b, r.generation, None);
        assert_eq!(result.parts.unwrap(), [raw]);
        assert_eq!(result.completion, Some(Completion::Unconfirmed));
        assert!(result.source_failed && !saved_initial(&b, &r.id));
        assert!(read(&b, r.generation, Some(0)).parts.is_none());
        assert!(read(&b, r.generation + 1, None).parts.is_none());
        for action in 0..4 {
            let mut changed = b.clone();
            let c = changed.cases.get_mut(&r.id).unwrap();
            match action {
                0 => c.updated += 1,
                1 => c.assignee.push('x'),
                2 => c.sessions.get_mut("standard").unwrap().state = "cancelled".into(),
                _ => changed.model.enabled = false,
            }
            assert!(read(&changed, r.generation, None).parts.is_none());
            assert_ne!(read(&changed, r.generation, Some(0)).revision, Some(0));
        }
    }

    #[test]
    fn complete_initial_requires_current_nonempty_successful_delivery() {
        let (mut b, mut r) = active_record();
        r.automatic = true;
        r.received = true;
        r.parts = Some(vec!["本輪給報單人的回覆".into()]);
        r.completion = Some(Completion::Complete);
        let state = |b: &mut Board, value: &str| {
            b.cases
                .get_mut("CASE-1")
                .unwrap()
                .sessions
                .get_mut("standard")
                .unwrap()
                .state = value.into();
        };
        for status in [
            "done",
            "received",
            "running",
            "cancelled",
            "blocked",
            "interrupted",
        ] {
            state(&mut b, status);
            assert_eq!(
                complete_initial(&b, &r),
                matches!(status, "done" | "received")
            );
        }
        state(&mut b, "received");
        for finish in [
            None,
            Some(Completion::Length),
            Some(Completion::ContentFilter),
            Some(Completion::Unconfirmed),
        ] {
            r.completion = finish;
            assert!(!complete_initial(&b, &r));
        }
        r.completion = Some(Completion::Complete);
        r.source_failed = true;
        assert!(!complete_initial(&b, &r));
        r.source_failed = false;
        r.automatic = false;
        assert!(!complete_initial(&b, &r));
        r.automatic = true;
        r.parts = Some(vec![String::new()]);
        assert!(!complete_initial(&b, &r));
        r.parts = Some(vec!["舊回覆".into()]);
        r.generation += 1;
        assert!(!complete_initial(&b, &r));
    }

    #[test]
    fn preview_is_revoked_on_authorization_revision_or_session_change() {
        let (b, r) = active_record();
        assert!(current_record(&b, &r));
        for change in 0..14 {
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
                9 => c.comment_epoch = Some(3),
                10 => c.title = "different source".into(),
                11 => c.description = "changed description".into(),
                12 => c.service = "changed service".into(),
                _ => c.sessions.get_mut("standard").unwrap().state = "cancelled".into(),
            }
            assert!(!current_record(&other, &r), "change {change}");
        }
    }
}

#[cfg(test)]
mod phase_tests {
    use super::*;
    #[test]
    fn completion_uses_only_known_upstream_finish_values() {
        assert_eq!(Completion::from_finish("stop"), Some(Completion::Complete));
        assert_eq!(Completion::from_finish("length"), Some(Completion::Length));
        assert_eq!(
            Completion::from_finish("content-filter"),
            Some(Completion::ContentFilter)
        );
        assert_eq!(Completion::from_finish("unknown_sensitive_value"), None);
        assert_eq!(
            serde_json::to_string(&Completion::ContentFilter).unwrap(),
            "\"content_filter\""
        );
    }
    #[test]
    fn no_text_reports_only_observed_send_or_interruption() {
        let mut r = Record {
            serial: 1,
            id: "CASE-1".into(),
            generation: 1,
            updated: 1,
            assignee: "demo".into(),
            source: String::new(),
            fingerprint: String::new(),
            epoch: None,
            reset: 0,
            revision: None,
            parts: None,
            detail: None,
            history_labels: Vec::new(),
            verified_quotes: Vec::new(),
            sent: false,
            finished: false,
            received: false,
            automatic: false,
            interruption: None,
            completion: None,
            source_failed: false,
            progress: progress::Progress::new(),
        };
        assert_eq!(receipt_state(&r), "waiting_before_send");
        r.finished = true;
        assert_eq!(receipt_state(&r), "before_send");
        r.sent = true;
        assert_eq!(receipt_state(&r), "after_send");
        r.interruption = Some("interrupted");
        assert_eq!(receipt_state(&r), "interrupted");
        r.received = true;
        r.parts = Some(vec![]);
        assert_eq!(receipt_state(&r), "no_text");
        r.parts = Some(vec![" text ".into()]);
        assert_eq!(receipt_state(&r), "received");
    }
}

// Fixed delivery classification only; never expose receipt contents to Board.
pub(crate) fn received(id: &str, generation: u64) -> bool {
    STORE.lock().is_ok_and(|s| {
        s.records.get(id).is_some_and(|r| {
            r.generation == generation
                && r.received
                && r.parts
                    .as_ref()
                    .is_some_and(|p| p.iter().any(|s| !s.is_empty()))
        })
    })
}

// A late provisional detail must never attach to a newer investigation.
pub(crate) fn commit_reply(b: &mut Board, detail: Option<String>) {
    let Some(serial) = CONTEXT.with(Cell::get) else {
        return;
    };
    let Ok(mut s) = STORE.lock() else { return };
    if let Some(r) = s
        .records
        .values_mut()
        .find(|r| r.serial == serial && r.received)
    {
        r.detail = detail.map(Arc::from);
        if current_record(b, r) && receipt_state(r) == "received" {
            let reply = FinalView {
                text: r.parts.as_ref().unwrap().concat(),
                completion: r.completion,
                source_failed: r.source_failed,
            };
            model::final_text::save_ticket(
                b,
                &r.id,
                r.generation,
                reply,
                complete_initial(b, r),
                r.progress.settled_view(),
            );
        }
    }
}

// Receipt delivery and evidence adoption are independent. Do not infer a
// complete initial answer from a historical turn or a partial reply.
fn complete_initial(b: &Board, r: &Record) -> bool {
    r.automatic
        && r.completion == Some(Completion::Complete)
        && !r.source_failed
        && r.interruption.is_none()
        && receipt_state(r) == "received"
        && current_record(b, r)
        && matches!(
            b.cases[&r.id].sessions["standard"].state.as_str(),
            "done" | "received"
        )
}

pub(crate) fn has_initial_reply(b: &Board, id: &str) -> bool {
    if saved_initial(b, id) {
        return true;
    }
    STORE
        .lock()
        .is_ok_and(|s| s.records.get(id).is_some_and(|r| complete_initial(b, r)))
}
fn saved_initial(b: &Board, id: &str) -> bool {
    if b.saved_replies.is_empty() {
        return false;
    }
    b.cases
        .get(id)
        .and_then(|c| c.sessions.get("standard"))
        .is_some_and(|s| {
            matches!(s.state.as_str(), "done" | "received")
                && model::final_text::saved_ticket(b, id, s.generation).is_some_and(|v| v.initial)
                && authorized(b, id)
        })
}

pub(crate) fn initial_replies(b: &Board) -> Vec<String> {
    let Ok(store) = STORE.lock() else {
        return Vec::new();
    };
    store
        .records
        .values()
        .filter(|r| complete_initial(b, r))
        .map(|r| r.id.clone())
        .chain(
            b.cases
                .keys()
                .filter(|id| !store.records.contains_key(*id) && saved_initial(b, id))
                .cloned(),
        )
        .collect()
}

pub(crate) fn details(b: &Board) -> Vec<(String, u64, Arc<str>)> {
    let Ok(s) = STORE.lock() else {
        return Vec::new();
    };
    s.records
        .values()
        .filter_map(|r| {
            let detail = r.detail.as_ref()?;
            current_record(b, r).then(|| (r.id.clone(), r.generation, detail.clone()))
        })
        .collect()
}

// Typed protocol proof only, tied to the same local request serial and case.
// No Board/SQLite/export/notification path receives this vector.
fn quote_record(s: &mut Store, serial: Option<u64>, quotes: Vec<crate::native::VerifiedQuote>) {
    if let Some(r) = s.records.values_mut().find(|r| Some(r.serial) == serial) {
        r.verified_quotes = quotes
            .into_iter()
            .filter(|q| q.belongs_to(&r.id))
            .take(8)
            .collect();
    }
}
pub(crate) fn verified_quotes(quotes: Vec<crate::native::VerifiedQuote>) {
    let serial = CONTEXT.with(|c| c.get());
    if let Ok(mut s) = STORE.lock() {
        quote_record(&mut s, serial, quotes);
    }
}
