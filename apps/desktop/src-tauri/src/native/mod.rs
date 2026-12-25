//! Scoped delegation to the operator's existing OpenCode. The Board owns
//! reservations and receipts. Only an ADE-created session can be addressed.
mod protocol;
pub(crate) use protocol::{probe, DISPATCH_UNCONFIRMED, FINAL_UNCONFIRMED, NO_TEXT, UNBOUND};
mod source_json;
pub(crate) use protocol::source_contains;
pub(crate) use protocol::verified_quote::{historical_records, HistoricalEvidence, VerifiedQuote};
mod references;
pub(crate) mod reply_lifetime;
mod runtime;
#[cfg(test)]
mod tests;
mod ticket;
pub(crate) use ticket::{analyze, investigate, Analysis, Answer, Outcome, Pending};

use crate::{
    domain::{Board, Case},
    final_receipt::{FinalText, FinalView},
    model, now,
    privacy::check_text,
    App,
};
use runtime::Runtime;
pub(crate) use runtime::RUNTIME_UNAVAILABLE;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    cell::OnceCell,
    collections::BTreeMap,
    sync::{Arc, Mutex},
    time::Duration,
};

const LOCK: &str = "查案狀態鎖定，請重試";
const CHANGED: &str = "任務狀態已改變，請重新確認";
const EXPIRED: &str = "工單或來源狀態已變更，請核對後另開一輪";
const DIFFERENT: &str = "OpenCode 環境已變更，請重新檢查後另開一輪";
const INTERRUPTED: &str = "尚未確認原任務結果。可以核對原任務，不會自動重送。";
const LOCAL_RECEIPT: &str = "本機暫存分析問題（原文不保存）";
const MAX_TURNS: usize = 6;
const MAX_JOBS: usize = 5;

#[derive(Clone, Default, Serialize)]
pub(super) struct Environment {
    path: String,
    directory: String,
    version: String,
    agent: String,
    model: String,
    // Only populated for profiles that leave selection to OpenCode. The
    // catalog is used to check receipts, never to choose a model or display
    // a list of providers to the UI.
    #[serde(skip)]
    dynamic_models: Arc<std::collections::BTreeSet<String>>,
    #[serde(skip)]
    reference_tools: BTreeMap<String, String>,
    #[serde(skip)]
    questions: bool,
    skills: Vec<String>,
    mcp: Vec<String>,
    connected: bool,
    warnings: Vec<String>,
}

#[derive(Default, Clone, PartialEq, Serialize, Deserialize)]
pub(crate) struct Book {
    #[serde(default)]
    serial: u64,
    #[serde(default)]
    records: BTreeMap<String, Entry>,
    // The main Agent owns all user-facing Ticket state. Only the opaque
    // continuation of a committed answer belongs to the OpenCode adapter.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    continuations: BTreeMap<String, ticket::Continuation>,
    // This book is private to one assignment workspace. A withdrawn Ticket
    // must lose its content and binding, but not authorize a second request.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    withdrawn: Vec<String>,
}
impl Book {
    pub(crate) fn has_revision(&self, id: &str, revision: u64) -> bool {
        self.records.get(id).is_some_and(|e| {
            e.record.revision == revision && matches!(e.record.state.as_str(), "received" | "done")
        })
    }
    pub(crate) fn has_record(&self, id: &str) -> bool {
        self.records.contains_key(id) || self.continuations.contains_key(id)
    }

    fn revision_key(c: &Case) -> String {
        let mut digest = Sha256::new();
        digest.update(c.id.as_bytes());
        digest.update(c.opened.to_be_bytes());
        digest.update(c.updated.to_be_bytes());
        format!("{:x}", digest.finalize())
    }

    pub(crate) fn attempted(&self, c: &Case) -> bool {
        !self.withdrawn.is_empty() && self.withdrawn.contains(&Self::revision_key(c))
    }

    pub(crate) fn remember_withdrawal(&mut self, c: &Case) {
        // An update without a new investigation does not count as an attempt
        // on that revision. Neither does merely reading the source summary.
        if c.changed
            || !(c.sessions.get("standard").is_some_and(|s| s.agent_dispatch)
                || self.has_record(&c.id))
        {
            return;
        }
        const LIMIT: usize = 1024;
        let key = Self::revision_key(c);
        self.withdrawn.retain(|old| old != &key);
        self.withdrawn.push(key);
        self.withdrawn
            .drain(..self.withdrawn.len().saturating_sub(LIMIT));
    }
}
#[derive(Default, Clone, PartialEq, Serialize, Deserialize)]
struct Entry {
    // UI-only input; storage serializes Book independently of Board.
    #[serde(skip)]
    local_question: Option<model::local_analysis::Text>,
    // Raw text belongs only to this revision, never to a durable turn or
    // the all-cases status response.
    #[serde(skip)]
    final_text: Option<FinalText>,
    #[serde(skip)]
    reset_at: u64,
    #[serde(skip)]
    comment_epoch: Option<u64>,
    record: Record,
    source: String,
    binding: protocol::Binding,
}
impl Entry {
    fn display_scope(&self, b: &Board, id: &str) -> bool {
        self.reset_at == b.model.reset_at
            && b.config.onboarded
            && !b.unconfirmed.cases.contains_key(id)
            && b.cases
                .get(id)
                .is_some_and(|c| c.comment_epoch == self.comment_epoch)
    }
    fn final_scope(&self, b: &Board, id: &str) -> bool {
        self.display_scope(b, id) && matches!(self.record.state.as_str(), "received" | "done")
    }
}
#[derive(Default, Clone, PartialEq, Serialize, Deserialize)]
struct Record {
    // Availability only, set on a live status copy. The raw reply is read
    // through a separate per-revision command.
    #[serde(skip_deserializing, skip_serializing_if = "std::ops::Not::not")]
    has_final: bool,
    revision: u64,
    round: u64,
    state: String,
    note: String,
    question: String,
    at: u64,
    reviewed: bool,
    turns: Vec<Turn>,
}
#[derive(Clone, PartialEq, Serialize, Deserialize)]
struct Turn {
    #[serde(skip)]
    evidence_only: bool,
    #[serde(skip)]
    proofs: Vec<VerifiedQuote>,
    question: String,
    conclusion: String,
    evidence: Vec<String>,
    gaps: Vec<String>,
    next: String,
    tools: Vec<String>,
    at: u64,
    round: u64,
    model: String,
    agent: String,
}

#[derive(Serialize)]
pub(super) struct Status {
    environment: Option<Environment>,
    records: BTreeMap<String, Record>,
    error: String,
}

#[derive(Default)]
struct Link {
    current: Option<(Arc<Runtime>, Environment)>,
    error: String,
}
#[derive(Default)]
enum Startup {
    #[default]
    Idle,
    Checking(Arc<Runtime>),
    Stopped,
}
#[derive(Default)]
pub(super) struct Hub {
    link: Mutex<Link>,
    startup: Mutex<Startup>,
    // Serializes the short reservation against environment replacement.
    // Network requests never hold the board lock.
    closing: Mutex<bool>,
}

pub(super) fn busy(b: &Board) -> bool {
    b.investigations
        .records
        .values()
        .any(|e| e.record.state == "running")
        || (b.model.analysis_engine == "opencode"
            && b.model.cloud_chat
            && (!b.model.question.is_empty()
                || b.model.executing.is_some()
                || model::human::waiting(b)))
}

pub(super) fn active_ticket(b: &Board, id: &str) -> bool {
    b.investigations
        .records
        .get(id)
        .is_some_and(|e| e.record.state == "running")
}

fn visible(c: &Case) -> bool {
    !c.alert && !c.unlisted && model::control::visible(c)
}
pub(super) fn source(b: &Board, id: &str, t: u64) -> Option<String> {
    let c = b.cases.get(id)?;
    if !b.model.enabled
        || !visible(c)
        || c.closed
        || !model::dispatch::source_current(b, c, t)
        || !b.jira_error.is_empty()
        || (b.unknown && !b.model.company)
    {
        return None;
    }
    // Emit the same JSON array as existing persisted bindings directly to
    // the digest. Rechecking a source must not copy the case description.
    let mut stamp = Sha256::new();
    serde_json::to_writer(
        &mut stamp,
        &(
            b.model.company,
            id,
            &c.assignee,
            c.opened,
            c.updated,
            &c.source_version,
            &c.title,
            &c.description,
            &c.service,
            &c.env,
            c.severity,
        ),
    )
    .ok()?;
    Some(format!("{:x}", stamp.finalize()))
}

pub(super) fn reconcile(b: &mut Board, t: u64, restart: bool) {
    let mut book = std::mem::take(&mut b.investigations);
    book.continuations.retain(|id, c| {
        b.unconfirmed.cases.contains_key(id) || source(b, id, t).as_deref() == Some(&c.source)
    });
    book.records.retain(|id, e| {
        if restart || !e.final_scope(b, id) {
            e.final_text = None;
        }
        if restart || !e.display_scope(b, id) {
            e.local_question = None;
        }
        let r = &mut e.record;
        if restart && r.state == "running" {
            if e.binding.message.is_empty() {
                r.state = "failed".into();
                r.note = "上次派工在送出前中斷，請另開一輪".into();
            } else {
                r.state = "interrupted".into();
                r.note = INTERRUPTED.into();
            }
        }
        if b.unconfirmed.cases.contains_key(id) {
            return true;
        }
        if b.cases.get(id).is_none_or(|c| !visible(c)) {
            return false;
        }
        if r.state != "stale" && source(b, id, t).as_deref() != Some(&e.source) {
            e.local_question = None;
            e.final_text = None;
            r.state = "stale".into();
            r.reviewed = false;
            r.note = EXPIRED.into();
            e.binding = Default::default();
        }
        true
    });
    b.investigations = book;
}

impl Environment {
    fn ready(&self) -> Result<(), String> {
        if !self.connected
            || self.agent.is_empty()
            || (!self.model.contains('/') && self.dynamic_models.is_empty())
        {
            return Err("請先確認 OpenCode 的預設 Agent、模型及登入狀態".into());
        }
        Ok(())
    }
}

impl Hub {
    pub(super) fn shutdown(&self) {
        // Interrupt a cold MCP inventory before waiting for the check to
        // release the closing guard. Never hold both locks while waiting.
        let pending = {
            let mut state = self.startup.lock().unwrap_or_else(|e| e.into_inner());
            std::mem::replace(&mut *state, Startup::Stopped)
        };
        if let Startup::Checking(rt) = pending {
            rt.shutdown();
        }
        let mut closing = self.closing.lock().unwrap_or_else(|e| e.into_inner());
        *closing = true;
        self.disconnect();
    }
    fn disconnect(&self) {
        if let Ok(mut link) = self.link.lock() {
            if let Some((rt, _)) = link.current.take() {
                rt.shutdown();
            }
        }
    }
    fn status(&self, app: &App) -> Result<Status, String> {
        let link = self.link.lock().map_err(|_| LOCK)?;
        let b = app.board.lock().map_err(|_| LOCK)?;
        let environment = link.current.as_ref().map(|(_, env)| env.clone());
        let records = b
            .investigations
            .records
            .iter()
            .filter(|(id, _)| b.cases.get(*id).is_some_and(visible))
            .map(|(id, e)| {
                let mut r = e.record.clone();
                r.has_final = model::final_text::saved_native(&b, id, r.revision).is_some();
                if e.display_scope(&b, id) && source(&b, id, now()).as_deref() == Some(&e.source) {
                    r.has_final |= e.final_scope(&b, id)
                        && e.final_text.as_ref().is_some_and(FinalText::current);
                    if let Some(q) = &e.local_question {
                        r.question = q.as_str().to_owned();
                        if r.state == "done" {
                            if let Some(turn) =
                                r.turns.last_mut().filter(|turn| turn.round == r.round)
                            {
                                turn.question = q.as_str().to_owned();
                            }
                        }
                    }
                }
                (id.clone(), r)
            })
            .collect();
        Ok(Status {
            environment,
            records,
            error: link.error.clone(),
        })
    }
    fn check(&self, app: &App, path: Option<&str>) -> Result<Status, String> {
        let closing = self
            .closing
            .try_lock()
            .map_err(|_| "正在檢查 OpenCode 環境")?;
        if *closing {
            return Err("程式即將關閉".into());
        }
        {
            let b = app.board.lock().map_err(|_| LOCK)?;
            if !b.model.enabled {
                return Err("請先開啟值班工作區".into());
            }
            if busy(&b) {
                return Err("請等目前的 OpenCode 查案結束後再重新檢查".into());
            }
        }
        self.detect(path)?;
        self.status(app)
    }
    fn inspect_startup(&self, rt: Arc<Runtime>) -> Result<(Arc<Runtime>, Environment), String> {
        {
            let mut state = self.startup.lock().map_err(|_| LOCK)?;
            if matches!(*state, Startup::Stopped) {
                return Err("程式即將關閉".into());
            }
            *state = Startup::Checking(rt.clone());
        }
        let info = rt.inspect_installation();
        let mut state = self.startup.lock().map_err(|_| LOCK)?;
        if matches!(*state, Startup::Stopped) {
            return Err("程式即將關閉".into());
        }
        *state = Startup::Idle;
        info.map(|env| (rt, env))
    }

    // The closing guard serializes startup, explicit reprobes and shutdown.
    fn detect(&self, path: Option<&str>) -> Result<(), String> {
        self.disconnect();
        let detected = Runtime::start(path).and_then(|rt| self.inspect_startup(Arc::new(rt)));
        *self.link.lock().map_err(|_| LOCK)? = match detected {
            Ok(pair) => Link {
                current: Some(pair),
                error: String::new(),
            },
            Err(error) => Link {
                current: None,
                error,
            },
        };
        Ok(())
    }
    fn act(
        &self,
        app: Arc<App>,
        op: &str,
        id: &str,
        question: &str,
        revision: u64,
    ) -> Result<Status, String> {
        match op {
            "cancel" | "review" => {
                app.change(|b| {
                    let fresh = source(b, id, now());
                    let e = b.investigations.records.get_mut(id).ok_or(CHANGED)?;
                    let r = &mut e.record;
                    if r.revision != revision {
                        return Err(CHANGED.into());
                    }
                    if op == "cancel" && r.state == "running" {
                        e.local_question = None;
                        r.state = "cancelled".into();
                        r.note = "已取消本案，後續結果不會採用".into();
                        r.at = now();
                    } else if op == "review"
                        && r.state == "done"
                        && fresh.as_deref() == Some(&e.source)
                        && !r.reviewed
                    {
                        r.reviewed = true;
                        r.note = "已人工覆核，未寫回工單".into();
                    } else {
                        return Err(CHANGED.into());
                    }
                    Ok(())
                })?;
            }
            "start" | "follow" | "recover" => {
                let closing = self
                    .closing
                    .try_lock()
                    .map_err(|_| "請等 OpenCode 環境檢查完成")?;
                if *closing {
                    return Err("程式即將關閉".into());
                }
                let (runtime, env) = self
                    .link
                    .lock()
                    .map_err(|_| LOCK)?
                    .current
                    .clone()
                    .ok_or("請先檢查 OpenCode 環境")?;
                let mut job = None;
                app.change(|b| {
                    if b.model.company && op != "recover" {
                        return Err("請由主 Agent 調查這張 Ticket，舊版入口僅供核對紀錄".into());
                    }
                    job = Some(reserve(b, op, id, question, revision, &env, now())?);
                    Ok(())
                })?;
                let job = job.ok_or(CHANGED)?;
                let worker = app.clone();
                std::thread::spawn(move || job.run(&worker, &runtime));
            }
            _ => return Err("不支援的查案操作".into()),
        }
        self.status(&app)
    }
}

struct Job {
    id: String,
    revision: u64,
    binding: protocol::Binding,
    prompt: Option<String>,
    question: String,
    round: u64,
}

fn reserve(
    b: &mut Board,
    op: &str,
    id: &str,
    question: &str,
    revision: u64,
    env: &Environment,
    t: u64,
) -> Result<Job, String> {
    env.ready()?;
    let current = source(b, id, t).ok_or(EXPIRED)?;
    if model::ticket::reserved(b, id) {
        return Err("主 Agent 正在處理這張 Ticket，請先等待或取消調查".into());
    }
    let c = &b.cases[id];
    let old = b.investigations.records.get(id);
    if old.map_or(0, |e| e.record.revision) != revision {
        return Err(CHANGED.into());
    }
    if old.is_some_and(|e| e.record.state == "running") {
        return Err("此單正在查證，請勿重複派工".into());
    }
    if b.investigations
        .records
        .values()
        .filter(|e| e.record.state == "running")
        .count()
        >= MAX_JOBS
    {
        return Err("目前有五張工單查證中，請稍候".into());
    }
    let mut e = old.cloned().unwrap_or_default();
    let r = &mut e.record;
    let recovering = op == "recover";
    if op != "start" {
        if e.source != current {
            return Err(EXPIRED.into());
        }
        if recovering {
            if r.state != "interrupted" || e.binding.session.is_empty() {
                return Err("找不到可核對的原任務，請另開一輪".into());
            }
        } else if op != "follow" || r.state != "done" {
            return Err(CHANGED.into());
        } else if r.turns.iter().filter(|turn| turn.round == r.round).count() >= MAX_TURNS {
            return Err("本輪已查證六次，請另開一輪".into());
        }
    }
    // A manual follow-up to an evidence-only turn starts a clean session
    // after the same ownership, revision and source checks as any follow-up.
    if op == "start" || (op == "follow" && e.binding.session.is_empty()) {
        r.round += 1;
        e.source = current;
        e.binding = protocol::Binding::new()?;
    }
    let prompt = if recovering {
        None
    } else {
        let scoped = |text: &str| model::dispatch::within_ticket(b, id, text, t);
        model::dispatch::native_target(b, id, question, None, t)?;
        if model::workspace::has_row_reference(question) {
            return Err("請保留本案分析範圍，未送出".into());
        }
        let text = model::local_analysis::Text::parse(question)?;
        let body = protocol::local_analysis_prompt(c, &text, &scoped)?;
        r.question = LOCAL_RECEIPT.into();
        e.local_question = Some(text);
        if !model::dispatch::within_ticket(b, id, &body, t) {
            return Err("工單內容涉及其他案件，未送出查證".into());
        }
        Some(body)
    };
    b.investigations.serial += 1;
    e.final_text = None;
    e.reset_at = b.model.reset_at;
    e.comment_epoch = c.comment_epoch;
    r.revision = b.investigations.serial;
    r.at = t;
    r.reviewed = false;
    r.state = "running".into();
    r.note = if recovering {
        "核對原任務，不重新派工"
    } else {
        "主 Agent 已受理，正在核對查案環境"
    }
    .into();
    let job = Job {
        id: id.into(),
        revision: r.revision,
        binding: e.binding.clone(),
        prompt,
        question: r.question.clone(),
        round: r.round,
    };
    // A crash between reservation and receipt must not import the prior
    // answer as the answer to a new follow-up.
    if !recovering {
        e.binding.message.clear();
    }
    b.investigations.records.insert(id.into(), e);
    Ok(job)
}

impl Job {
    fn owns(&self, b: &Board) -> bool {
        b.investigations.records.get(&self.id).is_some_and(|e| {
            e.record.state == "running"
                && e.record.revision == self.revision
                && source(b, &self.id, now()).as_deref() == Some(&e.source)
        })
    }
    fn publish(&self, app: &App, f: impl FnOnce(&mut Entry)) -> Result<(), String> {
        app.change(|b| {
            if !self.owns(b) {
                return Err(CHANGED.into());
            }
            f(b.investigations.records.get_mut(&self.id).unwrap());
            if let Some(reply) = legacy_final(b, &self.id, self.revision).map(FinalView::from) {
                model::final_text::save_native(b, &self.id, self.revision, reply);
            }
            Ok(())
        })?;
        Ok(())
    }
    fn run(mut self, app: &App, rt: &Runtime) {
        let final_text = OnceCell::new();
        let result = self.execute(app, rt, &final_text);
        // Cancellation/reassignment wins races with a delayed response. Only
        // touch the private session opened for this worker, never a global one.
        // A failed read cannot tell us whether the provider finished. Keep
        // its receipt for recovery. An explicit stop applies on recovery too.
        if matches!(
            &result,
            Err(protocol::Failure::Stop(_) | protocol::Failure::Unavailable(_))
        ) && !self.binding.session.is_empty()
        {
            self.binding.abort_if_owned(rt);
        }
        let settled = self.publish(app, |e| self.settle(e, result, final_text.into_inner()));
        if settled.is_err() {
            // Time alone can expire an assignment. Complete reconciliation
            // even when no poll has arrived since the worker lost ownership.
            let _ = app.change(|_| Ok(()));
        }
    }
    fn settle(
        &self,
        e: &mut Entry,
        result: protocol::Result<Option<Turn>>,
        final_text: Option<FinalText>,
    ) {
        e.final_text = final_text.filter(FinalText::current);
        let r = &mut e.record;
        r.at = now();
        match result {
            Ok(candidate) => {
                if let Some(turn) = candidate.filter(|v| !v.evidence.is_empty()) {
                    if turn.evidence_only {
                        e.binding = Default::default();
                    }
                    r.turns.push(turn);
                    if r.turns.len() > 24 {
                        r.turns.remove(0);
                    }
                    r.note = "查案完成，請核對證據".into();
                    r.state = "done".into();
                    return;
                }
                e.binding = Default::default();
                r.note = "本輪沒有可核對的證據，也沒有可讀取的原文。".into();
                r.state = "failed".into();
            }
            Err(protocol::Failure::Stop(reason) | protocol::Failure::Unavailable(reason)) => {
                r.state = "failed".into();
                r.note = reason;
            }
            Err(protocol::Failure::Unknown) if e.binding.message.is_empty() => {
                r.state = "failed".into();
                r.note = "OpenCode 無法確認查案環境，未送出問題".into();
            }
            Err(protocol::Failure::Unknown) => {
                r.state = "interrupted".into();
                r.note = INTERRUPTED.into();
            }
        }
        if e.final_text.is_some() {
            r.state = "received".into();
            r.note = "本輪尚未查證，原文已保存在本機。".into();
        }
    }

    fn execute(
        &mut self,
        app: &App,
        rt: &Runtime,
        final_text: &OnceCell<FinalText>,
    ) -> protocol::Result<Option<Turn>> {
        let mut binding = self.binding.clone();
        let request = protocol::Request {
            final_text: Some(final_text),
            question: &self.question,
            round: self.round,
            prompt: self.prompt.as_deref(),
            sources: None,
            ticket: Some(&self.id),
            active: &|| app.board.lock().is_ok_and(|b| self.owns(&b)),
            scope: protocol::Scope {
                text: &|text| {
                    app.board
                        .lock()
                        .is_ok_and(|b| model::dispatch::within_ticket(&b, &self.id, text, now()))
                },
                target: &|key| {
                    app.board.lock().is_ok_and(|b| {
                        model::control::case_id(&b, key).is_ok_and(|actual| actual == self.id)
                    })
                },
            },
            checkpoint: &|binding| {
                self.publish(app, |e| {
                    e.binding = binding.clone();
                    e.record.note = "已派給 OpenCode，等待查案依據".into();
                })
            },
            progress: &|note| self.publish(app, |e| e.record.note = note.into()),
        };
        let result = request.execute(&mut binding, rt);
        self.binding = binding;
        result
    }
}

fn legacy_final<'a>(b: &'a Board, id: &str, revision: u64) -> Option<&'a FinalText> {
    let e = b.investigations.records.get(id)?;
    if e.record.revision != revision
        || !e.final_scope(b, id)
        || source(b, id, now()).as_deref() != Some(&e.source)
    {
        return None;
    }
    e.final_text.as_ref().filter(|v| v.current())
}

#[tauri::command]
pub(super) fn native_final_text(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Arc<App>>,
    id: String,
    revision: u64,
) -> Result<Option<FinalView>, String> {
    if !crate::final_receipt::main_window(&window) {
        return Err("本案回覆不可用".into());
    }
    let b = state.board.lock().map_err(|_| LOCK)?;
    Ok(legacy_final(&b, &id, revision)
        .map(FinalView::from)
        .or_else(|| model::final_text::saved_native(&b, &id, revision).cloned()))
}

#[tauri::command]
pub(super) fn native_route(
    state: tauri::State<Arc<App>>,
    id: String,
    question: String,
    page: Option<u64>,
) -> Result<Value, String> {
    let b = state.board.lock().map_err(|_| LOCK)?;
    let t = now();
    let (id, question) = model::dispatch::native_draft_target(&b, &id, &question, page, t)?;
    source(&b, &id, t).ok_or(EXPIRED)?;
    Ok(json!({"id":id,"question":question}))
}

#[tauri::command]
pub(super) fn native_ui_test() -> bool {
    crate::testing() && std::env::var("ADE_NATIVE_UI").as_deref() == Ok("1")
}

#[tauri::command]
pub(super) fn native_status(
    state: tauri::State<Arc<App>>,
    native: tauri::State<Arc<Hub>>,
) -> Result<Status, String> {
    native.status(&state)
}

#[tauri::command]
pub(super) async fn native_check(
    state: tauri::State<'_, Arc<App>>,
    native: tauri::State<'_, Arc<Hub>>,
    path: Option<String>,
) -> Result<Status, String> {
    let app = state.inner().clone();
    let hub = native.inner().clone();
    tauri::async_runtime::spawn_blocking(move || hub.check(&app, path.as_deref()))
        .await
        .map_err(|_| "無法檢查 OpenCode")?
}

#[tauri::command]
pub(super) fn native_action(
    state: tauri::State<Arc<App>>,
    native: tauri::State<Arc<Hub>>,
    op: String,
    id: String,
    question: String,
    revision: u64,
) -> Result<Status, String> {
    native.act(state.inner().clone(), &op, &id, &question, revision)
}

#[cfg(test)]
mod personal_input_tests;
