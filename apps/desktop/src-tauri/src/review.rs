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
fn reason(b: &Board, c: &Case, t: u64) -> &'static str {
    if c.changed {
        return "工單已更新，請重新查證。";
    }
    if b.unknown
        || !b.monitor_error.is_empty()
        || !b.jira_error.is_empty()
        || b.kuma.as_ref().is_some_and(|k| !k.fresh(b.sample, t))
    {
        return "來源資料不完整或過期，請先確認最新狀態。";
    }
    if c.sessions
        .get("standard")
        .is_some_and(|s| s.state != "done")
    {
        return "尚未取得本次完整查證結果。";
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
        return "查證來源仍有未解除告警。";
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
            return "關聯告警仍在持續，請等候恢復。";
        }
        if let Some(owner) = b.cases.get(&sig.owner) {
            if owner.alert && owner.closed {
                return "";
            }
        }
    }
    if !c.sessions.get("standard").is_some_and(|s| {
        s.turns
            .iter()
            .rev()
            .any(|v| !v.sop && !v.evidence.is_empty())
    }) {
        return "缺少查證證據，請先重新查證。";
    }
    ""
}
pub fn reconcile(b: &mut Board, t: u64) {
    if !b.model.enabled {
        return;
    }
    let changes: Vec<_> = b
        .cases
        .values()
        .filter(|c| !c.alert)
        .filter_map(|c| {
            let why = if c.closed || !control::visible(c) {
                "工單已結束或不再可見。"
            } else {
                reason(b, c, t)
            };
            (why != c.review.reason || (!why.is_empty() && c.review.at != 0))
                .then(|| (c.id.clone(), why))
        })
        .collect();
    for (id, why) in changes {
        let c = b.cases.get_mut(&id).unwrap();
        c.review = Review {
            reason: why.into(),
            revision: c.review.revision + 1,
            ..Default::default()
        };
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
    let why = reason(b, c, t);
    if !why.is_empty() {
        return Err(why.into());
    }
    let c = b.cases.get_mut(id).unwrap();
    c.review.at = t;
    c.review.note = note.into();
    c.review.draft=format!("您好，關於工單 {id}，經值班人員確認：{note}。麻煩您再確認目前使用情況，若仍有異常，請提供發生時間及影響範圍，謝謝。");
    c.review.revision += 1;
    b.agent.say(t,"","建議轉回",format!("{id} 已由值班人員確認影響解除，可以轉回給報單人。請核對草稿後自行送出。尚未轉單或結案。"),vec![id.into()]);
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
        assert!(!b.cases["TASK-1"].closed && b.pending.is_empty());
        assert!(confirm(&mut b, "TASK-1", input, 3).is_err());
        b.unknown = true;
        reconcile(&mut b, 4);
        assert!(b.cases["TASK-1"].review.draft.is_empty());
    }
}
