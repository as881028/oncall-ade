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
    // Eligibility suspended solely by a source outage, never an approval.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub paused: bool,
    pub note: String,
    pub at: u64,
    pub reason: String,
    pub draft: String,
    pub revision: u64,
}
// A local record of the operator's action, never a Jira delivery receipt.
#[derive(Clone, PartialEq, Serialize, Deserialize)]
pub struct Contact {
    pub at: u64,
    // None keeps history after an update. Zero means due now.
    pub next: Option<u64>,
}
impl Case {
    pub fn followup(&self) -> Option<u64> {
        self.contact.as_ref()?.next
    }
}

#[derive(Clone, Copy, PartialEq)]
pub(crate) enum Gate {
    Ready,
    Changed,
    Unlisted,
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
            Self::Unlisted => "最近一次完整 Jira 清單沒有此工單，請至來源確認指派與處理狀態。",
            Self::Changed => "工單已更新，請重新查證。",
            Self::Source => "來源資料不完整或過期，請先確認最新狀態。",
            Self::Pending => "尚未取得本次完整查證結果。",
            Self::Active => "查證來源仍有未解除告警。",
            Self::Linked => "關聯告警仍在持續，請等候恢復。",
            Self::Missing => "缺少查證證據，請先重新查證。",
        }
    }
}
pub(crate) fn source_gap(b: &Board, t: u64) -> bool {
    b.unknown
        || !b.monitor_error.is_empty()
        || !b.jira_error.is_empty()
        || b.kuma.as_ref().is_some_and(|k| !k.fresh(b.sample, t))
}
fn gate(b: &Board, c: &Case, t: u64) -> Gate {
    if c.unlisted {
        return Gate::Unlisted;
    }
    if c.changed {
        return Gate::Changed;
    }
    if source_gap(b, t) {
        return Gate::Source;
    }
    eligibility(b, c)
}
fn eligibility(b: &Board, c: &Case) -> Gate {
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
            let paused = state == Gate::Source
                && (c.review.paused
                    || c.prompt
                        .as_ref()
                        .is_some_and(|p| p.kind == crate::attention::Kind::Review))
                && eligibility(b, c) == Gate::Ready;
            (c.id.clone(), state, paused)
        })
        .collect();
    let mut due = Vec::new();
    for (id, state, paused) in states {
        let c = b.cases.get_mut(&id).unwrap();
        let why = state.reason();
        if !c.alert && (why != c.review.reason || (!why.is_empty() && c.review.at != 0)) {
            c.review = Review {
                reason: why.into(),
                revision: c.review.revision + 1,
                ..Default::default()
            };
        }
        c.review.paused = paused;
        // A temporary source failure invalidates the draft but not the operator's deadline.
        if !matches!(state, Gate::Ready | Gate::Source) {
            if let Some(contact) = &mut c.contact {
                contact.next = None;
            }
        }
        if c.review.at == 0 && c.followup().is_none() {
            c.reply_base = None;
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
    if c.review.revision != request.revision || c.review.at != 0 || c.followup().is_some() {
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

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
enum ReplyAction {
    Record { revision: u64, minutes: u64 },
    Extend { revision: u64, minutes: u64 },
    Now { revision: u64 },
    Undo { revision: u64 },
}
pub fn track_reply(b: &mut Board, id: &str, input: &str, t: u64) -> Result<(), String> {
    let request: ReplyAction = serde_json::from_str(input).map_err(|_| "跟進格式無效")?;
    let c = b
        .cases
        .get(id)
        .filter(|c| !c.alert && !c.closed && control::visible(c))
        .ok_or("找不到工單")?;
    let state = gate(b, c, t);
    let deadline = |minutes: u64| {
        if (1..=1440).contains(&minutes) {
            Ok(t.saturating_add(minutes * 60))
        } else {
            Err("跟進時間請填 1 至 1440 分鐘")
        }
    };
    let mut contact = c.contact.clone();
    let revision = match request {
        ReplyAction::Record { revision, minutes }
            if c.followup().is_none()
                && state == Gate::Ready
                && c.review.at > 0
                && !c.review.draft.is_empty() =>
        {
            if b.model.follows.contains_key(id) {
                return Err("此單已有定時查證，請先停止追蹤".into());
            }
            contact = Some(Contact {
                at: t,
                next: Some(deadline(minutes)?),
            });
            revision
        }
        ReplyAction::Extend { revision, minutes } if c.followup().is_some() => {
            contact.as_mut().unwrap().next = Some(deadline(minutes)?);
            revision
        }
        ReplyAction::Now { revision } if c.followup().is_some_and(|at| at > 0) => {
            contact.as_mut().unwrap().next = Some(0);
            revision
        }
        ReplyAction::Undo { revision } if c.followup().is_some() => {
            contact = None;
            revision
        }
        _ => return Err("請查看最新工單與覆核狀態".into()),
    };
    if revision != c.review.revision || !matches!(state, Gate::Ready | Gate::Source) {
        return Err("工單已變更，請更新後再操作".into());
    }
    let c = b.cases.get_mut(id).unwrap();
    c.contact = contact;
    c.review.revision += 1;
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
    fn reviewed() -> Board {
        let mut b = Board::default();
        b.model.enabled = true;
        b.unknown = false;
        for (id, alert) in [("A", true), ("TASK-1", false)] {
            b.cases.insert(
                id.into(),
                Case {
                    id: id.into(),
                    assignee: "demo".into(),
                    alert,
                    closed: alert,
                    signal: Some(unified::Signal {
                        origin: if alert { "Uptime Kuma" } else { "Jira" }.into(),
                        owner: "A".into(),
                        symptom: "latency".into(),
                    }),
                    ..Default::default()
                },
            );
        }
        confirm(&mut b, "TASK-1", r#"{"revision":0,"note":"已恢復"}"#, 1).unwrap();
        reconcile(&mut b, 1);
        b
    }
    const RECORD: &str = r#"{"revision":1,"action":"record","minutes":1}"#;
    #[test]
    fn reply_deadline_survives_restart_and_fires_once() {
        let mut b = reviewed();
        for n in [0, 1441] {
            assert!(track_reply(
                &mut b,
                "TASK-1",
                &RECORD.replace("minutes\":1", &format!("minutes\":{n}")),
                2
            )
            .is_err());
        }
        track_reply(&mut b, "TASK-1", RECORD, 2).unwrap();
        reconcile(&mut b, 2);
        assert!(track_reply(&mut b, "TASK-1", RECORD, 3).is_err());
        crate::model::ask(&mut b, "優先處理", 3).unwrap();
        assert!(b.agent.messages.last().unwrap().text.contains("共 0 件"));
        crate::model::ask(&mut b, "等待更新", 3).unwrap();
        assert!(b
            .agent
            .messages
            .last()
            .unwrap()
            .text
            .contains("已在外部回覆"));
        let dir =
            std::env::temp_dir().join(format!("ade-wait-{}-{}", std::process::id(), crate::now()));
        std::fs::create_dir(&dir).unwrap();
        let file = dir.join("wait.sqlite");
        crate::storage::load(&file).unwrap();
        crate::storage::save(&file, &mut b, None).unwrap();
        let mut b = crate::storage::load(&file).unwrap();
        std::fs::remove_dir_all(dir).unwrap();
        assert_eq!(b.cases["TASK-1"].followup(), Some(62));
        for (t, expected) in [(61, ""), (62, "待辦提醒 1 件"), (100, "")] {
            let before = b.clone();
            let brief = crate::reconcile_board(&before, &mut b, t, true);
            assert_eq!(crate::notify::take(&mut b, brief), expected);
        }
        let c = &b.cases["TASK-1"];
        assert_eq!(c.followup(), Some(0));
        assert!(serde_json::to_string(&c.update)
            .unwrap()
            .contains("FollowupDue"));
        assert!(!c.closed && b.pending.is_empty() && b.model.generation == 0);
        assert!(track_reply(&mut b, "TASK-1", r#"{"revision":2,"action":"undo"}"#, 101).is_err());
    }
    #[test]
    fn wait_can_be_changed_without_contacting_source() {
        let mut b = reviewed();
        track_reply(&mut b, "TASK-1", RECORD, 2).unwrap();
        track_reply(&mut b, "TASK-1", r#"{"revision":2,"action":"now"}"#, 3).unwrap();
        reconcile(&mut b, 3);
        assert_eq!(b.cases["TASK-1"].followup(), Some(0));
        track_reply(
            &mut b,
            "TASK-1",
            r#"{"revision":3,"action":"extend","minutes":2}"#,
            4,
        )
        .unwrap();
        assert_eq!(b.cases["TASK-1"].followup(), Some(124));
        track_reply(&mut b, "TASK-1", r#"{"revision":4,"action":"undo"}"#, 5).unwrap();
        reconcile(&mut b, 5);
        let c = &b.cases["TASK-1"];
        assert!(c.contact.is_none() && !c.review.draft.is_empty() && b.pending.is_empty());
        assert_eq!(
            c.prompt.as_ref().unwrap().kind,
            crate::attention::Kind::Draft
        );
    }
    #[test]
    fn gap_is_not_a_reply_and_an_edit_retires_old_deadline() {
        let mut b = reviewed();
        track_reply(&mut b, "TASK-1", RECORD, 2).unwrap();
        reconcile(&mut b, 2);
        for (t, gap) in [(3, true), (4, false)] {
            let before = b.clone();
            b.unknown = gap;
            crate::reconcile_board(&before, &mut b, t, false);
            let c = &b.cases["TASK-1"];
            assert_eq!(c.followup(), Some(62));
            assert!(c.update.is_none() && c.review.draft.is_empty());
            assert_eq!(
                c.prompt.as_ref().unwrap().kind,
                crate::attention::Kind::FollowUp
            );
        }
        let before = b.clone();
        b.cases.get_mut("TASK-1").unwrap().changed = true;
        let brief = crate::reconcile_board(&before, &mut b, 5, false);
        assert_eq!(brief.text(), "內容更新 1 件");
        let c = &b.cases["TASK-1"];
        assert_eq!(c.contact.as_ref().unwrap().at, 2);
        assert_eq!(c.followup(), None);
        assert_eq!(
            c.prompt.as_ref().unwrap().kind,
            crate::attention::Kind::Retry
        );
        reconcile(&mut b, 63);
        assert!(b.notifications.is_empty() && b.pending.is_empty());
    }
}
