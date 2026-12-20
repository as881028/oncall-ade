// Local reminders point at an existing case. They cannot schedule an investigation.
use crate::{
    domain::{Board, Case},
    review::{self, Gate},
};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, PartialEq, Serialize, Deserialize, Debug)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    Alert,
    Retry,
    Start,
    Review,
    Draft,
    FollowUp,
    Check,
}

#[derive(Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Prompt {
    pub kind: Kind,
    pub until: u64,
    severity: u8,
    revision: u64,
    updated: u64,
}

fn action(c: &Case, state: Gate) -> Option<Kind> {
    let session = c.sessions.get("standard").map(|s| s.state.as_str());
    match state {
        Gate::Hidden => None,
        _ if c.alert => Some(Kind::Alert),
        Gate::Unlisted => Some(Kind::Check),
        Gate::Ready | Gate::Source if c.followup().is_some() => Some(Kind::FollowUp),
        _ if session == Some("running") => None,
        Gate::Ready if c.review.at > 0 => Some(Kind::Draft),
        Gate::Ready => Some(Kind::Review),
        Gate::Changed | Gate::Pending => Some(Kind::Retry),
        Gate::Missing if session.is_none() => Some(Kind::Start),
        Gate::Missing => Some(Kind::Retry),
        Gate::Active | Gate::Linked | Gate::Source => None,
    }
}

pub(crate) enum Expired {
    Reminder(u64),
    FollowUp,
}

pub(crate) fn refresh(c: &mut Case, state: Gate, t: u64) -> Option<Expired> {
    let Some(kind) = action(c, state) else {
        c.prompt = None;
        return None;
    };
    let mut next = Prompt {
        kind,
        until: 0,
        severity: c.severity,
        revision: c.review.revision,
        // Monitor heartbeats update timestamps even if nothing changed.
        updated: if c.alert { 0 } else { c.updated },
    };
    let mut expired = None;
    if kind == Kind::FollowUp {
        next.until = c.followup().unwrap();
        if next.until > 0 && next.until <= t {
            c.contact.as_mut().unwrap().next = Some(0);
            next.until = 0;
            c.review.revision += 1;
            next.revision = c.review.revision;
            expired = Some(Expired::FollowUp);
        }
    } else if let Some(old) = &c.prompt {
        next.until = old.until;
        if old != &next {
            next.until = 0
        } else if old.until > 0 && old.until <= t {
            next.until = 0;
            expired = Some(Expired::Reminder(old.until))
        }
    }
    c.prompt = Some(next);
    expired
}
// A model call can block for minutes. Advancing local deadlines must not wait for it.
pub fn start(app: std::sync::Arc<crate::App>) {
    use std::{thread, time::Duration};
    thread::spawn(move || loop {
        thread::sleep(Duration::from_secs(1));
        let t = crate::now();
        let expired = app.board.lock().is_ok_and(|mut b| {
            // An idle feed can expire even without a new sample or database write.
            crate::model::progress::refresh(&mut b, t);
            due(&b, t)
        });
        if expired && app.change(|_| Ok(())).is_err() {
            eprintln!("無法儲存待辦提醒狀態");
            thread::sleep(Duration::from_secs(5));
        }
    });
}
fn due(b: &Board, t: u64) -> bool {
    let stale = b.kuma.as_ref().is_some_and(|k| !k.fresh(b.sample, t))
        || crate::model::company::assigned::stale(b, t);
    if stale && b.model.enabled && !b.model.in_gap && !b.model.awaiting_poll {
        return true;
    }
    b.cases.values().any(|c| {
        (c.observation.available && crate::observation::stale(b, t))
            || c.prompt.as_ref().is_some_and(|p| {
                (p.until > 0 && p.until <= t)
                    || (stale && p.kind == Kind::FollowUp && c.review.at > 0)
                    || (stale && matches!(p.kind, Kind::Draft | Kind::Review))
            })
    })
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Reminder {
    prompt: Prompt,
    minutes: u64,
}

const STALE: &str = "待辦已更新，請查看最新狀態";

// Keep the original quick actions one-way, even when a button is clicked twice.
pub fn defer(b: &mut Board, id: &str, value: &str, snooze: bool, t: u64) -> Result<(), String> {
    let shown: Prompt = serde_json::from_str(value).map_err(|_| "提醒格式無效")?;
    if (shown.until == 0) != snooze {
        return Err(STALE.into());
    }
    set_deadline(b, id, shown, snooze.then_some(10), t).map(|_| ())
}

pub(crate) fn remind_prompt(b: &mut Board, id: &str, value: &str, t: u64) -> Result<(), String> {
    // Serde structs also accept positional arrays. Require objects and let
    // the typed parser reject unknown or duplicate keys in the original JSON.
    let shape: serde_json::Value = serde_json::from_str(value).map_err(|_| "提醒格式無效")?;
    if !shape["prompt"].is_object() {
        return Err("提醒格式無效".into());
    }
    let request: Reminder = serde_json::from_str(value).map_err(|_| "提醒格式無效")?;
    set_deadline(b, id, request.prompt, Some(request.minutes), t).map(|_| ())
}

// Local commands target the current prompt. Dialogs also have to match the
// exact prompt shown at opening, including any existing reminder deadline.
pub(crate) fn remind(b: &mut Board, id: &str, minutes: Option<u64>, t: u64) -> Result<u64, String> {
    let current = b
        .cases
        .get(id)
        .and_then(|c| c.prompt.clone())
        .ok_or(STALE)?;
    set_deadline(b, id, current, minutes, t)
}

fn set_deadline(
    b: &mut Board,
    id: &str,
    shown: Prompt,
    minutes: Option<u64>,
    t: u64,
) -> Result<u64, String> {
    let until = match minutes {
        Some(n @ 1..=1440) => t.checked_add(n * 60).ok_or("提醒時間超出範圍")?,
        Some(_) => return Err("提醒時間須為 1 至 1440 的整數分鐘".into()),
        None => 0,
    };
    if !b.model.enabled || shown.kind == Kind::FollowUp || (shown.until > 0 && shown.until <= t) {
        return Err(STALE.into());
    }
    review::reconcile(b, t);
    let p = b
        .cases
        .get_mut(id)
        .filter(|c| c.observation.since == 0)
        .and_then(|c| c.prompt.as_mut())
        .filter(|p| **p == shown)
        .ok_or(STALE)?;
    if minutes.is_none() && p.until == 0 {
        return Err("此單目前沒有稍後提醒".into());
    }
    p.until = until;
    Ok(until)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn board() -> Board {
        let mut b = Board::default();
        b.model.enabled = true;
        for id in ["A", "T", "H"] {
            b.cases.insert(
                id.into(),
                Case {
                    id: id.into(),
                    alert: id == "A",
                    assignee: if id == "H" { "other" } else { "demo" }.into(),
                    service: id.into(),
                    ..Default::default()
                },
            );
        }
        review::reconcile(&mut b, 1);
        b
    }
    fn current(b: &Board, id: &str) -> String {
        serde_json::to_string(b.cases[id].prompt.as_ref().unwrap()).unwrap()
    }
    fn request(b: &Board, id: &str, minutes: u64) -> String {
        serde_json::json!({"prompt": b.cases[id].prompt, "minutes": minutes}).to_string()
    }
    fn until(b: &Board, id: &str) -> u64 {
        b.cases[id].prompt.as_ref().unwrap().until
    }
    #[test]
    fn custom_deadlines_replace_the_previous_time_without_changing_tracking() {
        let mut b = board();
        crate::model::follow::update(
            &mut b,
            "T",
            r#"{"action":"start","interval_minutes":10,"duration_minutes":60}"#,
            5,
        )
        .unwrap();
        let before = b.clone();
        let first = request(&b, "T", 1);
        remind_prompt(&mut b, "T", &first, 10).unwrap();
        assert_eq!(until(&b, "T"), 70);
        assert!(remind_prompt(&mut b, "T", &first, 11).is_err());
        let old = current(&b, "T");
        assert!(defer(&mut b, "T", &old, true, 12).is_err());
        let change = request(&b, "T", 1440);
        remind_prompt(&mut b, "T", &change, 20).unwrap();
        assert_eq!(until(&b, "T"), 86420);
        assert!(defer(&mut b, "T", &old, false, 21).is_err());
        assert!(remind_prompt(&mut b, "T", &change, 22).is_err());
        assert!(!due(&b, 70));
        assert_eq!(remind(&mut b, "T", Some(7), 80).unwrap(), 500);
        let latest = current(&b, "T");
        defer(&mut b, "T", &latest, false, 81).unwrap();
        assert!(remind(&mut b, "T", None, 82).is_err());
        assert!(b == before);
    }
    #[test]
    fn invalid_minutes_or_untrusted_dates_do_not_replace_a_reminder() {
        let mut b = board();
        let shown = current(&b, "T");
        defer(&mut b, "T", &shown, true, 1).unwrap();
        let before = b.clone();
        let shown = current(&b, "T");
        for value in [
            "0",
            "1441",
            "-1",
            "1.5",
            "null",
            "true",
            r#""3""#,
            "1,\"until\":5",
            "1,\"minutes\":2",
        ] {
            let input = format!(r#"{{"prompt":{shown},"minutes":{value}}}"#);
            assert!(remind_prompt(&mut b, "T", &input, 2).is_err());
        }
        assert!(remind_prompt(&mut b, "T", &shown, 2).is_err());
        let array = format!("[{shown},2]");
        assert!(remind_prompt(&mut b, "T", &array, 2).is_err());
        let nested = r#"{"prompt":["start",601,0,1,0],"minutes":2}"#;
        assert!(remind_prompt(&mut b, "T", nested, 2).is_err());
        for invalid in [0, 1441, u64::MAX] {
            assert!(remind(&mut b, "T", Some(invalid), 2).is_err());
        }
        assert!(remind(&mut b, "T", Some(10), u64::MAX).is_err());
        assert!(b == before);
    }
    #[test]
    fn changed_or_ineligible_work_cannot_accept_old_dialogs() {
        let mut b = board();
        let ticket = request(&b, "T", 15);
        let alert = request(&b, "A", 15);
        remind_prompt(&mut b, "T", &ticket, 1).unwrap();
        remind_prompt(&mut b, "A", &alert, 1).unwrap();
        let ticket = request(&b, "T", 30);
        let alert = request(&b, "A", 30);
        b.cases.get_mut("T").unwrap().updated = 2;
        b.cases.get_mut("A").unwrap().severity = 4;
        review::reconcile(&mut b, 2);
        assert_eq!((until(&b, "T"), until(&b, "A")), (0, 0));
        assert!(remind_prompt(&mut b, "T", &ticket, 3).is_err());
        assert!(remind_prompt(&mut b, "A", &alert, 3).is_err());
        let ticket = request(&b, "T", 15);
        let alert = request(&b, "A", 15);
        b.cases.get_mut("A").unwrap().observation.since = 3;
        b.cases.get_mut("T").unwrap().assignee = "other".into();
        assert!(remind_prompt(&mut b, "T", &ticket, 4).is_err());
        assert!(remind_prompt(&mut b, "A", &alert, 4).is_err());
        b.cases.get_mut("A").unwrap().closed = true;
        for id in ["A", "T", "H", "unknown"] {
            assert!(remind(&mut b, id, Some(15), 5).is_err());
        }
        review::reconcile(&mut b, 1000);
        assert!(b.notifications.is_empty());
    }
    #[test]
    fn external_reply_followup_has_its_own_deadline_even_during_a_gap() {
        let mut b = board();
        b.jira_error = "offline".into();
        b.cases.get_mut("T").unwrap().contact = Some(review::Contact {
            at: 1,
            next: Some(60),
            stopped_follow: false,
        });
        review::reconcile(&mut b, 2);
        let input = request(&b, "T", 5);
        let before = b.clone();
        assert!(remind_prompt(&mut b, "T", &input, 3).is_err());
        assert!(remind(&mut b, "T", Some(5), 3).is_err());
        assert!(remind(&mut b, "T", None, 3).is_err());
        assert!(b == before);
        review::reconcile(&mut b, 60);
        assert_eq!(b.notifications, ["提醒到期 · T"]);
        assert!(remind(&mut b, "T", Some(5), 61).is_err());
        assert_eq!(b.cases["T"].followup(), Some(0));
    }
    #[test]
    fn failed_save_keeps_the_committed_deadline() {
        let mut b = board();
        let t = crate::now();
        remind(&mut b, "T", Some(15), t).unwrap();
        let change = request(&b, "T", 30);
        let app = crate::App {
            board: std::sync::Mutex::new(b.clone()),
            path: std::env::temp_dir(), // A directory cannot be opened as a SQLite file.
        };
        let saved = app.change(|draft| {
            remind_prompt(draft, "T", &change, t)?;
            assert_eq!(until(draft, "T"), t + 1800);
            Ok(())
        });
        assert!(saved.is_err());
        assert!(*app.board.lock().unwrap() == b);
    }
    #[test]
    fn persisted_once_after_restart_no_dispatch() {
        let mut b = board();
        assert!(b.cases["H"].prompt.is_none());
        let key = current(&b, "A");
        defer(&mut b, "A", &key, true, 2).unwrap();
        assert!(defer(&mut b, "A", &key, true, 3).is_err());
        let custom = request(&b, "T", 17);
        remind_prompt(&mut b, "T", &custom, 3).unwrap();
        let dir = std::env::temp_dir().join(format!(
            "ade-reminder-{}-{}",
            std::process::id(),
            crate::now()
        ));
        std::fs::create_dir(&dir).unwrap();
        let path = dir.join("test.sqlite");
        crate::storage::load(&path).unwrap();
        crate::storage::save(&path, &mut b, None).unwrap();
        let mut loaded = crate::storage::load(&path).unwrap();
        std::fs::remove_file(path).unwrap();
        std::fs::remove_dir(dir).unwrap();
        loaded.cases.get_mut("A").unwrap().updated = 600;
        review::reconcile(&mut loaded, 601);
        assert!(!due(&loaded, 601));
        assert!(due(&loaded, 602));
        review::reconcile(&mut loaded, 602);
        review::reconcile(&mut loaded, 603);
        assert!(!due(&loaded, 603));
        assert_eq!(loaded.notifications, ["提醒到期 · A"]);
        assert_eq!(until(&loaded, "T"), 1023);
        let old = request(&loaded, "T", 30);
        assert!(remind_prompt(&mut loaded, "T", &old, 1023).is_err());
        assert!(remind(&mut loaded, "T", Some(30), 1023).is_err());
        assert!(remind(&mut loaded, "T", None, 1023).is_err());
        assert!(due(&loaded, 1023));
        review::reconcile(&mut loaded, 1100);
        review::reconcile(&mut loaded, 1101);
        assert_eq!(loaded.notifications, ["提醒到期 · A", "提醒到期 · T"]);
        assert_eq!(until(&loaded, "T"), 0);
        assert!(remind_prompt(&mut loaded, "T", &old, 1102).is_err());
        assert!(
            loaded.cases["A"].sessions.is_empty()
                && loaded.cases["T"].sessions.is_empty()
                && loaded.pending.is_empty()
                && loaded.agent.messages.is_empty()
        );
    }
    #[test]
    fn escalation_and_ticket_changes_cancel_delay() {
        let mut b = board();
        let a = current(&b, "A");
        let ticket = current(&b, "T");
        defer(&mut b, "A", &a, true, 1).unwrap();
        defer(&mut b, "T", &ticket, true, 1).unwrap();
        b.cases.get_mut("A").unwrap().severity = 3;
        b.cases.get_mut("T").unwrap().changed = true;
        review::reconcile(&mut b, 2);
        for id in ["A", "T"] {
            assert_eq!(b.cases[id].prompt.as_ref().unwrap().until, 0)
        }
        assert!(defer(&mut b, "A", &a, true, 3).is_err());
        assert!(defer(&mut b, "T", &ticket, true, 3).is_err());
        let a = current(&b, "A");
        defer(&mut b, "A", &a, true, 4).unwrap();
        b.cases.get_mut("A").unwrap().closed = true;
        review::reconcile(&mut b, 700);
        assert!(b.cases["A"].prompt.is_none() && b.notifications.is_empty());
    }
}
