//! Opt-in, process-local diagnostics. No API accepts payloads or error strings.
use serde::Serialize;
use std::{collections::BTreeMap, io::Read, sync::Mutex, time::Instant};

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Stage {
    JiraRead,
    Runtime,
    Dispatch,
    ModelWait,
    HumanInput,
    CurrentRead,
    History,
    Sop,
    Receipt,
    Validation,
    Evidence,
    Output,
    Delivery,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Status {
    Started,
    Success,
    Skipped,
    Failed,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub(crate) enum Reason {
    Begin,
    Ok,
    NotObserved,
    Unavailable,
    Timeout,
    Rejected,
    FormatUnsupported,
    FormatUnclassified,
    ReferenceIsolated,
    EvidenceMissing,
    ScopeRejected,
    ToolFailed,
}
#[derive(Clone, Serialize)]
struct Event {
    field_path: Option<String>,
    rule_id: Option<Rule>,
    stage: Stage,
    status: Status,
    elapsed_ms: u64,
    reason: Reason,
}
#[derive(Clone, Serialize)]
struct Record {
    run_id: String,
    events: Vec<Event>,
    first_failure: Option<Stage>,
    #[serde(skip)]
    starts: BTreeMap<Stage, Instant>,
}
#[derive(Default)]
struct Store {
    enabled: bool,
    generation: u64,
    runs: Vec<Record>,
}
static STORE: Mutex<Store> = Mutex::new(Store {
    enabled: false,
    generation: 0,
    runs: Vec::new(),
});
#[derive(Serialize)]
pub(crate) struct Snapshot {
    enabled: bool,
    runs: Vec<Record>,
}
#[tauri::command]
pub(crate) fn safe_diagnostics(enabled: Option<bool>) -> Snapshot {
    let mut s = STORE.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(enabled) = enabled {
        if enabled != s.enabled {
            s.generation += 1;
            s.runs.clear();
            s.enabled = enabled;
        }
    }
    Snapshot {
        enabled: s.enabled,
        runs: s.runs.clone(),
    }
}

thread_local! { static CONTEXT: std::cell::RefCell<Option<(String,u64)>> = const { std::cell::RefCell::new(None) }; }
pub(crate) struct Context(Option<(String, u64)>);
impl Drop for Context {
    fn drop(&mut self) {
        CONTEXT.with(|c| *c.borrow_mut() = self.0.take());
    }
}
pub(crate) struct Run {
    id: Option<String>,
    generation: u64,
    starts: BTreeMap<Stage, Instant>,
    active: Option<Stage>,
}
impl Run {
    pub(crate) fn new() -> Self {
        let mut s = STORE.lock().unwrap_or_else(|e| e.into_inner());
        let mut run = Self {
            id: None,
            generation: s.generation,
            starts: BTreeMap::new(),
            active: None,
        };
        if !s.enabled {
            return run;
        }
        if let Some((id, generation)) = CONTEXT.with(|c| c.borrow().clone()) {
            if generation == s.generation {
                run.id = Some(id);
                return run;
            }
        }
        let mut bytes = [0u8; 12];
        if std::fs::File::open("/dev/urandom")
            .and_then(|mut f| f.read_exact(&mut bytes))
            .is_err()
        {
            return run;
        }
        let id: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
        if s.runs.len() >= 20 {
            s.runs.remove(0);
        }
        s.runs.push(Record {
            run_id: id.clone(),
            events: vec![],
            first_failure: None,
            starts: BTreeMap::new(),
        });
        run.id = Some(id);
        run
    }
    pub(crate) fn has_failure(&self) -> bool {
        let Some(id) = &self.id else {
            return false;
        };
        STORE
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .runs
            .iter()
            .any(|r| &r.run_id == id && r.first_failure.is_some())
    }
    pub(crate) fn recording(&self) -> bool {
        self.id.is_some()
    }
    pub(crate) fn context(&self) -> Context {
        let next = self.id.clone().map(|id| (id, self.generation));
        Context(CONTEXT.with(|c| c.replace(next)))
    }
    pub(crate) fn event(&mut self, stage: Stage, status: Status, reason: Reason) {
        self.detail(stage, status, reason, None, None);
    }
    fn detail(
        &mut self,
        stage: Stage,
        status: Status,
        reason: Reason,
        field_path: Option<String>,
        rule_id: Option<Rule>,
    ) {
        let Some(id) = &self.id else {
            return;
        };
        self.starts.entry(stage).or_insert_with(Instant::now);
        let mut s = STORE.lock().unwrap_or_else(|e| e.into_inner());
        if !s.enabled || self.generation != s.generation {
            return;
        }
        let Some(r) = s.runs.iter_mut().find(|r| &r.run_id == id) else {
            return;
        };
        if (rule_id.is_none()
            && r.events.iter().any(|e| {
                e.stage == stage
                    && e.status == status
                    && e.reason == reason
                    && e.field_path == field_path
                    && e.rule_id == rule_id
            }))
            || r.events.len() >= 96
        {
            return;
        }
        if status == Status::Failed && r.first_failure.is_none() {
            r.first_failure = Some(stage);
        }
        let elapsed = r
            .starts
            .entry(stage)
            .or_insert_with(Instant::now)
            .elapsed()
            .as_millis()
            .min(u64::MAX as u128) as u64;
        r.events.push(Event {
            field_path,
            rule_id,
            stage,
            status,
            elapsed_ms: elapsed,
            reason,
        });
    }
    pub(crate) fn begin(&mut self, stage: Stage) {
        self.active = Some(stage);
        self.event(stage, Status::Started, Reason::Begin);
    }
    pub(crate) fn success(&mut self, stage: Stage) {
        self.event(stage, Status::Success, Reason::Ok);
    }
    pub(crate) fn fail(&mut self, reason: Reason) {
        if let Some(stage) = self.active {
            self.event(stage, Status::Failed, reason);
        }
    }
    pub(crate) fn skip_unseen(&mut self, stages: &[Stage]) {
        for stage in stages {
            let seen = self.id.as_ref().is_some_and(|id| {
                STORE
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .runs
                    .iter()
                    .any(|r| &r.run_id == id && r.starts.contains_key(stage))
            });
            if !seen {
                self.event(*stage, Status::Skipped, Reason::NotObserved);
            }
        }
    }
}

#[cfg(test)]
pub(crate) static TEST_LOCK: Mutex<()> = Mutex::new(());
#[cfg(test)]
impl Run {
    pub(crate) fn test_record(&self) -> serde_json::Value {
        let s = STORE.lock().unwrap();
        serde_json::to_value(
            s.runs
                .iter()
                .find(|r| Some(&r.run_id) == self.id.as_ref())
                .unwrap(),
        )
        .unwrap()
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn follow_only_transfers_changes_and_clears_on_disable() {
        let _guard = TEST_LOCK.lock().unwrap();
        safe_diagnostics(Some(false));
        safe_diagnostics(Some(true));
        let mut run = Run::new();
        let id = run.id.clone().unwrap();
        run.begin(Stage::Sop);
        let (cursor, first) = changed_runs(&Cursor::new());
        assert!(first.runs.iter().any(|r| r.run_id == id));
        assert!(!changed_runs(&cursor).1.runs.iter().any(|r| r.run_id == id));
        run.fail(Reason::ScopeRejected);
        let (cursor, second) = changed_runs(&cursor);
        assert!(second
            .runs
            .iter()
            .any(|r| r.run_id == id && r.first_failure == Some(Stage::Sop)));
        for _ in 0..22 {
            Run::new();
        }
        let (latest, _) = changed_runs(&cursor);
        assert_eq!(latest.len(), 20);
        assert!(!latest.contains_key(&id));
        safe_diagnostics(Some(false));
        let (end, off) = changed_runs(&latest);
        assert!(end.is_empty() && !off.enabled && off.runs.is_empty());
    }

    #[test]
    fn optional_bounded_allowlist_and_first_failure() {
        let _guard = TEST_LOCK.lock().unwrap();
        safe_diagnostics(Some(false));
        let mut off = Run::new();
        off.begin(Stage::Output);
        assert!(off.id.is_none());
        safe_diagnostics(Some(true));
        let mut r = Run::new();
        let id = r.id.clone().unwrap();
        r.begin(Stage::History);
        r.fail(Reason::ToolFailed);
        r.begin(Stage::Output);
        r.fail(Reason::Rejected);
        for _ in 0..200 {
            r.fail(Reason::Rejected);
        }
        let snapshot = safe_diagnostics(None);
        let record = snapshot.runs.iter().find(|r| r.run_id == id).unwrap();
        assert_eq!(record.first_failure, Some(Stage::History));
        assert_eq!(record.events.len(), 4);
        let json = serde_json::to_value(record).unwrap();
        assert_eq!(json.as_object().unwrap().len(), 3);
        for e in json["events"].as_array().unwrap() {
            assert_eq!(e.as_object().unwrap().len(), 6);
        }
        assert_eq!(id.len(), 24);
        assert!(id.bytes().all(|b| b.is_ascii_hexdigit()));
        safe_diagnostics(Some(false));
        r.fail(Reason::FormatUnsupported);
        assert!(safe_diagnostics(None).runs.is_empty());
    }
}

// Only literal schema segments survive this constructor. Never retain unknown keys.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub(crate) enum Rule {
    P001,
    P003,
    P004,
    P005,
    P006,
    F001,
    F002,
    F003,
    F004,
    F005,
    F006,
    F007,
    S001,
    S002,
    E001,
    E002,
    E003,
}
thread_local! {
    static FIELD: std::cell::RefCell<Option<(Stage,String)>> = const { std::cell::RefCell::new(None) };
    static MUTED: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}
pub(crate) struct Field(Option<(Stage, String)>);
impl Field {
    pub(crate) fn root(stage: Stage, root: &'static str) -> Self {
        let root = match root {
            "input" => "input",
            "source" => "source",
            "output" => "output",
            "receipt" => "receipt",
            "inventory" => "inventory",
            _ => "<field>",
        };
        Self(FIELD.with(|f| f.replace(Some((stage, root.into())))))
    }
    pub(crate) fn child(key: &str) -> Self {
        let segment = match key {
            "id" | "key" | "ticket_id" | "ticketId" | "issueKey" | "kb" | "result" | "results"
            | "content" | "structuredContent" | "text" | "type" | "summary" | "title" | "rank"
            | "score" | "status" | "isError" | "conclusion" | "evidence" | "gaps" | "next"
            | "nextCursor" | "service" | "workspace" | "issues" | "complete" | "total"
            | "principal" | "assignee" | "fields" | "description" | "body" | "comment"
            | "comments" | "history" | "changelog" | "attachments" | "worklog" | "properties"
            | "required" | "sessionID" | "messageID" => key,
            "[*]" => "[*]",
            "$key" => "$key",
            "$decoded" => "$decoded",
            _ => "<field>",
        };
        let next = FIELD.with(|f| {
            f.borrow().as_ref().map(|(stage, path)| {
                (
                    *stage,
                    if path.len() < 256 {
                        format!("{path}.{segment}")
                    } else {
                        format!("{}.<depth>", path.split('.').next().unwrap_or("<field>"))
                    },
                )
            })
        });
        Self(FIELD.with(|f| f.replace(next)))
    }
}
impl Drop for Field {
    fn drop(&mut self) {
        FIELD.with(|f| *f.borrow_mut() = self.0.take());
    }
}
pub(crate) struct Mute(bool);
impl Mute {
    pub(crate) fn new() -> Self {
        Self(MUTED.with(|m| m.replace(true)))
    }
}
impl Drop for Mute {
    fn drop(&mut self) {
        MUTED.with(|m| m.set(self.0));
    }
}
// A local replay must not displace a real run from the 20-entry ring.
thread_local! {
    static PROBE: std::cell::RefCell<Option<Vec<serde_json::Value>>> = const { std::cell::RefCell::new(None) };
}
pub(crate) fn probe_rules<T>(check: impl FnOnce() -> T) -> (T, Vec<serde_json::Value>) {
    PROBE.with(|p| p.replace(Some(Vec::new())));
    let result = check();
    (result, PROBE.with(|p| p.take().unwrap_or_default()))
}

pub(crate) fn reject(rule: Rule) {
    if MUTED.with(|m| m.get()) {
        return;
    }
    let Some((stage, path)) = FIELD.with(|f| f.borrow().clone()) else {
        return;
    };
    let reason = match rule {
        Rule::P001 | Rule::P003 | Rule::P004 | Rule::P005 | Rule::P006 => Reason::FormatUnsupported,
        Rule::F007 => Reason::ToolFailed,
        Rule::S001 | Rule::S002 => Reason::ScopeRejected,
        Rule::E001 | Rule::E002 => Reason::EvidenceMissing,
        Rule::E003 => Reason::ReferenceIsolated,
        _ => Reason::FormatUnsupported,
    };
    if CONTEXT.with(|c| c.borrow().is_none()) {
        PROBE.with(|p| {
            if let Some(rows) = p.borrow_mut().as_mut().filter(|rows| rows.len() < 96) {
                rows.push(serde_json::json!({"stage":stage,"reason":reason,"field_path":path,"rule_id":rule}));
            }
        });
        return;
    }
    Run::new().detail(stage, Status::Failed, reason, Some(path), Some(rule));
}

pub(crate) fn enabled_generation() -> Option<u64> {
    let s = STORE.lock().ok()?;
    s.enabled.then_some(s.generation)
}

// Runs are append-only until evicted. Compare the opaque ID and event count
// before cloning anything. No counters or timers on the ordinary desktop.
pub(crate) type Cursor = BTreeMap<String, usize>;
pub(crate) fn changed_runs(seen: &Cursor) -> (Cursor, Snapshot) {
    let store = STORE.lock().unwrap_or_else(|e| e.into_inner());
    let mut runs = Vec::new();
    let mut cursor = Cursor::new();
    for r in &store.runs {
        let n = r.events.len();
        if seen.get(&r.run_id) != Some(&n) {
            runs.push(r.clone())
        }
        cursor.insert(r.run_id.clone(), n);
    }
    (
        cursor,
        Snapshot {
            enabled: store.enabled,
            runs,
        },
    )
}
