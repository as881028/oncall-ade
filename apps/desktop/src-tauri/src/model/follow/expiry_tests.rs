use super::*;

const ID: &str = "CI-3142";

fn tracking(t: u64) -> Board {
    let mut b = Board::default();
    b.config.onboarded = true;
    prepare(&mut b, t);
    while let Some(job) = next(&b, t) {
        finish(&mut b, &job, platform::local(&job), t);
    }
    ask(&mut b, "追蹤 CI-3142 每 1 分鐘 共 3 分鐘", t).unwrap();
    crate::reconcile_board(&b.clone(), &mut b, t, false);
    b.cases.get_mut(ID).unwrap().update = None;
    b.notifications.clear();
    b
}

fn outcome(b: &Board) -> &Outcome {
    b.cases[ID].follow_result.as_ref().unwrap()
}

#[test]
fn recheck_finished_after_busy_slot_before_expiry_has_evidence() {
    let t = now();
    let mut b = tracking(t);
    b.cases.get_mut(ID).unwrap().changed = true;
    tick(&mut b, t + 60);
    let job = next(&b, t + 60).unwrap();
    tick(&mut b, t + 120);
    assert_eq!(b.model.follows[ID].last, Check::Busy);
    finish(&mut b, &job, platform::local(&job), t + 151);
    tick(&mut b, t + 180);
    let r = outcome(&b);
    let stats = r.schedule.stats.as_ref().unwrap();
    assert_eq!((stats.busy, stats.rechecks), (1, 1));
    assert!(r.rechecked && !r.gap && !r.running);
    assert!(
        !r.needs_review,
        "a busy slot must not hide the completed recheck"
    );
}

#[test]
fn queueing_is_not_completion_and_late_or_different_results_do_not_count() {
    let t = now();
    let mut b = tracking(t);
    tick(&mut b, t + 60);
    b.cases.get_mut(ID).unwrap().changed = true;
    tick(&mut b, t + 120);
    let job = next(&b, t + 120).unwrap();
    let mut pending = b.clone();
    tick(&mut pending, t + 180);
    let r = outcome(&pending);
    assert!(r.running && !r.rechecked && !r.needs_review);
    let original = r.clone();
    finish(&mut pending, &job, platform::local(&job), t + 190);
    assert!(outcome(&pending) == &original);
    for case in ["completed", "late", "other", "empty", "failed", "sop"] {
        let mut copy = b.clone();
        let when = if case == "late" { 190 } else { 140 };
        let reply = if case == "failed" {
            None
        } else {
            platform::local(&job)
        };
        finish(&mut copy, &job, reply, t + when);
        let session = copy
            .cases
            .get_mut(ID)
            .unwrap()
            .sessions
            .get_mut("standard")
            .unwrap();
        match case {
            "other" => session.generation += 1,
            "empty" => session.turns.last_mut().unwrap().evidence.clear(),
            "sop" => session.turns.last_mut().unwrap().sop = true,
            _ => (),
        }
        tick(&mut copy, t + 200);
        let r = outcome(&copy);
        assert!(!r.running);
        assert_eq!(r.rechecked, case == "completed", "{case}");
        assert_eq!(r.needs_review, !r.rechecked);
    }
}

#[test]
fn expiry_keeps_mixed_counts_and_only_outstanding_gaps_are_unread() {
    let t = now();
    for kind in [
        "same",
        "missed",
        "resumed",
        "outage",
        "gap_at_end",
        "gap_then_same",
        "edited",
    ] {
        let mut b = tracking(t);
        // An unrelated alarm's observation eligibility expires on its own timer.
        b.cases.retain(|id, _| id == ID);
        b.unknown = kind == "gap_then_same";
        if kind != "resumed" {
            tick(&mut b, t + 60);
        }
        b.unknown = kind == "outage";
        if kind != "missed" {
            tick(&mut b, t + 122);
        }
        b.unknown |= kind == "gap_at_end";
        b.cases.get_mut(ID).unwrap().changed = kind == "edited";
        let before = b.clone();
        tick(&mut b, t + 180);
        crate::reconcile_board(&before, &mut b, t + 180, false);
        let r = outcome(&b);
        let stats = r.schedule.stats.as_ref().unwrap();
        let missed = u64::from(matches!(kind, "missed" | "resumed"));
        let unavailable = u32::from(matches!(kind, "outage" | "gap_then_same"));
        assert_eq!(
            (stats.missed, stats.unavailable),
            (missed, unavailable),
            "{kind}"
        );
        assert_eq!(r.schedule.unchanged, 2 - missed as u32 - unavailable);
        let gap = matches!(kind, "gap_at_end" | "outage" | "edited" | "missed");
        assert_eq!(r.needs_review, gap, "{kind}");
        let event = json!(b.cases[ID].update);
        assert_eq!(event.to_string().contains("TrackingGap"), gap, "{kind}");
        assert!(b.agent == before.agent && b.model.generation == before.model.generation);
        let expired = b.clone();
        tick(&mut b, t + 600);
        crate::reconcile_board(&expired, &mut b, t + 600, false);
        assert!(
            b == expired,
            "repeat read must not renew or notify twice for {kind}"
        );
    }
}

#[test]
fn old_schedules_keep_known_counts_without_inventing_missing_history() {
    let t = now();
    let mut b = tracking(t);
    b.unknown = true;
    tick(&mut b, t + 60);
    let mut data = json!(b);
    let saved = data["model"]["follows"][ID].as_object_mut().unwrap();
    saved.remove("serial");
    saved.remove("stats");
    let mut copy: Board = serde_json::from_value(data).unwrap();
    copy.unknown = false;
    tick(&mut copy, t + 120);
    tick(&mut copy, t + 180);
    let r = outcome(&copy);
    let stats = r.schedule.stats.as_ref().unwrap();
    assert!(stats.partial && !r.needs_review);
    assert_eq!(
        (r.schedule.serial, r.schedule.unchanged, stats.unavailable),
        (0, 1, 1)
    );
}

#[test]
fn expiry_preserves_the_sop_followup_and_creates_no_model_request() {
    let t = now();
    let mut b = tracking(t);
    dispatch::select_model(&mut b, "subscription").unwrap();
    dispatch::submit(&mut b, "幫我查 SOP", t + 1).unwrap();
    let sop = next(&b, t + 1).unwrap();
    finish(&mut b, &sop, sop.sop_reply(), t + 2);
    assert!(b.agent.messages.last().unwrap().sop);
    let before = b.clone();
    tick(&mut b, t + 181);
    assert!(b.agent == before.agent && next(&b, t + 181).is_none());
    assert_eq!(outcome(&b).schedule.stats.as_ref().unwrap().missed, 2);
    dispatch::submit(&mut b, "還有嗎？", t + 182).unwrap();
    let followup = next(&b, t + 182).unwrap();
    assert!(followup.manual.is_some());
    assert!(!claim(&mut b, &followup).unwrap());
}

#[test]
fn only_a_worker_covering_the_case_counts_as_running() {
    let t = now();
    let mut b = tracking(t);
    b.unified = true;
    b.kuma = Some(Default::default());
    b.sample = t + 180;
    let linked = |id: &str| crate::unified::Signal {
        origin: id.into(),
        owner: "A".into(),
        symptom: "delay".into(),
    };
    b.cases.get_mut(ID).unwrap().signal = Some(linked(ID));
    for id in ["A", "B"] {
        b.cases.insert(
            id.into(),
            Case {
                id: id.into(),
                assignee: "demo".into(),
                signal: Some(linked(id)),
                ..Default::default()
            },
        );
    }
    b.schedule("A", "standard", "重新查證", t + 160).unwrap();
    let mut outside = b.clone();
    outside.cases.insert(
        "C".into(),
        Case {
            id: "C".into(),
            assignee: "demo".into(),
            signal: Some(linked("C")),
            ..Default::default()
        },
    );
    tick(&mut b, t + 180);
    tick(&mut outside, t + 180);
    assert!(outcome(&b).running && !outcome(&b).needs_review);
    assert!(!outcome(&outside).running && outcome(&outside).needs_review);
}

#[test]
fn failed_commit_preserves_the_schedule_and_retry_reports_once() {
    let t = now() - 180;
    let mut b = tracking(t);
    let dir = std::env::temp_dir().join(format!("ade-expiry-{}-{t}", std::process::id()));
    std::fs::create_dir(&dir).unwrap();
    let path = dir.join("expiry.sqlite");
    crate::storage::load(&path).unwrap();
    crate::storage::save(&path, &mut b, None).unwrap();
    let db = rusqlite::Connection::open(&path).unwrap();
    db.execute_batch("CREATE TRIGGER abort_expiry BEFORE UPDATE ON workspace BEGIN SELECT RAISE(ABORT, 'interrupted expiry'); END;").unwrap();
    let app = crate::App {
        path,
        board: std::sync::Mutex::new(b.clone()),
    };
    let process = |b: &mut Board| {
        tick(b, t + 180);
        Ok(())
    };
    assert!(app
        .change(process)
        .err()
        .unwrap()
        .contains("interrupted expiry"));
    for saved in [
        app.board.lock().unwrap().clone(),
        crate::storage::load(&app.path).unwrap(),
    ] {
        assert!(saved.model.follows == b.model.follows && saved.cases[ID].follow_result.is_none());
        assert!(saved.notices == b.notices);
    }
    db.execute_batch("DROP TRIGGER abort_expiry").unwrap();
    drop(db);
    app.change(process).unwrap();
    let committed = app.board.lock().unwrap();
    let mut restored = crate::storage::load(&app.path).unwrap();
    std::fs::remove_dir_all(dir).unwrap();
    tick(&mut restored, t + 600);
    assert!(restored.model.follows.is_empty() && outcome(&restored) == outcome(&committed));
    assert_eq!(
        restored
            .notices
            .iter()
            .filter(|v| v.contains("追蹤到期"))
            .count(),
        1
    );
    assert!(restored.pending.is_empty() && restored.agent == b.agent);
}
