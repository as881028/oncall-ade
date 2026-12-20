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
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub stopped_follow: bool,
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
        || crate::model::company::assigned::stale(b, t)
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
        if c.assignment_comment
            .as_ref()
            .is_some_and(|reason| !b.model.company || !reason.current(c, t))
        {
            c.assignment_comment = None;
        }
        if c.reply_comment
            .as_ref()
            .is_some_and(|reason| !reason.current(c, t))
        {
            c.reply_comment = None;
        }
        if let Some(expired) = crate::attention::refresh(c, state, t) {
            crate::model::changes::deadline(c, &mut b.model.update_seq, expired, t);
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
    c.review.draft=format!("您好，關於 Ticket {id}，經值班人員確認，{note}。麻煩您再確認目前使用情況，若仍有異常，請提供發生時間及影響範圍，謝謝。");
    c.review.revision += 1;
    // The conversation reads the live review. A separate message would survive
    // a recurrence or a source outage, incorrectly keeping the advice actionable.
    Ok(())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ExpectedFollow {
    serial: u64,
    interval: u64,
    next: u64,
    until: u64,
}
impl ExpectedFollow {
    fn matches(&self, current: &crate::model::follow::Follow, t: u64) -> bool {
        self.serial == current.serial
            && self.interval == current.interval
            && self.next == current.next
            && self.until == current.until
            && t < current.next
            && t < current.until
    }
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ExpectedContact {
    at: u64,
    next: u64,
    updated: u64,
    source_version: String,
}
impl ExpectedContact {
    fn matches(&self, c: &Case, t: u64) -> bool {
        // A comment may advance the source version without changing the review.
        // Let the clock publish the due event before accepting a fresh extension.
        self.updated == c.updated
            && self.source_version == c.source_version
            && (self.next == 0 || t < self.next)
            && c.contact
                .as_ref()
                .is_some_and(|record| record.at == self.at && record.next == Some(self.next))
    }
}
#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
enum ReplyAction {
    Record {
        revision: u64,
        minutes: u64,
        stop_follow: Option<ExpectedFollow>,
    },
    Extend {
        revision: u64,
        minutes: u64,
        expected: ExpectedContact,
    },
    Now {
        revision: u64,
        expected: ExpectedContact,
    },
    Undo {
        revision: u64,
    },
}
pub fn track_reply(b: &mut Board, id: &str, input: &str, t: u64) -> Result<(), String> {
    // Serde also deserializes structs from arrays. Require named fields for the
    // snapshot, then parse the original input so duplicate keys are rejected.
    let shape: serde_json::Value = serde_json::from_str(input).map_err(|_| "跟進格式無效")?;
    if shape.get("expected").is_some_and(|v| !v.is_object()) {
        return Err("跟進格式無效".into());
    }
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
    let mut replace = false;
    let revision = match request {
        ReplyAction::Record {
            revision,
            minutes,
            stop_follow,
        } if c.followup().is_none()
            && state == Gate::Ready
            && c.review.at > 0
            && !c.review.draft.is_empty() =>
        {
            replace = match (b.model.follows.get(id), stop_follow) {
                (None, None) => false,
                (Some(w), Some(expected)) if expected.matches(w, t) => true,
                (Some(_), None) => return Err("此單已有定時查證，請確認是否改為等待更新".into()),
                _ => return Err("定時查證排程已變更或到期，請核對後再登記".into()),
            };
            contact = Some(Contact {
                at: t,
                stopped_follow: replace,
                next: Some(deadline(minutes)?),
            });
            revision
        }
        ReplyAction::Extend {
            revision,
            minutes,
            expected,
        } if expected.matches(c, t) => {
            contact.as_mut().unwrap().next = Some(deadline(minutes)?);
            revision
        }
        ReplyAction::Now { revision, expected } if expected.next > 0 && expected.matches(c, t) => {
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
    // App::change commits the schedule and contact together. Mutate neither until
    // the active review, requested deadline and exact schedule have all passed.
    if replace {
        b.model.follows.remove(id);
    }
    let c = b.cases.get_mut(id).unwrap();
    c.contact = contact;
    c.reply_comment = None;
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
    const START: &str = "追蹤 TASK-1 每 1 分鐘 共 10 分鐘";
    fn tracked() -> Board {
        let mut b = reviewed();
        crate::model::ask(&mut b, START, 2).unwrap();
        b
    }
    fn switch_input(b: &Board) -> serde_json::Value {
        let w = serde_json::json!(b.model.follows["TASK-1"]);
        serde_json::json!({
            "action":"record", "minutes":2, "revision":b.cases["TASK-1"].review.revision,
            "stop_follow":{"serial":w["serial"], "interval":w["interval"], "next":w["next"], "until":w["until"]}
        })
    }
    #[test]
    fn switch_replaces_only_selected_schedule_and_fires_once() {
        let mut b = tracked();
        let mut other = b.cases["TASK-1"].clone();
        other.id = "TASK-2".into();
        b.cases.insert(other.id.clone(), other);
        crate::model::ask(&mut b, "追蹤 TASK-2 每 5 分鐘 共 10 分鐘", 2).unwrap();
        let before = b.clone();
        let switch = switch_input(&b).to_string();
        assert!(track_reply(&mut b, "TASK-1", RECORD, 3).is_err());
        track_reply(&mut b, "TASK-1", &switch, 3).unwrap();
        crate::reconcile_board(&before, &mut b, 3, false);
        assert!(b.agent == before.agent && b.pending.is_empty());
        assert_eq!(b.model.follows.len(), 1);
        assert!(b.model.follows["TASK-2"] == before.model.follows["TASK-2"]);
        assert!(track_reply(&mut b, "TASK-1", &switch, 4).is_err());
        assert!(crate::model::ask(&mut b, START, 4).is_err());
        assert_eq!(b.cases["TASK-1"].followup(), Some(123));
        let dir = std::env::temp_dir().join(format!(
            "ade-switch-{}-{}",
            std::process::id(),
            crate::now()
        ));
        std::fs::create_dir(&dir).unwrap();
        let file = dir.join("switch.sqlite");
        crate::storage::load(&file).unwrap();
        crate::storage::save(&file, &mut before.clone(), None).unwrap();
        crate::storage::save(&file, &mut b, Some(&before)).unwrap();
        let mut b = crate::storage::load(&file).unwrap();
        std::fs::remove_dir_all(dir).unwrap();
        assert!(!b.model.follows.contains_key("TASK-1"));
        assert!(b.cases["TASK-1"].contact.as_ref().unwrap().stopped_follow);
        assert_eq!(b.cases["TASK-1"].followup(), Some(123));
        for (t, expected) in [(62, ""), (123, "待辦提醒 1 件"), (124, "")] {
            let before = b.clone();
            crate::model::follow::tick(&mut b, t);
            let brief = crate::reconcile_board(&before, &mut b, t, false);
            assert_eq!(crate::notify::take(&mut b, brief), expected);
        }
        assert_eq!(b.cases["TASK-1"].followup(), Some(0));
        assert_eq!(b.model.generation, 0);
        assert!(b.pending.is_empty());
    }
    fn rejected(mut b: Board, input: &serde_json::Value, t: u64) {
        let before = b.clone();
        assert!(track_reply(&mut b, "TASK-1", &input.to_string(), t).is_err());
        assert!(before == b);
    }
    #[test]
    fn switch_rejects_stale_or_invalid_requests_without_mutation() {
        let mut b = tracked();
        let input = switch_input(&b);
        for key in ["revision", "minutes", "serial", "interval", "next", "until"] {
            let mut invalid = input.clone();
            if key == "revision" || key == "minutes" {
                invalid[key] = 0.into();
            } else {
                invalid["stop_follow"][key] = 0.into();
            }
            rejected(b.clone(), &invalid, 3);
        }
        for reason in [
            "closed", "unlisted", "other", "changed", "incident", "source",
        ] {
            let mut copy = b.clone();
            let c = copy.cases.get_mut("TASK-1").unwrap();
            match reason {
                "closed" => c.closed = true,
                "unlisted" => c.unlisted = true,
                "other" => c.assignee = "other".into(),
                "changed" => c.changed = true,
                "incident" => copy.cases.get_mut("A").unwrap().closed = false,
                _ => copy.unknown = true,
            }
            rejected(copy, &input, 3);
        }
        rejected(b.clone(), &input, 62);
        rejected(b.clone(), &input, 602);
        let mut advanced = b.clone();
        advanced.unknown = true;
        crate::model::follow::tick(&mut advanced, 62);
        advanced.unknown = false;
        assert_ne!(
            b.model.follows["TASK-1"].next,
            advanced.model.follows["TASK-1"].next
        );
        rejected(advanced, &input, 63);

        crate::model::ask(&mut b, "停止追蹤 TASK-1", 2).unwrap();
        rejected(b.clone(), &input, 3);
        crate::model::ask(&mut b, START, 2).unwrap();
        assert_ne!(
            switch_input(&b)["stop_follow"]["serial"],
            input["stop_follow"]["serial"]
        );
        rejected(b, &input, 3);
    }

    #[test]
    fn switching_legacy_schedule_and_undo_never_restarts_it() {
        let mut snapshot = serde_json::json!(tracked());
        snapshot["model"]["follows"]["TASK-1"]
            .as_object_mut()
            .unwrap()
            .remove("serial");
        let mut b: Board = serde_json::from_value(snapshot).unwrap();
        let input = switch_input(&b);
        assert_eq!(input["stop_follow"]["serial"], 0);
        track_reply(&mut b, "TASK-1", &input.to_string(), 3).unwrap();
        reconcile(&mut b, 3);
        track_reply(&mut b, "TASK-1", r#"{"revision":2,"action":"undo"}"#, 4).unwrap();
        reconcile(&mut b, 4);
        assert!(b.model.follows.is_empty() && b.cases["TASK-1"].contact.is_none());
        assert_eq!(
            b.cases["TASK-1"].prompt.as_ref().unwrap().kind,
            crate::attention::Kind::Draft
        );
    }

    #[test]
    fn failed_workspace_write_keeps_schedule_and_rolls_back_contact() {
        let mut b = tracked();
        let input = switch_input(&b).to_string();
        let dir = std::env::temp_dir().join(format!(
            "ade-rollback-{}-{}",
            std::process::id(),
            crate::now()
        ));
        std::fs::create_dir(&dir).unwrap();
        let path = dir.join("rollback.sqlite");
        crate::storage::load(&path).unwrap();
        crate::storage::save(&path, &mut b, None).unwrap();
        // The case row is written before the workspace row in the same transaction.
        rusqlite::Connection::open(&path).unwrap().execute_batch(
            "CREATE TRIGGER test_failure BEFORE UPDATE ON workspace BEGIN SELECT RAISE(ABORT, 'test failure'); END;"
        ).unwrap();
        let app = crate::App {
            path,
            board: std::sync::Mutex::new(b.clone()),
        };
        let error = app
            .change(|copy| track_reply(copy, "TASK-1", &input, 3))
            .err()
            .unwrap();
        assert!(error.contains("test failure"));
        let disk = crate::storage::load(&app.path).unwrap();
        std::fs::remove_dir_all(dir).unwrap();
        for saved in [disk, app.board.into_inner().unwrap()] {
            assert!(saved.cases["TASK-1"] == b.cases["TASK-1"]);
            assert!(saved.model.follows == b.model.follows);
        }
    }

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
    fn followup_input(b: &Board, minutes: Option<u64>) -> serde_json::Value {
        let c = &b.cases["TASK-1"];
        let contact = c.contact.as_ref().unwrap();
        let mut request = serde_json::json!({
            "action":"now", "revision":c.review.revision,
            "expected":{"at":contact.at, "next":contact.next, "updated":c.updated, "source_version":c.source_version}
        });
        if let Some(delay) = minutes {
            request["action"] = "extend".into();
            request["minutes"] = delay.into();
        }
        request
    }
    #[test]
    fn changing_a_followup_requires_the_original_contact_and_ticket() {
        let mut b = reviewed();
        track_reply(&mut b, "TASK-1", RECORD, 2).unwrap();
        reconcile(&mut b, 2);
        for minutes in [None, Some(5)] {
            let input = followup_input(&b, minutes);
            let mut incomplete = input.clone();
            incomplete.as_object_mut().unwrap().remove("expected");
            rejected(b.clone(), &incomplete, 3);
            let mut positional = input.clone();
            positional["expected"] = serde_json::json!([2, 62, 0, ""]);
            rejected(b.clone(), &positional, 3);
            for field in ["at", "next", "updated", "source_version"] {
                let mut invalid = input.clone();
                invalid["expected"].as_object_mut().unwrap().remove(field);
                rejected(b.clone(), &invalid, 3);
            }
            for change in [
                "revision",
                "at",
                "next",
                "updated",
                "source_version",
                "closed",
                "unlisted",
                "other",
                "changed",
                "incident",
            ] {
                let mut copy = b.clone();
                let c = copy.cases.get_mut("TASK-1").unwrap();
                match change {
                    "revision" => c.review.revision += 1,
                    "at" => c.contact.as_mut().unwrap().at += 1,
                    "next" => c.contact.as_mut().unwrap().next = Some(80),
                    "updated" => c.updated += 1,
                    "source_version" => c.source_version = "same-second-comment".into(),
                    "closed" => c.closed = true,
                    "unlisted" => c.unlisted = true,
                    "other" => c.assignee = "other".into(),
                    "changed" => c.changed = true,
                    _ => copy.cases.get_mut("A").unwrap().closed = false,
                }
                rejected(copy, &input, 3);
            }
        }
        for minutes in [0, 1441] {
            rejected(b.clone(), &followup_input(&b, Some(minutes)), 3);
        }
    }
    #[test]
    fn stale_followup_actions_cannot_skip_expiry_or_clear_unread() {
        let mut b = reviewed();
        track_reply(&mut b, "TASK-1", RECORD, 2).unwrap();
        reconcile(&mut b, 2);
        let original = [followup_input(&b, None), followup_input(&b, Some(1))];
        for input in &original {
            rejected(b.clone(), input, 62);
            rejected(b.clone(), input, 63);
        }
        reconcile(&mut b, 63);
        assert_eq!(b.notifications, ["提醒到期 · TASK-1"]);
        for input in &original {
            rejected(b.clone(), input, 64);
        }
        rejected(b.clone(), &followup_input(&b, None), 64);
        let unread = b.cases["TASK-1"].update.clone();
        assert!(unread.is_some());
        let extend = followup_input(&b, Some(1440));
        track_reply(&mut b, "TASK-1", &extend.to_string(), 64).unwrap();
        reconcile(&mut b, 64);
        assert_eq!(b.cases["TASK-1"].followup(), Some(64 + 86400));
        assert!(b.cases["TASK-1"].update == unread);
        assert_eq!(b.notifications, ["提醒到期 · TASK-1"]);
        rejected(b, &extend, 65);
    }
    #[test]
    fn rescheduling_during_a_gap_preserves_the_record_and_stopped_tracking() {
        let mut b = tracked();
        let switch = switch_input(&b).to_string();
        track_reply(&mut b, "TASK-1", &switch, 3).unwrap();
        reconcile(&mut b, 3);
        let old = followup_input(&b, Some(1));
        b.jira_error = "offline".into();
        reconcile(&mut b, 4);
        rejected(b.clone(), &old, 5);
        let before = b.clone();
        let current = followup_input(&b, Some(1));
        track_reply(&mut b, "TASK-1", &current.to_string(), 5).unwrap();
        reconcile(&mut b, 5);
        let contact = b.cases["TASK-1"].contact.as_ref().unwrap();
        assert_eq!((contact.at, contact.next), (3, Some(65)));
        assert!(contact.stopped_follow && b.model.follows.is_empty());
        assert!(b.model.generation == 0 && b.pending.is_empty() && b.agent == before.agent);
        assert!(
            b.notifications.is_empty() && b.cases["TASK-1"].update == before.cases["TASK-1"].update
        );
    }
    #[test]
    fn manual_followup_before_deadline_is_not_an_expiry_at_commit() {
        let mut b = reviewed();
        track_reply(&mut b, "TASK-1", RECORD, 2).unwrap();
        reconcile(&mut b, 2);
        let before = b.clone();
        let now = followup_input(&b, None);
        track_reply(&mut b, "TASK-1", &now.to_string(), 61).unwrap();
        let brief = crate::reconcile_board(&before, &mut b, 62, false);
        assert_eq!(b.cases["TASK-1"].followup(), Some(0));
        assert!(b.cases["TASK-1"].update.is_none());
        assert!(crate::notify::take(&mut b, brief).is_empty());
    }
    #[test]
    fn wait_can_be_changed_without_contacting_source() {
        let mut b = reviewed();
        track_reply(&mut b, "TASK-1", RECORD, 2).unwrap();
        let now = followup_input(&b, None);
        track_reply(&mut b, "TASK-1", &now.to_string(), 3).unwrap();
        reconcile(&mut b, 3);
        assert_eq!(b.cases["TASK-1"].followup(), Some(0));
        let extend = followup_input(&b, Some(2));
        track_reply(&mut b, "TASK-1", &extend.to_string(), 4).unwrap();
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
