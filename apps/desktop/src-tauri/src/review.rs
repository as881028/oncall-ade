// This is a local operator confirmation. It cannot submit, transfer or close a ticket.
use crate::{
    domain::{Board, Case},
    model::control,
    privacy::check_text,
    unified,
};
use serde::{Deserialize, Serialize};

#[derive(Default, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Review {
    pub note: String,
    pub at: u64,
    pub reason: String,
    pub draft: String,
    pub revision: u64,
}
#[derive(Clone, Copy, PartialEq)]
pub(crate) enum Gate {
    Ready,
    Changed,
    Source,
    Pending,
    Active,
    Linked,
    Missing,
    Hidden,
}
impl Gate {
    fn reason(self) -> &'static str {
        match self {
            Self::Ready => "",
            Self::Hidden => "工單已結束或不再可見。",
            Self::Changed => "工單已更新，請重新查證。",
            Self::Source => "來源資料不完整或過期，請先確認最新狀態。",
            Self::Pending => "尚未取得本次完整查證結果。",
            Self::Active => "查證來源仍有未解除告警。",
            Self::Linked => "關聯告警仍在持續，請等候恢復。",
            Self::Missing => "缺少查證證據，請先重新查證。",
        }
    }
}
fn gate(b: &Board, c: &Case, t: u64) -> Gate {
    if c.changed {
        return Gate::Changed;
    }
    if b.unknown
        || !b.monitor_error.is_empty()
        || !b.jira_error.is_empty()
        || b.kuma.as_ref().is_some_and(|k| !k.fresh(b.sample, t))
    {
        return Gate::Source;
    }
    if c.sessions
        .get("standard")
        .is_some_and(|s| s.state != "done")
    {
        return Gate::Pending;
    }
    if b.demo_outage
        || b.cases.values().any(|a| {
            a.alert
                && !a.closed
                && a.env == c.env
                && (a.service == c.service
                    || c.sessions
                        .get("standard")
                        .and_then(|s| s.turns.iter().rev().find(|v| !v.sop))
                        .is_some_and(|v| {
                            v.evidence
                                .iter()
                                .any(|k| k.starts_with(&format!("{} · ", a.service)))
                        }))
        })
    {
        return Gate::Active;
    }
    if let Some(sig) = &c.signal {
        if b.cases.values().any(|a| {
            a.alert
                && !a.closed
                && (unified::root(a) == sig.owner
                    || (a.service == c.service
                        && a.env == c.env
                        && a.signal.as_ref().is_some_and(|s| s.symptom == sig.symptom)))
        }) {
            return Gate::Linked;
        }
        if let Some(owner) = b.cases.get(&sig.owner) {
            if owner.alert && owner.closed {
                return Gate::Ready;
            }
        }
    }
    if !c.sessions.get("standard").is_some_and(|s| {
        s.turns
            .iter()
            .rev()
            .find(|v| !v.sop)
            .is_some_and(|v| !v.evidence.is_empty())
    }) {
        return Gate::Missing;
    }
    Gate::Ready
}
pub fn reconcile(b: &mut Board, t: u64) {
    if !b.model.enabled {
        return;
    }
    let states: Vec<_> = b
        .cases
        .values()
        .map(|c| {
            let state = if c.closed || !control::visible(c) {
                Gate::Hidden
            } else if c.alert {
                Gate::Active
            } else {
                gate(b, c, t)
            };
            (c.id.clone(), state)
        })
        .collect();
    let mut due = Vec::new();
    for (id, state) in states {
        let c = b.cases.get_mut(&id).unwrap();
        let why = state.reason();
        if !c.alert && (why != c.review.reason || (!why.is_empty() && c.review.at != 0)) {
            c.review = Review {
                reason: why.into(),
                revision: c.review.revision + 1,
                ..Default::default()
            };
        }
        if crate::attention::refresh(c, state, t) {
            due.push(id)
        }
    }
    for id in due {
        b.notice(format!("提醒到期 · {id}"));
    }
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Confirmation {
    revision: u64,
    note: String,
}
pub fn confirm(b: &mut Board, id: &str, input: &str, t: u64) -> Result<(), String> {
    let request: Confirmation = serde_json::from_str(input).map_err(|_| "覆核格式無效")?;
    let note = request.note.trim();
    check_text(note)?;
    if note.is_empty() || note.chars().count() > 240 {
        return Err("請填寫 1 至 240 字的實際確認結果".into());
    }
    let c = b
        .cases
        .get(id)
        .filter(|c| !c.alert && !c.closed && control::visible(c))
        .ok_or("找不到可覆核工單")?;
    if c.review.revision != request.revision || c.review.at != 0 {
        return Err("工單狀態已變更，請更新後覆核".into());
    }
    let why = gate(b, c, t).reason();
    if !why.is_empty() {
        return Err(why.into());
    }
    let c = b.cases.get_mut(id).unwrap();
    c.review.at = t;
    c.review.note = note.into();
    c.review.draft=format!("您好，關於工單 {id}，經值班人員確認：{note}。麻煩您再確認目前使用情況，若仍有異常，請提供發生時間及影響範圍，謝謝。");
    c.review.revision += 1;
    // The conversation reads the live review. A separate message would survive
    // a recurrence or a source outage, incorrectly keeping the advice actionable.
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn no_transfer_and_invalidate_review() {
        let mut b = Board::default();
        b.model.enabled = true;
        let mut c = Case {
            id: "TASK-1".into(),
            assignee: "demo".into(),
            ..Default::default()
        };
        c.signal = Some(unified::Signal {
            origin: "jira".into(),
            owner: "A".into(),
            symptom: "latency".into(),
        });
        b.cases.insert(c.id.clone(), c);
        b.cases.insert(
            "A".into(),
            Case {
                id: "A".into(),
                alert: true,
                ..Default::default()
            },
        );
        b.unknown = false;
        let input = r#"{"revision":0,"note":"已確認恢復"}"#;
        assert!(confirm(&mut b, "TASK-1", input, 1).is_err());
        b.cases.get_mut("A").unwrap().closed = true;
        confirm(&mut b, "TASK-1", input, 2).unwrap();
        reconcile(&mut b, 2);
        assert_eq!(
            b.cases["TASK-1"].prompt.as_ref().unwrap().kind,
            crate::attention::Kind::Draft
        );
        assert!(!b.cases["TASK-1"].closed && b.pending.is_empty());
        assert!(confirm(&mut b, "TASK-1", input, 3).is_err());
        b.unknown = true;
        reconcile(&mut b, 4);
        assert!(b.cases["TASK-1"].review.draft.is_empty());
        assert!(b.cases["TASK-1"].prompt.is_none());
    }
}
