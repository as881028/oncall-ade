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
    #[serde(default)]
    stats: Option<Stats>,
}

#[derive(Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
struct Stats {
    rechecks: u32,
    busy: u32,
    unavailable: u32,
    missed: u64,
    partial: bool,
    generation: Option<u64>,
}

impl Follow {
    fn stats(&mut self) -> &mut Stats {
        // Pre-2.33 schedules preserve only the last outcome and the unchanged count.
        self.stats.get_or_insert_with(|| Stats {
            partial: self.checked != 0 || self.unchanged != 0 || self.last != Check::Waiting,
            busy: u32::from(self.last == Check::Busy),
            unavailable: u32::from(self.last == Check::Unavailable),
            rechecks: u32::from(self.last == Check::Recheck),
            ..Default::default()
        })
    }
}

// Keep the latest expiry with its case. Scheduler output must not become the
// user's last chat topic, replace a page or consume space in the model transcript.
#[derive(Clone, PartialEq, Serialize, Deserialize)]
pub struct Outcome {
    at: u64,
    after_message: u64,
    schedule: Follow,
    running: bool,
    gap: bool,
    rechecked: bool,
    pub(super) needs_review: bool,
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

fn source_gap(b: &Board, c: &Case, t: u64) -> bool {
    if b.model.company && !c.alert {
        return !dispatch::source_current(b, c, t);
    }
    crate::review::source_gap(b, t)
        || (b.kuma.is_none()
            && (b.model.company
                || (required(c).contains(&"GitLab")
                    && b.watch.samples.last().is_some_and(|s| !s.valid))))
}

// Compare only the visible, scoped evidence recorded by the last successful investigation.
// A gap, a new ticket revision or an interrupted run never qualifies as "unchanged".
pub(super) fn compare(b: &Board, c: &Case, t: u64) -> Check {
    let session = c.sessions.get("standard");
    if session.is_some_and(|s| s.state == "running")
        || ticket::reserved(b, &c.id)
        || crate::native::active_ticket(b, &c.id)
    {
        return Check::Busy;
    }
    if source_gap(b, c, t) {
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
    let (data, keys) = if b.kuma.is_some() || b.model.company {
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
    // A scheduled poll cannot repeat a tool chosen by the AI. Compare the
    // same source snapshot, without treating an extra MCP citation as a change.
    let unchanged = previous.is_some_and(|turn| {
        let from_agent = turn.chat_message.is_some() && b.model.company && !c.alert;
        current.iter().eq(turn
            .evidence
            .iter()
            .filter(|line| !from_agent || !line.starts_with("MCP ")))
    });
    if !current.is_empty() && (shared_match || unchanged) {
        Check::Same
    } else {
        Check::Recheck
    }
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
enum Request {
    Start {
        interval_minutes: u64,
        duration_minutes: u64,
    },
    Stop {
        serial: u64,
    },
}

// A click targets the exact case, even when chat has a different active question.
// Only the receipt is text. Never feed a case identifier into the chat router.
pub fn update(b: &mut Board, id: &str, input: &str, t: u64) -> Result<(), String> {
    let request = serde_json::from_str(input).map_err(|_| "追蹤設定格式無效")?;
    let (question, message) = match request {
        Request::Start {
            interval_minutes: step,
            duration_minutes: total,
        } => (
            format!("追蹤 {id} 每 {step} 分鐘 共 {total} 分鐘"),
            start(b, id, step, total, t)?,
        ),
        Request::Stop { serial } => (format!("停止追蹤 {id}"), stop(b, id, Some(serial))?),
    };
    b.agent
        .say(t, &question, "追蹤排程", message, vec![id.to_owned()]);
    Ok(())
}

fn start(b: &mut Board, id: &str, step: u64, total: u64, t: u64) -> Result<String, String> {
    if !dispatch::available(b, id) {
        return Err("找不到可追蹤的案件".into());
    }
    if !dispatch::source_current(b, &b.cases[id], t) {
        return Err(dispatch::ASSIGNMENT_GAP.into());
    }
    if b.cases[id].followup().is_some() {
        return Err("已設定回覆跟進，請先確認此單".into());
    }
    if b.model.follows.contains_key(id) {
        return Err("已在追蹤，請先停止舊排程".into());
    }
    // The expiry time is exclusive. A check exactly at the deadline never runs.
    if step < 1 || total <= step || total > 1440 || (total - 1) / step > 24 {
        return Err("間隔至少 1 分鐘，期限須大於間隔且不超過 1440 分鐘，最多 24 次比對".into());
    }
    b.model.follows.insert(
        id.to_owned(),
        Follow {
            serial: b.agent.serial + 1,
            interval: step * 60,
            next: t + step * 60,
            until: t + total * 60,
            checked: 0,
            unchanged: 0,
            last: Check::Waiting,
            stats: Some(Stats::default()),
        },
    );
    Ok(format!("{id} 每 {step} 分鐘比對已取得的來源，內容有變或缺少查證才重查。{total} 分鐘後停止，僅程式執行期間有效。"))
}

fn stop(b: &mut Board, id: &str, serial: Option<u64>) -> Result<String, String> {
    let current = b.model.follows.get(id).ok_or("沒有這筆追蹤")?;
    if serial.is_some_and(|expected| expected != current.serial) {
        return Err("排程已更換，請重新確認要停止的追蹤".into());
    }
    b.model.follows.remove(id);
    Ok(format!("{id} 已停止後續追蹤，不影響本輪調查。"))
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
    let id = control::case_id(b, &cap[2])?;
    let message = if &cap[1] == "追蹤" {
        let minutes = |i: usize| {
            cap.get(i)
                .and_then(|m| m.as_str().parse::<u64>().ok())
                .ok_or(syntax)
        };
        start(b, &id, minutes(3)?, minutes(4)?, t)?
    } else {
        if cap.get(3).is_some() {
            return Err(syntax.into());
        }
        stop(b, &id, None)?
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
pub(super) fn covering_worker(b: &Board, c: &Case) -> bool {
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

fn expire(b: &mut Board, id: &str, t: u64) {
    let mut w = b.model.follows.remove(id).unwrap();
    let c = &b.cases[id];
    let session = c.sessions.get("standard");
    let running = session.is_some_and(|s| s.state == "running") || covering_worker(b, c);
    let gap = source_gap(b, c, t);
    // A wake-up at or after the deadline is not an opportunity to run another
    // comparison. Count only the remaining slots strictly before the deadline.
    let remaining = w.until.saturating_sub(w.next).div_ceil(w.interval);
    w.stats().missed += remaining;
    let generation = w.stats().generation;
    // A scheduled job may still have been running at the final slot. Only
    // evidence from that very job, in the remaining window, closes that gap.
    let rechecked = matches!(w.last, Check::Recheck | Check::Busy)
        && session.is_some_and(|s| {
            generation == Some(s.generation)
                && s.state == "done"
                && s.turns.last().is_some_and(|turn| {
                    !turn.sop
                        && (w.checked..=w.until).contains(&turn.time)
                        && turn.evidence.iter().any(|v| !v.trim().is_empty())
                })
        });
    let confirmed = w.last == Check::Same || rechecked;
    let needs_review = !running && (gap || c.changed || remaining > 0 || !confirmed);
    let reason = if running {
        "仍有查證進行中"
    } else if needs_review {
        "請核對查證缺口"
    } else if w.last == Check::Same {
        "最後一次比對未變"
    } else {
        "已有重查結果"
    };
    b.cases.get_mut(id).unwrap().follow_result = Some(Outcome {
        at: t,
        after_message: b.agent.serial,
        schedule: w,
        running,
        gap,
        rechecked,
        needs_review,
    });
    b.notice(format!("{id} 追蹤到期 · {reason}"));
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
        if !dispatch::available(b, &id) || b.cases[&id].followup().is_some() {
            b.model.follows.remove(&id);
            continue;
        }
        if w.interval == 0 {
            b.model.follows.remove(&id);
            b.notice(format!("{id} 追蹤間隔無效，已停止追蹤"));
            continue;
        }
        if t >= w.until {
            expire(b, &id, t);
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
        let skipped = (t - w.next) / w.interval;
        w.stats().missed += skipped;
        w.next += (skipped + 1) * w.interval;
        w.checked = t;
        w.last = check;
        match check {
            Check::Same => w.unchanged += 1,
            Check::Busy => w.stats().busy += 1,
            Check::Unavailable => w.stats().unavailable += 1,
            Check::Recheck => {
                if b.schedule(&id, "standard", "重新查證", t).is_err() {
                    b.model.follows.remove(&id);
                    b.notice(format!("{id} 排程失敗，已停止追蹤"));
                    continue;
                }
                let stats = b.model.follows.get_mut(&id).unwrap().stats();
                stats.rechecks += 1;
                stats.generation = Some(b.cases[&id].sessions["standard"].generation);
            }
            Check::Waiting => unreachable!("comparison has not run"),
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

#[cfg(test)]
mod expiry_tests;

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
    const CREATE: &str = r#"{"action":"start","interval_minutes":7,"duration_minutes":29}"#;
    #[test]
    fn local_schedule_preserves_an_in_flight_question_and_exact_case() {
        let t = now();
        let mut b = setup(t);
        while let Some(job) = next(&b, t) {
            finish(&mut b, &job, platform::local(&job), t);
        }
        let id = "GAP-api-1";
        let mut c = b.cases[ID].clone();
        c.id = id.into();
        b.cases.insert(c.id.clone(), c);
        dispatch::select_model(&mut b, "subscription").unwrap();
        dispatch::submit_case(&mut b, ID, "目前進度？", t).unwrap();
        let job = next(&b, t).unwrap();
        assert!(claim(&mut b, &job).unwrap());
        let before = b.clone();
        update(&mut b, id, CREATE, t).unwrap();
        let w = &b.model.follows[id];
        assert_eq!((w.interval, w.next, w.until), (420, t + 420, t + 1740));
        assert_eq!(w.serial, b.agent.serial);
        assert_eq!(b.agent.messages.last().unwrap().topics, [id]);
        let stop = json!({"action":"stop","serial":w.serial}).to_string();
        update(&mut b, id, &stop, t).unwrap();
        assert!(b.model == before.model && b.cases == before.cases && b.pending == before.pending);
        assert!(b.model.claimed && b.model.subscription && b.model.scope.as_deref() == Some(ID));
        finish(&mut b, &job, platform::local(&job), t + 1);
        assert!(b.model.question.is_empty());
        assert_eq!(b.agent.messages.last().unwrap().topics, [ID]);
    }
    #[test]
    fn form_and_command_share_limits_and_exclude_the_deadline() {
        let t = now();
        for (step, total, valid) in [
            (0, 60, false),
            (10, 10, false),
            (10, 60, true),
            (1, 25, true),
            (1, 26, false),
            (60, 1440, true),
            (60, 1441, false),
            (1439, 1440, true),
        ] {
            let mut b = setup(t);
            let mut text = b.clone();
            let cmd = format!("追蹤 {ID} 每 {step} 分鐘 共 {total} 分鐘");
            let input = json!({"action":"start","interval_minutes":step,"duration_minutes":total});
            assert_eq!(update(&mut b, ID, &input.to_string(), t).is_ok(), valid);
            assert_eq!(ask(&mut text, &cmd, t).is_ok(), valid);
            assert!(b == text);
            if valid {
                let mut checks = 0;
                for minute in 1..=total {
                    if due(&b, t + minute * 60) {
                        tick(&mut b, t + minute * 60);
                        checks += u64::from(b.model.follows.contains_key(ID));
                    }
                }
                assert_eq!(checks, (total - 1) / step);
                assert!(b.model.follows.is_empty());
            }
        }
    }
    #[test]
    fn stale_or_invalid_controls_cannot_mutate_the_board() {
        let t = now();
        let mut b = setup(t);
        let reject = |b: &mut Board, id: &str, input: &str| {
            let before = b.clone();
            assert!(update(b, id, input, t).is_err());
            assert!(*b == before);
        };
        reject(&mut b, "absent", CREATE);
        for input in [
            r#"{"action":"start","interval_minutes":1.5,"duration_minutes":20}"#,
            r#"{"action":"start","interval_minutes":-1,"duration_minutes":20}"#,
            r#"{"action":"start","interval_minutes":5,"duration_minutes":20,"id":"OTHER"}"#,
            r#"{"action":"stop"}"#,
        ] {
            reject(&mut b, ID, input);
        }
        for i in 0..4 {
            let mut copy = b.clone();
            let c = copy.cases.get_mut(ID).unwrap();
            match i {
                0 => c.closed = true,
                1 => c.unlisted = true,
                2 => c.assignee = "other".into(),
                _ => {
                    c.contact = Some(crate::review::Contact {
                        at: t,
                        next: Some(0),
                        stopped_follow: false,
                    })
                }
            }
            reject(&mut copy, ID, CREATE);
        }
        update(&mut b, ID, CREATE, t).unwrap();
        let stop = json!({"action":"stop","serial":b.model.follows[ID].serial}).to_string();
        reject(&mut b, ID, CREATE);
        ask(&mut b, "停止追蹤 ci-3142", t).unwrap();
        ask(&mut b, "幫我追蹤 ci-3142 每 7 分鐘 持續 29 分鐘", t).unwrap();
        reject(&mut b, ID, &stop);
    }
    #[test]
    fn scheduled_monitor_recheck_cannot_reuse_new_alert_authorization() {
        let t = now();
        let mut b = Board::default();
        b.kuma = Some(Default::default());
        prepare(&mut b, t);
        dispatch::select_model(&mut b, "subscription").unwrap();
        let rows = crate::kuma::Rows::from([(1, ("web".into(), Some(false)))]);
        crate::kuma::apply(&mut b, Some(rows.clone()), t);
        let first = next(&b, t).unwrap();
        let id = first.topics[0].clone();
        assert!(claim(&mut b, &first).unwrap());
        finish(&mut b, &first, platform::local(&first), t);
        update(&mut b, &id, CREATE, t).unwrap();
        assert!(next(&b, t).is_none());
        b.cases.get_mut(&id).unwrap().changed = true;
        crate::kuma::apply(&mut b, Some(rows), t + 420);
        tick(&mut b, t + 420);
        assert_eq!(b.model.follows[&id].last, Check::Recheck);
        let recheck = next(&b, t + 420).unwrap();
        assert_eq!(recheck.topics, [id]);
        assert_eq!(recheck.input["worker"], "monitor");
        assert!(!claim(&mut b, &recheck).unwrap());
        assert!(b.model.cloud_chat && !b.model.subscription);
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
                    provenance: Vec::new(),
                automatic: false,
                chat_message: None,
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
