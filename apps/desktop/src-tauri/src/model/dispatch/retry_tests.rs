use super::*;

fn board(t: u64, company: bool) -> Board {
    let mut b = Board::default();
    b.config.onboarded = true;
    if company {
        b.model.enabled = true;
        b.model.company = true;
        b.config.jira = "company".into();
        b.jira_at = t;
        b.assignments =
            Some(serde_json::from_value(json!({"state":"ready","at":t,"count":2})).unwrap());
        for id in ["CI-3142", "REL-4827"] {
            let case = Case {
                id: id.into(),
                assignee: "demo".into(),
                title: format!("待查證工單 {id}"),
                service: "catalog".into(),
                opened: t,
                updated: t,
                source_version: t.to_string(),
                signal: Some(crate::unified::Signal {
                    origin: "Jira".into(),
                    owner: id.into(),
                    symptom: String::new(),
                }),
                ..Default::default()
            };
            b.cases.insert(id.into(), case);
        }
    } else {
        prepare(&mut b, t);
        while let Some(job) = next(&b, t) {
            finish(&mut b, &job, platform::local(&job), t);
        }
    }
    select_model(&mut b, if company { "company" } else { "subscription" }).unwrap();
    b
}

fn fail(b: &mut Board, t: u64) -> String {
    let job = next(b, t).unwrap();
    assert!(claim(b, &job).unwrap());
    finish(b, &job, None, t + 1);
    let m = b.agent.messages.last().unwrap();
    assert!(m.evidence.is_empty() && m.topics.is_empty());
    assert!(b.model.question.is_empty() && !b.model.subscription);
    m.number.to_string()
}

#[test]
fn identical_questions_keep_their_different_submission_routes() {
    let t = now();
    let mut b = board(t, false);
    let q = "CI-3142 進度如何？";
    submit(&mut b, q, t).unwrap();
    fail(&mut b, t);
    submit_case(&mut b, "CI-3142", "進度如何？", t + 2).unwrap();
    fail(&mut b, t + 2);
    submit_case(&mut b, "CI-3142", q, t + 4).unwrap();
    fail(&mut b, t + 4);
    let messages = b.agent.messages.iter().rev().take(3).collect::<Vec<_>>();
    assert!(messages.iter().all(|m| m.question == q));
    assert_eq!(
        json!(messages[0])["retry"],
        json!({"scope":"CI-3142","prefixed":false,"company":false})
    );
    assert_eq!(
        json!(messages[1])["retry"],
        json!({"scope":"CI-3142","prefixed":true,"company":false})
    );
    assert_eq!(
        json!(messages[2])["retry"],
        json!({"scope":null,"prefixed":false,"company":false})
    );
    assert!(next(&b, t + 6).is_none());
}

#[test]
fn status_text_in_a_retry_stays_on_the_original_model_route() {
    let t = now();
    for (scoped, q) in [
        (true, "這張單可以轉回嗎？"),
        (false, "CI-3142 可以轉回嗎？"),
        (true, "查狀態"),
        (false, "查狀態 CI-3142"),
    ] {
        let mut b = board(t, false);
        if scoped {
            submit_case(&mut b, "CI-3142", "最新進度", t).unwrap();
        } else {
            submit(&mut b, "CI-3142 最新進度", t).unwrap();
        }
        let number = fail(&mut b, t);
        submit_retry(&mut b, &number, q, t + 2).unwrap();
        assert!(b.model.subscription && b.model.scope.is_some() == scoped);
        assert_eq!(next(&b, t + 2).unwrap().topics, ["CI-3142"]);
        assert!(b
            .agent
            .messages
            .iter()
            .all(|m| !m.return_status && !m.case_status && m.retry.is_none()));
    }
}

#[test]
fn resolved_list_question_can_look_like_an_action() {
    let t = now();
    let mut b = board(t, false);
    submit(&mut b, "未結工單", t).unwrap();
    let target = b.agent.messages.last().unwrap().topics[0].clone();
    submit(&mut b, "第 1 張 重查", t).unwrap();
    let number = fail(&mut b, t);
    let q = b.agent.messages.last().unwrap().question.clone();
    assert_eq!(
        q.split_whitespace().collect::<Vec<_>>(),
        [target.as_str(), "重查"]
    );
    // The same string through the ordinary composer really would be an action.
    let mut ordinary = b.clone();
    submit(&mut ordinary, &q, t + 2).unwrap();
    // V2.82 routes an explicit recheck action to the AI coordinator.
    // Retrying a failed question must still preserve its original text.
    assert!(ticket::explicit(&ordinary));
    assert_eq!(next(&ordinary, t + 2).unwrap().input["investigate"], true);
    assert_eq!(
        ordinary.cases[&target].sessions["standard"].state,
        "running"
    );
    let original = b.cases.clone();
    submit(&mut b, "未結告警", t + 2).unwrap();
    submit_retry(&mut b, &number, &q, t + 2).unwrap();
    assert!(!ticket::explicit(&b));
    assert_eq!(b.model.question, q);
    assert_eq!(b.model.scope, None);
    assert!(b.model.subscription && original == b.cases);
    assert_eq!(next(&b, t + 2).unwrap().topics, [target]);
}

#[test]
fn one_explicit_revision_uses_fresh_evidence_and_cannot_be_replayed() {
    let t = now();
    let mut b = board(t, false);
    submit_case(&mut b, "REL-4827", "查證目前情況", t).unwrap();
    let sources = next(&b, t).unwrap().input["sources"].clone();
    let number = fail(&mut b, t);
    b.model.restored = !b.model.restored;
    let resubmit = |b: &mut Board| submit_retry(b, &number, "有什麼變化？", t + 2);
    resubmit(&mut b).unwrap();
    let accepted = b.clone();
    assert!(resubmit(&mut b).is_err() && accepted == b);
    let job = next(&b, t + 2).unwrap();
    assert_eq!(job.topics, ["REL-4827"]);
    assert_eq!(job.input["question"], "REL-4827 有什麼變化？");
    assert_ne!(job.input["sources"], sources);
    assert!(claim(&mut b, &job).unwrap());
    assert!(claim(&mut b, &job).is_err());
    finish(&mut b, &job, platform::local(&job), t + 3);
    let answered = b.clone();
    assert!(resubmit(&mut b).is_err() && answered == b);
    assert!(b.agent.messages.iter().all(|m| m.retry.is_none()));
    assert!(next(&b, t + 4).is_none());
}

#[test]
fn invalid_revision_does_not_consume_the_action_or_start_work() {
    let t = now();
    for scoped in [true, false] {
        let mut failed = board(t, true);
        if scoped {
            submit_case(&mut failed, "CI-3142", "請協助確認", t).unwrap();
        } else {
            submit(&mut failed, "CI-3142 請協助確認", t).unwrap();
        }
        let number = fail(&mut failed, t);
        let msg = failed.agent.messages.last().unwrap();
        assert!(msg.retry.as_ref().unwrap().company);
        let text = "CI-3142 進度如何？";
        let reject = |mut b: Board, input: &str| {
            let original = b.clone();
            assert!(submit_retry(&mut b, &number, input, t + 2).is_err());
            assert!(original == b);
        };
        for input in ["", "改問 REL-4827", "CI-3142 \u{0001}", &"字".repeat(901)] {
            reject(failed.clone(), input);
        }
        for change in [
            "closed",
            "unlisted",
            "other",
            "gone",
            "platform",
            "subscription",
            "busy",
            "expired",
        ] {
            let mut b = failed.clone();
            let c = b.cases.get_mut("CI-3142").unwrap();
            match change {
                "closed" => c.closed = true,
                "unlisted" => c.unlisted = true,
                "other" => c.assignee = "other".into(),
                "gone" => {
                    b.cases.remove("CI-3142");
                }
                "platform" => select_model(&mut b, "platform").unwrap(),
                "subscription" => b.model.company = false,
                "busy" => submit(&mut b, "下一題", t + 1).unwrap(),
                _ => {
                    for _ in 0..32 {
                        submit(&mut b, "工作總覽", t + 1).unwrap();
                    }
                }
            }
            reject(b, text);
        }
        let saved = serde_json::to_vec(&failed.agent).unwrap();
        let mut loaded = board(t, true);
        loaded.agent = serde_json::from_slice(&saved).unwrap();
        submit_retry(&mut loaded, &number, text, t + 2).unwrap();
        assert!(loaded.model.subscription && loaded.model.company);
        assert_eq!(loaded.model.scope.is_some(), scoped);
        fail(&mut loaded, t + 3);
        assert_eq!(
            loaded
                .agent
                .messages
                .iter()
                .filter(|m| m.retry.is_some())
                .count(),
            1
        );
    }
}

#[test]
fn valid_answers_and_withdrawn_evidence_are_not_retriable_failures() {
    let t = now();
    for kind in ["direct", "query", "stale", "manual", "platform"] {
        let mut b = board(t, false);
        if kind == "platform" {
            select_model(&mut b, "platform").unwrap();
        }
        let q = if kind == "manual" {
            "查 SOP"
        } else {
            "CI-3142 進度如何"
        };
        submit(&mut b, q, t).unwrap();
        let j = next(&b, t).unwrap();
        assert_eq!(
            claim(&mut b, &j).unwrap(),
            !matches!(kind, "manual" | "platform")
        );
        let mut reply = platform::local(&j).unwrap();
        reply.evidence.clear();
        if kind == "query" {
            reply.query = Some(ReadQuery::List(workspace::Query::Open));
        }
        if kind == "stale" {
            progress::delegated(&mut b, &j, None, t);
            b.model.progress.as_mut().unwrap().stale = true;
        }
        let supplied = matches!(kind, "direct" | "query" | "stale").then_some(reply);
        finish(&mut b, &j, supplied, t + 1);
        assert!(b.agent.messages.last().unwrap().retry.is_none(), "{kind}");
    }
}

#[test]
fn reassignment_after_revision_stops_an_unclaimed_or_late_answer() {
    let t = now();
    for scoped in [false, true] {
        let mut b = board(t, false);
        if scoped {
            submit_case(&mut b, "CI-3142", "進度", t).unwrap();
        } else {
            submit(&mut b, "CI-3142 進度", t).unwrap();
        }
        let number = fail(&mut b, t);
        submit_retry(&mut b, &number, "CI-3142 最新進度", t + 2).unwrap();
        let job = next(&b, t + 2).unwrap();
        for started in [true, false] {
            let mut current = b.clone();
            if started {
                assert!(claim(&mut current, &job).unwrap());
            }
            current.cases.get_mut("CI-3142").unwrap().assignee = "other".into();
            assert!(next(&current, t + 3).is_none());
            assert!(claim(&mut current, &job).is_err());
            crate::reconcile_board(&b, &mut current, t + 3, false);
            assert!(current.model.question.is_empty() && !current.model.subscription);
            let stopped = current.clone();
            finish(&mut current, &job, None, t + 4);
            assert!(current == stopped);
        }
    }
}

#[test]
#[ignore = "explicit operational terminology acceptance (known red)"]
fn operational_acceptance_retry_entries() {
    let mut failed = 0;
    for company in [false, true] {
        for scoped in [false, true] {
            for term in [
                "Azure token 更新失敗",
                "API key 輪替",
                "authorization 設定錯誤",
                "Kubernetes Secret 已過期",
            ] {
                let t = now();
                let mut b = board(t, company);
                if scoped {
                    submit_case(&mut b, "CI-3142", "請核對影響範圍", t).unwrap();
                } else {
                    submit(&mut b, "請核對服務影響範圍", t).unwrap();
                }
                let number = fail(&mut b, t);
                let result = submit_retry(&mut b, &number, &format!("請分析 {term}"), t + 2);
                let route = format!(
                    "retry/{}/{}/{}",
                    if company { "company" } else { "personal" },
                    if scoped { "case" } else { "general" },
                    term
                );
                if result.is_err() {
                    println!("FAIL dispatcher/{route} before model dispatch");
                    failed += 1;
                } else {
                    println!("UNVERIFIED dispatcher/{route} admitted; live answer not exercised");
                }
            }
        }
    }
    assert_eq!(failed, 0, "ordinary terminology retry acceptance failed");
}
