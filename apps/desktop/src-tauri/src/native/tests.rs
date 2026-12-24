use super::*;
use crate::storage;

fn board() -> Board {
    let mut b = Board::default();
    b.model.enabled = true;
    b.config.onboarded = true;
    for id in ["OPS-401", "OPS-402", "OPS-403"] {
        b.cases.insert(
            id.into(),
            Case {
                id: id.into(),
                title: format!("{id} 服務變慢"),
                assignee: "demo".into(),
                updated: now(),
                opened: now() - 10,
                ..Default::default()
            },
        );
    }
    b
}
fn environment() -> Environment {
    Environment {
        model: "fixture/analyst".into(),
        agent: "watcher".into(),
        connected: true,
        ..Default::default()
    }
}

#[test]
fn chat_and_opencode_cannot_both_dispatch_the_same_ticket() {
    let mut b = board();
    b.model.cloud_chat = true;
    let env = environment();
    let t = now();
    let id = "OPS-401";
    let mut other = b.clone();
    model::ticket::investigate(&mut b, id, "", t).unwrap();
    assert!(reserve(&mut b, "start", id, "查案", 0, &env, t).is_err());
    assert!(reserve(&mut b, "start", "OPS-402", "查案", 0, &env, t).is_ok());
    reserve(&mut other, "start", id, "查案", 0, &env, t).unwrap();
    assert!(model::ticket::investigate(&mut other, id, "", t).is_err());
    assert!(model::dispatch::submit(&mut other, "請調查 OPS-401 這次問題", t).is_err());
    assert!(other.model.question.is_empty());
}

#[test]
fn source_binding_keeps_the_persisted_fingerprint_across_upgrades() {
    let mut b = board();
    let id = "OPS-401";
    let c = b.cases.get_mut(id).unwrap();
    c.description = "部署\n通知：\"值班人員\"".repeat(200);
    let prior = json!([
        b.model.company,
        id,
        c.assignee,
        c.opened,
        c.updated,
        c.source_version,
        c.title,
        c.description,
        c.service,
        c.env,
        c.severity
    ]);
    assert_eq!(
        source(&b, id, now()).unwrap(),
        format!("{:x}", Sha256::digest(prior.to_string()))
    );
}

#[test]
fn reservation_is_scoped_and_source_changes_revoke_outstanding_work() {
    let mut b = board();
    let env = environment();
    let t = now();
    let id = "OPS-401";
    for bad in ["", "也查 OPS-402", "token=secret\u{0001}"] {
        assert!(reserve(&mut b, "start", id, bad, 0, &env, t).is_err());
    }
    let mut scoped = b.clone();
    let question = "OPS-490";
    let job = reserve(&mut scoped, "start", id, question, 0, &env, t).unwrap();
    assert_eq!(job.id, id);
    assert!(job.owns(&scoped));
    assert_eq!(scoped.investigations.records.len(), 1);
    assert!(job.prompt.as_ref().unwrap().contains(question));
    let job = reserve(&mut b, "start", id, "token=secret", 0, &env, t).unwrap();
    assert!(job.prompt.as_ref().unwrap().contains("token=secret"));
    assert!(!job.prompt.as_ref().unwrap().contains("OPS-402"));
    assert!(job.owns(&b));
    assert!(busy(&b));
    for rev in [0, job.revision] {
        assert!(reserve(&mut b, "start", id, "問題", rev, &env, t).is_err());
    }
    assert!(!serde_json::to_string(&b).unwrap().contains("test-only"));
    b.cases.get_mut(id).unwrap().source_version = "v2".into();
    reconcile(&mut b, t, false);
    assert!(!job.owns(&b));
    assert_eq!(b.investigations.records[id].record.state, "stale");
    assert!(!busy(&b));
    b.cases.remove(id);
    reconcile(&mut b, t, false);
    assert!(!b.investigations.records.contains_key(id));
}
#[test]
fn connected_opencode_is_ready_but_disconnected_provider_has_no_fallback() {
    let mut b = board();
    let mut env = environment();
    assert!(env.ready().is_ok());
    env.connected = false;
    assert!(reserve(&mut b, "start", "OPS-401", "查證", 0, &env, now()).is_err());
    assert!(b.investigations.records.is_empty() && b.model.question.is_empty());
    b.model.company = true;
    assert!(source(&b, "OPS-401", now()).is_none());
}

fn wait_for(hub: &Hub, app: &App, id: &str, state: &str) -> Record {
    let start = std::time::Instant::now();
    loop {
        let r = hub.status(app).unwrap().records[id].clone();
        if r.state == state {
            return r;
        }
        assert!(
            r.state == "running" && start.elapsed() < Duration::from_secs(30),
            "{id} expected {state}, got {} {}",
            r.state,
            r.note
        );
        std::thread::sleep(Duration::from_millis(100));
    }
}

// Invoked only by scripts/test-native-opencode.sh, with a fresh HOME, provider,
// credentials, MCP and evidence captured through the installed CLI.
#[test]
#[ignore = "requires an isolated OpenCode fixture"]
fn native_opencode_e2e() {
    assert_eq!(std::env::var("ADE_NATIVE_E2E").as_deref(), Ok("1"));
    let path = std::path::PathBuf::from(std::env::var_os("ADE_TEST_HOME").unwrap())
        .join("native-e2e.sqlite");
    storage::load(&path).unwrap();
    let app = Arc::new(App {
        board: Mutex::new(board()),
        path: path.clone(),
    });
    let hub = Hub::default();
    let checked = hub.check(&app, None).unwrap();
    let env = checked.environment.expect(&checked.error);
    assert!(env.connected, "{:?}", env.warnings);
    assert_eq!(env.agent, "watcher");
    assert_eq!(env.model, "fixture/analyst");
    assert!(env.skills.iter().any(|s| s == "review-evidence"));
    assert!(env
        .mcp
        .iter()
        .any(|s| s.contains("desk") && s.contains("connected")));
    // Use a synthetic, current Jira inventory in the company workspace.
    // This integration test is the only test selected in its isolated process.
    use crate::model::company::assigned;
    let issued = now() - 10;
    let poll = |board: &mut Board, ids: &[&str]| {
        let issues = ids
            .iter()
            .map(|id| {
                json!({"id":id,"title":"服務變慢","service":"payments","severity":3,
            "opened":issued,"updated":issued,"assigned_to_me":true,"open":true})
            })
            .collect::<Vec<_>>();
        let payload = json!({"structuredContent":{"workspace":"test","complete":true,"total":issues.len(),"issues":issues}});
        assigned::fixture_poll(board, payload, "test", now());
        Ok(())
    };
    app.change(|board| {
        board.model.company = true;
        board.cases.clear();
        assigned::prepare(board);
        poll(board, &["OPS-401", "OPS-402", "OPS-403"])
    })
    .unwrap();
    assert!(hub.status(&app).unwrap().environment.unwrap().connected);
    assert!(hub.act(app.clone(), "start", "OPS-401", "查證", 0).is_err());
    // Recreate V2.81's already-started company requests below the removed
    // manual UI command to exercise cancellation and recovery of old jobs.
    let legacy = |op: &str, id: &str, question: &str, revision| -> Result<Status, String> {
        let (rt, env) = hub.link.lock().unwrap().current.clone().unwrap();
        let mut job = None;
        app.change(|b| {
            job = Some(reserve(b, op, id, question, revision, &env, now())?);
            Ok(())
        })?;
        let worker = app.clone();
        std::thread::spawn(move || job.unwrap().run(&worker, &rt));
        hub.status(&app)
    };
    assert!(hub.status(&app).unwrap().records.is_empty());
    let a = "OPS-401";
    let b = "OPS-402";
    let c = "OPS-403";
    for id in [a, b] {
        let ask = format!("請用工單與監控工具核對 {id} 的現況和處理建議。");
        assert!(hub.act(app.clone(), "start", id, &ask, 0).is_err());
        legacy("start", id, &ask, 0).unwrap();
        assert!(legacy("start", id, &ask, 0).is_err());
    }
    assert!(hub.check(&app, None).is_err());
    let r = wait_for(&hub, &app, a, "done");
    let other = wait_for(&hub, &app, b, "done");
    assert_eq!(
        r.turns[0].evidence,
        serde_json::from_str::<Vec<String>>(&std::env::var("ADE_CLI_EVIDENCE").unwrap()).unwrap()
    );
    assert_eq!(
        other.turns[0].evidence,
        ["OPS-402 工單延遲", "OPS-402 監控 608ms"]
    );
    assert_eq!(r.turns[0].tools, ["skill", "desk_ticket", "desk_monitor"]);
    let original = app.board.lock().unwrap().investigations.clone();
    assert_ne!(
        original.records[a].binding.session,
        original.records[b].binding.session
    );
    assert!(hub
        .act(app.clone(), "follow", a, "追問目前缺口", r.revision)
        .is_err());
    legacy("follow", a, "追問目前缺口", r.revision).unwrap();
    let follow = wait_for(&hub, &app, a, "done");
    assert_eq!(follow.turns.len(), 2);
    assert_eq!(follow.turns[1].evidence, r.turns[0].evidence);
    assert_eq!(
        app.board.lock().unwrap().investigations.records[a]
            .binding
            .session,
        original.records[a].binding.session
    );
    let cancel = legacy("start", c, "查詢目前狀況", 0).unwrap();
    let start = std::time::Instant::now();
    let binding = loop {
        let binding = app.board.lock().unwrap().investigations.records[c]
            .binding
            .clone();
        if !binding.session.is_empty() {
            let rt = hub.link.lock().unwrap().current.as_ref().unwrap().0.clone();
            if binding.busy(&rt).unwrap_or(false)
                && app.path.parent().unwrap().join("ops403-pending").exists()
            {
                break binding;
            }
        }
        assert!(
            start.elapsed() < Duration::from_secs(8),
            "cancel case did not start"
        );
        std::thread::sleep(Duration::from_millis(100));
    };
    hub.act(app.clone(), "cancel", c, "", cancel.records[c].revision)
        .unwrap();
    wait_for(&hub, &app, c, "cancelled");
    let rt = hub.link.lock().unwrap().current.as_ref().unwrap().0.clone();
    for _ in 0..35 {
        std::thread::sleep(Duration::from_millis(100));
        if !binding.busy(&rt).unwrap_or(true) {
            break;
        }
    }
    assert!(matches!(binding.busy(&rt), Ok(false)));
    assert_eq!(hub.status(&app).unwrap().records[b].turns.len(), 1);
    // Crash boundary: OpenCode has completed, but SQLite has only the last
    // dispatch receipt. Reopen a new server and recover without another prompt.
    app.change(|b| {
        let r = &mut b.investigations.records.get_mut(a).unwrap().record;
        r.state = "running".into();
        r.turns.pop();
        Ok(())
    })
    .unwrap();
    hub.shutdown();
    assert!(hub.check(&app, None).is_err());
    drop(app);
    let hub = Hub::default();
    let mut loaded = storage::load(&path).unwrap();
    // Company identity is deliberately not deserialized. Startup must
    // establish the principal again and wait for a fresh assignment list.
    assert!(!loaded.model.company);
    loaded.model.company = true;
    assigned::prepare(&mut loaded);
    reconcile(&mut loaded, now(), true);
    let app = Arc::new(App {
        board: Mutex::new(loaded),
        path,
    });
    assert!(hub.status(&app).unwrap().records.is_empty());
    app.change(|board| poll(board, &[a, b, c])).unwrap();
    let check = hub.check(&app, None).unwrap();
    assert_eq!(check.records[a].state, "interrupted");
    assert!(check.environment.expect(&check.error).connected);
    let job = hub
        .act(app.clone(), "recover", a, "", follow.revision)
        .unwrap();
    let recovered = wait_for(&hub, &app, a, "done");
    assert_eq!(recovered.turns.len(), 2);
    assert_eq!(job.records[a].revision, recovered.revision);
    assert_eq!(recovered.turns[1].evidence, follow.turns[1].evidence);
    let review = hub
        .act(app.clone(), "review", a, "", recovered.revision)
        .unwrap();
    assert!(review.records[a].reviewed);
    assert!(!review.records[b].reviewed);
    // A reassigned ticket is removed from the in-memory and SQLite receipts.
    app.change(|board| poll(board, &[b, c])).unwrap();
    assert!(!hub.status(&app).unwrap().records.contains_key(a));
    assert!(!storage::load(&app.path)
        .unwrap()
        .investigations
        .records
        .contains_key(a));
    let invalid = hub.check(&app, Some("/bad-path/opencode")).unwrap();
    assert!(invalid.environment.is_none() && !invalid.error.is_empty());
    assert!(hub
        .act(app.clone(), "start", b, "不應送出", other.revision)
        .is_err());
    hub.shutdown();
}

#[test]
fn chat_routes_explicit_ticket_and_numbered_page_without_sending_a_question() {
    let mut b = board();
    let t = now();
    model::follow::daily(&mut b, t - 600, t).unwrap();
    let page = b.agent.messages.last().unwrap();
    let number = page.number;
    let id = &page.topics[0];
    use model::dispatch::native_target;
    let routed = native_target(&b, "", "請查第一張", Some(number), t).unwrap();
    assert_eq!(routed.0, *id);
    assert!(routed.1.contains(id));
    assert!(native_target(&b, "", "請查第一張", Some(number + 1), t).is_err());
    assert!(native_target(&b, "", "請查第一張", None, t).is_err());
    assert!(native_target(&b, "", "幫我查一下", None, t).is_err());
    assert!(native_target(&b, "OPS-401", "OPS-402", None, t).is_err());
    assert_eq!(
        native_target(&b, "", "查證 OPS-402", None, t).unwrap().0,
        "OPS-402"
    );
    assert!(
        b.investigations.records.is_empty()
            && b.model.question.is_empty()
            && b.model.queued.is_empty()
    );
}

#[test]
fn upgrading_legacy_records_keeps_session_ownership_and_discards_old_environment() {
    let mut b = board();
    let id = "OPS-401";
    let env = environment();
    let job = reserve(&mut b, "start", id, "查證", 0, &env, now()).unwrap();
    let entry = b.investigations.records.get_mut(id).unwrap();
    entry.binding.session = "ses_existing".into();
    entry.binding.message = "msg_existing".into();
    entry.record.state = "done".into();
    let mut saved = serde_json::to_value(&b.investigations).unwrap();
    saved["records"][id]["environment"] = json!("old-value");
    b.investigations = serde_json::from_value(saved).unwrap();
    let updated = serde_json::to_value(&b.investigations).unwrap();
    assert!(updated["records"][id].get("environment").is_none());
    let follow = reserve(&mut b, "follow", id, "進度", job.revision, &env, now()).unwrap();
    assert_eq!(follow.binding.session, "ses_existing");
    assert_eq!(follow.binding.message, "msg_existing");
}

#[test]
fn follow_up_preserves_ticket_binding_after_model_change_and_never_reuses_a_previous_answer() {
    let mut b = board();
    let env = environment();
    let id = "OPS-401";
    let job = reserve(&mut b, "start", id, "初查", 0, &env, now()).unwrap();
    let e = b.investigations.records.get_mut(id).unwrap();
    e.record.state = "done".into();
    e.binding.session = "ses_synthetic".into();
    e.binding.message = "msg_previous".into();
    let updated = Environment {
        model: "fixture/new-model".into(),
        ..env.clone()
    };
    let follow = reserve(&mut b, "follow", id, "延續", job.revision, &updated, now()).unwrap();
    assert_eq!(follow.binding.session, "ses_synthetic");
    reconcile(&mut b, now(), true);
    assert_eq!(b.investigations.records[id].record.state, "failed");
    assert!(reserve(&mut b, "recover", id, "", follow.revision, &env, now()).is_err());
    let next = reserve(&mut b, "start", id, "新一輪", follow.revision, &env, now()).unwrap();
    assert_eq!(next.round, 2);
    assert!(next.binding.session.is_empty());
    assert!(next.binding.message.is_empty());
    assert!(!job.owns(&b));
}

#[test]
fn short_quote_cannot_hide_another_ticket_in_the_mcp_request_or_response() {
    let b = board();
    let env = environment();
    let mut binding = protocol::Binding::new().unwrap();
    binding.session = "ses_synthetic".into();
    binding.message = "msg_1".into();
    let mut rows = json!([{"info":{"id":"msg_1","sessionID":"ses_synthetic","role":"user"}},
        {"info":{"id":"msg_2","role":"assistant","parentID":"msg_1","sessionID":"ses_synthetic",
            "providerID":"fixture","modelID":"analyst","agent":"watcher","finish":"stop","time":{"completed":1}},
         "parts":[{"type":"tool","sessionID":"ses_synthetic","messageID":"msg_2","tool":"monitor",
             "state":{"status":"completed","output":"OPS-402 監控 608ms","input":{"id":"OPS-401"}}},
             {"type":"text","sessionID":"ses_synthetic","messageID":"msg_2","text":"608ms"}]}]);
    let ok = |messages: &Value| {
        protocol::inspect(messages, &binding, &env)
            .unwrap()
            .0
            .unwrap()
            .constrain(
                &|text| model::dispatch::within_ticket(&b, "OPS-401", text, now()),
                Some("OPS-401"),
            )
            .is_ok()
    };
    assert!(!ok(&rows));
    rows[1]["parts"][0]["state"]["output"] = json!("608ms");
    assert!(ok(&rows));
    rows[1]["parts"][0]["state"]["input"]["id"] = json!("OPS-402");
    assert!(!ok(&rows));
}

#[test]
fn case_distinct_ids_and_context_limits_are_enforced_by_the_host() {
    let mut b = board();
    let env = environment();
    let mut other = b.cases["OPS-401"].clone();
    other.id = "Ops-401".into();
    b.cases.insert(other.id.clone(), other);
    let t = now();
    assert!(!model::dispatch::within_ticket(&b, "OPS-401", "Ops-401", t));
    assert!(!model::dispatch::within_ticket(&b, "OPS-401", "ops-401", t));
    let job = reserve(&mut b, "start", "OPS-401", "查證", 0, &env, t).unwrap();
    let e = b.investigations.records.get_mut("OPS-401").unwrap();
    e.record.state = "done".into();
    e.binding.session = "ses_synthetic".into();
    e.binding.message = "msg_1".into();
    e.record.turns = vec![
        Turn {
            evidence_only: false,
            proofs: Vec::new(),
            question: "查證".into(),
            conclusion: "結果".into(),
            evidence: vec![],
            gaps: vec![],
            next: "查看".into(),
            tools: vec![],
            at: t,
            round: 1,
            model: env.model.clone(),
            agent: env.agent.clone()
        };
        6
    ];
    assert!(reserve(&mut b, "follow", "OPS-401", "另問", job.revision, &env, t).is_err());
    assert_eq!(
        reserve(&mut b, "start", "OPS-401", "新案", job.revision, &env, t)
            .unwrap()
            .round,
        2
    );
}

#[test]
fn operational_acceptance_dispatch_entries() {
    let mut failures = Vec::new();
    for entry in [
        "manual-ticket",
        "case-followup",
        "general-chat",
        "sop-question",
        "comparison",
    ] {
        for term in [
            "Azure token 更新失敗",
            "API key 輪替",
            "authorization 設定錯誤",
            "Kubernetes Secret 已過期",
        ] {
            let mut b = board();
            b.model.cloud_chat = true;
            b.model.analysis_engine = "opencode".into();
            let question = match entry {
                "comparison" => format!("比較 OPS-401 和 OPS-402：{term}"),
                "sop-question" => format!("查 SOP：{term}"),
                _ => format!("請分析 {term}"),
            };
            let result = match entry {
                "manual-ticket" => reserve(
                    &mut b,
                    "start",
                    "OPS-401",
                    &question,
                    0,
                    &environment(),
                    now(),
                )
                .map(|_| ()),
                "case-followup" => {
                    model::dispatch::submit_case(&mut b, "OPS-401", &question, now())
                }
                _ => model::dispatch::submit(&mut b, &question, now()),
            };
            // Admission alone is never a full-analysis PASS.
            if result.is_err() {
                println!("FAIL dispatcher/{entry} [{term}] before model dispatch");
                failures.push(format!("{entry}/{term}"));
            } else {
                println!("UNVERIFIED dispatcher/{entry} [{term}] admitted; live answer not exercised by this unit");
            }
        }
    }
    assert!(
        failures.is_empty(),
        "ordinary terminology rejected at {} entrances",
        failures.len()
    );
}
