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
    PrivacyRejected,
    FormatUnsupported,
    FormatUnclassified,
    ReferenceIsolated,
    EvidenceMissing,
    ScopeRejected,
    ToolFailed,
}
#[derive(Clone, Serialize)]
struct Event {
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
        let Some(id) = &self.id else {
            return;
        };
        let elapsed = self
            .starts
            .entry(stage)
            .or_insert_with(Instant::now)
            .elapsed()
            .as_millis()
            .min(u64::MAX as u128) as u64;
        let mut s = STORE.lock().unwrap_or_else(|e| e.into_inner());
        if !s.enabled || self.generation != s.generation {
            return;
        }
        let Some(r) = s.runs.iter_mut().find(|r| &r.run_id == id) else {
            return;
        };
        if r.events
            .iter()
            .any(|e| e.stage == stage && e.status == status && e.reason == reason)
            || r.events.len() >= 96
        {
            return;
        }
        if status == Status::Failed && r.first_failure.is_none() {
            r.first_failure = Some(stage);
        }
        r.events.push(Event {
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
            if !self.starts.contains_key(stage) {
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
            assert_eq!(e.as_object().unwrap().len(), 4);
        }
        assert_eq!(id.len(), 24);
        assert!(id.bytes().all(|b| b.is_ascii_hexdigit()));
        safe_diagnostics(Some(false));
        r.fail(Reason::PrivacyRejected);
        assert!(safe_diagnostics(None).runs.is_empty());
    }
}
