use super::control;
use crate::domain::Board;
use serde::{Deserialize, Serialize};
use std::cmp::Reverse;

// A snapshot of references, separate from the numbered open cases on a page.
#[derive(Clone, PartialEq, Serialize, Deserialize)]
pub(crate) struct Activity {
    pub(crate) id: String,
    rounds: Vec<Round>,
    #[serde(skip_serializing_if = "Option::is_none")]
    recovered_at: Option<u64>,
}

#[derive(Clone, PartialEq, Serialize, Deserialize)]
struct Round {
    session: String,
    index: usize,
    time: u64,
}

impl Activity {
    fn latest(&self) -> u64 {
        self.recovered_at
            .max(self.rounds.first().map(|round| round.time))
            .unwrap_or_default()
    }
}

// Run after Agent::say so that adding the summary itself has already evicted
// the oldest reply, if necessary. The desktop resolves these candidate numbers
// against the retained messages and checks the evidence scope at display time.
pub(super) fn answers(b: &Board, start: u64, t: u64) -> Vec<u64> {
    let today = start..=t;
    let visible = |id: &String| b.cases.get(id).is_some_and(control::visible);
    let mut replies: Vec<_> = b
        .agent
        .messages
        .iter()
        .filter(|m| {
            m.number > b.model.reset_at
                && m.number < b.agent.serial
                && m.time > 0
                && today.contains(&m.time)
                && m.retry.is_none()
                && !m.sop
                && m.page.is_none()
                && m.through.is_none()
                && m.daily_start.is_none()
                && !m.question.trim().is_empty()
                && !m.text.trim().is_empty()
                && m.evidence.iter().any(|line| !line.trim().is_empty())
                && !m.topics.is_empty()
                && m.topics.iter().all(visible)
                && m.sent
                    .as_ref()
                    .is_none_or(|sent| sent.cases.iter().all(visible))
        })
        .collect();
    replies.sort_unstable_by_key(|m| Reverse((m.time, m.number)));
    replies.into_iter().map(|m| m.number).collect()
}

pub(super) fn summary(b: &Board, start: u64, t: u64) -> (String, Vec<Activity>) {
    let today = start..=t;
    let (mut opened, mut alerts, mut turns, mut recovered) = (0, 0, 0, 0);
    let mut activity = Vec::new();
    for c in b.cases.values().filter(|c| control::visible(c)) {
        if today.contains(&c.opened) {
            if c.alert {
                alerts += 1;
            } else {
                opened += 1;
            }
        }
        let recovered_at = (c.alert
            && c.closed
            && c.updated > 0
            && c.opened <= c.updated
            && today.contains(&c.updated))
        .then_some(c.updated);
        let mut rounds = Vec::new();
        for (session, s) in &c.sessions {
            // Keep the original index even when earlier turns are SOP or outside today.
            for (index, turn) in s.turns.iter().enumerate() {
                if !turn.sop && today.contains(&turn.time) {
                    rounds.push(Round {
                        session: session.clone(),
                        index,
                        time: turn.time,
                    });
                }
            }
        }
        if rounds.is_empty() && recovered_at.is_none() {
            continue;
        }
        turns += rounds.len();
        recovered += usize::from(recovered_at.is_some());
        rounds.sort_by_key(|r| (Reverse(r.time), Reverse(r.index)));
        activity.push(Activity {
            id: c.id.clone(),
            rounds,
            recovered_at,
        });
    }
    activity.sort_by(|a, b| b.latest().cmp(&a.latest()).then_with(|| a.id.cmp(&b.id)));
    let text = format!("今日新開工單 {opened} 件 · 新告警 {alerts} 件 · 完成調查 {turns} 輪 · 解除告警 {recovered} 件");
    (text, activity)
}
