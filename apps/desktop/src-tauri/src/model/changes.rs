// Unread changes are scoped to the local operator and kept with the case.
// Keep categories and the most recent unread deadline, never the underlying evidence.
use super::*;
use crate::attention::Expired;
use std::{collections::BTreeSet, num::NonZeroU64};

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
enum Event {
    Assigned,
    Alert,
    Escalated,
    Edited,
    FollowupDue,
    TrackingGap,
    Evidence,
    Blocked,
    Invalidated,
    Reviewable,
    Recovered,
    Handback,
    Closed,
}

impl Event {
    fn label(self) -> &'static str {
        match self {
            Self::Assigned => "新派單",
            Self::Alert => "新告警",
            Self::Escalated => "嚴重度升級",
            Self::FollowupDue => "跟進到期",
            Self::TrackingGap => "定時追蹤有缺口",
            Self::Edited => "內容更新",
            Self::Evidence => "證據異動",
            Self::Blocked => "查證受阻",
            Self::Invalidated => "轉回建議失效",
            Self::Reviewable => "曾開放覆核",
            Self::Handback => "觀察有變",
            Self::Recovered => "告警解除",
            Self::Closed => "工單結束",
        }
    }
}

#[derive(Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Update {
    pub seq: u64,
    at: u64,
    events: BTreeSet<Event>,
    // The original deadline can precede the update by hours after a restart.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    reminder_due_at: Option<u64>,
}

fn elapsed(age: u64) -> String {
    match age {
        0..=59 => "剛剛".into(),
        60..=3599 => format!("{} 分鐘前", age / 60),
        3600..=86399 => format!("{} 小時前", age / 3600),
        _ => format!("{} 天前", age / 86400),
    }
}

impl Update {
    pub(super) fn summary(&self, t: u64) -> String {
        let time = elapsed(t.saturating_sub(self.at));
        let mut labels = self.events.iter().map(|k| k.label()).collect::<Vec<_>>();
        let reminder;
        if let Some(due) = self.reminder_due_at {
            reminder = format!("稍後提醒到期（{}）", elapsed(t.saturating_sub(due)));
            labels.push(&reminder);
        }
        format!("{time}更新 · {}", labels.join("、"))
    }
}

fn advance<'a>(c: &'a mut Case, sequence: &mut u64, t: u64) -> &'a mut Update {
    *sequence += 1;
    let u = c.update.get_or_insert_with(Default::default);
    u.seq = *sequence;
    u.at = t;
    // Never present an earlier review invitation after its case changed.
    if !c
        .prompt
        .as_ref()
        .is_some_and(|p| p.kind == crate::attention::Kind::Review)
    {
        u.events.remove(&Event::Reviewable);
    }
    u
}

// A list command may process the deadline before building that very list.
// Capture the transition here. A cleared delay alone could also mean cancellation.
pub(crate) fn deadline(c: &mut Case, sequence: &mut u64, expired: Expired, t: u64) {
    let u = advance(c, sequence, t);
    match expired {
        Expired::Reminder(at) => u.reminder_due_at = Some(at),
        Expired::FollowUp => {
            u.events.insert(Event::FollowupDue);
        }
    }
}

fn latest(c: &Case) -> Option<&Turn> {
    c.sessions
        .get("standard")?
        .turns
        .iter()
        .rev()
        .find(|v| !v.sop)
}

fn collect(old: Option<&Case>, c: &Case) -> Vec<Event> {
    let Some(old) = old.filter(|v| control::visible(v)) else {
        return if c.closed {
            vec![]
        } else if c.alert {
            vec![Event::Alert]
        } else {
            vec![Event::Assigned]
        };
    };
    if c.closed {
        return if old.closed {
            vec![]
        } else if c.alert {
            vec![Event::Recovered]
        } else {
            vec![Event::Closed]
        };
    }
    let mut events = vec![];
    if old.follow_result != c.follow_result
        && c.follow_result.as_ref().is_some_and(|r| r.needs_review)
    {
        events.push(Event::TrackingGap);
    }
    if old.observation.since > 0 && c.observation.since == 0 && !c.observation.reason.is_empty() {
        events.push(Event::Handback)
    }
    if c.severity > old.severity {
        events.push(Event::Escalated)
    }
    if (!old.changed && c.changed)
        || old.title != c.title
        || old.description != c.description
        || (old.source_version != c.source_version && c.reply_base.is_none())
        || old.unlisted != c.unlisted
    {
        events.push(Event::Edited);
    }
    if old.review.at != 0 && c.review.at == 0 && old.followup().is_none() {
        events.push(Event::Invalidated)
    }
    let ready = |v: &Case| {
        v.prompt
            .as_ref()
            .is_some_and(|p| p.kind == crate::attention::Kind::Review)
    };
    if !ready(old) && !old.review.paused && ready(c) {
        events.push(Event::Reviewable)
    }
    let blocked = |v: &Case| {
        v.sessions.get("standard").is_some_and(|s| {
            matches!(s.state.as_str(), "blocked" | "interrupted")
                && !s.issue.as_ref().is_some_and(|i| i.received)
        })
    };
    if !blocked(old) && blocked(c) {
        events.push(Event::Blocked)
    }
    if let (Some(before), Some(after)) = (latest(old), latest(c)) {
        if before.evidence != after.evidence {
            events.push(Event::Evidence)
        }
    }
    events
}

// Reconcile once in the same transaction as the state transition, not on UI reads.
pub fn record(before: &Board, after: &mut Board, t: u64) -> crate::notify::Brief {
    let mut brief = crate::notify::Brief::default();
    if !after.model.enabled {
        return brief;
    }
    if before.watch.triggered.is_none() && after.watch.triggered.is_some() {
        brief.add("新告警")
    }
    if before.watch.recovered.is_none() && after.watch.recovered.is_some() {
        brief.add("恢復")
    }
    if !before.watch.blocked && after.watch.blocked {
        brief.add("受阻")
    }
    let completed = after.config.notify_completed;
    for c in after.cases.values_mut() {
        if !control::visible(c) {
            c.update = None;
            continue;
        }
        let previous = before
            .cases
            .get(&c.id)
            .or_else(|| before.unconfirmed.cases.get(&c.id));
        if previous == Some(c) {
            continue;
        }
        let events = collect(previous, c);
        // Pick one reason per case and commit, even if escalation also ends observation.
        let reason = if events.contains(&Event::Recovered) {
            Some("恢復")
        } else if events.contains(&Event::Escalated) {
            Some("升級")
        } else if events.contains(&Event::Alert) {
            Some("新告警")
        } else if events.contains(&Event::Assigned) {
            Some("新派單")
        } else if events.contains(&Event::Blocked) {
            Some("受阻")
        } else if events.contains(&Event::Handback) {
            Some("觀察有變")
        } else if events.contains(&Event::Invalidated) {
            Some("請重新確認")
        } else if events.contains(&Event::Reviewable) {
            Some("待覆核")
        } else if events.contains(&Event::Edited) && c.changed {
            Some(if c.assignment_comment.is_some() {
                "公開留言"
            } else {
                "內容更新"
            })
        } else if completed
            && previous.is_some_and(|p| {
                p.sessions
                    .get("standard")
                    .is_some_and(|s| s.state == "running")
            })
            && c.sessions
                .get("standard")
                .is_some_and(|s| s.state == "done")
        {
            Some("查證完成")
        } else {
            None
        };
        if let Some(label) = reason {
            brief.add(label)
        }
        if events.is_empty() {
            continue;
        }
        advance(c, &mut after.model.update_seq, t)
            .events
            .extend(events);
    }
    brief
}

// Only a user action referencing a previously rendered, bounded page may acknowledge it.
pub fn acknowledge(b: &mut Board, num: &str) -> Result<(), String> {
    let n = num.parse::<u64>().map_err(|_| "異動摘要識別碼無效")?;
    let m = b
        .agent
        .messages
        .iter()
        .find(|m| m.number == n && m.number > b.model.reset_at && m.through.is_some())
        .ok_or("請重新查看異動摘要")?;
    let cutoff = m.through.unwrap();
    for id in &m.topics {
        if let Some(c) = b.cases.get_mut(id) {
            if control::visible(c) && c.update.as_ref().is_some_and(|u| u.seq <= cutoff) {
                c.update = None;
            }
        }
    }
    Ok(())
}

// Only an explicit UI action can clear a live group. Resolve membership again
// inside the same transaction, including newly linked or newly updated cases.
fn group<'a>(b: &'a Board, c: &'a Case) -> &'a str {
    if b.unified {
        let root = crate::unified::root(c);
        if !root.is_empty() && b.cases.get(root).is_some_and(control::visible) {
            return root;
        }
    }
    &c.id
}

#[derive(Deserialize)]
#[serde(tag = "source", rename_all = "snake_case", deny_unknown_fields)]
enum ReadCase {
    Group { owner: String, seq: NonZeroU64 },
    Digest { number: NonZeroU64, seq: NonZeroU64 },
}

// Check the displayed case version inside App::change. Other members can
// receive updates independently while the operator is reading this case.
pub fn acknowledge_case(b: &mut Board, id: &str, input: &str) -> Result<(), String> {
    const STALE: &str = "此筆異動已更新或已讀，請重新核對最新異動";
    // Serde's internally tagged enums also accept positional arrays.
    if !input.trim_start().starts_with('{') {
        return Err("無效的異動版本".into());
    }
    let shown: ReadCase = serde_json::from_str(input).map_err(|_| "無效的異動版本")?;
    let c = b
        .cases
        .get(id)
        .filter(|c| !id.is_empty() && c.id == id && control::visible(c))
        .ok_or(STALE)?;
    let current = c.update.as_ref().ok_or(STALE)?.seq;
    let matches = match shown {
        ReadCase::Group { owner, seq } => seq.get() == current && group(b, c) == owner,
        ReadCase::Digest { number, seq } => {
            seq.get() == current
                && number.get() > b.model.reset_at
                && b.agent.messages.iter().any(|m| {
                    m.number == number.get()
                        && m.through.is_some_and(|cutoff| current <= cutoff)
                        && m.topics.iter().any(|key| key == id)
                        && m.topics
                            .iter()
                            .chain(&m.page_owners)
                            .all(|key| b.cases.get(key).is_some_and(control::visible))
                })
        }
    };
    if !matches {
        return Err(STALE.into());
    }
    b.cases.get_mut(id).unwrap().update = None;
    Ok(())
}

pub fn acknowledge_group(b: &mut Board, key: &str, input: &str) -> Result<(), String> {
    let shown: Vec<(String, u64)> = serde_json::from_str(input).map_err(|_| "無效的異動版本")?;
    if shown.is_empty() || shown.len() > 10 || key.is_empty() {
        return Err("請開啟逐筆摘要確認異動".into());
    }
    let current: BTreeSet<_> = b
        .cases
        .values()
        .filter(|c| control::visible(c) && group(b, c) == key)
        .filter_map(|c| Some((c.id.clone(), c.update.as_ref()?.seq)))
        .collect();
    if current.len() != shown.len() || current != shown.into_iter().collect() {
        return Err("這組異動已更新，請重新核對後再標示已讀".into());
    }
    for (id, _) in current {
        b.cases.get_mut(&id).unwrap().update = None;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn alerts(n: usize) -> Board {
        let mut b = Board::default();
        b.model.enabled = true;
        for i in 0..n {
            let id = format!("ALERT-{i:02}");
            b.cases.insert(
                id.clone(),
                Case {
                    id,
                    alert: true,
                    severity: 1,
                    ..Default::default()
                },
            );
        }
        record(&Board::default(), &mut b, 10);
        b
    }
    fn join(b: &mut Board, id: &str) {
        b.unified = true;
        b.cases.get_mut(id).unwrap().signal = Some(crate::unified::Signal {
            owner: "ALERT-00".into(),
            symptom: "delay".into(),
            origin: id.into(),
        });
    }
    #[test]
    fn reminder_due_merges_unread_protects_against_old_ack_and_survives_restart_once() {
        let mut b = alerts(1);
        let id = "ALERT-00";
        crate::review::reconcile(&mut b, 10);
        let at = crate::attention::remind(&mut b, id, Some(1), 11).unwrap();
        ask(&mut b, "異動摘要", at - 1).unwrap();
        let page = b.agent.messages.last().unwrap().number.to_string();
        let before = b.clone();
        b.cases.get_mut(id).unwrap().updated = at; // An ordinary heartbeat.
        let brief = crate::reconcile_board(&before, &mut b, at, false);
        assert_eq!(crate::notify::take(&mut b, brief), "待辦提醒 1 件");
        assert_eq!(b.notices, ["提醒到期 · ALERT-00"]);
        let update = b.cases[id].update.as_ref().unwrap();
        let summary = update.summary(at);
        assert!(summary.contains("稍後提醒到期"), "{summary}");
        assert!(summary.contains("新告警") && !summary.contains("跟進到期"));
        assert_eq!(update.reminder_due_at, Some(at));
        assert_eq!(update.seq, before.model.update_seq + 1);
        assert!(b.cases[id].sessions.is_empty() && b.pending.is_empty());
        assert!(
            b.agent == before.agent && b.model.question.is_empty() && b.model.queued.is_empty()
        );
        assert!(acknowledge_group(&mut b, id, r#"[["ALERT-00",1]]"#).is_err());
        acknowledge(&mut b, &page).unwrap();
        assert!(b.cases[id].update.is_some());

        for read in [false, true] {
            if read {
                acknowledge_group(&mut b, id, r#"[["ALERT-00",2]]"#).unwrap();
            }
            let saved = b.clone();
            b = serde_json::from_value(json!(saved)).unwrap();
            let brief = crate::reconcile_board(&saved, &mut b, at + 5, true);
            assert!(crate::notify::take(&mut b, brief).is_empty());
            assert_eq!(b.model.update_seq, 2);
            assert_eq!(b.cases[id].update.is_none(), read);
            assert!(b.cases[id].update == saved.cases[id].update);
            assert_eq!(b.notices, saved.notices);
        }
    }
    #[test]
    fn reminder_expiring_in_the_summary_command_is_visible_on_that_page() {
        let mut b = alerts(1);
        let id = "ALERT-00";
        acknowledge_group(&mut b, id, r#"[["ALERT-00",1]]"#).unwrap();
        crate::review::reconcile(&mut b, 10);
        let at = crate::attention::remind(&mut b, id, Some(1), 10).unwrap();
        let before = b.clone();
        ask(&mut b, "異動摘要", at).unwrap();
        let page = b.agent.messages.last().unwrap();
        assert_eq!(page.topics, [id]);
        assert!(page.text.contains("稍後提醒到期"));
        assert_eq!(page.through, Some(before.model.update_seq + 1));
        let number = page.number.to_string();
        let brief = crate::reconcile_board(&before, &mut b, at, false);
        assert_eq!(crate::notify::take(&mut b, brief), "待辦提醒 1 件");
        assert_eq!(b.model.update_seq, before.model.update_seq + 1);
        acknowledge(&mut b, &number).unwrap();
        assert!(b.cases[id].update.is_none());
    }

    #[test]
    fn repeating_an_unread_reminder_preserves_the_last_due_time_until_the_next_expiry() {
        let mut b = alerts(1);
        let id = "ALERT-00";
        crate::review::reconcile(&mut b, 10);
        let first = crate::attention::remind(&mut b, id, Some(1), 10).unwrap();
        crate::review::reconcile(&mut b, first);
        let previous = b.cases[id].update.clone().unwrap();
        let next = crate::attention::remind(&mut b, id, Some(30), first + 1).unwrap();
        assert!(b.cases[id].update.as_ref() == Some(&previous));
        ask(&mut b, "異動摘要", next - 1).unwrap();
        let page = b.agent.messages.last().unwrap();
        assert!(page.text.contains("稍後提醒到期") && page.text.contains("1 分鐘後提醒"));
        let number = page.number.to_string();
        crate::review::reconcile(&mut b, next);
        acknowledge(&mut b, &number).unwrap();
        let latest = b.cases[id].update.as_ref().unwrap();
        assert_eq!(latest.seq, previous.seq + 1);
        assert_eq!(latest.reminder_due_at, Some(next));
        assert_eq!(latest.summary(next).matches("稍後提醒到期").count(), 1);
        assert_eq!(b.notices.len(), 2);
    }

    #[test]
    fn reminder_due_on_restart_is_distinct_from_external_followup() {
        let mut b = alerts(1);
        acknowledge_group(&mut b, "ALERT-00", r#"[["ALERT-00",1]]"#).unwrap();
        b.jira_error = "offline".into();
        b.cases.insert(
            "JOB-1".into(),
            Case {
                id: "JOB-1".into(),
                assignee: "demo".into(),
                contact: Some(crate::review::Contact {
                    at: 10,
                    next: Some(70),
                    stopped_follow: false,
                }),
                ..Default::default()
            },
        );
        crate::review::reconcile(&mut b, 10);
        crate::attention::remind(&mut b, "ALERT-00", Some(1), 10).unwrap();
        let mut loaded = serde_json::from_value(json!(b)).unwrap();
        let brief = crate::reconcile_board(&b, &mut loaded, 90, true);
        assert_eq!(crate::notify::take(&mut loaded, brief), "待辦提醒 2 件");
        let alarm = loaded.cases["ALERT-00"].update.as_ref().unwrap();
        assert_eq!(alarm.reminder_due_at, Some(70));
        assert!(alarm.summary(90).contains("稍後提醒到期") && alarm.events.is_empty());
        let ticket = loaded.cases["JOB-1"].update.as_ref().unwrap();
        assert_eq!(ticket.reminder_due_at, None);
        assert!(ticket.events == BTreeSet::from([Event::FollowupDue]));
        ask(&mut loaded, "異動摘要", 91).unwrap();
        let m = loaded.agent.messages.last().unwrap();
        assert!(m.text.contains("稍後提醒到期") && m.text.contains("跟進到期"));
        assert_eq!(m.topics.len(), 2);
    }

    #[test]
    fn reminder_cancel_or_reschedule_before_commit_does_not_report_the_old_deadline() {
        let mut b = alerts(2);
        crate::review::reconcile(&mut b, 10);
        for id in ["ALERT-00", "ALERT-01"] {
            crate::attention::remind(&mut b, id, Some(1), 10).unwrap();
        }
        // The command was accepted just before expiry. Commit crosses the second boundary.
        let before = b.clone();
        crate::attention::remind(&mut b, "ALERT-00", None, 69).unwrap();
        let later = crate::attention::remind(&mut b, "ALERT-01", Some(2), 69).unwrap();
        let brief = crate::reconcile_board(&before, &mut b, 70, false);
        assert!(crate::notify::take(&mut b, brief).is_empty());
        assert_eq!(b.model.update_seq, before.model.update_seq);
        let before = b.clone();
        // A local action can reconcile another case before the outer commit.
        crate::attention::remind(&mut b, "ALERT-00", Some(1), later).unwrap();
        let brief = crate::reconcile_board(&before, &mut b, later, false);
        assert_eq!(crate::notify::take(&mut b, brief), "待辦提醒 1 件");
        assert_eq!(b.notices, ["提醒到期 · ALERT-01"]);
        assert!(b.cases["ALERT-00"].update == before.cases["ALERT-00"].update);
        let update = b.cases["ALERT-01"].update.as_ref().unwrap();
        assert_eq!(update.reminder_due_at, Some(later));
        assert!(update.summary(later).contains("稍後提醒到期"));
    }

    #[test]
    fn reminder_ticket_edit_or_escalation_at_deadline_only_records_the_change() {
        let mut b = alerts(1);
        b.cases.insert(
            "JOB-1".into(),
            Case {
                id: "JOB-1".into(),
                assignee: "demo".into(),
                service: "build".into(),
                ..Default::default()
            },
        );
        crate::review::reconcile(&mut b, 10);
        for id in ["ALERT-00", "JOB-1"] {
            crate::attention::remind(&mut b, id, Some(1), 10).unwrap();
        }
        let before = b.clone();
        b.cases.get_mut("ALERT-00").unwrap().severity = 3;
        let ticket = b.cases.get_mut("JOB-1").unwrap();
        ticket.updated = 70;
        ticket.title = "修改需求".into();
        let brief = crate::reconcile_board(&before, &mut b, 70, false);
        assert!(b.notices.is_empty());
        assert!(!crate::notify::take(&mut b, brief).contains("待辦提醒"));
        for (id, label) in [("ALERT-00", "嚴重度升級"), ("JOB-1", "內容更新")] {
            assert_eq!(b.cases[id].prompt.as_ref().unwrap().until, 0);
            let text = b.cases[id].update.as_ref().unwrap().summary(70);
            assert!(text.contains(label) && !text.contains("提醒到期"), "{text}");
        }
    }

    #[test]
    fn case_read_cannot_consume_a_reminder_expiring_before_or_during_the_commit() {
        let id = "ALERT-01";
        let mut shown = alerts(2);
        join(&mut shown, id);
        crate::review::reconcile(&mut shown, 10);
        ask(&mut shown, "優先建議", 10).unwrap();
        let read = r#"{"source":"group","owner":"ALERT-00","seq":2}"#;
        let at = crate::attention::remind(&mut shown, id, Some(1), 11).unwrap();
        for expiry_first in [false, true] {
            let mut b = shown.clone();
            // App::change applies an accepted read before it reconciles deadlines.
            if !expiry_first {
                acknowledge_case(&mut b, id, read).unwrap();
            }
            crate::reconcile_board(&shown, &mut b, at, false);
            let due = b.cases[id].update.as_ref().unwrap();
            assert_eq!(due.reminder_due_at, Some(at));
            assert_eq!(due.seq, shown.model.update_seq + 1);
            assert_eq!(due.events.contains(&Event::Alert), expiry_first);
            let latest = json!({"source":"group","owner":"ALERT-00","seq":due.seq}).to_string();
            let mut expected = b.clone();
            assert!(acknowledge_case(&mut b, id, read).is_err());
            assert!(b == expected);
            expected.cases.get_mut(id).unwrap().update = None;
            acknowledge_case(&mut b, id, &latest).unwrap();
            assert!(b == expected);
            assert!(b.cases["ALERT-00"].update == shown.cases["ALERT-00"].update);
            assert!(b.agent == shown.agent && b.pending.is_empty());
        }
    }

    #[test]
    fn case_read_in_a_large_group_keeps_other_changes_across_restart() {
        let mut b = alerts(12);
        for n in 1..12 {
            join(&mut b, &format!("ALERT-{n:02}"));
        }
        let shown = r#"{"source":"group","owner":"ALERT-00","seq":2}"#;
        let before = b.clone();
        b.cases.get_mut("ALERT-00").unwrap().severity = 3;
        crate::reconcile_board(&before, &mut b, 10, false);
        let mut expected = b.clone();
        expected.cases.get_mut("ALERT-01").unwrap().update = None;
        acknowledge_case(&mut b, "ALERT-01", shown).unwrap();
        assert!(b == expected);
        assert!(acknowledge_case(&mut b, "ALERT-01", shown).is_err());
        let mut loaded = serde_json::from_value(json!(b)).unwrap();
        let brief = crate::reconcile_board(&b, &mut loaded, 11, true);
        assert!(crate::notify::take(&mut loaded, brief).is_empty());
        assert!(loaded.cases == expected.cases);
        assert_eq!(
            loaded.cases.values().filter(|c| c.update.is_some()).count(),
            11
        );
    }

    #[test]
    fn case_read_requires_the_same_visible_target_and_group() {
        let mut b = alerts(3);
        let id = "ALERT-01";
        join(&mut b, id);
        let shown = r#"{"source":"group","owner":"ALERT-00","seq":2}"#;
        let before = b.clone();
        for other in ["ALERT-00", "ALERT-02", "alert-01", "ALERT-01 ", ""] {
            assert!(acknowledge_case(&mut b, other, shown).is_err());
        }
        assert!(b == before);
        for key in [id, "ALERT-00"] {
            let mut hidden = b.clone();
            hidden.cases.get_mut(key).unwrap().alert = false;
            assert!(acknowledge_case(&mut hidden, id, shown).is_err());
            assert!(hidden.cases[id].update.is_some());
        }
        let mut relinked = b.clone();
        relinked.cases.get_mut(id).unwrap().signal = None;
        assert!(acknowledge_case(&mut relinked, id, shown).is_err());
        b.cases.get_mut(id).unwrap().severity = 2;
        record(&before, &mut b, 10);
        assert!(acknowledge_case(&mut b, id, shown).is_err());
        assert_eq!(b.cases[id].update.as_ref().unwrap().seq, 4);
    }

    #[test]
    fn case_read_checks_digest_topics_cutoff_and_current_version() {
        let mut b = alerts(11);
        ask(&mut b, "異動摘要", 10).unwrap();
        let page = b.agent.messages.last().unwrap();
        assert_eq!(page.topics.len(), 10);
        assert!(!page.topics.iter().any(|id| id == "ALERT-00"));
        let input = |seq| json!({"source":"digest","number":page.number,"seq":seq}).to_string();
        let (off_page, stale, newer, valid) = (input(1), input(2), input(12), input(3));
        assert!(acknowledge_case(&mut b, "ALERT-00", &off_page).is_err());
        let before = b.clone();
        b.cases.get_mut("ALERT-01").unwrap().severity = 3;
        record(&before, &mut b, 10);
        assert!(acknowledge_case(&mut b, "ALERT-01", &stale).is_err());
        assert!(acknowledge_case(&mut b, "ALERT-01", &newer).is_err());
        let mut expected = b.clone();
        expected.cases.get_mut("ALERT-02").unwrap().update = None;
        acknowledge_case(&mut b, "ALERT-02", &valid).unwrap();
        assert!(acknowledge_case(&mut b, "ALERT-02", &valid).is_err());
        assert!(b == expected);
    }

    #[test]
    fn case_read_rejects_missing_cleared_or_hidden_digest() {
        let mut b = alerts(11);
        join(&mut b, "ALERT-01");
        ask(&mut b, "異動摘要", 10).unwrap();
        let page = b.agent.messages.last().unwrap();
        assert_eq!(page.page_owners, ["ALERT-00"]);
        let shown = json!({"source":"digest", "number": page.number,"seq":2}).to_string();
        let check = |mut board: Board| {
            let before = board.clone();
            assert!(acknowledge_case(&mut board, "ALERT-01", &shown).is_err());
            assert!(board == before);
        };
        for id in ["ALERT-00", "ALERT-01", "ALERT-02"] {
            let mut hidden = b.clone();
            hidden.cases.get_mut(id).unwrap().alert = false;
            check(hidden);
        }
        let mut cleared = b.clone();
        cleared.model.reset_at = page.number;
        check(cleared);
        let mut ordinary = b.clone();
        ordinary.agent.messages.last_mut().unwrap().through = None;
        check(ordinary);
        b.agent.messages.clear();
        check(b);
    }

    #[test]
    fn case_read_rejects_malformed_or_mixed_scopes() {
        let mut b = alerts(1);
        ask(&mut b, "異動摘要", 10).unwrap();
        let before = b.clone();
        for raw in [
            r#"["group","ALERT-00",1]"#,
            r#"  ["digest",1,1]"#,
            r#"{"owner":"ALERT-00","seq":1}"#,
            r#"{"source":0,"owner":"ALERT-00","seq":1}"#,
            r#"{"source":"group","owner":"ALERT-00","seq":1,"seq":1}"#,
            r#"{"source":"group","owner":"ALERT-00","seq":1,"number":1}"#,
            r#"{"source":"group","owner":"ALERT-00","seq":1.0}"#,
            r#"{"source":"group","owner":"ALERT-00","seq":"1"}"#,
            r#"{"source":"group","owner":"ALERT-00","seq":0}"#,
            r#"{"source":"digest","number":0,"seq":1}"#,
            r#"{"source":"digest","number":1,"seq":1,"owner":"ALERT-00"}"#,
        ] {
            assert!(acknowledge_case(&mut b, "ALERT-00", raw).is_err(), "{raw}");
        }
        assert!(b == before);
    }

    #[test]
    fn group_read_is_atomic_across_new_versions_links_and_visibility() {
        let mut b = alerts(4);
        let root = "ALERT-00";
        join(&mut b, "ALERT-01");
        let viewed = r#"[["ALERT-00",1],["ALERT-01",2]]"#;
        let mut copy = b.clone();
        for invalid in [
            "[]",
            "bad",
            r#"[["ALERT-00",1]]"#,
            r#"[["ALERT-00",1],["ALERT-00",1]]"#,
            r#"[["ALERT-00",1],["ALERT-02",3]]"#,
        ] {
            assert!(acknowledge_group(&mut copy, root, invalid).is_err());
        }
        join(&mut copy, "ALERT-02");
        assert!(acknowledge_group(&mut copy, root, viewed).is_err());
        copy.cases.get_mut("ALERT-02").unwrap().signal = None;
        copy.cases.get_mut(root).unwrap().alert = false;
        assert!(acknowledge_group(&mut copy, root, viewed).is_err());
        assert_eq!(group(&copy, &copy.cases["ALERT-01"]), "ALERT-01");
        assert!(copy.cases.values().all(|c| c.update.is_some()));

        let before = b.clone();
        b.cases.get_mut("ALERT-01").unwrap().severity = 3;
        record(&before, &mut b, 11);
        assert!(acknowledge_group(&mut b, root, viewed).is_err());
        assert!(b.cases.values().all(|c| c.update.is_some()));
        let shown = r#"[["ALERT-01",5],["ALERT-00",1]]"#;
        let before = b.clone();
        acknowledge_group(&mut b, root, shown).unwrap();
        assert!(record(&before, &mut b, 12).text().is_empty());
        assert!(b.cases[root].update.is_none() && b.cases["ALERT-01"].update.is_none());
        assert!(b.cases["ALERT-02"].update.is_some() && b.cases["ALERT-03"].update.is_some());
        assert!(b.agent == before.agent && b.pending.is_empty() && b.model == before.model);
        assert!(acknowledge_group(&mut b, root, shown).is_err());
    }

    #[test]
    fn group_larger_than_one_page_requires_paged_acknowledgement() {
        let mut b = alerts(11);
        for n in 1..11 {
            join(&mut b, &format!("ALERT-{n:02}"));
        }
        let versions: Vec<_> = b
            .cases
            .values()
            .map(|c| (&c.id, c.update.as_ref().unwrap().seq))
            .collect();
        let shown = serde_json::to_string(&versions).unwrap();
        assert!(acknowledge_group(&mut b, "ALERT-00", &shown).is_err());
        assert!(b.cases.values().all(|c| c.update.is_some()));
    }

    #[test]
    fn only_ack_displayed_versions_including_concurrent_updates() {
        let mut b = alerts(25);
        ask(&mut b, "異動摘要", 11).unwrap();
        let m = b.agent.messages.last().unwrap().clone();
        assert!(m.text.contains("25 件") && m.topics.len() == 10);
        let first = &m.topics[0];
        let before = b.clone();
        b.cases.get_mut(first).unwrap().severity = 3;
        record(&before, &mut b, 11);
        let mut b: Board = serde_json::from_value(json!(b)).unwrap();
        acknowledge(&mut b, &m.number.to_string()).unwrap();
        assert_eq!(b.cases.values().filter(|c| c.update.is_some()).count(), 16);
        assert!(b.cases[first].update.as_ref().unwrap().seq > m.through.unwrap());
        ask(&mut b, "下一頁", 12).unwrap();
        let next = b.agent.messages.last().unwrap();
        assert!(next.text.contains("第 1/2 頁") && next.text.contains("嚴重度升級"));
        assert_eq!(&next.topics[0], first);
        ask(&mut b, "下一頁", 13).unwrap();
        assert_eq!(b.agent.messages.last().unwrap().topics.len(), 6);
        ask(&mut b, "工作總覽", 14).unwrap();
        assert!(acknowledge(&mut b, "4").is_err());
        assert!(b.pending.is_empty() && b.model.question.is_empty());
    }
    #[test]
    fn one_row_per_case_heartbeat_is_silent_and_recovery_stays_readable() {
        let mut b = alerts(1);
        let key = "ALERT-00";
        let old = b.clone();
        b.cases.get_mut(key).unwrap().updated = 34;
        record(&old, &mut b, 34);
        assert_eq!(b.model.update_seq, 1);
        b.cases.get_mut(key).unwrap().closed = true;
        record(&old, &mut b, 35);
        ask(&mut b, "未讀異動", 36).unwrap();
        let m = b.agent.messages.last().unwrap();
        assert_eq!(m.topics, [key]);
        assert!(m.text.contains("新告警、告警解除") && m.text.contains("已結束"));
        assert_eq!(workspace::resolve(&b, "第一件").unwrap(), key);
        let old = b.clone();
        b.cases.get_mut(key).unwrap().alert = false;
        record(&old, &mut b, 37);
        assert!(b.cases[key].update.is_none());
        ask(&mut b, "未讀異動", 38).unwrap();
        assert!(b.agent.messages.last().unwrap().topics.is_empty());
    }
}

#[test]
fn recovered_preview_alert_stays_local() {
    let mut b = Board::default();
    b.config.onboarded = true;
    let t = now();
    prepare(&mut b, t);
    while let Some(job) = next(&b, t) {
        finish(&mut b, &job, platform::local(&job), t);
    }
    recheck(&mut b, t + 2).unwrap();
    assert!(b.cases.values().any(|c| c.alert && c.closed));
    assert!(
        b.pending.is_empty(),
        "unexpected queued event: {:?}",
        b.pending[0]["kind"]
    );
}
