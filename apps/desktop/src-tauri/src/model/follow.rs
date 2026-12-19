use super::*;
use regex::Regex;
use std::sync::LazyLock;

#[derive(Clone, PartialEq, Serialize, Deserialize)]
pub struct Follow {
    // The creating message distinguishes identical schedules started in the same second.
    #[serde(default)]
    pub serial: u64,
    pub interval: u64,
    pub next: u64,
    pub until: u64,
    #[serde(default)]
    pub checked: u64,
    #[serde(default)]
    pub unchanged: u32,
    #[serde(default)]
    pub last: Check,
}

#[derive(Clone, Copy, Default, Serialize, Deserialize, PartialEq, Debug)]
#[serde(rename_all = "snake_case")]
pub enum Check {
    #[default]
    Waiting,
    Busy,
    Unavailable,
    Same,
    Recheck,
}

// Compare only the visible, scoped evidence recorded by the last successful investigation.
// A gap, a new ticket revision or an interrupted run never qualifies as "unchanged".
pub(super) fn compare(b: &Board, c: &Case, t: u64) -> Check {
    let session = c.sessions.get("standard");
    if session.is_some_and(|s| s.state == "running") {
        return Check::Busy;
    }
    if crate::review::source_gap(b, t)
        || (b.kuma.is_none()
            && (b.model.company
                || (required(c).contains(&"GitLab")
                    && b.watch.samples.last().is_some_and(|s| !s.valid))))
    {
        return Check::Unavailable;
    }
    // Only reuse a peer when this case has no investigation of its own.
    // Never copy another ticket's response or mark the ticket reviewed.
    let shared = b.unified && b.kuma.is_some() && session.is_none() && !c.changed;
    let previous = session
        .filter(|s| s.state == "done" && !c.changed)
        .and_then(|s| s.turns.iter().rev().find(|v| !v.sop));
    if previous.is_none() && !shared {
        return Check::Recheck;
    }
    let (data, keys) = if b.kuma.is_some() {
        let (_, map) = incident_sources(b, vec![c.id.clone()]);
        let keys = map.keys().cloned().collect::<Vec<_>>();
        (Value::Object(map), keys)
    } else {
        (
            sources(b),
            required(c).into_iter().map(str::to_owned).collect(),
        )
    };
    let mut current = Vec::new();
    for key in keys {
        let Some(value) = data[&key].as_str().filter(|v| !v.trim().is_empty()) else {
            return Check::Unavailable;
        };
        current.push(format!("{} · {}", key, short(value, 320)));
    }
    let shared_match = shared
        && crate::unified::members(b, c).iter().any(|peer| {
            peer.id != c.id
                && control::visible(peer)
                && !peer.closed
                && !peer.unlisted
                && !peer.changed
                && peer
                    .sessions
                    .get("standard")
                    .filter(|s| s.state == "done")
                    .and_then(|s| s.turns.iter().rev().find(|v| !v.sop))
                    .is_some_and(|turn| current == turn.evidence)
        });
    if !current.is_empty()
        && (shared_match || previous.is_some_and(|turn| current == turn.evidence))
    {
        Check::Same
    } else {
        Check::Recheck
    }
}

pub(super) fn command(b: &mut Board, q: &str, t: u64) -> Result<bool, String> {
    static TRACK: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(
        r"(?i)^(?:請)?(?:幫我)?(追蹤|停止追蹤|取消追蹤)\s*([a-z][a-z0-9_-]*)(?:\s*每\s*([0-9]{1,4})\s*分鐘\s*(?:共|持續)\s*([0-9]{1,4})\s*分鐘)?$"
    ).unwrap()
    });
    let syntax = "請輸入「追蹤 單號 每 10 分鐘 共 60 分鐘」或「停止追蹤 單號」";
    let Some(cap) = TRACK.captures(q) else {
        let verb = q.trim_start_matches("請").trim_start_matches("幫我");
        return if ["追蹤", "停止追蹤", "取消追蹤"]
            .iter()
            .any(|v| verb.starts_with(v))
        {
            Err(syntax.into())
        } else {
            Ok(false)
        };
    };
    let id = cap[2].to_ascii_uppercase();
    let message = if &cap[1] == "追蹤" {
        let c = b
            .cases
            .get(&id)
            .filter(|c| !c.closed && !c.unlisted && control::visible(c))
            .ok_or("找不到可追蹤的案件")?;
        if c.followup().is_some() {
            return Err("已設定回覆跟進，請先確認此單".into());
        }
        if b.model.follows.contains_key(&c.id) {
            return Err("已在追蹤，請先停止舊排程".into());
        }
        let minutes = |i: usize| {
            cap.get(i)
                .and_then(|m| m.as_str().parse::<u64>().ok())
                .ok_or(syntax)
        };
        let (step, total) = (minutes(3)?, minutes(4)?);
        if step < 1 || total <= step || total > 1440 || (total - 1) / step > 24 {
            return Err("間隔至少 1 分鐘，期限須大於間隔且不超過 1440 分鐘，最多 24 次重查".into());
        }
        b.model.follows.insert(
            id.clone(),
            Follow {
                serial: b.agent.serial + 1,
                interval: step * 60,
                next: t + step * 60,
                until: t + total * 60,
                checked: 0,
                unchanged: 0,
                last: Check::Waiting,
            },
        );
        format!("{id} 每 {step} 分鐘比對已取得的來源，內容有變或缺少查證才重查。{total} 分鐘後停止，僅程式執行期間有效。")
    } else {
        if cap.get(3).is_some() {
            return Err(syntax.into());
        }
        b.model.follows.remove(&id).ok_or("沒有這筆追蹤")?;
        format!("{id} 已停止後續追蹤，不影響本輪調查。")
    };
    b.agent.say(t, q, "追蹤排程", message, vec![id]);
    Ok(true)
}

pub fn due(b: &Board, t: u64) -> bool {
    b.model.enabled
        && b.model
            .follows
            .values()
            .any(|w| w.next <= t || w.until <= t)
}

// A worker can cover at most three members. A shared incident id alone
// does not prove the pending job covers this particular ticket.
fn covering_worker(b: &Board, c: &Case) -> bool {
    b.unified
        && b.kuma.is_some()
        && crate::unified::members(b, c).iter().any(|peer| {
            peer.id != c.id
                && control::visible(peer)
                && !peer.closed
                && !peer.unlisted
                && peer
                    .sessions
                    .get("standard")
                    .is_some_and(|s| s.state == "running")
                && incident_sources(b, vec![peer.id.clone()]).0.contains(&c.id)
        })
}

pub fn tick(b: &mut Board, t: u64) {
    let mut ids: Vec<_> = b.model.follows.keys().cloned().collect();
    if b.unified {
        ids.sort_by_key(|id| {
            b.cases
                .get(id)
                .is_some_and(|c| crate::unified::root(c) != id)
        });
    }
    for id in ids {
        let w = &b.model.follows[&id];
        if t >= w.until
            || !b
                .cases
                .get(&id)
                .is_some_and(|c| !c.closed && control::visible(c))
        {
            b.model.follows.remove(&id);
            b.notice(format!("{id} 追蹤已結束"));
            continue;
        }
        if t < w.next {
            continue;
        }
        let case = &b.cases[&id];
        let check = if covering_worker(b, case) {
            Check::Busy
        } else {
            compare(b, case, t)
        };
        // Advance past missed slots without replaying a burst after sleep.
        let w = b.model.follows.get_mut(&id).unwrap();
        w.next += ((t - w.next) / w.interval + 1) * w.interval;
        w.checked = t;
        w.last = check;
        if check == Check::Same {
            w.unchanged += 1;
        }
        if check != Check::Recheck {
            continue;
        }
        if b.schedule(&id, "standard", "重新查證", t).is_err() {
            b.model.follows.remove(&id);
            b.notice(format!("{id} 排程失敗，已停止追蹤"));
        }
    }
}

// The webview computes local midnight (including DST). Limit the request to today.
pub fn daily(b: &mut Board, start: u64, t: u64) -> Result<(), String> {
    if start > t || t - start > 25 * 3600 {
        return Err("本機日期異常，請重新整理".into());
    }
    workspace::daily(b, start, t);
    Ok(())
}

pub(super) fn activity(b: &Board, start: u64, t: u64) -> String {
    let today = |time: u64| (start..=t).contains(&time);
    let cases: Vec<_> = b.cases.values().filter(|c| control::visible(c)).collect();
    let opened = cases.iter().filter(|c| !c.alert && today(c.opened)).count();
    let alerts = cases.iter().filter(|c| c.alert && today(c.opened)).count();
    let turns = cases
        .iter()
        .flat_map(|c| c.sessions.values())
        .flat_map(|s| &s.turns)
        .filter(|turn| !turn.sop && today(turn.time))
        .count();
    format!("今日新開工單 {opened} 件 · 新告警 {alerts} 件 · 完成調查 {turns} 輪")
}

#[cfg(test)]
mod tests {
    use super::*;
    const ID: &str = "CI-3142";
    fn setup(t: u64) -> Board {
        let mut b = Board::default();
        b.config.onboarded = true;
        prepare(&mut b, t);
        b
    }
    #[test]
    fn monitor_tracking_uses_only_scoped_fresh_evidence() {
        let t = now();
        let mut b = Board::default();
        b.kuma = Some(Default::default());
        prepare(&mut b, t);
        let mut rows = crate::kuma::Rows::from([
            (1, ("web".into(), Some(false))),
            (2, ("database".into(), Some(true))),
        ]);
        crate::kuma::apply(&mut b, Some(rows.clone()), t);
        let job = next(&b, t).unwrap();
        finish(&mut b, &job, platform::local(&job), t);
        let id = job.topics[0].clone();
        ask(&mut b, &format!("追蹤 {id} 每 1 分鐘 共 10 分鐘"), t).unwrap();
        rows.get_mut(&2).unwrap().0 = "changed".into();
        crate::kuma::apply(&mut b, Some(rows.clone()), t + 60);
        tick(&mut b, t + 60);
        assert_eq!(b.model.follows[&id].last, Check::Same);
        tick(&mut b, t + 120);
        assert_eq!(b.model.follows[&id].last, Check::Unavailable);
        let generation = b.model.generation;
        rows.get_mut(&1).unwrap().1 = Some(true);
        crate::kuma::apply(&mut b, Some(rows), t + 180);
        tick(&mut b, t + 180);
        assert!(b.cases[&id].closed && b.model.follows.is_empty());
        assert_eq!(generation, b.model.generation);
    }
    #[test]
    fn same_evidence_preserves_review_and_silences_background() {
        let t = now();
        let mut b = setup(t);
        while let Some(job) = next(&b, t) {
            finish(&mut b, &job, platform::local(&job), t);
        }
        crate::review::reconcile(&mut b, t);
        let revision = b.cases[ID].review.revision;
        crate::review::confirm(
            &mut b,
            ID,
            &json!({"revision":revision,"note":"已確認"}).to_string(),
            t,
        )
        .unwrap();
        crate::review::reconcile(&mut b, t);
        let before = b.cases[ID].clone();
        ask(&mut b, "追蹤 CI-3142 每 1 分鐘 共 10 分鐘", t).unwrap();
        let generation = b.model.generation;
        let count = b.notifications.len();
        let mut b: Board = serde_json::from_value(json!(b)).unwrap();
        assert!(count > 0);
        tick(&mut b, t + 60);
        assert_eq!(b.model.generation, generation);
        assert!(b.cases[ID] == before);
        assert!(b.notifications.is_empty());
        assert_eq!(b.model.follows[ID].unchanged, 1);
        b.unknown = true;
        tick(&mut b, t + 120);
        assert_eq!(b.model.follows[ID].last, Check::Unavailable);
        assert_eq!(b.model.generation, generation);
        b.unknown = false;
        b.start_watch("30", "10", t + 121).unwrap();
        tick(&mut b, t + 180);
        assert_eq!(b.model.generation, generation + 1);
        assert!(b.cases[ID].review.draft.is_empty());
        let j = next(&b, t + 180).unwrap();
        assert!(!claim(&mut b, &j).unwrap());
        finish(&mut b, &j, platform::local(&j), t + 180);
        assert_eq!(b.cases[ID].sessions["standard"].turns.len(), 2);
        tick(&mut b, t + 240);
        assert_eq!(b.model.follows[ID].unchanged, 2);
        assert_eq!(b.model.generation, generation + 1);
    }
    #[test]
    fn no_overlap_no_backfill_and_expiry() {
        let t = now();
        let mut b = setup(t);
        ask(&mut b, "追蹤 CI-3142 每 1 分鐘 共 10 分鐘", t).unwrap();
        assert!(!due(&b, t + 59));
        assert!(due(&b, t + 60));
        let g = b.model.generation;
        tick(&mut b, t + 60);
        assert_eq!(b.model.generation, g);
        b.apply("cancel", ID, "standard", t + 70).unwrap();
        let saved = serde_json::to_string(&b).unwrap();
        let mut b: Board = serde_json::from_str(&saved).unwrap();
        tick(&mut b, t + 490);
        assert_eq!(b.model.generation, g + 1);
        assert_eq!(b.model.follows[ID].next, t + 540);
        tick(&mut b, t + 600);
        assert!(b.model.follows.is_empty());
        assert_eq!(b.model.generation, g + 1);
    }
    #[test]
    fn stop_close_and_bounds() {
        let t = now();
        let mut b = setup(t);
        for q in [
            "追蹤 CI-3142 每 0 分鐘 共 5 分鐘",
            "追蹤 CI-3142 每 1 分鐘 共 60 分鐘",
            "追蹤 CI-3142 每 10 分鐘 共 5 分鐘",
            "追蹤 ABC-0 每 10 分鐘 共 60 分鐘",
        ] {
            assert!(ask(&mut b, q, t).is_err())
        }
        let q = "幫我追蹤 CI-3142 每 10 分鐘 共 60 分鐘";
        ask(&mut b, q, t).unwrap();
        assert!(ask(&mut b, q, t).is_err());
        ask(&mut b, "停止追蹤 CI-3142", t).unwrap();
        assert!(!due(&b, t + 700));
        ask(&mut b, q, t).unwrap();
        b.cases.get_mut(ID).unwrap().closed = true;
        tick(&mut b, t + 1);
        assert!(b.model.follows.is_empty())
    }
    #[test]
    fn daily_counts_only_in_range_and_keeps_open_backlog() {
        let t = now();
        let mut b = setup(t);
        let c = b.cases.get_mut(ID).unwrap();
        c.opened = t - 901;
        for (time, sop) in [
            (t - 901, false),
            (t - 900, false),
            (t, true),
            (t + 1, false),
        ] {
            c.sessions.get_mut("standard").unwrap().turns.push(Turn {
                after_message: None,
                advice: None,
                time,
                sop,
                answer: "x".into(),
                question: "x".into(),
                evidence: vec![],
            });
        }
        daily(&mut b, t - 900, t).unwrap();
        let m = b.agent.messages.last().unwrap();
        assert!(
            m.text
                .contains("今日新開工單 1 件 · 新告警 1 件 · 完成調查 1 輪"),
            "{}",
            m.text
        );
        assert!(m.topics.contains(&ID.to_string()));
        assert!(daily(&mut b, t + 1, t).is_err());
    }
}
