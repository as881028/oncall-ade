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

fn approved_board() -> Board {
    let mut b = board();
    b.model.cloud_chat = true;
    b.model.analysis_engine = "opencode".into();
    b.model.opencode_approved = true;
    b
}

#[test]
fn withdrawn_ticket_does_not_repeat_an_attempt_after_access_returns() {
    use crate::model::{self, ticket as route};
    let mut b = approved_board();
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
    b.model = approved_board().model;
    b.config = board().config;
    let page = complete(vec![ticket("OPS-1")]);
    sync(&mut b, page.clone(), TIME);
    route::initial(&mut b, TIME).unwrap();
    storage::save(&db, &mut b, None).unwrap();
    let mut b = storage::load(&db).unwrap();
    b.model = approved_board().model;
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
    b.model = approved_board().model;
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
    let mut b = approved_board();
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
        "提醒到期 · OPS-1".into(),
        "提醒到期 · OPS-10".into(),
        "新告警 KUMA-8".into(),
    ];
    b.notice_times = vec![3, 2, 1];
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
