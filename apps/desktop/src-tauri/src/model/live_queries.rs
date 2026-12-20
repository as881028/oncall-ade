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
    replay_linked(&scenarios, |_| {
        let t = now();
        (linked_case(t), t)
    });
}

#[test]
#[ignore = "Use tests/subscription-queries.cjs to replay follow-up questions"]
fn reply_routing_contract() {
    let scenarios = [
        ("case_status", true, "我回覆後有人留言嗎？"),
        (
            "case_status",
            false,
            "LAB-101 我已經回過了，現在還在等嗎？什麼時候跟進？",
        ),
        (
            "delegate",
            true,
            "請讀一下對方最新一則留言的原文，結合監控證據判斷付款失敗的影響範圍。",
        ),
    ];
    replay_replies(&scenarios);
}

#[test]
#[ignore = "Use tests/subscription-queries.cjs to replay public comment requests"]
fn comment_routing_contract() {
    let scenarios = [
        (
            "case_status",
            false,
            "幫我把 LAB-101 對方剛補的留言打開，我想自己看。",
        ),
        (
            "case_status",
            true,
            "我想看回覆之後，對方最近一次留言的原文。",
        ),
        ("case_status", true, "那他最後又說了什麼？"),
        (
            "delegate",
            false,
            "看完 LAB-101 的最新留言，請對照監控幫我判斷還有誰無法付款，以及接下來怎麼處理。",
        ),
    ];
    replay_replies(&scenarios);
}

fn replay_replies(scenarios: &[(&str, bool, &str)]) {
    replay_linked(scenarios, |index| {
        // Fixed source times keep the synthetic jobs identical across builds.
        let t = 1_797_678_020;
        let mut b = linked_case(t - 15);
        let up = || {
            Some(crate::kuma::Rows::from([(
                1,
                ("ade-payment".into(), Some(true)),
            )]))
        };
        crate::kuma::apply(&mut b, up(), t - 10);
        let ticket = b.cases.get_mut("LAB-101").unwrap();
        ticket.source_version = "2026-12-19T11:00:10Z".into();
        ticket.contact = Some(crate::review::Contact {
            at: t - 8,
            next: Some(t + 892),
            stopped_follow: false,
        });
        let before = b.clone();
        // Exercise a full poll so that both the host and the actual card
        // can check freshness and the lifetime of the read permission.
        crate::kuma::apply(&mut b, up(), t);
        if index != 1 {
            let ticket = &b.cases["LAB-101"];
            let row = crate::unified::Ticket {
                id: ticket.id.clone(),
                service: ticket.service.clone(),
                env: ticket.env.clone(),
                title: ticket.title.clone(),
                symptom: "availability".into(),
                updated: "2026-12-19T11:00:19Z".into(),
                activity: crate::unified::Activity::OtherPublic {
                    from: ticket.source_version.clone(),
                    at: t - 3,
                    end: t - 1,
                },
            };
            crate::unified::update(
                &mut b,
                crate::unified::Sample {
                    queue: Some(3),
                    observations: Some(vec![]),
                    tickets: Ok(vec![row]),
                },
                t,
            );
        }
        crate::reconcile_board(&before, &mut b, t, false);
        let c = &b.cases["LAB-101"];
        assert_eq!(c.reply_comment.is_some(), index != 1);
        assert_eq!(c.comment_epoch.is_some(), index != 1);
        assert_eq!(c.followup().is_some(), index == 1);
        (b, t)
    });
}

fn replay_linked(scenarios: &[(&str, bool, &str)], setup: impl Fn(usize) -> (Board, u64)) {
    let replies: Option<Vec<Value>> = std::env::var("ADE_QUERY_REPLIES")
        .ok()
        .map(|s| serde_json::from_str(&s).unwrap());
    if let Some(r) = &replies {
        assert_eq!(r.len(), scenarios.len());
    }
    for (index, &(expected, scoped, q)) in scenarios.iter().enumerate() {
        let (mut b, t) = setup(index);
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
                    "sample":b.sample, "kuma":b.kuma, "unknown":b.unknown, "now":t + 1,
                    "jira_error":b.jira_error, "monitor_error":b.monitor_error
                })
            );
        } else {
            assert!(!m.case_status && m.evidence.len() == 2 && m.topics.len() == 2);
            // The impact question still dispatches. A current comment can
            // be inspected separately from the evidence the worker saw.
            let preview = control::answer_comment(&b, m, t + 1);
            assert_eq!(
                preview.as_deref(),
                b.cases["LAB-101"].reply_comment.as_ref().map(|_| "LAB-101")
            );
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
