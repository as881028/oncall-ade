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

pub(crate) fn refresh(c: &mut Case, state: Gate, t: u64) -> bool {
    let Some(kind) = action(c, state) else {
        c.prompt = None;
        return false;
    };
    let mut next = Prompt {
        kind,
        until: 0,
        severity: c.severity,
        revision: c.review.revision,
        // Monitor heartbeats update timestamps even if nothing changed.
        updated: if c.alert { 0 } else { c.updated },
    };
    let mut expired = false;
    if kind == Kind::FollowUp {
        next.until = c.followup().unwrap();
        if next.until > 0 && next.until <= t {
            c.contact.as_mut().unwrap().next = Some(0);
            next.until = 0;
            c.review.revision += 1;
            next.revision = c.review.revision;
            expired = true;
        }
    } else if let Some(old) = &c.prompt {
        next.until = old.until;
        if old != &next {
            next.until = 0
        } else if old.until > 0 && old.until <= t {
            next.until = 0;
            expired = true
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
    let stale = b.kuma.as_ref().is_some_and(|k| !k.fresh(b.sample, t));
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
pub fn defer(b: &mut Board, id: &str, value: &str, snooze: bool, t: u64) -> Result<(), String> {
    let shown: Prompt = serde_json::from_str(value).map_err(|_| "提醒格式無效")?;
    review::reconcile(b, t);
    let p = b
        .cases
        .get_mut(id)
        .filter(|c| c.observation.since == 0)
        .and_then(|c| c.prompt.as_mut())
        .filter(|p| p.kind != Kind::FollowUp && **p == shown && (p.until == 0) == snooze)
        .ok_or("待辦已更新，請查看最新狀態")?;
    p.until = if snooze { t.saturating_add(600) } else { 0 };
    Ok(())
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
    #[test]
    fn persisted_once_after_restart_no_dispatch() {
        let mut b = board();
        assert!(b.cases["H"].prompt.is_none());
        let key = current(&b, "A");
        defer(&mut b, "A", &key, true, 2).unwrap();
        assert!(defer(&mut b, "A", &key, true, 3).is_err());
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
        assert!(
            loaded.cases["A"].sessions.is_empty()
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
