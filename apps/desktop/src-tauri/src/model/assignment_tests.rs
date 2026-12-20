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
