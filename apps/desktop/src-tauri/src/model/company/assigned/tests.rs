use super::*;

const TIME: u64 = 1_700_000_000;
const SCOPE: &str = "team-a";

fn ticket(id: &str) -> Value {
    json!({"id":id, "title":"結帳重試", "service":"checkout", "severity":3,
        "opened":TIME-80, "updated":TIME-20, "open":true, "assigned_to_me":true})
}

fn complete(issues: Vec<Value>) -> Value {
    json!({"structuredContent":{"workspace":SCOPE, "complete":true, "total":issues.len(), "issues":issues}})
}

fn board() -> Board {
    let mut b = Board::default();
    b.model.enabled = true;
    b.model.company = true;
    b.config.onboarded = true;
    b.config.jira = "company".into();
    b
}

fn sync(b: &mut Board, payload: Value, now: u64) {
    let previous = b.clone();
    apply(b, decode(payload, SCOPE, now), now);
    crate::reconcile_board(&previous, b, now, false);
}

fn opencode_board() -> Board {
    let mut b = board();
    b.model.cloud_chat = true;
    b.model.analysis_engine = "opencode".into();
    b
}

#[test]
fn withdrawn_ticket_does_not_repeat_an_attempt_after_access_returns() {
    use crate::model::{self, ticket as route};
    let mut b = opencode_board();
    let page = complete(vec![ticket("OPS-1"), ticket("OPS-2")]);
    sync(&mut b, page.clone(), TIME);
    route::initial(&mut b, TIME).unwrap();
    let job = model::next(&b, TIME).unwrap();
    assert!(model::claim(&mut b, &job).unwrap());
    model::analysis::Request::from_job(&mut b, &job, TIME);
    model::finish(&mut b, &job, model::platform::local(&job), TIME);
    assert_eq!(b.cases["OPS-1"].sessions["standard"].state, "done");
    assert_eq!(route::queue(&b, TIME), ["OPS-2"]);
    let previous = b.clone();
    apply(&mut b, Err(Failure::Denied), TIME + 1);
    crate::reconcile_board(&previous, &mut b, TIME + 1, false);
    assert!(b.cases.is_empty());
    let book = serde_json::to_string(&b.investigations).unwrap();
    assert!(!book.contains("OPS-") && !book.contains("結帳重試"));
    sync(&mut b, page, TIME + 2);
    assert_eq!(route::queue(&b, TIME + 2), ["OPS-2"]);
    assert!(b.cases["OPS-1"].sessions.is_empty());
    route::investigate(&mut b, "OPS-1", "", TIME + 2).unwrap();
}

#[test]
fn withdrawn_ticket_receipt_survives_denial_on_cold_start_and_is_revision_scoped() {
    use crate::{model::ticket as route, storage};
    let db = std::env::temp_dir().join(format!("ade-withdrawn-{}.sqlite", std::process::id()));
    let mut b = storage::load(&db).unwrap();
    b.model = opencode_board().model;
    b.config = board().config;
    let page = complete(vec![ticket("OPS-1")]);
    sync(&mut b, page.clone(), TIME);
    route::initial(&mut b, TIME).unwrap();
    storage::save(&db, &mut b, None).unwrap();
    let mut b = storage::load(&db).unwrap();
    b.model = opencode_board().model;
    prepare(&mut b);
    assert!(b.unconfirmed.cases.contains_key("OPS-1"));
    let previous = b.clone();
    apply(&mut b, Err(Failure::Denied), TIME + 1);
    crate::reconcile_board(&previous, &mut b, TIME + 1, false);
    storage::save(&db, &mut b, Some(&previous)).unwrap();
    let mut b = storage::load(&db).unwrap();
    std::fs::remove_file(db).unwrap();
    assert!(b.cases.is_empty());
    assert!(!serde_json::to_string(&b).unwrap().contains("OPS-1"));
    b.model = opencode_board().model;
    sync(&mut b, page.clone(), TIME + 2);
    assert!(route::queue(&b, TIME + 2).is_empty());
    for field in ["opened", "updated"] {
        sync(&mut b, complete(vec![]), TIME + 3);
        let mut revised = page.clone();
        revised["structuredContent"]["issues"][0][field] =
            json!(if field == "opened" { TIME - 60 } else { TIME });
        sync(&mut b, revised, TIME + 4);
        assert_eq!(route::queue(&b, TIME + 4), ["OPS-1"]);
    }
}

#[test]
fn withdrawn_ticket_receipts_are_bounded_and_ignore_source_only_reads() {
    let mut b = opencode_board();
    sync(&mut b, complete(vec![ticket("OPS-1")]), TIME);
    b.schedule("OPS-1", "standard", "重新查證", TIME).unwrap();
    let mut c = b.cases["OPS-1"].clone();
    sync(&mut b, complete(vec![]), TIME + 1);
    assert!(!b.investigations.attempted(&c));
    c.sessions.get_mut("standard").unwrap().agent_dispatch = true;
    for n in 1..=1025 {
        c.id = format!("OPS-{n}");
        b.investigations.remember_withdrawal(&c);
        b.investigations.remember_withdrawal(&c);
    }
    assert!(b.investigations.attempted(&c));
    c.id = "OPS-1".into();
    assert!(!b.investigations.attempted(&c));
    c.id = "OPS-2".into();
    assert!(b.investigations.attempted(&c));
}

#[test]
fn inventory_tool_is_private_and_requires_a_scoped_mcp() {
    let valid = |value| {
        serde_json::from_value::<super::super::Config>(value)
            .is_ok_and(|cfg| cfg.validate().is_ok())
    };
    let config = json!({"model":"fixture","model_port":9001,"mcp_port":9002,
        "assigned":{"workspace":SCOPE,"tool":"get_assigned"}});
    assert!(valid(config.clone()));
    for key in ["", "-x", "Team", "../team", "a/b", &"a".repeat(49)] {
        let mut bad = config.clone();
        bad["assigned"]["workspace"] = json!(key);
        assert!(!valid(bad));
    }
    for (field, value) in [
        ("mcp_port", Value::Null),
        ("mcp_port", json!(0)),
        ("read_tools", json!(["GET_ASSIGNED"])),
        ("read_tools", json!(["get_assigned"])),
    ] {
        let mut bad = config.clone();
        bad[field] = value;
        assert!(!valid(bad));
    }
    let mut extra = config;
    extra["read_tools"] = json!(["get_detail"]);
    assert!(valid(extra));
}

#[test]
fn incomplete_or_malformed_batch_does_not_mean_no_work() {
    let a = ticket("OPS-1");
    let invalid = |p| assert_eq!(decode(p, SCOPE, TIME).unwrap_err(), Failure::Partial);
    invalid(complete(vec![a.clone(), a.clone()]));
    invalid(complete(
        (1..=251).map(|i| ticket(&format!("OPS-{i}"))).collect(),
    ));
    for (key, value) in [
        ("id", json!("KUMA-1")),
        ("id", json!("OPS-01")),
        ("service", json!("")),
        ("title", json!("line\nbreak")),
        ("severity", json!(6)),
        ("updated", json!(TIME + 1)),
        ("opened", json!(TIME)),
        ("open", json!(false)),
        ("description", json!("unexpected")),
        ("assigned_to_me", Value::Null),
    ] {
        let mut bad = ticket("OPS-2");
        bad[key] = value;
        invalid(complete(vec![a.clone(), bad]));
    }
    let mut page = complete(vec![]);
    page["structuredContent"]["total"] = json!(1);
    invalid(page);
    let mut page = complete(vec![]);
    page["nextCursor"] = json!("later");
    invalid(page);
    invalid(json!({"content":[{"text":"0"}]}));
}

#[test]
fn identity_mismatch_withdraws_even_on_partial_page_and_keeps_monitor() {
    for foreign in [true, false] {
        let mut b = board();
        b.cases.insert(
            "KUMA-9".into(),
            Case {
                id: "KUMA-9".into(),
                alert: true,
                ..Default::default()
            },
        );
        let mut page = complete(vec![ticket("OPS-2")]);
        sync(&mut b, page.clone(), TIME);
        assert_eq!(b.cases.len(), 2);
        if foreign {
            page["structuredContent"]["workspace"] = json!("other");
            page["nextCursor"] = json!("later");
        } else {
            page["structuredContent"]["issues"][0]["assigned_to_me"] = json!(false);
            page["structuredContent"]["complete"] = json!(false);
        }
        sync(&mut b, page, TIME + 1);
        assert_eq!(b.assignments.as_ref().unwrap().state, Phase::Denied);
        assert_eq!(b.jira_at, 0);
        assert_eq!(b.cases.len(), 1);
        assert!(b.cases["KUMA-9"].alert);
    }
}

#[test]
fn replay_does_not_renotify_and_a_single_conflict_cannot_withdraw_others() {
    let mut b = board();
    let mut row = ticket("OPS-1");
    let first = complete(vec![row.clone(), ticket("OPS-2")]);
    sync(&mut b, first.clone(), TIME);
    let original = b.cases.clone();
    assert!(original["OPS-1"].update.is_some());
    assert!(fresh(&b, TIME + 90));
    assert!(stale(&b, TIME + 91));
    assert!(!fresh(&b, TIME - 1));
    sync(&mut b, first, TIME + 30);
    assert!(b.cases == original);
    row["title"] = json!("結帳逾時");
    for stamp in [TIME - 20, TIME - 21] {
        row["updated"] = json!(stamp);
        sync(&mut b, complete(vec![row.clone()]), TIME + 60);
        assert_eq!(b.assignments.as_ref().unwrap().state, Phase::Partial);
        assert_eq!(b.jira_at, TIME + 30);
        assert!(b.cases.contains_key("OPS-2"));
        assert_eq!(b.cases["OPS-1"].title, "結帳重試");
    }
    row["updated"] = json!(TIME + 61);
    sync(&mut b, complete(vec![row]), TIME + 90);
    assert!(fresh(&b, TIME + 90));
    assert_eq!(b.cases.len(), 1);
    assert_eq!(b.cases["OPS-1"].title, "結帳逾時");
    assert!(b.cases["OPS-1"].changed);
    assert!(b.cases["OPS-1"].update != original["OPS-1"].update);
}

#[test]
fn unconfigured_company_overview_does_not_report_zero() {
    let mut b = board();
    prepare(&mut b);
    crate::model::dispatch::submit(&mut b, "值班有什麼", TIME).unwrap();
    let reply = &b.agent.messages.last().unwrap().text;
    assert!(reply.contains("尚未設定公司工單來源"));
    assert!(!reply.contains("共 0 件"));
    assert!(b.model.question.is_empty());
}

#[test]
fn withdrawal_removes_only_matching_notices_and_timestamps() {
    let mut b = board();
    sync(
        &mut b,
        complete(vec![ticket("OPS-1"), ticket("OPS-10")]),
        TIME,
    );
    b.notices = vec![
        "OPS-1 追蹤到期 · 請核對查證缺口".into(),
        "OPS-1 排程失敗，已停止追蹤".into(),
        "提醒到期 · OPS-1".into(),
        "提醒到期 · OPS-10".into(),
        "新告警 KUMA-8".into(),
    ];
    b.notice_times = vec![5, 4, 3, 2, 1];
    sync(&mut b, complete(vec![ticket("OPS-10")]), TIME + 1);
    assert_eq!(b.notices, ["提醒到期 · OPS-10", "新告警 KUMA-8"]);
    assert_eq!(b.notice_times, [2, 1]);
}

#[test]
fn boot_does_not_serve_unconfirmed_tickets() {
    let mut b = board();
    sync(&mut b, complete(vec![ticket("OPS-1")]), TIME);
    crate::model::dispatch::submit(&mut b, "值班有什麼", TIME).unwrap();
    b.notice("提醒到期 · OPS-1".into());
    prepare(&mut b);
    assert!(!serde_json::to_string(&b).unwrap().contains("OPS-1"));
}

#[test]
fn two_cold_starts_restore_only_reconfirmed_assignments_without_new_alerts() {
    use crate::storage;
    let db = std::env::temp_dir().join(format!(
        "ade-assignments-{}-{}.sqlite",
        std::process::id(),
        crate::now()
    ));
    let mut b = storage::load(&db).unwrap();
    b.model = board().model;
    b.config = board().config;
    sync(
        &mut b,
        complete(vec![ticket("OPS-1"), ticket("OPS-10")]),
        TIME,
    );
    for id in ["OPS-1", "OPS-10"] {
        crate::model::dispatch::submit(&mut b, &format!("查狀態 {id}"), TIME).unwrap();
    }
    let seq = b.model.update_seq;
    storage::save(&db, &mut b, None).unwrap();
    for t in [TIME + 10, TIME + 20] {
        b = storage::load(&db).unwrap();
        b.model.company = true;
        prepare(&mut b);
        apply(&mut b, Err(Failure::Unavailable), t);
        assert_eq!(b.unconfirmed.cases.len(), 2);
        assert!(!serde_json::to_string(&b).unwrap().contains("OPS-"));
        assert_eq!(b.jira_at, 0);
        storage::save(&db, &mut b, None).unwrap();
    }
    crate::model::dispatch::submit(&mut b, "值班有什麼", TIME + 21).unwrap();
    let before = b.clone();
    sync(&mut b, complete(vec![ticket("OPS-10")]), TIME + 30);
    storage::save(&db, &mut b, Some(&before)).unwrap();
    let saved = storage::load(&db).unwrap();
    assert_eq!(saved.cases.len(), 1);
    assert!(saved.cases.contains_key("OPS-10"));
    assert_eq!(saved.model.update_seq, seq);
    assert_eq!(
        saved
            .agent
            .messages
            .iter()
            .map(|m| m.question.as_str())
            .collect::<Vec<_>>(),
        ["查狀態 OPS-10", "值班有什麼"]
    );
    b.model.company = true;
    prepare(&mut b);
    let before = b.clone();
    apply(&mut b, Err(Failure::Denied), TIME + 40);
    storage::save(&db, &mut b, Some(&before)).unwrap();
    let saved = storage::load(&db).unwrap();
    assert!(saved.cases.is_empty());
    assert!(!serde_json::to_string(&saved).unwrap().contains("OPS-10"));
    std::fs::remove_file(db).unwrap();
}

const ID: &str = "OPS-41";
fn followup() -> Board {
    use crate::model::{self, ticket as route};
    let mut b = opencode_board();
    b.unknown = false;
    sync(&mut b, complete(vec![ticket(ID)]), TIME);
    assert_eq!(route::queue(&b, TIME), [ID]);
    route::initial(&mut b, TIME).unwrap();
    let job = model::next(&b, TIME).unwrap();
    assert!(model::claim(&mut b, &job).unwrap());
    model::analysis::Request::from_job(&mut b, &job, TIME);
    model::finish(&mut b, &job, model::platform::local(&job), TIME);
    crate::review::reconcile(&mut b, TIME);
    let rev = b.cases[ID].review.revision;
    crate::review::confirm(
        &mut b,
        ID,
        &json!({"revision":rev,"note":"已核對服務狀態"}).to_string(),
        TIME,
    )
    .unwrap();
    crate::review::track_reply(
        &mut b,
        ID,
        &json!({"revision":rev+1,"action":"record","minutes":1}).to_string(),
        TIME,
    )
    .unwrap();
    crate::review::reconcile(&mut b, TIME);
    b.cases.get_mut(ID).unwrap().update = None;
    b
}

fn comment(actor: &str, from: u64, through: u64) -> Value {
    let mut row = ticket(ID);
    row["updated"] = json!(through);
    row["activity"] = json!({"from":from, "through":through, "complete":true,
        "events":[{"kind":"comment_added", "actor":actor, "verified_actor":true,
            "public":true, "created":through}]});
    row
}

fn notification(b: &mut Board, row: Value, t: u64) -> String {
    let previous = b.clone();
    apply(b, decode(complete(vec![row]), SCOPE, t), t);
    let brief = crate::reconcile_board(&previous, b, t, false);
    crate::notify::take(b, brief)
}

#[test]
fn assigned_comments_follow_the_bound_account_without_duplicate_work() {
    let mut b = followup();
    let revision = b.cases[ID].review.revision;
    let own = comment("self", TIME - 20, TIME + 1);
    for t in [TIME + 2, TIME + 3] {
        assert_eq!(notification(&mut b, own.clone(), t), "");
        let c = &b.cases[ID];
        assert_eq!(c.updated, TIME + 1);
        assert_eq!(c.source_version, (TIME + 1).to_string());
        assert_eq!(c.reply_base, Some((TIME - 20).to_string()));
        assert_eq!(c.followup(), Some(TIME + 60));
        assert_eq!(c.review.revision, revision);
        assert!(!c.changed && c.reply_comment.is_none() && c.update.is_none());
    }
    let mut other = comment("other", TIME + 1, TIME + 4);
    other["activity"]["events"][0]["created"] = json!(TIME + 3);
    other["activity"]["events"]
        .as_array_mut()
        .unwrap()
        .push(comment("self", TIME + 1, TIME + 4)["activity"]["events"][0].clone());
    assert_eq!(
        notification(&mut b, other.clone(), TIME + 5),
        "內容更新 1 件"
    );
    let c = &b.cases[ID];
    assert!(c.changed && c.reply_base.is_none() && c.followup().is_none());
    assert!(
        c.comment_epoch.is_none() && crate::sources::comments::readable(&b, ID, TIME + 5).is_none()
    );
    assert_eq!(
        serde_json::to_value(c).unwrap()["reply_comment"],
        json!({
        "registered":TIME,"from":(TIME+1).to_string(),"through":(TIME+4).to_string(),"at":TIME+3})
    );
    let seq = b.model.update_seq;
    prepare(&mut b);
    assert_eq!(notification(&mut b, other.clone(), TIME + 6), "");
    assert!(b.cases[ID].reply_comment.is_some());
    assert_eq!(b.model.update_seq, seq);
    assert!(crate::model::ticket::queue(&b, TIME + 6).is_empty());
    assert!(crate::model::ticket::initial(&mut b, TIME + 6).is_err());
    assert_eq!(b.cases[ID].sessions["standard"].turns.len(), 1);
    other["activity"]["complete"] = json!(false);
    assert_eq!(notification(&mut b, other, TIME + 7), "");
    assert!(b.cases[ID].reply_comment.is_none());
}

#[test]
fn later_public_comment_survives_an_ended_wait_without_reopening_it() {
    let mut b = followup();
    let first = comment("other", TIME - 20, TIME + 1);
    assert_eq!(notification(&mut b, first, TIME + 2), "內容更新 1 件");
    assert!(b.cases[ID].reply_comment.is_some());
    assert!(b.cases[ID].assignment_comment.is_none());
    assert!(b.cases[ID].followup().is_none());

    let second = comment("other", TIME + 1, TIME + 3);
    let notice = notification(&mut b, second.clone(), TIME + 4);
    let c = &b.cases[ID];
    assert_eq!(c.assignment_comment.as_ref().map(|m| m.at), Some(TIME + 3));
    assert_eq!(notice, "公開留言 1 件");
    assert_eq!(c.contact.as_ref().unwrap().at, TIME);
    assert!(c.followup().is_none() && c.reply_comment.is_none() && c.comment_epoch.is_none());
    assert!(crate::sources::comments::readable(&b, ID, TIME + 4).is_none());
    assert!(crate::model::ticket::queue(&b, TIME + 4).is_empty());
    let seq = b.model.update_seq;
    prepare(&mut b);
    assert_eq!(notification(&mut b, second.clone(), TIME + 5), "");
    assert_eq!(b.model.update_seq, seq);
    let c = &b.cases[ID];
    assert_eq!(
        c.assignment_comment.as_ref().unwrap().prior_registration,
        Some(TIME)
    );
    let mut denied = second;
    denied["assigned_to_me"] = json!(false);
    sync(&mut b, complete(vec![denied]), TIME + 6);
    assert!(!b.cases.contains_key(ID));
    assert_eq!(b.assignments.as_ref().unwrap().state, Phase::Denied);
}

#[test]
fn ended_wait_rejects_delayed_earlier_comments_and_unverified_updates() {
    let mut b = followup();
    // A delayed edit ends the wait, but predates the operator's registration.
    let mut edit = ticket(ID);
    edit["updated"] = json!(TIME - 10);
    notification(&mut b, edit, TIME + 1);
    assert!(b.cases[ID].followup().is_none());
    for (actor, at, public, verified) in [
        ("other", TIME - 1, true, true),
        ("other", TIME, true, true),
        ("self", TIME + 1, true, true),
        ("other", TIME + 1, false, true),
        ("other", TIME + 1, true, false),
    ] {
        let mut test = b.clone();
        let mut next = comment(actor, TIME - 10, TIME + 2);
        let event = &mut next["activity"]["events"][0];
        event["created"] = json!(at);
        event["public"] = json!(public);
        event["verified_actor"] = json!(verified);
        assert_eq!(notification(&mut test, next, TIME + 2), "內容更新 1 件");
        let c = &test.cases[ID];
        assert!(c.assignment_comment.is_none() && c.reply_comment.is_none());
    }
}

#[test]
fn assigned_comments_require_complete_public_activity_and_a_current_wait() {
    let original = followup();
    let mut rows = vec![];
    for actor in ["self", "other"] {
        let valid = comment(actor, TIME - 20, TIME + 1);
        for (pointer, value) in [
            ("/activity/complete", json!(false)),
            ("/activity/from", json!(TIME - 21)),
            ("/activity/through", json!(TIME)),
            ("/activity/events", json!([])),
            ("/activity/events/0/actor", json!("unknown")),
            ("/activity/events/0/verified_actor", json!(false)),
            ("/activity/events/0/public", json!(false)),
            ("/activity/events/0/created", json!(TIME - 20)),
            ("/activity/events/0/created", json!(TIME + 2)),
            ("/activity/events/0/kind", json!("comment_edited")),
            ("/title", json!("內容異動")),
            ("/service", json!("refunds")),
            ("/severity", json!(2)),
        ] {
            let mut row = valid.clone();
            *row.pointer_mut(pointer).unwrap() = value;
            rows.push(row);
        }
        let mut mixed = valid;
        mixed["activity"]["events"]
            .as_array_mut()
            .unwrap()
            .push(json!({"kind":"changed"}));
        rows.push(mixed);
    }
    let mut old = ticket(ID);
    old["updated"] = json!(TIME + 1);
    rows.push(old);
    rows.push(comment("other", TIME - 20, TIME));
    for row in rows {
        let mut b = original.clone();
        assert_eq!(
            notification(&mut b, row.clone(), TIME + 3),
            "內容更新 1 件",
            "{row}"
        );
        let c = &b.cases[ID];
        assert!(
            c.changed
                && c.reply_base.is_none()
                && c.reply_comment.is_none()
                && c.followup().is_none(),
            "{row}"
        );
    }
    let mut b = opencode_board();
    sync(&mut b, complete(vec![ticket(ID)]), TIME);
    let row = comment("other", TIME - 20, TIME + 1);
    assert_eq!(notification(&mut b, row.clone(), TIME + 1), "公開留言 1 件");
    assert!(b.cases[ID].reply_comment.is_none());
    assert_eq!(crate::model::ticket::queue(&b, TIME + 1), [ID]);
    crate::model::ticket::initial(&mut b, TIME + 1).unwrap();
    assert_eq!(notification(&mut b, row, TIME + 2), "");
    assert!(crate::model::ticket::queue(&b, TIME + 2).is_empty());
    assert_eq!(b.cases[ID].sessions["standard"].state, "running");
}

#[test]
fn assigned_comments_never_capture_bodies_or_enable_a_preview() {
    let row = comment("other", TIME - 20, TIME + 1);
    let mut b = followup();
    b.unified = true;
    let mut extra = row.clone();
    extra["activity"]["events"][0]["body"] = json!("not for this tool");
    assert_eq!(
        decode(complete(vec![extra]), SCOPE, TIME + 1).unwrap_err(),
        Failure::Partial
    );
    let mut unnamed = row.clone();
    unnamed["activity"]["events"][0] = json!(["comment_added", "other", true, true, TIME + 1]);
    assert_eq!(
        decode(complete(vec![unnamed]), SCOPE, TIME + 1).unwrap_err(),
        Failure::Partial
    );
    notification(&mut b, row, TIME + 1);
    let c = &b.cases[ID];
    assert!(c.reply_comment.is_some() && c.comment_epoch.is_none());
    assert!(crate::sources::comments::readable(&b, ID, TIME + 1).is_none());
    let saved = serde_json::to_string(&b).unwrap();
    for key in ["comment_added", "verified_actor", "not for this tool"] {
        assert!(!saved.contains(key));
    }
}

#[test]
fn assigned_comments_deadline_and_corrections_are_not_lost_or_repeated() {
    let mut b = followup();
    let mut own = comment("self", TIME - 20, TIME + 60);
    assert_eq!(
        notification(&mut b, own.clone(), TIME + 60),
        "待辦提醒 1 件"
    );
    assert_eq!(b.cases[ID].followup(), Some(0));
    let mut snapshot = own.clone();
    snapshot.as_object_mut().unwrap().remove("activity");
    assert_eq!(notification(&mut b, snapshot, TIME + 61), "");
    assert_eq!(b.cases[ID].followup(), Some(0));
    own["activity"]["events"][0]["verified_actor"] = json!(false);
    assert_eq!(
        notification(&mut b, own.clone(), TIME + 62),
        "內容更新 1 件"
    );
    assert!(b.cases[ID].changed && b.cases[ID].followup().is_none());
    assert_eq!(notification(&mut b, own, TIME + 63), "");
    assert_eq!(b.cases[ID].updated, TIME + 60);
    assert_eq!(b.cases[ID].source_version, (TIME + 60).to_string());
    assert_eq!(notification(&mut b, ticket(ID), TIME + 64), "來源異常 1 件");
    assert_eq!(b.cases[ID].updated, TIME + 60);
}

#[test]
fn unregistered_comment_is_identified_by_revision_even_when_delivered_late() {
    let mut b = opencode_board();
    sync(&mut b, complete(vec![ticket(ID)]), TIME);
    let mut row = comment("other", TIME - 20, TIME - 1);
    row["activity"]["events"][0]["created"] = json!(TIME - 5);
    row["activity"]["events"]
        .as_array_mut()
        .unwrap()
        .push(comment("self", TIME - 20, TIME - 1)["activity"]["events"][0].clone());
    assert_eq!(notification(&mut b, row.clone(), TIME + 3), "公開留言 1 件");
    let case = &b.cases[ID];
    let proof = serde_json::to_value(case).unwrap()["assignment_comment"].clone();
    assert_eq!(proof["at"], TIME - 5);
    assert_eq!(proof["received"], TIME + 3);
    assert!(
        case.changed
            && case.contact.is_none()
            && case.reply_comment.is_none()
            && case.comment_epoch.is_none()
    );
    let seq = b.model.update_seq;
    prepare(&mut b);
    for mut replay in [row.clone(), row.clone()] {
        if b.cases.contains_key(ID) {
            replay.as_object_mut().unwrap().remove("activity");
        }
        assert_eq!(notification(&mut b, replay, TIME + 4), "");
        assert_eq!(
            serde_json::to_value(&b.cases[ID]).unwrap()["assignment_comment"],
            proof
        );
    }
    row["activity"]["events"][0]["public"] = json!(false);
    assert_eq!(notification(&mut b, row, TIME + 5), "");
    assert!(serde_json::to_value(&b.cases[ID]).unwrap()["assignment_comment"].is_null());
    assert_eq!(b.model.update_seq, seq);
}

#[test]
fn corrected_or_unverified_activity_never_establishes_a_comment_before_registration() {
    let mut base = opencode_board();
    sync(&mut base, complete(vec![ticket(ID)]), TIME);
    for (path, value) in [
        ("/activity/from", json!(TIME - 21)),
        ("/activity/complete", json!(false)),
        ("/activity/events/0/actor", json!("self")),
        ("/activity/events/0/verified_actor", json!(false)),
        ("/activity/events/0/public", json!(false)),
        ("/activity/events/0/kind", json!("comment_edited")),
        ("/service", json!("orders")),
        ("/severity", json!(4)),
        ("/title", json!("不同標題")),
    ] {
        let mut b = base.clone();
        let mut row = comment("other", TIME - 20, TIME + 2);
        *row.pointer_mut(path).unwrap() = value;
        assert_eq!(
            notification(&mut b, row, TIME + 3),
            if path == "/severity" {
                "升級 1 件"
            } else {
                "內容更新 1 件"
            },
            "{path}"
        );
        assert!(b.cases[ID].assignment_comment.is_none());
    }
    let mut b = opencode_board();
    let row = comment("other", TIME - 20, TIME + 1);
    assert_eq!(notification(&mut b, row.clone(), TIME + 1), "新派單 1 件");
    assert!(b.cases[ID].assignment_comment.is_none());
    notification(&mut base, row, TIME + 1);
    assert!(base.cases[ID].assignment_comment.is_some());
    sync(&mut base, complete(vec![]), TIME + 2);
    assert!(!base.cases.contains_key(ID));
}

#[test]
fn an_unsuccessful_recheck_does_not_hide_the_comment_or_requeue_the_ticket() {
    use crate::model::{self, ticket as route};
    let mut b = opencode_board();
    b.unknown = false;
    sync(&mut b, complete(vec![ticket(ID)]), TIME);
    let row = comment("other", TIME - 20, TIME + 1);
    notification(&mut b, row.clone(), TIME + 1);
    for (t, success) in [(TIME + 2, false), (TIME + 4, true)] {
        route::investigate(&mut b, ID, "核對這張單的最新範圍", t).unwrap();
        crate::review::reconcile(&mut b, t);
        assert!(b.cases[ID].assignment_comment.is_some());
        let job = model::next(&b, t).unwrap();
        assert!(model::claim(&mut b, &job).unwrap());
        model::analysis::Request::from_job(&mut b, &job, t);
        let reply = if success {
            model::platform::local(&job)
        } else {
            None
        };
        model::finish(&mut b, &job, reply, t);
        crate::review::reconcile(&mut b, t);
        assert_eq!(notification(&mut b, row.clone(), t + 1), "");
        assert_eq!(b.cases[ID].assignment_comment.is_some(), !success);
        assert!(route::queue(&b, t + 1).is_empty());
    }
}

#[test]
fn new_comment_and_another_tickets_deadline_survive_the_same_poll() {
    let mut b = followup();
    let other = "OPS-42";
    sync(&mut b, complete(vec![ticket(ID), ticket(other)]), TIME + 59);
    assert_eq!(b.cases[ID].followup(), Some(TIME + 60));
    let mut note = comment("other", TIME - 20, TIME + 60);
    note["id"] = json!(other);
    let data = complete(vec![ticket(ID), note]);
    for (t, count) in [(TIME + 60, 1), (TIME + 61, 0)] {
        let previous = b.clone();
        apply(&mut b, decode(data.clone(), SCOPE, t), t);
        let brief = crate::reconcile_board(&previous, &mut b, t, false);
        let notices = crate::notify::take(&mut b, brief);
        assert_eq!(notices.matches("待辦提醒 1 件").count(), count);
        assert_eq!(notices.matches("公開留言 1 件").count(), count);
        assert_eq!(b.cases[ID].followup(), Some(0));
        assert!(b.cases[ID].assignment_comment.is_none());
        assert!(b.cases[other].assignment_comment.is_some() && b.cases[other].contact.is_none());
    }
}

#[test]
fn source_audit_unknown_inventory_shapes_remain_partial_not_empty_or_denied() {
    for bad in [
        json!({"result":complete(vec![ticket("OPS-1")])}),
        json!({"content":[{"type":"text","text":"合成清單包裝不支援"}]}),
        {
            let mut page = complete(vec![ticket("OPS-1")]);
            page["structuredContent"]["issues"][0]["ticket_id"] = json!("OPS-1");
            page
        },
    ] {
        let mut b = board();
        sync(&mut b, complete(vec![ticket("OPS-1")]), TIME);
        sync(&mut b, bad, TIME + 1);
        assert_eq!(b.assignments.as_ref().unwrap().state, Phase::Partial);
        assert!(b.cases.contains_key("OPS-1"));
    }
}

#[test]
fn source_audit_inventory_mcp_error_preserves_list_but_denial_still_withdraws() {
    let mut b = board();
    sync(&mut b, complete(vec![ticket("OPS-1")]), TIME);
    let mut error = complete(vec![ticket("OPS-1")]);
    error["isError"] = json!(true);
    sync(&mut b, error.clone(), TIME + 1);
    assert_eq!(b.assignments.as_ref().unwrap().state, Phase::Unavailable);
    assert!(b.cases.contains_key("OPS-1"));
    error["structuredContent"]["workspace"] = json!("other");
    sync(&mut b, error, TIME + 2);
    assert_eq!(b.assignments.as_ref().unwrap().state, Phase::Denied);
    assert!(!b.cases.contains_key("OPS-1"));
}

#[test]
fn authorized_operational_titles_are_data_not_a_batch_privacy_gate() {
    for title in [
        "Azure token 更新失敗",
        "OAuth authorization 設定異常",
        "JSON {result: 失敗} %2F 重試",
        "憑證更新 SOP 與 ARCH-901 相關",
    ] {
        let mut row = ticket("OPS-1");
        row["title"] = json!(title);
        let mut b = opencode_board();
        sync(&mut b, complete(vec![row]), TIME);
        assert_eq!(b.cases["OPS-1"].title, title);
        crate::model::ticket::initial(&mut b, TIME).unwrap();
        assert_eq!(b.cases["OPS-1"].sessions["standard"].state, "running");
    }
    let mut row = ticket("OPS-1");
    row["title"] = json!("Azure token 更新失敗");
    row["assigned_to_me"] = json!(false);
    assert_eq!(
        decode(complete(vec![row]), SCOPE, TIME).unwrap_err(),
        Failure::Denied
    );
}

#[test]
fn assignment_failure_branches_are_distinct_without_claiming_connection_root_cause() {
    for (failure, code) in [
        (Failure::Unavailable, "SOURCE_UNAVAILABLE"),
        (Failure::Transport, "SOURCE_TRANSPORT"),
        (Failure::HttpRejected, "SOURCE_HTTP_STATUS"),
        (Failure::Protocol, "SOURCE_PROTOCOL"),
        (Failure::ToolFailed, "SOURCE_TOOL_FAILED"),
        (Failure::Partial, "SOURCE_PARTIAL"),
        (Failure::Denied, "SOURCE_DENIED"),
        (Failure::Authentication, "SOURCE_AUTH"),
    ] {
        let mut b = board();
        sync(&mut b, complete(vec![ticket("OPS-1")]), TIME);
        apply(&mut b, Err(failure), TIME + 1);
        assert!(b.jira_error.contains(code));
        assert_eq!(
            b.cases.contains_key("OPS-1"),
            !matches!(failure, Failure::Denied | Failure::Authentication)
        );
    }
}
