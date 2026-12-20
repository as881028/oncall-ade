use super::*;

// The question names one ticket, but its existing investigation belongs to
// a linked alert. The model must never decide which of those IDs to display.
fn linked_case(t: u64) -> Board {
    let mut b = Board::default();
    b.kuma = Some(Default::default());
    b.unified = true;
    b.config.onboarded = true;
    prepare(&mut b, t);
    crate::kuma::apply(
        &mut b,
        Some(crate::kuma::Rows::from([(
            1,
            ("ade-payment".into(), Some(false)),
        )])),
        t,
    );
    crate::unified::update(
        &mut b,
        crate::unified::Sample {
            queue: Some(3),
            observations: Some(vec![]),
            tickets: Ok(vec![crate::unified::Ticket {
                id: "LAB-101".into(),
                updated: String::new(),
                activity: crate::unified::Activity::Absent,
                title: "測試付款服務無法存取".into(),
                service: "ade-payment".into(),
                env: "lab".into(),
                symptom: "availability".into(),
            }]),
        },
        t,
    );
    assert_eq!(crate::unified::root(&b.cases["LAB-101"]), "KUMA-1");
    assert_eq!(b.model.generation, 1);
    b.model.cloud_chat = true;
    b
}

#[test]
#[ignore = "Use tests/subscription-queries.cjs to generate and replay linked case queries"]
fn case_routing_contract() {
    let replies: Option<Vec<Value>> = std::env::var("ADE_QUERY_REPLIES")
        .ok()
        .map(|s| serde_json::from_str(&s).unwrap());
    let scenarios = [
        ("case_status", false, "LAB-101 那張查得怎麼樣了，還在跑嗎？"),
        (
            "case_status",
            true,
            "我剛才離開了一下，這張單現在處理到哪一步了？",
        ),
        (
            "delegate",
            false,
            "請對照 LAB-101 和 KUMA-1 的最新證據，查明服務異常的原因和仍缺的資料。",
        ),
        ("delegate", true, "請查最新的監控，付款服務現在恢復了嗎？"),
    ];
    if let Some(r) = &replies {
        assert_eq!(r.len(), scenarios.len());
    }
    for (index, (expected, scoped, q)) in scenarios.into_iter().enumerate() {
        let t = now();
        let mut b = linked_case(t);
        if scoped {
            dispatch::submit_case(&mut b, "LAB-101", q, t).unwrap();
        } else {
            dispatch::submit(&mut b, q, t).unwrap();
        }
        let mut job = next(&b, t).unwrap();
        assert!(claim(&mut b, &job).unwrap());
        job.input["single"] = json!(true);
        assert_eq!(job.input["worker"], "correlation");
        assert_eq!(job.input["sources"].as_object().unwrap().len(), 2);
        validate(&job.input).unwrap();
        let Some(r) = &replies else {
            println!("ADE query {}", json!({"expected":expected,"job":job.input}));
            continue;
        };
        let reply = serde_json::from_value(r[index].clone()).unwrap();
        let cases = b.cases.clone();
        finish(&mut b, &job, Some(reply), t + 1);
        let m = b.agent.messages.last().unwrap();
        assert_eq!(m.question, job.input["question"]);
        assert!(m.sent.is_some() && m.page.is_none());
        if expected == "case_status" {
            assert!(m.case_status && m.topics == ["LAB-101"]);
            assert!(m.evidence.is_empty() && m.advice.is_none());
            println!(
                "ADE card {}",
                json!({
                    "model":b.model, "cases":b.cases, "agent":{"messages":[m]}, "unified":b.unified,
                    "sample":b.sample, "unknown":b.unknown, "now":t + 1
                })
            );
        } else {
            assert!(!m.case_status && m.evidence.len() == 2 && m.topics.len() == 2);
        }
        assert!(b.cases == cases && b.pending.is_empty() && b.model.question.is_empty());
        assert_eq!(b.model.generation, 1);
        println!("PASS host {expected} #{}", index + 1);
    }
}

// Only synthetic jobs cross into the separate, opt-in subscription runner.
// Neither the request generator nor replay can contact a provider.
#[test]
#[ignore = "Use tests/subscription-queries.cjs to generate and replay model queries"]
fn routing_contract() {
    let replies: Option<Vec<Value>> = std::env::var("ADE_QUERY_REPLIES")
        .ok()
        .map(|s| serde_json::from_str(&s).unwrap());
    let scenarios = [
        (
            "unfinished_edits",
            "剛被一通電話打斷，我有哪些工單的覆核筆記或回覆稿還沒寫完？想接著編輯。",
        ),
        (
            "attention",
            "請按輕重緩急列出目前所有需要我手動處理的待辦。",
        ),
        (
            "return_view",
            "哪些工單已經覆核好，可以交回報單人了？請列出完整清單。",
        ),
        (
            "first_task",
            "我回來了。先做哪件最要緊？也想一起看還沒讀的待辦和我改到一半的回覆。",
        ),
        ("investigations", "還有哪些單在查？"),
        ("investigations", "剛才查的單，結果出來了嗎？"),
        ("investigations", "這批查完，哪些還要我處理？"),
    ];
    if let Some(r) = &replies {
        assert_eq!(r.len(), scenarios.len());
    }
    for (index, (expected, question)) in scenarios.into_iter().enumerate() {
        let mut b = Board::default();
        b.model.enabled = true;
        b.model.cloud_chat = true;
        b.unknown = false;
        dispatch::submit(&mut b, question, 100).unwrap();
        let mut job = next(&b, 100).expect("must reach the main agent");
        assert!(claim(&mut b, &job).unwrap());
        assert!(job.manual.is_none() && job.topics.is_empty());
        job.input["single"] = json!(true);
        assert_eq!(job.input["required"], json!([]));
        assert_eq!(job.input["sources"], json!({}));
        assert_eq!(job.input["context"], "");
        validate(&job.input).unwrap();
        let Some(r) = &replies else {
            println!("ADE query {}", json!({"expected":expected,"job":job.input}));
            continue;
        };
        let reply: Reply = serde_json::from_value(r[index].clone()).unwrap();
        finish(&mut b, &job, Some(reply), 101);
        let m = b.agent.messages.last().unwrap();
        assert_eq!(m.question, question);
        assert!(match expected {
            "unfinished_edits" => m.unfinished_edits && m.page.is_none(),
            "return_view" => m.return_view && m.page.is_none(),
            "first_task" => m.first_task && m.page.is_none(),
            "investigations" => m.investigations && m.page.is_none(),
            "attention" => m.page == Some((workspace::Query::Attention, 0)),
            _ => false,
        });
        assert!(next(&b, 102).is_none() && b.pending.is_empty() && !b.model.subscription);
        println!("PASS host {expected} #{}", index + 1);
    }
}
