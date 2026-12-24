//! The assignment feed is host-owned. No free-form question, agent output
//! or incoming MCP text can change the selected tool or the active principal.
use super::Inventory;
use crate::diagnostics::{reject, Field, Rule};
use crate::domain::{Board, Case};
use crate::unified::Activity;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{collections::BTreeMap, sync::Arc, time::Duration};

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Config {
    pub tool: String,
    pub workspace: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub jira_browse_url: Option<String>,
}

impl Config {
    pub(super) fn valid(&self) -> bool {
        super::tool_name(&self.tool)
            && (1..=48).contains(&self.workspace.len())
            && self
                .workspace
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
            && !self.workspace.starts_with('-')
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Phase {
    Unconfigured,
    Loading,
    Ready,
    Partial,
    Unavailable,
    Denied,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub(crate) struct Status {
    state: Phase,
    at: u64,
    count: usize,
}

// Never expose the previous process's company data until a complete poll
// confirms the account and assignment. Keep it for unread state and drafts.
#[derive(Default, Clone, PartialEq)]
pub(crate) struct Cache {
    pub cases: BTreeMap<String, Case>,
    follows: BTreeMap<String, crate::model::follow::Follow>,
    messages: Vec<crate::agent::Message>,
}

fn remove_notices(b: &mut Board, id: &str) {
    let mentions = |s: &str| {
        s.split(|c: char| !c.is_ascii_alphanumeric() && c != '_' && c != '-')
            .any(|word| word == id)
    };
    for i in (0..b.notices.len()).rev() {
        if mentions(&b.notices[i]) {
            b.notices.remove(i);
            if i < b.notice_times.len() {
                b.notice_times.remove(i);
            }
        }
    }
    b.notifications.retain(|s| !mentions(s));
    b.journal.retain(|s| !mentions(s));
    b.audit.retain(|s| !mentions(s));
}

fn defer_cached(b: &mut Board) {
    let ids: Vec<_> = b
        .cases
        .values()
        .filter(|c| !c.alert)
        .map(|c| c.id.clone())
        .collect();
    if ids.is_empty() {
        return;
    }
    b.unconfirmed.messages = b.agent.messages.clone();
    for id in ids {
        let case = b.cases.remove(&id).unwrap();
        if let Some(follow) = b.model.follows.remove(&id) {
            b.unconfirmed.follows.insert(id.clone(), follow);
        }
        b.agent.forget(&id);
        remove_notices(b, &id);
        b.unconfirmed.cases.insert(id, case);
    }
    b.unconfirmed
        .messages
        .retain(|old| !b.agent.messages.contains(old));
}

// Called on a private copy when saving during an outage, or on the live
// board immediately before filtering the freshly confirmed assignments.
pub(crate) fn restore_overview(b: &mut Board) {
    b.model.follows.append(&mut b.unconfirmed.follows);
    let mut old = std::mem::take(&mut b.unconfirmed.messages);
    if !old.is_empty() {
        b.agent
            .messages
            .retain(|m| !old.iter().any(|saved| saved.number == m.number));
        old.append(&mut b.agent.messages);
        old.sort_by_key(|m| m.number);
        old.drain(..old.len().saturating_sub(32));
        b.agent.messages = old;
    }
}

pub(crate) fn fresh(b: &Board, t: u64) -> bool {
    b.model.company
        && b.assignments.as_ref().is_some_and(|s| {
            s.state == Phase::Ready && s.at > 0 && t.checked_sub(s.at).is_some_and(|age| age <= 90)
        })
}

pub(crate) fn stale(b: &Board, t: u64) -> bool {
    b.model.company
        && b.assignments
            .as_ref()
            .is_some_and(|s| s.state == Phase::Ready)
        && !fresh(b, t)
}

pub(crate) fn prepare(b: &mut Board) {
    if !b.model.company {
        b.assignments = None;
        return;
    }
    let configured = crate::profile::company().is_some_and(|c| c.assigned.is_some());
    let state = if configured {
        Phase::Loading
    } else {
        Phase::Unconfigured
    };
    defer_cached(b);
    b.jira_at = 0;
    b.assignments = Some(Status {
        state,
        at: 0,
        count: 0,
    });
    b.jira_error.clear();
}

pub(in crate::model) fn summary(b: &Board, t: u64) -> &'static str {
    match b.assignments.as_ref().map(|s| s.state) {
        Some(Phase::Loading) => "正在讀取公司工單",
        Some(Phase::Ready) if fresh(b, t) => "公司工單清單已核對",
        Some(Phase::Ready) => "公司工單清單已過期",
        Some(Phase::Partial) => "公司工單清單不完整",
        Some(Phase::Unavailable) => "公司工單來源尚未完成，請查看收單原因",
        Some(Phase::Denied) => "公司工單存取已拒絕",
        _ => "尚未設定公司工單來源",
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub(super) enum Failure {
    Transport,
    HttpRejected,
    Protocol,
    ToolFailed,
    Authentication,
    Unavailable,
    Partial,
    Denied,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Snapshot {
    workspace: String,
    complete: bool,
    total: usize,
    issues: Vec<Ticket>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Ticket {
    id: String,
    title: String,
    service: String,
    severity: u8,
    opened: u64,
    updated: u64,
    assigned_to_me: bool,
    open: bool,
    activity: Option<Interval>,
}

// The read-only adapter attests to authorship relative to its authenticated
// principal. No name, account identifier, comment body or tool text is needed.
#[derive(Debug, Deserialize, Default)]
#[serde(default, deny_unknown_fields)]
struct Interval {
    from: u64,
    through: u64,
    complete: bool,
    events: Vec<Event>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(default, deny_unknown_fields)]
struct Event {
    kind: String,
    actor: String,
    verified_actor: bool,
    public: bool,
    created: u64,
}

impl Ticket {
    fn activity(&self) -> Activity {
        let Some(window) = &self.activity else {
            return Activity::Absent;
        };
        if !window.complete
            || window.events.is_empty()
            || window.from < self.opened
            || window.from >= window.through
            || window.through != self.updated
        {
            return Activity::Other;
        }
        let mut latest = 0;
        for event in &window.events {
            if !event.verified_actor
                || !event.public
                || event.kind != "comment_added"
                || event.created <= window.from
                || event.created > window.through
            {
                return Activity::Other;
            }
            match event.actor.as_str() {
                "self" => (),
                "other" => latest = latest.max(event.created),
                _ => return Activity::Other,
            }
        }
        let from = window.from.to_string();
        if latest == 0 {
            Activity::OwnComment { from }
        } else {
            Activity::OtherPublic {
                from,
                at: latest,
                end: window.through,
            }
        }
    }
}

// Outside an active wait, a new public comment is an assignment update.
// It cannot reopen a completed wait or authorize a body preview.
#[derive(Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct AssignmentComment {
    from: u64,
    through: u64,
    at: u64,
    received: u64,
    prior_turns: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    prior_registration: Option<u64>,
}

impl AssignmentComment {
    fn observe(c: &Case, row: &Ticket, activity: &Activity, t: u64) -> Option<Self> {
        let Activity::OtherPublic { from, at, end } = activity else {
            return None;
        };
        if c.updated == 0
            || c.followup().is_some()
            || c.title != row.title
            || c.source_version != *from
        {
            return None;
        }
        Some(Self {
            from: c.updated,
            through: *end,
            at: *at,
            received: t,
            prior_turns: c.sessions.get("standard").map_or(0, |s| s.turns.len()),
            prior_registration: c.contact.as_ref().map(|r| r.at),
        })
    }

    // Starting, cancelling or failing a check doesn't mean the operator has
    // received a new answer. Ignore SOP lookups in the same session too.
    pub(crate) fn current(&self, c: &Case, t: u64) -> bool {
        c.followup().is_none()
            && self.prior_registration == c.contact.as_ref().map(|r| r.at)
            && self
                .prior_registration
                .is_none_or(|registered| registered > 0 && registered < self.at)
            && !c.alert
            && !c.closed
            && !c.unlisted
            && crate::model::control::visible(c)
            && c.signal.as_ref().is_some_and(|s| s.origin == "Jira")
            && c.opened <= self.from
            && self.from < self.at
            && self.at <= self.through
            && self.through == c.updated
            && self.through.to_string() == c.source_version
            && self.through <= self.received
            && self.received <= t
            && c.sessions
                .get("standard")
                .map_or(self.prior_turns == 0, |s| {
                    s.turns
                        .get(self.prior_turns..)
                        .is_some_and(|added| added.iter().all(|turn| turn.sop))
                })
    }

    fn matches(&self, activity: &Activity) -> bool {
        match activity {
            Activity::Absent => true,
            Activity::OtherPublic { from, at, end } => {
                *from == self.from.to_string() && *at == self.at && *end == self.through
            }
            _ => false,
        }
    }
}

pub(crate) fn valid_id(value: &str) -> bool {
    !value.starts_with("KUMA-") && valid_case_id(value)
}

// Reserved monitoring IDs are valid case targets, but never Jira assignments.
// This syntax is only for identifier fields, not for words in a question.
pub(crate) fn valid_case_id(value: &str) -> bool {
    let Some((project, n)) = value.split_once('-') else {
        return false;
    };
    value.len() <= 64
        && project.starts_with(|c: char| c.is_ascii_uppercase())
        && project
            .bytes()
            .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_')
        && !n.is_empty()
        && !n.starts_with('0')
        && n.bytes().all(|b| b.is_ascii_digit())
}

type List = BTreeMap<String, Ticket>;

fn decode(result: Value, workspace: &str, t: u64) -> Result<List, Failure> {
    use Failure::*;
    // Explicit evidence of a different principal takes precedence over a
    // transient error. Retaining a cached list would expose the old scope.
    let data = &result["structuredContent"];
    if data.get("workspace").is_some_and(|v| v != workspace)
        || data["issues"]
            .as_array()
            .is_some_and(|rows| rows.iter().any(|r| r["assigned_to_me"] == false))
    {
        let _field = Field::child("structuredContent");
        reject(Rule::S001);
        return Err(Denied);
    }
    if result.get("isError").is_some_and(|v| v != false) {
        let _field = Field::child("isError");
        reject(Rule::F007);
        return Err(ToolFailed);
    }
    if !result["nextCursor"].is_null() {
        let _field = Field::child("nextCursor");
        reject(Rule::F003);
        return Err(Partial);
    }
    // Serde also accepts positional arrays for structs. Attestations require
    // named fields so booleans cannot accidentally trade places.
    let _field = Field::child("structuredContent");
    for row in data["issues"].as_array().ok_or_else(|| {
        let _field = Field::child("issues");
        reject(Rule::F003);
        Partial
    })? {
        let _field = Field::child("issues");
        let _item = Field::child("[*]");
        let a = &row["activity"];
        if !row.is_object()
            || (!a.is_null() && !a.is_object())
            || a["events"]
                .as_array()
                .is_some_and(|events| events.iter().any(|e| !e.is_object()))
        {
            reject(Rule::F003);
            return Err(Partial);
        }
    }
    let page: Snapshot = serde_json::from_value(data.clone()).map_err(|_| {
        reject(Rule::F003);
        Partial
    })?;
    if page.workspace != workspace {
        reject(Rule::S001);
        return Err(Denied);
    }
    if !page.complete || page.total != page.issues.len() || page.total > 250 {
        reject(Rule::F003);
        return Err(Partial);
    }
    let mut rows = List::new();
    for row in page.issues {
        let _field = Field::child("issues");
        let _item = Field::child("[*]");
        if !row.assigned_to_me {
            reject(Rule::S001);
            return Err(Denied);
        }
        if !row.open
            || !valid_id(&row.id)
            || !(1..=5).contains(&row.severity)
            || row.opened == 0
            || row.opened > row.updated
            || row.updated > t
            || [
                ("id", &row.id),
                ("title", &row.title),
                ("service", &row.service),
            ]
            .iter()
            .any(|(name, text)| {
                let _field = Field::child(name);
                text.trim().is_empty()
                    || text.trim() != text.as_str()
                    || text.chars().count() > 160
                    || text.chars().any(char::is_control)
                    || (*name == "id" && crate::privacy::check_text(text).is_err())
            })
            || rows.insert(row.id.clone(), row).is_some()
        {
            reject(Rule::F003);
            return Err(Partial);
        }
    }
    Ok(rows)
}

fn poll(g: &Inventory<'_>, cfg: &Config) -> Result<List, Failure> {
    use crate::diagnostics::{Reason, Run, Stage};
    let mut run = Run::new();
    run.begin(Stage::JiraRead);
    let _context = run.context();
    let _field = Field::root(Stage::JiraRead, "inventory");
    let result = poll_inner(g, cfg);
    match &result {
        Ok(_) => run.success(Stage::JiraRead),
        Err(
            Failure::Unavailable | Failure::Transport | Failure::HttpRejected | Failure::Protocol,
        ) => run.fail(Reason::Unavailable),
        Err(Failure::ToolFailed) => run.fail(Reason::ToolFailed),
        Err(Failure::Partial) => run.fail(Reason::FormatUnsupported),
        Err(Failure::Denied | Failure::Authentication) => run.fail(Reason::Rejected),
    }
    result
}

fn poll_inner(g: &Inventory<'_>, cfg: &Config) -> Result<List, Failure> {
    let schema = g.read_tool(&cfg.tool)?;
    if schema["type"] != "object"
        || schema
            .get("properties")
            .is_some_and(|v| !v.as_object().is_some_and(|p| p.is_empty()))
        || schema
            .get("required")
            .is_some_and(|v| !v.as_array().is_some_and(|r| r.is_empty()))
    {
        return Err(Failure::Denied);
    }
    let result = g.request(json!({"jsonrpc":"2.0","id":3,"method":"tools/call",
        "params":{"name":cfg.tool,"arguments":{}}}))?;
    decode(result, &cfg.workspace, crate::now())
}

fn withdraw(b: &mut Board, keep: &List) {
    let gone: Vec<_> = b
        .cases
        .values()
        .filter(|c| !c.alert && !keep.contains_key(&c.id))
        .map(|c| c.id.clone())
        .collect();
    for id in gone {
        if let Some(c) = b.cases.remove(&id) {
            b.investigations.remember_withdrawal(&c);
        }
        b.model.follows.remove(&id);
        b.agent.forget(&id);
        remove_notices(b, &id);
        b.model.queued.retain(|q| !q.sent.cases.contains(&id));
    }
}

// Validate the whole set before touching the board. A partial reply cannot
// close, reassign or roll back even one previously confirmed ticket.
fn merge(b: &mut Board, rows: List, t: u64) -> Result<(), Failure> {
    for (id, row) in &rows {
        if let Some(c) = b.cases.get(id).or_else(|| b.unconfirmed.cases.get(id)) {
            if c.alert
                || c.opened != row.opened
                || c.updated > row.updated
                || (c.updated == row.updated
                    && (c.title != row.title
                        || c.service != row.service
                        || c.severity != row.severity))
            {
                return Err(Failure::Partial);
            }
        }
    }
    restore_overview(b);
    b.cases.append(&mut b.unconfirmed.cases);
    withdraw(b, &rows);
    let count = rows.len();
    for (id, row) in rows {
        let c = b.cases.entry(id.clone()).or_insert_with(|| Case {
            id: id.clone(),
            opened: row.opened,
            assignee: "demo".into(),
            signal: Some(crate::unified::Signal {
                origin: "Jira".into(),
                owner: id.clone(),
                symptom: String::new(),
            }),
            sources: vec!["Jira".into()],
            ..Default::default()
        });
        // This feed is metadata-only. It never authorizes a body preview.
        c.comment_epoch = None;
        let version = row.updated.to_string();
        let activity = if c.severity == row.severity
            && c.service == row.service
            && c.source_version == c.updated.to_string()
        {
            row.activity()
        } else {
            Activity::Other
        };
        // A corrected interval can revoke the classification without creating
        // another notification. A replay cannot rearm an already handled one.
        if row.updated != c.updated {
            c.assignment_comment = AssignmentComment::observe(c, &row, &activity, t);
        } else if c
            .assignment_comment
            .as_ref()
            .is_some_and(|m| !m.matches(&activity))
        {
            c.assignment_comment = None;
        }
        // Unlike the lab feed, updated is also the monotonic polling cursor.
        // Advance it for an operator comment, not just for material changes.
        if activity.apply_activity(c, &row.title, &version, row.updated) {
            c.updated = row.updated;
            if !c.changed {
                continue;
            }
        } else if c.updated == row.updated {
            continue;
        }
        if c.updated != 0 {
            c.reply_comment = activity.reply_comment(c, &row.title, &version, t);
            c.reply_base = None;
            c.changed = true;
            b.model.follows.remove(&id);
            for session in c.sessions.values_mut().filter(|s| s.state == "running") {
                session.state = "cancelled".into();
                session.stream = None;
            }
        }
        c.updated = row.updated;
        c.source_version = version;
        c.title = row.title;
        c.service = row.service;
        c.severity = row.severity;
    }
    b.jira_error.clear();
    b.jira_at = t;
    b.assignments = Some(Status {
        state: Phase::Ready,
        at: t,
        count,
    });
    Ok(())
}

fn apply(b: &mut Board, result: Result<List, Failure>, t: u64) {
    if let Err(reason) = result.and_then(|rows| merge(b, rows, t)) {
        let (state, message) = match reason {
            Failure::Partial => (
                Phase::Partial,
                "收單格式／完整性未確認 [SOURCE_PARTIAL]；請核對清單契約與分頁，未新增查案。",
            ),
            Failure::Unavailable => (
                Phase::Unavailable,
                "收單來源尚未可用 [SOURCE_UNAVAILABLE]；請核對本機來源設定，未確認連線根因。",
            ),
            Failure::Transport => (
                Phase::Unavailable,
                "收單未收到有效 HTTP 回應 [SOURCE_TRANSPORT]；請核對本機來源連線與等待狀態。",
            ),
            Failure::HttpRejected => (
                Phase::Unavailable,
                "收單來源回傳非預期 HTTP 狀態 [SOURCE_HTTP_STATUS]；請在來源端核對，未推測原因。",
            ),
            Failure::Protocol => (
                Phase::Unavailable,
                "收單協定回條未確認 [SOURCE_PROTOCOL]；請核對 MCP 版本與回應契約。",
            ),
            Failure::ToolFailed => (
                Phase::Unavailable,
                "收單工具回報應用層錯誤 [SOURCE_TOOL_FAILED]；未當作已取得清單，請核對來源工具。",
            ),
            Failure::Denied | Failure::Authentication => {
                // A denial can be the first poll after a restart. Do not
                // restore those cached Tickets or their conversations.
                for c in b.unconfirmed.cases.values() {
                    b.investigations.remember_withdrawal(c);
                }
                b.unconfirmed = Cache::default();
                withdraw(b, &List::new());
                b.jira_at = 0;
                (
                    Phase::Denied,
                    if reason == Failure::Authentication {
                        "收單來源回報 401／403 [SOURCE_AUTH]；已撤回未確認清單，請核對登入與讀取權限。"
                    } else {
                        "收單權限或來源資格未確認 [SOURCE_DENIED]；已撤回未確認清單，請核對分派範圍與唯讀工具設定。"
                    },
                )
            }
        };
        b.jira_error = message.into();
        b.assignments = Some(Status {
            state,
            at: b.jira_at,
            count: b.cases.values().filter(|c| !c.alert).count(),
        });
    }
    crate::model::follow::tick(b, t);
}

pub(crate) fn start(app: Arc<crate::App>, cfg: &'static super::Config) {
    let Some(source) = cfg.assigned.as_ref() else {
        return;
    };
    std::thread::spawn(move || {
        let test = crate::testing();
        let client = Inventory::with_timeout(cfg, Duration::from_secs(if test { 15 } else { 5 }));
        loop {
            // Network I/O never holds the board lock. One poller per workspace.
            let result = poll(&client, source);
            if app
                .change(|b| {
                    apply(b, result, crate::now());
                    Ok(())
                })
                .is_err()
            {
                eprintln!("公司工單清單無法保存");
            }
            std::thread::sleep(Duration::from_secs(if test { 1 } else { 30 }));
        }
    });
}

pub(crate) fn fixture_poll(b: &mut Board, payload: Value, workspace: &str, t: u64) {
    apply(b, decode(payload, workspace, t), t);
}

#[cfg(test)]
mod tests;
