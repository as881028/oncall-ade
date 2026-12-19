// A source outage is independent of incident resolution. This is a live index
// of affected work, not a new job, acknowledgement, or conversation page.
use super::{control, follow, Board, Case};
use crate::{attention::Kind, review, unified};
use serde::{Deserialize, Serialize};
use std::{cmp::Reverse, collections::BTreeMap};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Check {
    Pending,
    Retry,
    Running,
    Tracked,
}

fn state(c: &Case) -> &str {
    c.sessions.get("standard").map_or("", |s| &s.state)
}

fn candidate(c: &Case) -> bool {
    control::visible(c)
        && !c.closed
        && !c.unlisted
        && !(c.alert && c.severity == 0)
        && c.observation.since == 0
        && (c.changed || c.followup().is_none())
        && state(c) != "cancelled"
        && !c
            .prompt
            .as_ref()
            .is_some_and(|p| p.until > 0 && !(p.kind == Kind::FollowUp && c.changed))
}

// Include the first complete poll: that is when an edit made during a gap
// first becomes visible. Exclude unrelated old failures and startup warmup.
pub(crate) fn capture(before: &Board, b: &mut Board, t: u64) {
    if !b.model.enabled || b.model.awaiting_poll {
        return;
    }
    let gap = review::source_gap(b, t);
    let overlap = gap
        || b.model.in_gap
        || (!before.model.awaiting_poll
            && before.sample > 0
            && before
                .kuma
                .as_ref()
                .is_some_and(|k| !k.fresh(before.sample, t)));
    b.model.in_gap = gap;

    let mut updates = Vec::new();
    for c in b.cases.values() {
        if !overlap && c.source_check.is_none() {
            continue;
        }
        let old = before.cases.get(&c.id);
        let touched = overlap
            && (state(c) == "running"
                || old.is_some_and(|v| state(v) == "running")
                || old.is_none()
                || (c.changed
                    && old.is_some_and(|v| !v.changed || v.source_version != c.source_version))
                || b.model
                    .follows
                    .get(&c.id)
                    .is_some_and(|w| w.last == follow::Check::Unavailable));
        let mut pending = candidate(c) && (touched || c.source_check.is_some());
        let mut stale = false;
        if pending && !gap && !c.changed {
            // The latest scoped evidence may already be complete, including
            // a successful investigation by a linked incident owner.
            pending = match state(c) {
                "done" => {
                    stale = follow::compare(b, c, t) == follow::Check::Recheck;
                    stale
                }
                "" if b.unified && b.kuma.is_some() => {
                    follow::compare(b, c, t) != follow::Check::Same
                }
                _ => true,
            };
        }
        if stale
            || pending != c.source_check.is_some()
            || (gap && pending && c.source_check != Some(Check::Pending))
        {
            updates.push((c.id.clone(), pending.then_some(Check::Pending), stale));
        }
    }
    for (id, check, stale) in updates {
        let c = b.cases.get_mut(&id).unwrap();
        c.source_check = check;
        if stale {
            // Match model::finish when a worker's inputs changed. A snooze
            // can hide the reminder, never revalidate a stale answer.
            c.sessions.get_mut("standard").unwrap().state = "blocked".into();
        }
    }
}

// Group only on explicit incident membership. Prefer a worker already handling
// the incident, then an existing future comparison, then an operator action.
pub(crate) fn group(b: &mut Board, t: u64) {
    if !b.model.enabled
        || b.model.awaiting_poll
        || b.model.in_gap
        || !b.cases.values().any(|c| c.source_check.is_some())
    {
        return;
    }
    let mut groups: BTreeMap<&str, Vec<&Case>> = BTreeMap::new();
    for c in b.cases.values().filter(|c| candidate(c)) {
        groups.entry(unified::root(c)).or_default().push(c);
    }
    let mut checks = BTreeMap::new();
    for (root, group) in groups {
        let mut options = Vec::new();
        for c in group {
            if c.prompt.as_ref().is_some_and(|p| {
                matches!(
                    p.kind,
                    Kind::Review | Kind::Draft | Kind::FollowUp | Kind::Check
                )
            }) {
                continue;
            }
            let kind = if state(c) == "running" {
                Check::Running
            } else if c.source_check.is_none() {
                continue;
            } else if b
                .model
                .follows
                .get(&c.id)
                .is_some_and(|w| w.next < w.until && t < w.until)
            {
                Check::Tracked
            } else if c
                .prompt
                .as_ref()
                .is_some_and(|p| matches!(p.kind, Kind::Retry | Kind::Start | Kind::Alert))
            {
                Check::Retry
            } else {
                continue;
            };
            options.push((c, kind));
            if c.source_check.is_some() {
                checks.insert(c.id.clone(), Check::Pending);
            }
        }
        if !options.iter().any(|(c, _)| c.source_check.is_some()) {
            continue;
        }
        if let Some((c, kind)) = options.into_iter().min_by_key(|(c, kind)| {
            (
                *kind != Check::Running,
                *kind == Check::Retry,
                c.id != root,
                Reverse(c.severity),
                c.opened,
                &c.id,
            )
        }) {
            checks.insert(c.id.clone(), kind);
        }
    }
    for c in b.cases.values_mut() {
        c.source_check = checks.remove(&c.id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{model, reconcile_board};
    fn item(id: &str, root: &str, alert: bool) -> Case {
        Case {
            id: id.into(),
            assignee: "demo".into(),
            opened: 1,
            service: root.into(),
            severity: 2,
            alert,
            signal: Some(unified::Signal {
                origin: if alert { "Grafana" } else { "Jira" }.into(),
                owner: root.into(),
                symptom: "outage".into(),
            }),
            ..Default::default()
        }
    }
    fn workspace() -> Board {
        let mut b = Board::default();
        b.model.enabled = true;
        b.unified = true;
        b.config.auto = false;
        for c in [
            item("A", "A", true),
            item("T", "A", false),
            item("J", "J", false),
        ] {
            b.cases.insert(c.id.clone(), c);
        }
        reconcile_board(&Board::default(), &mut b, 10, false);
        b
    }
    fn step(b: &mut Board, t: u64, change: impl FnOnce(&mut Board)) {
        let before = b.clone();
        change(b);
        reconcile_board(&before, b, t, false);
    }
    fn marks(b: &Board) -> Vec<(&str, Check)> {
        b.cases
            .values()
            .filter_map(|c| c.source_check.map(|v| (c.id.as_str(), v)))
            .collect()
    }
    fn investigate(b: &mut Board, id: &str, status: &str) {
        b.cases
            .get_mut(id)
            .unwrap()
            .sessions
            .entry("standard".into())
            .or_default()
            .state = status.into();
    }
    #[test]
    fn ticket_ready_for_review_does_not_need_a_recovery_check() {
        let mut b = workspace();
        model::ask(&mut b, "追蹤 T 每 1 分鐘 共 5 分鐘", 10).unwrap();
        step(&mut b, 70, |b| {
            b.jira_error = "429".into();
            b.cases.get_mut("A").unwrap().closed = true;
            follow::tick(b, 70);
        });
        step(&mut b, 71, |b| b.jira_error.clear());
        assert_eq!(b.cases["T"].prompt.as_ref().unwrap().kind, Kind::Review);
        assert!(marks(&b).is_empty());
    }
    #[test]
    fn a_fourth_member_outside_the_worker_scope_keeps_its_own_schedule() {
        let mut b = workspace();
        b.kuma = Some(Default::default());
        b.source_checks.insert("Grafana".into(), "queue".into());
        for id in ["B", "C"] {
            b.cases.insert(id.into(), item(id, "A", false));
        }
        for id in ["A", "T"] {
            model::ask(&mut b, &format!("追蹤 {id} 每 1 分鐘 共 5 分鐘"), 10).unwrap();
        }
        step(&mut b, 70, |b| {
            b.sample = 70;
            follow::tick(b, 70);
        });
        assert_eq!(model::next(&b, 70).unwrap().topics, ["A", "B", "C"]);
        assert_eq!(b.model.generation, 2);
        assert_eq!(state(&b.cases["T"]), "running");
    }
    #[test]
    fn reassigned_cancelled_closed_and_deferred_never_get_a_recovery_action() {
        let mut b = workspace();
        for id in ["B", "C", "D", "E"] {
            b.cases.insert(id.into(), item(id, id, false));
            investigate(&mut b, id, "running");
        }
        step(&mut b, 11, |b| b.jira_error = "429".into());
        step(&mut b, 12, |b| {
            b.cases.get_mut("B").unwrap().assignee = "other".into();
            b.cases.get_mut("C").unwrap().closed = true;
            investigate(b, "D", "cancelled");
            b.cases.get_mut("E").unwrap().changed = true;
            investigate(b, "E", "blocked");
            b.jira_error.clear();
        });
        assert_eq!(marks(&b), [("E", Check::Retry)]);
        step(&mut b, 13, |b| {
            let shown = serde_json::to_string(&b.cases["E"].prompt).unwrap();
            crate::attention::defer(b, "E", &shown, true, 13).unwrap();
        });
        assert!(marks(&b).is_empty());
    }
    #[test]
    fn same_incident_schedules_share_the_recovery_investigation() {
        let mut b = workspace();
        b.kuma = Some(Default::default());
        b.source_checks.insert("Grafana".into(), "queue".into());
        for id in ["A", "T", "J"] {
            model::ask(&mut b, &format!("追蹤 {id} 每 1 分鐘 共 5 分鐘"), 10).unwrap();
        }
        step(&mut b, 70, |b| {
            b.sample = 70;
            b.jira_error = "429".into();
            follow::tick(b, 70);
        });
        step(&mut b, 130, |b| {
            b.sample = 130;
            b.jira_error.clear();
            follow::tick(b, 130);
        });
        assert_eq!(
            b.model.generation, 2,
            "one shared worker plus independent J"
        );
        assert_eq!(b.model.follows["T"].last, follow::Check::Busy);
        assert_eq!(state(&b.cases["T"]), "");
        assert_eq!(
            marks(&b),
            [
                ("A", Check::Running),
                ("J", Check::Running),
                ("T", Check::Pending)
            ]
        );
        for _ in 0..2 {
            let job = model::next(&b, 131).unwrap();
            step(&mut b, 131, |b| {
                model::finish(b, &job, model::platform::local(&job), 131)
            });
        }
        assert!(marks(&b).is_empty());
        step(&mut b, 190, |b| {
            b.sample = 190;
            follow::tick(b, 190);
        });
        assert_eq!(b.model.generation, 2);
        assert_eq!(b.model.follows["T"].last, follow::Check::Same);
        assert!(b.cases["T"].sessions.is_empty());
    }
    #[test]
    fn partial_recovery_and_grouped_inflight_work_do_not_dispatch() {
        let mut b = workspace();
        investigate(&mut b, "A", "running");
        investigate(&mut b, "J", "blocked");
        step(&mut b, 11, |b| {
            b.jira_error = "429".into();
            b.unknown = true;
            b.cases.get_mut("T").unwrap().changed = true;
        });
        step(&mut b, 12, |b| b.unknown = false);
        assert_eq!(marks(&b), [("A", Check::Pending), ("T", Check::Pending)]);
        step(&mut b, 13, |b| b.jira_error.clear());
        assert_eq!(marks(&b), [("A", Check::Running), ("T", Check::Pending)]);
        step(&mut b, 14, |b| investigate(b, "A", "blocked"));
        assert_eq!(marks(&b), [("A", Check::Retry), ("T", Check::Pending)]);
        let seq = b.model.update_seq;
        step(&mut b, 15, |_| {});
        assert_eq!(seq, b.model.update_seq);
        assert_eq!(b.model.generation, 0);
        assert!(b.pending.is_empty() && b.agent.messages.is_empty());
        step(&mut b, 16, |b| b.cases.get_mut("A").unwrap().closed = true);
        assert_eq!(marks(&b), [("T", Check::Retry)]);
        step(&mut b, 17, |b| {
            b.cases.get_mut("T").unwrap().unlisted = true
        });
        assert!(marks(&b).is_empty());
    }

    #[test]
    fn missed_follow_is_tracked_until_it_checks_or_expires() {
        let mut b = workspace();
        model::ask(&mut b, "追蹤 J 每 1 分鐘 共 5 分鐘", 10).unwrap();
        step(&mut b, 70, |b| {
            b.monitor_error = "missing".into();
            follow::tick(b, 70);
        });
        step(&mut b, 71, |b| b.monitor_error.clear());
        assert_eq!(marks(&b), [("J", Check::Tracked)]);
        assert_eq!(b.model.generation, 0);
        let mut expired = b.clone();
        step(&mut expired, 311, |b| follow::tick(b, 311));
        assert_eq!(marks(&expired), [("J", Check::Retry)]);
        step(&mut b, 130, |b| follow::tick(b, 130));
        assert_eq!(marks(&b), [("J", Check::Running)]);
        assert_eq!(b.model.generation, 1);
        step(&mut b, 131, |b| investigate(b, "J", "cancelled"));
        assert!(marks(&b).is_empty());
    }

    #[test]
    fn incomplete_result_requires_new_evidence_before_review() {
        let mut b = workspace();
        b.kuma = Some(Default::default());
        b.sample = 10;
        step(&mut b, 11, |b| {
            b.jira_error = "429".into();
            b.schedule("J", "standard", "重新查證", 11).unwrap();
        });
        let job = model::next(&b, 11).unwrap();
        step(&mut b, 12, |b| {
            model::finish(b, &job, model::platform::local(&job), 12)
        });
        step(&mut b, 13, |b| b.jira_error.clear());
        assert_eq!(marks(&b), [("J", Check::Retry)]);
        assert_eq!(b.cases["J"].prompt.as_ref().unwrap().kind, Kind::Retry);
        let mut deferred = b.clone();
        step(&mut deferred, 14, |b| {
            let shown = serde_json::to_string(&b.cases["J"].prompt).unwrap();
            crate::attention::defer(b, "J", &shown, true, 14).unwrap();
        });
        let held = deferred.cases["J"].prompt.as_ref().unwrap();
        assert_eq!(held.kind, Kind::Retry);
        assert_eq!(held.until, 614);
        step(&mut b, 14, |b| {
            b.schedule("J", "standard", "重新查證", 14).unwrap()
        });
        let job = model::next(&b, 14).unwrap();
        step(&mut b, 15, |b| {
            model::finish(b, &job, model::platform::local(&job), 15)
        });
        assert!(marks(&b).is_empty());
        assert_eq!(b.cases["J"].prompt.as_ref().unwrap().kind, Kind::Review);
        assert_eq!(b.model.generation, 2);
    }

    #[test]
    fn restart_warmup_is_not_an_outage_and_real_gaps_survive_restart() {
        let mut b = workspace();
        b.kuma = Some(Default::default());
        b.model.awaiting_poll = true;
        b.unknown = true;
        step(&mut b, 20, |b| b.cases.get_mut("T").unwrap().changed = true);
        step(&mut b, 21, |b| {
            b.model.awaiting_poll = false;
            b.unknown = false;
            b.sample = 21;
        });
        assert!(marks(&b).is_empty());
        step(&mut b, 27, |b| investigate(b, "A", "running"));
        assert!(b.model.in_gap);
        step(&mut b, 28, |b| investigate(b, "A", "blocked"));
        let mut restored: Board =
            serde_json::from_value(serde_json::to_value(&b).unwrap()).unwrap();
        step(&mut restored, 29, |b| b.sample = 29);
        assert_eq!(marks(&restored), [("A", Check::Retry)]);
        step(&mut restored, 30, |b| {
            let shown = serde_json::to_string(&b.cases["A"].prompt).unwrap();
            crate::attention::defer(b, "A", &shown, true, 30).unwrap();
        });
        assert!(marks(&restored).is_empty());
    }
}
