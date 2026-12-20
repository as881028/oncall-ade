use super::*;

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
