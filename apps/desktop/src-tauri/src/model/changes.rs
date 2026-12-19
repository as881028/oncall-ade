// Unread changes are scoped to the local operator and kept with the case.
// Only categories are recorded, never a copy of the underlying evidence.
use super::*;
use std::collections::BTreeSet;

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
}

impl Update {
    pub(super) fn summary(&self, t: u64) -> String {
        let age = t.saturating_sub(self.at);
        let time = match age {
            0..=59 => "剛剛".into(),
            60..=3599 => format!("{} 分鐘前", age / 60),
            3600..=86399 => format!("{} 小時前", age / 3600),
            _ => format!("{} 天前", age / 86400),
        };
        let labels = self
            .events
            .iter()
            .map(|k| k.label())
            .collect::<Vec<_>>()
            .join("、");
        format!("{time}更新 · {labels}")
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

fn collect(old: Option<&Case>, c: &Case, t: u64) -> Vec<Event> {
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
    if old.followup().is_some_and(|at| at > 0 && at <= t) && c.followup() == Some(0) {
        events.push(Event::FollowupDue);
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
        v.sessions
            .get("standard")
            .is_some_and(|s| matches!(s.state.as_str(), "blocked" | "interrupted"))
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
        let previous = before.cases.get(&c.id);
        if previous == Some(c) {
            continue;
        }
        let events = collect(previous, c, t);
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
            Some("內容更新")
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
        after.model.update_seq += 1;
        let u = c.update.get_or_insert_with(Default::default);
        u.seq = after.model.update_seq;
        u.at = t;
        u.events.extend(events);
        // A recovered or invalidated case should not present an earlier invitation as current.
        if !c
            .prompt
            .as_ref()
            .is_some_and(|p| p.kind == crate::attention::Kind::Review)
        {
            u.events.remove(&Event::Reviewable);
        }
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
