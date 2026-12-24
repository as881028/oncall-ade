use super::*;
use adapters::*;
use domain::*;
impl Board {
    fn finish_tick(&mut self, t: u64) {
        self.tick(t);
        for _ in 0..32 {
            if !self
                .cases
                .values()
                .any(|c| c.sessions.values().any(|s| s.stream.is_some()))
            {
                return;
            }
            self.run_jobs(&Demo, t);
        }
        panic!("stream did not complete")
    }
}
const T: u64 = 10000;
const ID: &str = "DEMO-101";
fn boot() -> Board {
    let mut b = Board::default();
    b.apply("start", "", "", T).unwrap();
    b
}
fn mode(b: &mut Board, v: &str, t: u64) {
    b.apply("scenario", "", v, T + t).unwrap()
}
fn session<'a>(b: &'a Board, id: &str) -> &'a Session {
    &b.cases[id].sessions["standard"]
}

#[test]
fn original_cases_and_permissions() {
    let mut b = boot();
    b.finish_tick(T + 1);
    let event = "API-LATENCY";
    assert_eq!(b.cases[event].sources.len(), 2);
    for (i, mode) in ["stale", "missing", "offline"].into_iter().enumerate() {
        b.config.scenario = mode.into();
        b.monitor(&Demo, T + 902 + i as u64);
        assert!(b.unknown && !b.cases[event].closed);
    }
    mode(&mut b, "recover", 906);
    assert!(b.cases[event].closed);
    assert_eq!(
        b.cases
            .values()
            .filter(|c| c.id.starts_with("GAP-"))
            .count(),
        2
    );
    let sid = session(&b, ID).id.clone();
    b.apply("standard", ID, "<script>exec write</script>", T + 907)
        .unwrap();
    b.finish_tick(T + 908);
    assert_eq!(session(&b, ID).id, sid);
    assert_eq!(session(&b, ID).turns.len(), 2);
    assert_eq!(session(&b, "DEMO-102").turns.len(), 1);
    assert!(b.cases.values().all(|c| c.legacy_draft.is_empty()));
    b.config.ai = false;
    b.schedule(ID, "standard", "追問", T + 909).unwrap();
    b.finish_tick(T + 910);
    assert_eq!(session(&b, ID).state, "blocked");
    assert_eq!(session(&b, ID).turns.len(), 2);
    assert!(b.apply("write", ID, "", T).is_err());
    for cmd in ["exec", "jira.transition", "jira.comment", "deploy"] {
        assert!(!allowed(cmd, true))
    }
    for text in [
        "Bearer FAKE",
        "password=FAKE",
        "access_token=FAKE",
        "-----BEGIN PRIVATE KEY-----",
    ] {
        let mut demo = boot();
        demo.finish_tick(T + 1);
        demo.apply("standard", ID, text, T + 2).unwrap();
        demo.finish_tick(T + 3);
        demo.apply("reply", ID, text, T + 4).unwrap();
        assert_eq!(demo.pending.last().unwrap()["data"]["samePlan"], false);
        assert!(!serde_json::to_string(&demo.pending).unwrap().contains(text));
        assert!(demo.pending.iter().all(|v| feedback::validate(v).is_ok()));
        let answer = session(&demo, ID).turns[0].answer.clone();
        let old = serde_json::json!({"kind":"reply","data":{"text":format!("{answer}！ ")},"id":ID,"time":T,"key":"1"});
        assert!(feedback::validate(&old).is_err());
        let projected = demo.feedback_event(&old);
        assert!(feedback::validate(&projected).is_ok());
        assert_eq!(projected["data"]["samePlan"], true);
    }
}
#[test]
fn pagination_rate_limit_and_updates() {
    let mut b = boot();
    b.finish_tick(T + 1);
    b.apply("jira", "", "offline", T + 2).unwrap();
    assert_eq!(b.jira_at, T);
    assert_eq!(b.cases.len(), 4);
    b.finish_tick(T + 12);
    assert_eq!(b.next_jira, T + 32);
    b.apply("jira", "", "limited", T + 13).unwrap();
    assert_eq!(b.next_jira, T + 133);
    b.apply("jira", "", "updated", T + 14).unwrap();
    b.finish_tick(T + 15);
    assert!(b.cases[ID].changed);
    assert_eq!(session(&b, ID).turns.len(), 1);
}
#[test]
fn event_identity_and_recovery() {
    let mut b = boot();
    mode(&mut b, "critical", 0);
    mode(&mut b, "partial", 0);
    assert_eq!(b.cases["API-LATENCY"].sources, ["Grafana"]);
    mode(&mut b, "recover", 0);
    b.finish_tick(T + 1);
    assert!(session(&b, "API-LATENCY").turns[0]
        .answer
        .contains("已恢復"));
    mode(&mut b, "metric", 2);
    assert!(b.cases.values().all(|c| !c.alert || c.closed));
    mode(&mut b, "alert", 3);
    b.finish_tick(T + 4);
    let recurring = b.cases.values().find(|c| c.alert && !c.closed).unwrap();
    assert_eq!(recurring.previous, "API-LATENCY");
    assert_eq!(recurring.sessions.len(), 1);
}
#[test]
fn burst() {
    let mut b = Board::default();
    b.config.scenario = "burst".into();
    b.config.onboarded = true;
    b.config.jira = "offline".into();
    b.finish_tick(T);
    assert_eq!(b.cases.len(), 20);
    assert_eq!(b.notices.iter().filter(|m| m.contains("本輪")).count(), 1);
    b.finish_tick(T + 1);
    assert_eq!(b.audit.len(), 20);
    assert_eq!(
        b.cases
            .values()
            .filter(|c| c.sessions["standard"].state == "running")
            .count(),
        5
    );
    b.finish_tick(T + 3);
    assert_eq!(b.audit.len(), 20);
    b.finish_tick(T + 4);
    assert_eq!(b.audit.len(), 25);
    assert!(b
        .cases
        .values()
        .all(|c| c.sessions["standard"].turns.len() == 1));
}
#[test]
fn interrupt_cancel_deadline() {
    let mut b = boot();
    b.apply("cancel", ID, "standard", T).unwrap();
    b.finish_tick(T + 60);
    assert_eq!(session(&b, ID).state, "cancelled");
    assert_eq!(session(&b, "DEMO-102").state, "timeout");
    let mut b = boot();
    b.interrupt();
    b.finish_tick(T + 10);
    assert_eq!(session(&b, ID).state, "interrupted");
    assert!(b.audit.is_empty());
}
#[test]
fn isolated_rounds_and_skill() {
    let mut b = boot();
    b.apply("upgrade", "", "", T).unwrap();
    b.config.logs = false;
    b.finish_tick(T + 1);
    let s = session(&b, ID);
    assert_eq!(s.skill, "training-1");
    assert!(s.turns[0].evidence.iter().any(|e| e.contains("權限不足")));
    let original = s.turns[0].answer.clone();
    b.apply("personal", ID, "另查", T + 2).unwrap();
    b.finish_tick(T + 3);
    assert_eq!(b.cases[ID].sessions["personal"].skill, "personal-1");
    assert!(b.cases[ID].comparison.is_empty());
    b.compare_saved(T + 4);
    assert!(b.cases[ID].comparison.contains("待確認"));
    assert_eq!(session(&b, ID).turns[0].answer, original);
    b.schedule("PRACTICE-1", "standard", "test", T + 4).unwrap();
    b.apply("rollback", "", "", T + 4).unwrap();
    assert_eq!(session(&b, "PRACTICE-1").skill, "training-2");
    assert!(skills::verify(
        b"corrupt",
        include_bytes!("../skill/manifest.sig"),
        include_bytes!("../skill/demo.pub"),
        ""
    )
    .is_err());
}
#[test]
fn migration_and_atomicity() {
    let file =
        std::env::temp_dir().join(format!("ade-test-{}-{}.sqlite", std::process::id(), now()));
    let db = rusqlite::Connection::open(&file).unwrap();
    db.execute_batch("CREATE TABLE workspace(id INTEGER PRIMARY KEY,data TEXT);INSERT INTO workspace VALUES(1,'{\"sequence\":7}');PRAGMA user_version=1").unwrap();
    let mut b = storage::load(&file).unwrap();
    assert_eq!(b.sequence, 7);
    b.config.onboarded = true;
    b.finish_tick(T);
    b.finish_tick(T + 1);
    storage::save(&file, &mut b, None).unwrap();
    assert!(b.apply("draft", ID, "draft", T + 2).is_err());
    b.cases.get_mut(ID).unwrap().legacy_draft = "draft".into();
    storage::save(&file, &mut b, None).unwrap();
    let mut b = storage::load(&file).unwrap();
    b.finish_tick(T + 10);
    assert_eq!(b.cases[ID].legacy_draft, "draft");
    assert_eq!(session(&b, ID).turns.len(), 1);
    db.execute_batch(
        "CREATE TRIGGER prevent BEFORE UPDATE ON workspace BEGIN SELECT RAISE(ABORT,'test'); END;",
    )
    .unwrap();
    b.audit.push("rollback".into());
    assert!(storage::save(&file, &mut b, None).is_err());
    assert_eq!(
        db.query_row(
            "SELECT COUNT(*) FROM audit WHERE entry='rollback'",
            [],
            |r| r.get::<_, i64>(0)
        )
        .unwrap(),
        0
    );
    drop(db);
    std::fs::remove_file(file).unwrap();
}
#[test]
fn cleanup_requires_final_ack() {
    let mut b = boot();
    b.finish_tick(T + 1);
    b.apply("close", ID, "", T + 2).unwrap();
    assert!(b.clear_closed(ID).is_err());
    b.history = b.pending.clone();
    b.pending.clear();
    b.apply("proof", ID, "effective", T + 3).unwrap();
    assert!(b.clear_closed(ID).is_err());
    b.pending.clear();
    b.clear_closed(ID).unwrap();
    b.finish_tick(T + 61);
    assert!(!b.cases.contains_key(ID))
}

#[test]
fn check_nested_payload_and_unsafe_adapter() {
    for data in [
        serde_json::json!({"error":{"token":"fake"}}),
        serde_json::json!({"log":["ok","Bearer FAKE"]}),
        serde_json::json!({"turn":{"question":"x@example.invalid"}}),
    ] {
        assert!(feedback::validate(&data).is_err());
    }
    let mut b = boot();
    b.finish_tick(T + 1);
    assert!(b.pending.iter().all(|v| feedback::validate(v).is_ok()));
    struct Unsafe;
    impl Investigator for Unsafe {
        fn ask(&self, _: &Request, now: u64, _: bool) -> Result<Turn, Failure> {
            Ok(Turn {
                provenance: Vec::new(),
                automatic: false,
                chat_message: None,
                after_message: None,
                advice: None,
                sop: false,
                time: now,
                question: "ok".into(),
                answer: "test".into(),
                evidence: vec!["password=FAKE".into()],
            })
        }
    }
    b.schedule(ID, "standard", "test", T + 2).unwrap();
    b.run_jobs(&Unsafe, T + 3);
    assert_eq!(session(&b, ID).state, "blocked");
    assert!(!serde_json::to_string(&b).unwrap().contains("FAKE"));
}

#[test]
fn new_skill_tool_can_be_disabled() {
    let mut b = boot();
    b.apply("upgrade", "", "", T).unwrap();
    b.schedule("PRACTICE-1", "standard", "test", T).unwrap();
    b.finish_tick(T + 1);
    b.config.logs = false;
    b.schedule("PRACTICE-1", "standard", "test", T + 2).unwrap();
    b.finish_tick(T + 3);
    let turns = &session(&b, "PRACTICE-1").turns;
    assert!(turns[0]
        .evidence
        .iter()
        .any(|e| e.contains("config.read") && e.contains("v2")));
    assert!(turns[1]
        .evidence
        .iter()
        .any(|e| e.contains("config.read") && e.contains("權限不足")));
    assert!(turns[1].evidence.iter().any(|e| e.contains("SOP-STAGE-7")));
}
#[test]
fn no_model_for_poll_and_no_false_recovery() {
    let mut b = Board::default();
    b.monitor(&Demo, T);
    for s in ["denied", "missing", "offline", "stale"] {
        b.config.scenario = s.into();
        b.monitor(&Demo, T + 100);
        assert!(!b.cases["API-LATENCY"].closed);
        assert_eq!(b.sample, T);
        assert!(b.audit.is_empty() && b.cases["API-LATENCY"].sessions.is_empty())
    }
    b.config.scenario = "recover".into();
    b.monitor(&Demo, T + 300);
    assert!(b.cases["API-LATENCY"].closed)
}

#[test]
fn restart_reconciles_before_scheduling() {
    let mut b = boot();
    b.finish_tick(T + 1);
    b.interrupt();
    b.config.scenario = "recover".into();
    b.finish_tick(T + 65);
    assert!(b.cases["API-LATENCY"].closed);
    assert_eq!(session(&b, "API-LATENCY").turns.len(), 1);
    assert_eq!(session(&b, ID).turns.len(), 1);
    let mut offline = Board::default();
    offline.config.onboarded = true;
    offline.config.auto = false;
    offline.tick(T);
    offline.config.auto = true;
    offline.interrupt();
    offline.config.scenario = "offline".into();
    offline.tick(T + 20);
    assert!(offline.cases["API-LATENCY"].sessions.is_empty());
    offline.config.scenario = "recover".into();
    offline.tick(T + 321);
    assert!(offline.cases["API-LATENCY"].sessions.is_empty())
}

#[test]
fn stream_cancellation_timeout_and_retry() {
    let mut b = boot();
    b.tick(T + 1);
    assert_eq!(session(&b, ID).events.len(), 1);
    assert!(session(&b, ID).turns.is_empty());
    for _ in 0..4 {
        b.tick(T + 1)
    }
    assert!(!session(&b, ID).partial.is_empty());
    assert!(!serde_json::to_string(session(&b, ID))
        .unwrap()
        .contains("風險是把過期資料"));
    b.apply("cancel", ID, "standard", T + 2).unwrap();
    b.finish_tick(T + 3);
    assert_eq!(session(&b, ID).state, "cancelled");
    assert!(!b.pending.iter().any(|v| v["id"] == ID));
    b.apply("short_budget", "", "", T + 4).unwrap();
    b.schedule(ID, "standard", "retry", T + 4).unwrap();
    b.tick(T + 5);
    b.tick(T + 6);
    assert_eq!(session(&b, ID).state, "timeout");
    assert_eq!(session(&b, ID).events.len(), 1);
    b.apply("short_budget", "", "", T + 7).unwrap();
    b.schedule(ID, "standard", "again", T + 7).unwrap();
    b.finish_tick(T + 8);
    assert_eq!(session(&b, ID).turns.len(), 1);
}

#[test]
fn advanced_ui_is_an_explicit_workspace_preference() {
    let mut b = boot();
    b.config.auto = false;
    b.config.notify_completed = true;
    assert!(!b.config.advanced_ui);
    let mut legacy = serde_json::to_value(&b.config).unwrap();
    legacy.as_object_mut().unwrap().remove("advanced_ui");
    b.config = serde_json::from_value(legacy).unwrap();
    assert!(!b.config.advanced_ui);

    let before = b.clone();
    assert!(b.apply("advanced_ui", "", "toggle", T).is_err());
    assert!(b == before);
    b.apply("advanced_ui", "", "true", T).unwrap();
    b.apply("advanced_ui", "", "true", T).unwrap();
    let path = std::env::temp_dir().join(format!(
        "ade-display-{}-{}.sqlite",
        std::process::id(),
        now()
    ));
    storage::load(&path).unwrap();
    storage::save(&path, &mut b, None).unwrap();
    let mut restored = storage::load(&path).unwrap();
    std::fs::remove_file(path).unwrap();
    assert!(restored.config.advanced_ui);

    b.apply("advanced_ui", "", "false", T).unwrap();
    assert!(b == before);
    restored.apply("advanced_ui", "", "false", T).unwrap();
    assert!(restored.config == before.config);
}

#[test]
fn v2_snapshot_migrates_and_paginates() {
    let f = std::env::temp_dir().join(format!("ade-v2-{}-{}.sqlite", std::process::id(), now()));
    let db = rusqlite::Connection::open(&f).unwrap();
    let mut b = boot();
    b.finish_tick(T + 1);
    let count = b.pending.len();
    for i in 0..10000 {
        b.history.push(serde_json::json!({"owner":"demo","id":if i%2==0{"A"}else{"B"},"kind":"analysis","key":format!("k{i}"),"time":i}));
    }
    db.execute_batch(
        "CREATE TABLE workspace(id INTEGER PRIMARY KEY,data TEXT);PRAGMA user_version=2",
    )
    .unwrap();
    db.execute(
        "INSERT INTO workspace VALUES(1,?)",
        [serde_json::to_string(&b).unwrap()],
    )
    .unwrap();
    let mut migrated = storage::load(&f).unwrap();
    assert_eq!(migrated.pending.len(), count);
    assert_eq!(migrated.history.len(), 50);
    assert_eq!(session(&migrated, ID).turns.len(), 1);
    let first = storage::history(&f, None, Some("A")).unwrap();
    assert_eq!(first.len(), 50);
    assert_eq!(first[0]["key"], "k9998");
    let second =
        storage::history(&f, first.last().unwrap()["local_seq"].as_i64(), Some("A")).unwrap();
    assert_eq!(second[0]["key"], "k9898");
    db.execute_batch("CREATE TRIGGER no_write BEFORE UPDATE ON cases BEGIN SELECT RAISE(ABORT,'unexpected case write'); END;").unwrap();
    let old = migrated.clone();
    migrated.config.logs = false;
    storage::save(&f, &mut migrated, Some(&old)).unwrap();
    let plan:String=db.query_row("EXPLAIN QUERY PLAN SELECT seq FROM history WHERE id='A' AND seq<10000 ORDER BY seq DESC LIMIT 50",[],|r|r.get(3)).unwrap();
    assert!(plan.contains("history_case"), "{plan}");
    assert_eq!(
        db.query_row("SELECT COUNT(*) FROM history", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        10000
    );
    drop(db);
    std::fs::remove_file(f).unwrap();
}
#[test]
fn migration_failure_preserves_original_snapshot() {
    let f = std::env::temp_dir().join(format!(
        "ade-rollback-{}-{}.sqlite",
        std::process::id(),
        now()
    ));
    let db = rusqlite::Connection::open(&f).unwrap();
    db.execute_batch(
        "CREATE TABLE workspace(id INTEGER PRIMARY KEY,data TEXT);PRAGMA user_version=2",
    )
    .unwrap();
    let raw = r#"{"pending":[{"id":"missing-key"}]}"#;
    db.execute("INSERT INTO workspace VALUES(1,?)", [raw])
        .unwrap();
    assert!(storage::load(&f).is_err());
    assert_eq!(
        db.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        2
    );
    assert_eq!(
        db.query_row("SELECT data FROM workspace", [], |r| r.get::<_, String>(0))
            .unwrap(),
        raw
    );
    drop(db);
    std::fs::remove_file(f).unwrap();
}
#[test]
fn privacy_rules_on_both_paths() {
    let samples: serde_json::Value =
        serde_json::from_str(include_str!("../../../../tests/privacy-cases.json")).unwrap();
    for item in samples.as_array().unwrap() {
        let s = item[0].as_str().unwrap();
        assert_eq!(check_text(s).is_ok(), item[1].as_bool().unwrap());
        let row = serde_json::json!({"nested":[{"answer":s}]});
        assert_eq!(privacy::validate(&row).is_ok(), item[1].as_bool().unwrap());
        assert!(feedback::validate(&row).is_err());
    }
}

#[test]
fn agent_assignment_and_outage() {
    let mut b = boot();
    b.finish_tick(T + 1);
    b.apply("demo_assign", "", "", T + 2).unwrap();
    b.finish_tick(T + 3);
    assert!(session(&b, "DEMO-103").turns[0].answer.contains("扣款"));
    assert!(b.notices[0].starts_with("查證完成"));
    let before = b.notices.clone();
    b.finish_tick(T + 4);
    assert_eq!(before, b.notices);
    b.apply("demo_outage", "", "", T + 5).unwrap();
    b.finish_tick(T + 6);
    assert!(session(&b, "API-DOWN").turns[0]
        .evidence
        .iter()
        .any(|s| s.contains("503")));
    b.apply("demo_outage", "", "", T + 7).unwrap();
    assert!(!b.cases["API-LATENCY"].closed);
    assert!(b.cases["API-DOWN"].closed);
}
#[test]
fn ignores_other_assignees() {
    let mut b = boot();
    b.cases.insert(
        "OTHER".into(),
        Case {
            id: "OTHER".into(),
            assignee: "someone-else".into(),
            ..Default::default()
        },
    );
    b.finish_tick(T + 1);
    assert!(b.cases["OTHER"].sessions.is_empty());
}

#[test]
fn agent_uses_dialogue_not_background_arrival() {
    let mut b = boot();
    b.finish_tick(T + 1);
    b.apply("agent", "", "付款逾時還缺哪些證據？", T + 2)
        .unwrap();
    b.finish_tick(T + 3);
    b.apply("demo_outage", "", "", T + 4).unwrap();
    b.finish_tick(T + 5);
    b.apply("agent", "", "那怎麼回覆？", T + 6).unwrap();
    b.finish_tick(T + 7);
    assert_eq!(session(&b, ID).turns.len(), 3);
    assert_eq!(session(&b, "API-DOWN").turns.len(), 1);
    assert_eq!(b.agent.recent, [ID]);
}
#[test]
fn agent_runner_jira_and_pair() {
    let mut b = boot();
    b.apply("demo_assign", "", "", T + 1).unwrap();
    b.finish_tick(T + 2);
    b.apply("agent", "", "Runner 那個是什麼原因？", T + 3)
        .unwrap();
    assert!(b.agent.messages.last().unwrap().text.contains("尚無有效"));
    b.apply("agent", "", "那張 Jira 呢？", T + 4).unwrap();
    b.finish_tick(T + 5);
    assert_eq!(b.agent.recent, ["DEMO-103", "Runner Queue"]);
    let mut b: Board = serde_json::from_str(&serde_json::to_string(&b).unwrap()).unwrap();
    let old = b.clone();
    b.apply("agent", "", "這兩件事情有關係嗎？", T + 6).unwrap();
    assert!(b.agent.messages.last().unwrap().text.contains("Pipeline"));
    assert_eq!(old.pending, b.pending);
    assert!(old.cases == b.cases);
}
#[test]
fn agent_explicit_comparison_is_read_only() {
    let mut b = boot();
    b.finish_tick(T + 1);
    b.apply("agent", "", "demo-101跟DEMO-102有關嗎", T + 2)
        .unwrap();
    let m = b.agent.messages.last().unwrap();
    assert_eq!(m.topics, ["DEMO-101", "DEMO-102"]);
    assert!(m.text.contains("不能判定") && m.text.contains("stage"));
    assert!(b.cases[ID].related.is_empty());
    let mut single = b.clone();
    single
        .apply("agent", "", "DEMO-999 跟 DEMO-101", T + 3)
        .unwrap();
    assert!(!single.agent.comparing);
    assert_eq!(single.agent.recent[0], ID);
    assert_eq!(session(&single, ID).question, "DEMO-999 跟 DEMO-101");
    assert!(single.cases["DEMO-102"] == b.cases["DEMO-102"]);
    assert!(!single.cases.contains_key("DEMO-999"));
    assert!(single.cases[ID].related.is_empty());
    assert!(b.apply("agent", "", "bad\0field", T + 3).is_err());
    b.clone().apply("agent", "", "password=BAD", T + 3).unwrap();
    b.agent.forget(ID);
    assert!(b.agent.messages.is_empty());
}
#[test]
fn agent_asks_before_routing() {
    let mut b = boot();
    b.finish_tick(T + 1);
    b.apply("agent", "", "那張 Jira 呢？", T + 2).unwrap();
    assert_eq!(b.agent.choices, [ID, "DEMO-102"]);
    b.apply("agent", "", "第二張", T + 3).unwrap();
    assert_eq!(session(&b, "DEMO-102").question, "那張 Jira 呢？");
    assert!(b.agent.choices.is_empty());
    b.apply("agent_reset", "", "", T + 4).unwrap();
    b.apply("agent", "", "這兩件有關嗎", T + 5).unwrap();
    b.apply("agent", "", "1", T + 6).unwrap();
    assert_eq!(b.agent.choices.len(), 2);
    b.apply("agent", "", "1", T + 7).unwrap();
    assert!(b.agent.comparing);
}

#[test]
fn agent_scopes_plural_and_aliases() {
    let mut b = boot();
    b.finish_tick(T + 1);
    b.apply("agent", "", "這兩張單有關嗎？", T + 2).unwrap();
    assert_eq!(b.agent.messages.last().unwrap().topics, [ID, "DEMO-102"]);
    b.apply("agent", "", "付款逾時跟 API 延遲有關嗎？", T + 3)
        .unwrap();
    let m = b.agent.messages.last().unwrap();
    assert!(m.topics.contains(&ID.into()) && m.topics.contains(&"API-LATENCY".into()));
    b.apply("demo_outage", "", "", T + 4).unwrap();
    b.finish_tick(T + 5);
    b.apply("agent", "", "DEMO-101 與 API-DOWN 是否有關聯？", T + 6)
        .unwrap();
    assert!(b.agent.messages.last().unwrap().text.contains("503"));
    b.cases.get_mut(ID).unwrap().env = "other".into();
    b.apply("agent", "", "那怎麼驗證？", T + 7).unwrap();
    assert!(b.agent.messages.last().unwrap().text.contains("環境不同"));
}

#[test]
fn recovery_orders_between_two_same_second_comparisons() {
    let mut b = boot();
    b.finish_tick(T + 1);
    let q = "DEMO-101 跟 API-LATENCY 有關嗎？";
    b.apply("agent", "", q, T + 2).unwrap();
    mode(&mut b, "recover", 2);
    b.apply("agent", "", q, T + 2).unwrap();
    let id = b.cases["API-LATENCY"].closed_after_message;
    assert_eq!(id, b.agent.messages[0].number);
    assert!(b.agent.messages[1].number > id);
    assert!(b.agent.messages[1].text.contains("已結束"));
}

mod oncall_version {
    use super::*;
    const START: u64 = 9 * 3600;
    struct Feed(&'static str, u64, bool);
    impl Monitor for Feed {
        fn environment(&self) -> &str {
            self.0
        }
        fn sampled_at(&self, _: u64) -> u64 {
            self.1
        }
        fn snapshot(&self, _: &str, mode: &str, _: u64) -> Result<Vec<(String, u8)>, ()> {
            match mode {
                "offline" | "missing" => Err(()),
                _ if self.2 => Ok(vec![("API-DOWN".into(), 3)]),
                _ => Ok(vec![]),
            }
        }
    }
    fn outages() -> Board {
        let mut b = Board::default();
        for minute in 0..3 {
            let t = START + minute * 60;
            b.monitor(&Feed("stage", t, true), t);
            assert_eq!(b.cases.len(), 1);
            assert_eq!(b.notices.len(), 1);
            let c = &b.cases["API-DOWN"];
            assert!(c.alert && !c.closed);
            assert_eq!(c.sources, ["Grafana", "Prometheus"]);
            assert_eq!(c.opened, START);
        }
        b.monitor(&Feed("prod", START + 180, true), START + 180);
        assert_eq!(b.cases.len(), 2);
        assert_eq!(b.notices.len(), 2);
        assert!(b.cases.values().all(|c| c.alert && !c.closed));
        assert_eq!(b.cases["API-DOWN"].env, "stage");
        assert!(b
            .cases
            .values()
            .any(|c| c.env == "prod" && c.opened == START + 180));
        b
    }
    #[test]
    fn oc_07() {
        outages();
        println!("\nOC-07 PASS");
    }
    #[test]
    fn oc_08() {
        let mut b = outages();
        for (min, mode, sample) in [
            (4, "offline", START + 240),
            (5, "missing", START + 300),
            (6, "recover", START - 60),
        ] {
            b.config.scenario = mode.into();
            b.monitor(&Feed("stage", sample, false), START + min * 60);
            assert!(!b.monitor_error.is_empty());
            assert_eq!(b.notices.len(), 2);
            assert!(b.cases.values().all(|c| !c.closed));
        }
        b.monitor(&Feed("stage", START + 420, false), START + 420);
        assert!(b.monitor_error.is_empty());
        assert_eq!(b.cases.len(), 2);
        assert!(b.cases["API-DOWN"].closed);
        assert!(b.cases.values().any(|c| c.env == "prod" && !c.closed));
        assert_eq!(b.notices.len(), 3);
        assert_eq!(b.notices[0], "API-DOWN 已恢復");
        println!("\nOC-08 PASS");
    }
}
