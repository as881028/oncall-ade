use super::*;

const ID: &str = "APP-42";
const T: u64 = 1_700_000_000;

fn board() -> Board {
    let mut b = Board::default();
    b.model.enabled = true;
    b.model.company = true;
    b.model.cloud_chat = true;
    b.config.onboarded = true;
    b.config.auto = true;
    b.config.jira = "company".into();
    b.jira_at = T;
    b.assignments =
        Some(serde_json::from_value(json!({"state":"ready","at":T,"count":2})).unwrap());
    for (id, title) in [(ID, "等待服務重啟"), ("APP-83", "其他工單")] {
        let case = Case {
            id: id.into(),
            assignee: "demo".into(),
            title: title.into(),
            service: "catalog".into(),
            description: "不可外送".into(),
            updated: T,
            source_version: T.to_string(),
            signal: Some(crate::unified::Signal {
                origin: "Jira".into(),
                owner: id.into(),
                symptom: String::new(),
            }),
            ..Default::default()
        };
        b.cases.insert(id.into(), case);
    }
    b
}

#[test]
fn scheduled_ticket_summarizes_only_the_assignment_without_auto_dispatch() {
    let mut b = board();
    b.tick(T);
    schedule_event(&mut b, ID, T);
    assert_eq!(b.cases.len(), 2);
    assert!(next(&b, T).is_none());
    for round in ["standard", "personal"] {
        b.schedule(ID, round, "重新查證", T).unwrap();
        let job = next(&b, T).unwrap();
        assert_eq!(job.input["worker"], "investigation");
        assert_eq!(job.input["required"], json!(["Jira APP-42"]));
        assert_eq!(job.input["context"], "");
        assert!(!claim(&mut b, &job).unwrap());
        finish(&mut b, &job, platform::local(&job), T);
        let session = &b.cases[ID].sessions[round];
        assert_eq!(session.state, "done");
        assert_eq!(
            session.turns[0].evidence,
            ["Jira APP-42 · 來源更新時間 1700000000 · catalog · 等待服務重啟"]
        );
        assert_eq!(follow::compare(&b, &b.cases[ID], T), follow::Check::Same);
    }
}

#[test]
fn only_explicit_company_tickets_become_sources_even_with_kuma() {
    let mut b = board();
    b.kuma = Some(Default::default());
    dispatch::submit_case(&mut b, ID, "有什麼異常？", T).unwrap();
    let job = next(&b, T).unwrap();
    assert_eq!(job.input["required"], json!(["Jira APP-42"]));
    assert_eq!(job.input["worker"], "investigation");
    let input = job.input.to_string();
    assert!(input.contains("等待服務重啟"));
    assert!(!input.contains("不可外送") && !input.contains("其他工單"));
    assert!(claim(&mut b, &job).unwrap());
    progress::delegated(&mut b, &job, None, T);
    assert!(!b.model.progress.as_ref().unwrap().stale);
    finish(&mut b, &job, platform::local(&job), T);
    assert_eq!(b.agent.messages.last().unwrap().evidence.len(), 1);
    dispatch::submit(&mut b, "catalog 需要介入嗎？", T).unwrap();
    let unbound = next(&b, T).unwrap();
    assert!(unbound.topics.is_empty());
    assert!(!unbound.input.to_string().contains("Jira"));
}

#[test]
fn company_mode_rejects_preview_cases_and_never_attaches_a_sample_manual() {
    let mut b = board();
    b.cases.get_mut(ID).unwrap().signal = None;
    assert!(b.schedule(ID, "standard", "重新查證", T).is_err());
    assert!(dispatch::submit_case(&mut b, ID, "需要介入嗎？", T).is_err());
    assert!(dispatch::submit(&mut b, "APP-42 需要介入嗎？", T).is_err());
    assert!(next(&b, T).is_none());
    dispatch::submit(&mut b, "查 SOP", T).unwrap();
    let job = next(&b, T).unwrap();
    assert!(job.manual.is_some());
    assert_eq!(job.input["sources"], json!({}));
    assert!(platform::local(&job).is_none());
    assert!(!claim(&mut b, &job).unwrap());
}

#[test]
fn expired_assignment_blocks_execution_but_keeps_local_status() {
    let mut b = board();
    b.schedule(ID, "standard", "重新查證", T).unwrap();
    dispatch::submit(&mut b, "APP-42 要處理嗎？", T).unwrap();
    let later = T + 91;
    for _ in 0..2 {
        let job = next(&b, later).unwrap();
        assert_eq!(job.input["sources"], json!({}));
        assert!(!claim(&mut b, &job).unwrap());
        finish(&mut b, &job, platform::local(&job), later);
    }
    assert!(next(&b, later).is_none());
    assert_eq!(b.cases[ID].sessions["standard"].state, "blocked");
    assert!(b.schedule(ID, "standard", "重新查證", later).is_err());
    assert!(dispatch::submit_case(&mut b, ID, "有什麼異常？", later).is_err());
    assert!(dispatch::submit(&mut b, "APP-42 要處理嗎？", later).is_err());
    assert_eq!(
        follow::compare(&b, &b.cases[ID], later),
        follow::Check::Unavailable
    );
    dispatch::submit(&mut b, "查狀態 APP-42", later).unwrap();
    assert!(b.agent.messages.last().unwrap().case_status);
}

#[test]
fn discard_in_flight_evidence_after_revision_gap_or_removal() {
    for change in ["revision", "gap", "removal"] {
        let mut b = board();
        dispatch::submit(&mut b, "APP-42 要處理嗎？", T).unwrap();
        let job = next(&b, T).unwrap();
        assert_eq!(job.topics, [ID]);
        assert!(claim(&mut b, &job).unwrap());
        progress::delegated(&mut b, &job, None, T);
        match change {
            "revision" => b.cases.get_mut(ID).unwrap().updated += 1,
            "gap" => {
                let previous = b.assignments.take();
                progress::refresh(&mut b, T);
                b.assignments = previous;
            }
            _ => {
                b.cases.remove(ID);
            }
        }
        finish(&mut b, &job, platform::local(&job), T);
        assert!(b.model.question.is_empty());
        let reply = b.agent.messages.last().unwrap();
        assert!(reply.evidence.is_empty());
        assert!(!reply.text.contains("等待服務重啟"));
    }
}

fn delegated_ticket(b: &mut Board) -> Job {
    let job = next(b, T).unwrap();
    assert!(matches!(job.target, Target::Chat(_)));
    assert_eq!(job.input["worker"], "investigation");
    assert_eq!(job.input["required"], json!(["Jira APP-42"]));
    assert!(claim(b, &job).unwrap());
    progress::accepted(b, &job);
    progress::delegated(b, &job, Some(("read", "測試證據")), T);
    let s = &b.cases[ID].sessions["standard"];
    assert!(s.agent_dispatch && s.state == "running");
    assert_eq!(b.model.executing, Some((ID.into(), s.generation)));
    job
}

#[test]
fn ai_button_general_scoped_and_ordinal_share_one_result_each() {
    let mut b = board();
    for (index, mode) in ["button", "general", "scoped", "recheck", "ordinal"]
        .iter()
        .enumerate()
    {
        let before = b.clone();
        match *mode {
            "button" => ticket::investigate(&mut b, ID, "", T).unwrap(),
            "general" => dispatch::submit(&mut b, "請調查 APP-42 的影響", T).unwrap(),
            "scoped" => dispatch::submit_case(&mut b, ID, "請補充原因", T).unwrap(),
            "recheck" => dispatch::submit(&mut b, "重查 APP-42", T).unwrap(),
            _ => {
                dispatch::submit(&mut b, "值班有什麼", T).unwrap();
                let n = b
                    .agent
                    .messages
                    .last()
                    .unwrap()
                    .topics
                    .iter()
                    .position(|x| x == ID)
                    .unwrap()
                    + 1;
                dispatch::submit(&mut b, &format!("請調查第 {n} 張"), T).unwrap();
            }
        }
        let forced = matches!(*mode, "button" | "recheck");
        assert_eq!(ticket::explicit(&b), forced);
        assert_eq!(b.model.generation, index as u64 + u64::from(forced));
        assert!(ticket::investigate(&mut b, ID, "", T).is_err());
        let job = delegated_ticket(&mut b);
        assert_eq!(job.input["investigate"] == true, forced);
        let generation = b.model.generation;
        assert_eq!(generation, index as u64 + 1);
        dispatch::submit(&mut b, "查狀態 APP-42", T).unwrap();
        assert!(b.agent.messages.last().unwrap().case_status);
        assert!(dispatch::submit_case(&mut b, ID, "再查一次", T).is_err());
        assert!(ticket::investigate(&mut b, ID, "", T).is_err());
        let mut result = platform::local(&job).unwrap();
        result.answer = format!("已核對 {mode}");
        result.evidence.push("MCP read · 測試證據".into());
        finish(&mut b, &job, Some(result), T);
        crate::reconcile_board(&before, &mut b, T, false);
        let s = &b.cases[ID].sessions["standard"];
        let m = b.agent.messages.last().unwrap();
        assert_eq!(s.turns.len(), index + 1);
        let turn = s.turns.last().unwrap();
        assert_eq!(turn.chat_message, Some(m.number));
        assert_eq!(turn.answer, m.text);
        assert_eq!(turn.evidence, m.evidence);
        assert_eq!(follow::compare(&b, &b.cases[ID], T), follow::Check::Same);
        assert_eq!(s.state, "done");
        assert_eq!(
            b.cases[ID].prompt.as_ref().unwrap().kind,
            crate::attention::Kind::Review
        );
        assert!(b.cases["APP-83"].sessions.is_empty());
        assert!(b.model.executing.is_none() && next(&b, T).is_none());
        finish(&mut b, &job, None, T);
        assert_eq!(b.cases[ID].sessions["standard"].turns.len(), index + 1);
    }
}

#[test]
fn no_ticket_mutation_for_chat_answers_queries_manuals_or_comparisons() {
    for q in [
        "APP-42 你好",
        "比較 APP-42 和 APP-83",
        "APP-42 請查 SOP",
        "查狀態 APP-42",
    ] {
        let mut b = board();
        let before = b.cases.clone();
        dispatch::submit(&mut b, q, T).unwrap();
        if let Some(job) = next(&b, T) {
            claim(&mut b, &job).unwrap();
            if job.topics.len() > 1 {
                progress::delegated(&mut b, &job, None, T);
            }
            finish(&mut b, &job, platform::local(&job), T);
        }
        assert!(before == b.cases, "{q}");
        assert!(next(&b, T).is_none());
    }
}

#[test]
fn cancelled_chat_does_not_publish_into_an_identical_new_generation() {
    let mut b = board();
    ticket::investigate(&mut b, ID, "", T).unwrap();
    let old = delegated_ticket(&mut b);
    let before = b.clone();
    control::cancel_standard(&mut b, ID, "1", T).unwrap();
    crate::reconcile_board(&before, &mut b, T, false);
    assert_eq!(b.cases[ID].sessions["standard"].state, "cancelled");
    assert!(next(&b, T).is_none());
    ticket::investigate(&mut b, ID, "", T).unwrap();
    let current = delegated_ticket(&mut b);
    assert!(current.target != old.target);
    progress::delegated(&mut b, &old, None, T);
    finish(&mut b, &old, platform::local(&old), T);
    assert!(control::cancel_standard(&mut b, ID, "1", T).is_err());
    assert_eq!(b.model.executing, Some((ID.into(), 2)));
    assert!(b.cases[ID].sessions["standard"].turns.is_empty());
    finish(&mut b, &current, platform::local(&current), T);
    assert_eq!(b.cases[ID].sessions["standard"].turns.len(), 1);
}

#[test]
fn failure_no_proof_changed_source_and_restart_never_finish_a_ticket() {
    for outcome in [
        "error",
        "no-proof",
        "no-handoff",
        "changed",
        "expired",
        "restart",
    ] {
        let mut b = board();
        ticket::investigate(&mut b, ID, "查 SOP 與實際影響", T).unwrap();
        let job = if outcome == "no-handoff" {
            let j = next(&b, T).unwrap();
            assert!(claim(&mut b, &j).unwrap());
            j
        } else {
            delegated_ticket(&mut b)
        };
        let mut result = platform::local(&job).unwrap();
        let before = b.clone();
        match outcome {
            "no-proof" => result.evidence.clear(),
            "changed" => {
                b.cases.get_mut(ID).unwrap().updated += 1;
                crate::reconcile_board(&before, &mut b, T, false);
            }
            "expired" => crate::model::ticket::reconcile(&mut b, T + 91),
            "restart" => {
                // Unit tests have no actual company profile. Use the monitored
                // workspace on startup to keep the sample Jira generator off.
                b.kuma = Some(Default::default());
                let reload: Board =
                    serde_json::from_slice(&serde_json::to_vec(&b).unwrap()).unwrap();
                b = reload;
                b.interrupt();
                prepare(&mut b, T);
            }
            _ => {}
        }
        finish(&mut b, &job, (outcome != "error").then_some(result), T);
        let s = &b.cases[ID].sessions["standard"];
        assert!(
            s.turns.is_empty() && matches!(s.state.as_str(), "blocked" | "interrupted"),
            "{outcome}"
        );
        assert!(next(&b, T).is_none(), "{outcome}");
        assert!(b.agent.messages.iter().all(|m| m.evidence.is_empty()));
    }
}

#[test]
fn button_rejects_unavailable_model_unauthorized_or_mismatched_scope() {
    let mut b = board();
    let only_current = |trial: &Board| {
        assert_eq!(trial.model.sent.as_ref().unwrap().cases, [ID]);
        assert!(ticket::reserved(trial, ID));
        let job = next(trial, T).unwrap();
        assert_eq!(job.topics, [ID]);
        assert_eq!(job.input["required"], json!(["Jira APP-42"]));
        assert!(trial.cases["APP-83"].sessions.is_empty());
    };
    let mut button = b.clone();
    ticket::investigate(&mut button, ID, "請調查 PAY-999", T).unwrap();
    only_current(&button);
    assert!(ticket::investigate(&mut b, ID, "請調查第二張", T).is_err());
    let mut scoped = b.clone();
    dispatch::submit_case(&mut scoped, ID, "請調查 OTHER_KEY-428", T).unwrap();
    only_current(&scoped);
    let mut chat = b.clone();
    dispatch::submit(&mut chat, "請比對 APP-42 與 PAY-999", T).unwrap();
    only_current(&chat);
    assert!(ticket::investigate(&mut b, ID, "請查 APP-83", T).is_err());
    assert!(ticket::investigate(&mut b, ID, "", T + 91).is_err());
    assert!(ticket::investigate(&mut b, "APP-500", "", T).is_err());
    dispatch::select_model(&mut b, "platform").unwrap();
    assert!(ticket::investigate(&mut b, ID, "", T).is_err());
    assert!(b.cases[ID].sessions.is_empty() && next(&b, T).is_none());
}

#[test]
fn pending_route_excludes_same_ticket_rechecks_and_scheduled_follow() {
    let mut b = board();
    dispatch::submit(&mut b, "請調查 APP-42 原因", T).unwrap();
    assert_eq!(follow::compare(&b, &b.cases[ID], T), follow::Check::Busy);
    assert!(control::local_command(&mut b, "重查 APP-42", T).is_err());
    assert!(b.schedule(ID, "standard", "重新查證", T).is_err());
    assert!(b.cases[ID].sessions.is_empty());
    let job = delegated_ticket(&mut b);
    finish(&mut b, &job, platform::local(&job), T);
    assert_eq!(b.cases[ID].sessions["standard"].turns.len(), 1);
    assert!(next(&b, T).is_none());
}

fn opencode_board() -> Board {
    let mut b = board();
    b.model.analysis_engine = "opencode".into();
    b
}

fn shift_status(b: &mut Board, id: &str, t: u64) {
    let before = b.clone();
    control::ask_shift(b, id, &before.cases[id].opened.to_string(), t).unwrap();
    assert!(b.model == before.model && b.cases == before.cases && b.pending == before.pending);
    let m = b.agent.messages.last().unwrap();
    assert_eq!(m.number, before.agent.serial + 1);
    assert_eq!(m.question, format!("幫我看一下 {id}，我接下來要做什麼？"));
    assert_eq!(m.title, "值班助手");
    assert_eq!(m.topics, [id]);
    assert!(m.case_status && m.sent.is_none() && m.evidence.is_empty());
}

#[test]
fn shift_picker_submits_one_scoped_question_and_rechecks_after_a_supplement() {
    let mut b = opencode_board();
    b.config.auto = false;
    let before = b.clone();
    control::ask_shift(&mut b, ID, "0", T).unwrap();
    assert_eq!(
        local_analysis::current_text(&b),
        Some("幫我看一下 APP-42，我接下來要做什麼？")
    );
    assert_eq!(b.model.question, local_analysis::receipt(&[ID.into()]));
    assert_eq!(b.model.scope.as_deref(), Some(ID));
    assert_eq!(b.model.sent.as_ref().unwrap().cases, [ID]);
    assert_eq!(
        progress::requested(&b, "ask_shift", ID, (0, 0)),
        Some((ID.into(), 1))
    );
    let job = delegated_ticket(&mut b);
    assert_eq!(job.input["investigate"], true);
    shift_status(&mut b, ID, T);
    shift_status(&mut b, "APP-83", T);
    assert!(progress::interrupts(&b, "ask_shift", "APP-83", 1));
    let mut result = platform::local(&job).unwrap();
    result.evidence.push("MCP read · 來源資料".into());
    finish(&mut b, &job, Some(result), T);
    crate::reconcile_board(&before, &mut b, T, false);
    assert_eq!(b.cases[ID].sessions["standard"].turns.len(), 1);
    shift_status(&mut b, ID, T);
    assert!(next(&b, T).is_none());

    let c = b.cases.get_mut(ID).unwrap();
    c.changed = true;
    c.updated = T + 1;
    c.source_version = c.updated.to_string();
    control::ask_shift(&mut b, ID, "0", T + 1).unwrap();
    assert_eq!(b.model.generation, 2);
    assert_eq!(next(&b, T + 1).unwrap().input["worker"], "investigation");
    assert!(b.cases["APP-83"].sessions.is_empty());
}

#[test]
fn shift_picker_respects_current_visibility_revision_and_reply_state() {
    let mut b = opencode_board();
    b.cases.get_mut(ID).unwrap().opened = T - 10;
    for (id, opened) in [(ID, "0"), (ID, "bad"), ("app-42", "0"), ("APP-99", "0")] {
        assert!(control::ask_shift(&mut b, id, opened, T).is_err());
    }
    b.cases.get_mut(ID).unwrap().assignee = "other".into();
    assert!(control::ask_shift(&mut b, ID, &(T - 10).to_string(), T).is_err());
    assert!(b.agent.messages.is_empty() && b.model.question.is_empty());
    b.cases.get_mut(ID).unwrap().assignee = "demo".into();
    assert!(ticket::queue(&b, T).contains(&ID.to_owned()));
    shift_status(&mut b, ID, T);
    b.config.auto = false;
    shift_status(&mut b, ID, T + 91);
    for reason in ["unlisted", "closed", "draft", "waiting", "gap"] {
        let mut copy = b.clone();
        let c = copy.cases.get_mut(ID).unwrap();
        match reason {
            "unlisted" => c.unlisted = true,
            "closed" => c.closed = true,
            "draft" => c.review.at = T,
            "waiting" => {
                c.contact = Some(crate::review::Contact {
                    at: T,
                    stopped_follow: false,
                    next: Some(T + 600),
                })
            }
            _ => copy.jira_error = "offline".into(),
        }
        shift_status(&mut copy, ID, T);
    }
    let mut restored: crate::agent::Agent = serde_json::from_value(json!(&b.agent)).unwrap();
    control::restore_case_status(&mut restored);
    assert!(restored
        .messages
        .iter()
        .all(|m| m.case_status && m.title == "值班助手"));
    restored.forget(ID);
    assert!(restored.messages.is_empty());
}

#[test]
fn shift_picker_uses_existing_monitor_worker_and_respects_shared_sessions() {
    let mut b = opencode_board();
    b.config.auto = false;
    b.kuma = Some(Default::default());
    crate::kuma::apply(
        &mut b,
        Some([(1, ("checkout".into(), Some(false)))].into()),
        T,
    );
    control::ask_shift(&mut b, "KUMA-1", &T.to_string(), T).unwrap();
    assert!(b.agent.messages.is_empty());
    assert_eq!(
        b.cases["KUMA-1"].sessions["standard"].question,
        "幫我看一下 KUMA-1，我接下來要做什麼？"
    );
    let j = next(&b, T).unwrap();
    assert_eq!(j.input["worker"], "monitor");
    assert!(claim(&mut b, &j).unwrap());
    shift_status(&mut b, "KUMA-1", T);

    let mut linked = opencode_board();
    linked.config.auto = false;
    linked.model.company = false;
    linked.kuma = Some(Default::default());
    linked.sample = T;
    linked.unified = true;
    linked
        .cases
        .get_mut(ID)
        .unwrap()
        .signal
        .as_mut()
        .unwrap()
        .owner = "APP-83".into();
    linked
        .schedule("APP-83", "standard", "首次唯讀查證", T)
        .unwrap();
    assert!(follow::covering_worker(&linked, &linked.cases[ID]));
    shift_status(&mut linked, ID, T);
}

#[test]
fn shift_picker_keeps_platform_selection_local() {
    let mut b = opencode_board();
    b.model.cloud_chat = false;
    control::ask_shift(&mut b, ID, "0", T).unwrap();
    let job = next(&b, T).unwrap();
    assert_eq!(job.topics, [ID]);
    assert!(!claim(&mut b, &job).unwrap());
    finish(&mut b, &job, platform::local(&job), T);
    assert_eq!(b.agent.messages.last().unwrap().topics, [ID]);
}

#[test]
fn company_defaults_to_existing_opencode_without_a_second_model_endpoint() {
    let cfg = |value| serde_json::from_value::<company::Config>(value).unwrap();
    let minimal =
        cfg(json!({"assigned":{"workspace":"test","tool":"list_my_tickets"},"mcp_port":3100}));
    assert_eq!(minimal.analysis_engine, "opencode");
    minimal.validate().unwrap();
    cfg(json!({"model":"old","model_port":1234}))
        .validate()
        .unwrap();
    assert_eq!(
        cfg(json!({"model":"old","model_port":1234})).analysis_engine,
        "opencode"
    );
    for bad in [
        json!({"analysis_engine":"gateway"}),
        json!({"analysis_engine":"auto"}),
        json!({"model":"alone"}),
    ] {
        assert!(cfg(bad).validate().is_err());
    }
}

#[test]
fn company_questions_use_the_existing_opencode_and_local_status_stays_local() {
    for (q, worker) in [
        ("查 SOP", "manual"),
        ("請調查 APP-42", "investigation"),
        ("如何判讀延遲", "investigation"),
        ("比較 APP-42 和 APP-83", "correlation"),
    ] {
        let mut b = opencode_board();
        dispatch::submit(&mut b, q, T).unwrap();
        let job = next(&b, T).unwrap();
        assert_eq!(job.input["worker"], worker);
        assert!(claim(&mut b, &job).unwrap());
        assert!(claim(&mut b, &job).is_err());
    }
    let mut b = opencode_board();
    dispatch::submit(&mut b, "查狀態 APP-42", T).unwrap();
    assert!(b.agent.messages.last().unwrap().case_status);
    assert!(next(&b, T).is_none());
    ticket::initial(&mut b, T).unwrap();
    assert!(b.model.sent.as_ref().unwrap().automatic);
}

#[test]
fn first_pass_checks_freshness_and_scope_before_any_reservation() {
    let mut b = opencode_board();
    assert!(ticket::initial(&mut b, T + 91).is_err());
    b.config.auto = false;
    assert!(ticket::initial(&mut b, T).is_err());
    b.config.auto = true;
    b.model.initial_paused = true;
    assert!(ticket::initial(&mut b, T).is_err());
    b.model.initial_paused = false;
    b.model.cloud_chat = false;
    assert!(ticket::initial(&mut b, T).is_err());
    b.model.cloud_chat = true;
    for (q, expected) in [
        ("查 OTHER-42", vec![]),
        ("查 KUMA-99", vec![]),
        ("APP-42 和 OTHER-42", vec![ID]),
    ] {
        let mut trial = b.clone();
        dispatch::submit(&mut trial, q, T).unwrap();
        let job = next(&trial, T).unwrap();
        assert_eq!(trial.model.sent.as_ref().unwrap().cases, expected);
        assert_eq!(job.topics, expected);
        assert_eq!(local_analysis::current_text(&trial), Some(q));
        if expected.is_empty() {
            assert_eq!(job.input["sources"], json!({}));
            assert!(trial.model.ticket.is_none());
            assert!(trial.cases.values().all(|c| c.sessions.is_empty()));
        } else {
            assert_eq!(job.input["required"], json!(["Jira APP-42"]));
            assert!(ticket::reserved(&trial, ID));
            assert!(trial.cases["APP-83"].sessions.is_empty());
        }
    }
    assert!(b.cases.values().all(|c| c.sessions.is_empty()));
}

#[test]
fn first_pass_and_operator_share_the_reservation_without_replaying_after_cancel_or_failure() {
    let mut b = opencode_board();
    b.cases.get_mut("APP-83").unwrap().severity = 4;
    assert_eq!(ticket::queue(&b, T), ["APP-83", ID]);
    dispatch::submit_case(&mut b, "APP-83", "請再核對", T).unwrap();
    assert_eq!(ticket::queue(&b, T), [ID]);
    assert!(ticket::initial(&mut b, T).is_err());
    let manual = next(&b, T).unwrap();
    assert!(claim(&mut b, &manual).unwrap());
    analysis::Request::from_job(&mut b, &manual, T);
    finish(&mut b, &manual, None, T);
    assert_eq!(b.cases["APP-83"].sessions["standard"].state, "blocked");
    ticket::initial(&mut b, T).unwrap();
    assert!(b.model.sent.as_ref().unwrap().automatic);
    let job = next(&b, T).unwrap();
    let chat = b.model.chat_id;
    assert!(!ticket::owns_chat(&b, ID, chat, T));
    assert!(claim(&mut b, &job).unwrap());
    analysis::Request::from_job(&mut b, &job, T);
    assert!(ticket::owns_chat(&b, ID, chat, T));
    assert!(ticket::investigate(&mut b, ID, "", T).is_err());
    let before = b.clone();
    control::cancel_standard(&mut b, ID, "2", T).unwrap();
    crate::reconcile_board(&before, &mut b, T, false);
    assert!(!ticket::owns_chat(&b, ID, chat, T));
    assert!(ticket::queue(&b, T).is_empty());
    finish(&mut b, &job, platform::local(&job), T);
    assert_eq!(b.cases[ID].sessions["standard"].state, "cancelled");
    assert!(b.cases[ID].sessions["standard"].turns.is_empty());
}

#[test]
fn initial_results_preserve_operator_context_and_lose_ownership_on_revision_or_revocation() {
    let mut b = opencode_board();
    b.agent.recent = vec!["APP-83".into()];
    b.unknown = true; // unrelated Kuma outage does not revoke a current Jira assignment
    ticket::initial(&mut b, T).unwrap();
    let job = delegated_ticket(&mut b);
    let mut old = b.clone();
    old.cases.get_mut(ID).unwrap().updated += 1;
    assert!(!ticket::owns_chat(&old, ID, b.model.chat_id, T));
    crate::reconcile_board(&b, &mut old, T, false);
    finish(&mut old, &job, platform::local(&job), T);
    assert!(old.cases[ID].sessions["standard"].turns.is_empty());
    old = b.clone();
    old.cases.remove(ID);
    crate::reconcile_board(&b, &mut old, T, false);
    finish(&mut old, &job, platform::local(&job), T);
    assert!(old
        .agent
        .messages
        .iter()
        .all(|m| !m.topics.iter().any(|id| id == ID)));
    finish(&mut b, &job, platform::local(&job), T);
    assert_eq!(b.agent.recent, ["APP-83"]);
    assert!(b.cases[ID].sessions["standard"].turns[0].automatic);
    assert_eq!(ticket::queue(&b, T), ["APP-83"]);
}

#[test]
fn incoming_batch_does_not_evict_the_operator_list_or_select_a_different_ticket() {
    let mut b = opencode_board();
    let source = b.cases[ID].clone();
    b.cases.clear();
    for n in 1..=45 {
        let mut c = source.clone();
        let id = format!("TEST-{n}");
        c.id = id.clone();
        c.signal.as_mut().unwrap().owner = id.clone();
        b.cases.insert(id, c);
    }
    dispatch::submit(&mut b, "工作總覽", T).unwrap();
    let list = b.agent.messages.last().unwrap().number;
    for n in 0..45 {
        assert_eq!(ticket::queue(&b, T).len(), 45 - n);
        ticket::initial(&mut b, T).unwrap();
        let job = next(&b, T).unwrap();
        assert!(claim(&mut b, &job).unwrap());
        analysis::Request::from_job(&mut b, &job, T);
        finish(&mut b, &job, platform::local(&job), T);
    }
    assert_eq!(b.agent.messages.len(), 32);
    assert!(b
        .agent
        .messages
        .iter()
        .any(|m| m.number == list && m.page.is_some()));
    assert!(b
        .cases
        .values()
        .all(|c| c.sessions["standard"].turns.len() == 1));
    assert!(ticket::queue(&b, T).is_empty());
}

#[test]
fn monitor_button_uses_a_single_claim_even_with_auto_off() {
    let mut b = opencode_board();
    b.config.auto = false;
    b.kuma = Some(Default::default());
    crate::kuma::apply(
        &mut b,
        Some([(1, ("checkout".into(), Some(false)))].into()),
        T,
    );
    assert!(request_alert(&mut b, "KUMA-1", "查 APP-42", T).is_err());
    request_alert(&mut b, "KUMA-1", "請核對影響", T).unwrap();
    let j = next(&b, T).unwrap();
    assert_eq!(j.input["worker"], "monitor");
    assert!(claim(&mut b, &j).unwrap());
    assert!(!claim(&mut b, &j).unwrap());
    crate::kuma::apply(
        &mut b,
        Some([(1, ("checkout".into(), Some(true)))].into()),
        T + 1,
    );
    finish(&mut b, &j, platform::local(&j), T + 1);
    assert_eq!(b.cases["KUMA-1"].sessions["standard"].state, "cancelled");
    assert!(b.cases["KUMA-1"].sessions["standard"].turns.is_empty());
}

#[test]
fn disable_before_dispatch_invalidates_the_automatic_receipt_without_cancelling_manual_work() {
    for automatic in [true, false] {
        let mut b = opencode_board();
        if automatic {
            ticket::initial(&mut b, T).unwrap();
        } else {
            ticket::investigate(&mut b, ID, "", T).unwrap();
        }
        let _job = delegated_ticket(&mut b);
        let current = b.model.chat_id;
        let before = b.clone();
        b.apply("auto", "", "", T).unwrap();
        crate::reconcile_board(&before, &mut b, T, false);
        assert_eq!(ticket::owns_chat(&b, ID, current, T), !automatic);
        assert_eq!(b.model.question.is_empty(), automatic);
    }
}

#[test]
fn incomplete_kuma_poll_defers_first_claim_until_a_complete_snapshot() {
    let mut b = opencode_board();
    b.kuma = Some(Default::default());
    let sample = |up| {
        Some(
            [
                (1, ("checkout".into(), Some(false))),
                (2, ("orders".into(), up)),
            ]
            .into(),
        )
    };
    crate::kuma::apply(&mut b, sample(None), T);
    assert!(b.unknown);
    assert!(
        next(&b, T).is_none(),
        "partial batch consumed first dispatch"
    );
    crate::kuma::apply(&mut b, sample(Some(true)), T + 1);
    let j = next(&b, T + 1).unwrap();
    assert!(claim(&mut b, &j).unwrap());
    assert!(!claim(&mut b, &j).unwrap());
}

#[test]
fn failed_initial_save_does_not_consume_a_ticket_or_dispatch_twice() {
    let mut b = opencode_board();
    // App::change revalidates the assignment at wall-clock commit time.
    let t = crate::now();
    b.jira_at = t;
    b.assignments =
        Some(serde_json::from_value(json!({"state":"ready","at":t,"count":1})).unwrap());
    assert!(company::assigned::fresh(&b, crate::now()));
    b.cases.retain(|id, _| id == ID);
    let path = std::env::temp_dir().join(format!(
        "ade-first-{}-{}.sqlite",
        std::process::id(),
        crate::now()
    ));
    crate::storage::load(&path).unwrap();
    crate::storage::save(&path, &mut b, None).unwrap();
    let app = crate::App {
        path,
        board: std::sync::Mutex::new(b),
    };
    let db = rusqlite::Connection::open(&app.path).unwrap();
    db.execute_batch("CREATE TRIGGER abort_first BEFORE UPDATE ON workspace BEGIN SELECT RAISE(ABORT,'blocked first'); END;").unwrap();
    let start = |b: &mut Board| ticket::initial(b, t);
    assert!(app.change(start).unwrap_err().contains("blocked first"));
    {
        let live = app.board.lock().unwrap();
        assert!(live.model.sent.is_none() && ticket::waiting(&live, t));
        assert!(next(&live, t).is_none());
    }
    // Login and engine selection are deliberately not restored from SQLite.
    let saved = crate::storage::load(&app.path).unwrap();
    assert!(!saved.cases[ID].sessions.contains_key("standard"));
    assert!(!saved.investigations.has_record(ID));
    db.execute_batch("DROP TRIGGER abort_first").unwrap();
    drop(db);
    app.change(start).unwrap();
    assert!(app.change(start).is_err());
    let mut committed = app.board.lock().unwrap();
    let job = next(&committed, t).unwrap();
    assert!(claim(&mut committed, &job).unwrap());
    assert!(claim(&mut committed, &job).is_err());
    std::fs::remove_file(&app.path).unwrap();
}

#[test]
fn automatic_batch_preserves_severity_age_and_id_order_without_duplicates() {
    for size in [45, 250] {
        let mut b = opencode_board();
        let source = b.cases[ID].clone();
        b.cases.clear();
        for n in 1..=size {
            let mut c = source.clone();
            c.id = format!("QUEUE-{n}");
            c.signal.as_mut().unwrap().owner = c.id.clone();
            c.severity = (1 + n % 3) as _;
            c.opened = (n % 7) as u64;
            b.cases.insert(c.id.clone(), c);
        }
        let mut expected: Vec<_> = b
            .cases
            .values()
            .map(|c| (std::cmp::Reverse(c.severity), c.opened, c.id.clone()))
            .collect();
        expected.sort();
        let mut selection = std::time::Duration::ZERO;
        for (_, _, id) in expected {
            let start = std::time::Instant::now();
            assert!(ticket::waiting(&b, T));
            ticket::initial(&mut b, T).unwrap();
            selection += start.elapsed();
            assert_eq!(b.model.sent.as_ref().unwrap().cases, [id]);
            let job = next(&b, T).unwrap();
            assert!(claim(&mut b, &job).unwrap());
            analysis::Request::from_job(&mut b, &job, T);
            finish(&mut b, &job, platform::local(&job), T);
        }
        assert!(!ticket::waiting(&b, T));
        assert!(b
            .cases
            .values()
            .all(|c| c.sessions["standard"].turns.len() == 1));
        eprintln!("initial selection, {size} tickets: {selection:?}");
    }
}

#[test]
fn preview_assignment_uses_the_same_automatic_dispatch_once() {
    let mut b = Board::default();
    b.model.enabled = true;
    b.model.cloud_chat = true;
    b.model.analysis_engine = "opencode".into();
    b.config.onboarded = true;
    b.config.jira = "preview".into();
    b.config.auto = true;
    b.next_monitor = T + 100;
    b.next_jira = T + 100;
    b.apply("demo_assign", "", "", T).unwrap();
    let id = "REL-4828";
    assert_eq!(ticket::queue(&b, T), [id]);
    ticket::initial(&mut b, T).unwrap();
    assert!(b.cases[id].sessions["standard"].agent_dispatch);
    assert!(b.model.sent.as_ref().unwrap().automatic);
    let job = next(&b, T).unwrap();
    assert_eq!(job.topics, [id]);
    assert!(claim(&mut b, &job).unwrap());
    b.apply("demo_assign", "", "", T + 1).unwrap();
    assert_eq!(ticket::queue(&b, T + 1), ["REL-4829"]);
    assert!(ticket::initial(&mut b, T + 1).is_err());
    finish(&mut b, &job, None, T + 2);
    ticket::initial(&mut b, T + 2).unwrap();
    assert_eq!(next(&b, T + 2).unwrap().topics, ["REL-4829"]);
    assert!(ticket::queue(&b, T + 2).is_empty());
}

#[test]
fn preview_assignment_requires_opencode_and_auto_at_arrival() {
    for (cloud, auto) in [(false, true), (true, false)] {
        let mut b = Board::default();
        b.model.enabled = true;
        b.model.cloud_chat = cloud;
        b.model.analysis_engine = "opencode".into();
        b.config.onboarded = true;
        b.config.jira = "preview".into();
        b.config.auto = auto;
        b.apply("demo_assign", "", "", T).unwrap();
        b.model.cloud_chat = true;
        b.config.auto = true;
        assert!(ticket::queue(&b, T).is_empty());
    }
}
