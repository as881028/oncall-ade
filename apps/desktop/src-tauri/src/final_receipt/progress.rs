//! Fixed local observations only. Never accepts names, payloads or error text.
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, time::Instant};
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Phase {
    Preparing,
    Runtime,
    Session,
    Dispatch,
    Waiting,
    Receipt,
    Validation,
    Evidence,
    Delivery,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub(crate) enum Reason {
    InputUnconfirmed,
    RuntimeUnavailable,
    SessionUnconfirmed,
    DispatchUnconfirmed,
    ReceiptUnavailable,
    UpstreamError,
    BindingUnconfirmed,
    PermissionRequired,
    WaitTimeout,
    StateChanged,
    AdoptionUnconfirmed,
    DeliveryUnavailable,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Category {
    Skill,
    History,
    Sop,
    ReadOnlyTool,
}
#[derive(Default, Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct Counts {
    pub pending: u32,
    pub running: u32,
    pub transport_completed: u32,
    pub failed: u32,
    pub unknown: u32,
}
impl Counts {
    fn terminal(&self) -> bool {
        self.pending == 0 && self.running == 0 && self.unknown == 0
    }
}
struct Tool {
    counts: Counts,
    started: Instant,
    ended: Option<Instant>,
}
pub(crate) struct Progress {
    started: Instant,
    phase_started: Instant,
    ended: Option<Instant>,
    phase: Phase,
    reason: Option<Reason>,
    failure_phase: Option<Phase>,
    tools: BTreeMap<Category, Tool>,
}
#[derive(Clone, PartialEq, Serialize, Deserialize)]
pub(crate) struct View {
    phase: Phase,
    elapsed_ms: u64,
    phase_elapsed_ms: u64,
    finished: bool,
    reason: Option<Reason>,
    failure_phase: Option<Phase>,
    tools: Vec<ToolView>,
}
#[derive(Clone, PartialEq, Serialize, Deserialize)]
struct ToolView {
    category: Category,
    #[serde(flatten)]
    counts: Counts,
    observed_ms: u64,
}
fn ms(a: Instant, b: Instant) -> u64 {
    b.saturating_duration_since(a)
        .as_millis()
        .min(u64::MAX as u128) as u64
}
impl Progress {
    pub(crate) fn new() -> Self {
        let now = Instant::now();
        Self {
            started: now,
            phase_started: now,
            ended: None,
            phase: Phase::Preparing,
            reason: None,
            failure_phase: None,
            tools: BTreeMap::new(),
        }
    }
    pub(crate) fn phase(&mut self, phase: Phase) {
        if self.ended.is_none() && self.phase != phase {
            self.phase = phase;
            self.phase_started = Instant::now();
        }
    }
    pub(crate) fn fail(&mut self, reason: Reason) {
        if self.reason.is_none() {
            self.reason = Some(reason);
            self.failure_phase = Some(self.phase);
        }
    }
    pub(crate) fn unconfirmed(&mut self) {
        let reason = match self.phase {
            Phase::Preparing => Reason::InputUnconfirmed,
            Phase::Runtime => Reason::RuntimeUnavailable,
            Phase::Session => Reason::SessionUnconfirmed,
            Phase::Dispatch => Reason::DispatchUnconfirmed,
            Phase::Waiting | Phase::Receipt => Reason::ReceiptUnavailable,
            Phase::Validation | Phase::Evidence => Reason::AdoptionUnconfirmed,
            Phase::Delivery => Reason::DeliveryUnavailable,
        };
        self.fail(reason);
    }
    pub(crate) fn tools(&mut self, counts: BTreeMap<Category, Counts>) {
        if self.ended.is_some() {
            return;
        }
        let now = Instant::now();
        for (category, counts) in counts {
            let tool = self.tools.entry(category).or_insert_with(|| Tool {
                counts: Counts::default(),
                started: now,
                ended: None,
            });
            if tool.counts != counts {
                tool.ended = counts.terminal().then_some(now);
                tool.counts = counts;
            }
        }
    }
    pub(crate) fn finish(&mut self) {
        self.ended.get_or_insert_with(Instant::now);
    }
    pub(crate) fn settled_view(&self) -> View {
        let mut view = self.view();
        view.finished = true;
        view
    }
    pub(crate) fn view(&self) -> View {
        let now = self.ended.unwrap_or_else(Instant::now);
        View {
            phase: self.phase,
            elapsed_ms: ms(self.started, now),
            phase_elapsed_ms: ms(self.phase_started, now),
            finished: self.ended.is_some(),
            reason: self.reason,
            failure_phase: self.failure_phase,
            tools: self
                .tools
                .iter()
                .map(|(category, t)| ToolView {
                    category: *category,
                    counts: t.counts.clone(),
                    observed_ms: ms(t.started, t.ended.unwrap_or(now)),
                })
                .collect(),
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn phases_and_first_failure_remain_distinct_and_fixed() {
        let mut p = Progress::new();
        p.phase(Phase::Dispatch);
        p.fail(Reason::DispatchUnconfirmed);
        p.phase(Phase::Delivery);
        p.fail(Reason::DeliveryUnavailable);
        p.finish();
        let v = serde_json::to_value(p.view()).unwrap();
        assert_eq!(v["failure_phase"], "dispatch");
        assert_eq!(v["reason"], "DISPATCH_UNCONFIRMED");
        assert_eq!(v["finished"], true);
    }
    #[test]
    fn category_counts_do_not_turn_transport_into_data_success() {
        let mut p = Progress::new();
        p.tools(
            [(
                Category::History,
                Counts {
                    running: 1,
                    ..Default::default()
                },
            )]
            .into(),
        );
        p.tools(
            [(
                Category::History,
                Counts {
                    failed: 1,
                    transport_completed: 1,
                    ..Default::default()
                },
            )]
            .into(),
        );
        p.finish();
        let v = serde_json::to_value(p.view()).unwrap();
        assert_eq!(v["tools"][0]["failed"], 1);
        assert_eq!(v["tools"][0]["transport_completed"], 1);
        assert!(v["tools"][0].get("success").is_none());
    }
}
