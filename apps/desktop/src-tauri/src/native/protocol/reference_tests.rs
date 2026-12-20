use super::*;

fn receipt(name: &str, input: Value, output: Value, current: bool, answer: Value) -> Value {
    let mut parts = vec![
        json!({"type":"tool","sessionID":"ses_1234","messageID":"msg_2","tool":name,
        "state":{"status":"completed","input":input,"output":output.to_string()}}),
    ];
    if current {
        parts.push(json!({"type":"tool","sessionID":"ses_1234","messageID":"msg_2","tool":"desk_ticket",
            "state":{"status":"completed","input":{"id":"OPS-401"},"output":{"key":"OPS-401","status":"待確認版本"}}}));
    }
    parts.push(
        json!({"type":"tool","sessionID":"ses_1234","messageID":"msg_2","tool":"desk_catalog",
        "state":{"status":"error","input":{"id":"OPS-401"},"error":"無回應"}}),
    );
    parts.push(
        json!({"type":"text","sessionID":"ses_1234","messageID":"msg_2","text":answer.to_string()}),
    );
    json!([{"info":{"id":"msg_1","sessionID":"ses_1234","role":"user"}},
        {"info":{"id":"msg_2","role":"assistant","parentID":"msg_1","sessionID":"ses_1234",
        "providerID":"local","modelID":"test","agent":"ops","finish":"stop","time":{"completed":1}},"parts":parts}])
}
fn check(rows: &Value, ticket: Option<&str>) -> Result<Turn> {
    let binding = Binding {
        session: "ses_1234".into(),
        message: "msg_1".into(),
        ..Default::default()
    };
    let env = Environment {
        reference_tools: [
            ("desk_search".into(), "history".into()),
            ("desk_manual".into(), "sop".into()),
        ]
        .into(),
        agent: "ops".into(),
        model: "local/test".into(),
        ..Default::default()
    };
    let mut answer = inspect(rows, &binding, &env)?.0.unwrap();
    let within = |s: &str| !s.contains("OPS-402");
    answer.constrain(&within, ticket)?;
    answer.scoped_turn("請查案", 1, None, &within)
}

fn search() -> Value {
    json!({"kb":{"area":"release"},"result":{"results":[{"key":"OPS-402","summary":"舊環境已豁免"}]}})
}
fn draft() -> Value {
    json!({"conclusion":"需再確認部署條件","evidence":["待確認版本","舊環境已豁免"],"next":"回覆草稿：請提供版本"})
}

#[test]
fn keyword_history_does_not_erase_the_current_answer() {
    let rows = receipt(
        "desk_search",
        json!({"keywords":"release"}),
        search(),
        true,
        draft(),
    );
    let turn = check(&rows, Some("OPS-401")).unwrap();
    assert!(turn.conclusion.contains("需再確認部署條件"));
    assert!(turn.conclusion.contains("待確認版本"));
    assert!(turn.next.contains("請提供版本"));
    assert!(turn.gaps.iter().any(|g| g.contains("部分工具")));
    assert!(turn.evidence.is_empty());
    let stored = serde_json::to_string(&turn).unwrap();
    assert!(!stored.contains("OPS-402") && !stored.contains("舊環境已豁免"));
}

#[test]
fn reference_roles_are_exact_and_only_relax_single_ticket_outputs() {
    for (name, input, output, scope) in [
        (
            "other_search",
            json!({"keywords":"release"}),
            search(),
            Some("OPS-401"),
        ),
        (
            "Desk_Search",
            json!({"keywords":"release"}),
            search(),
            Some("OPS-401"),
        ),
        ("desk_search", json!({"keywords":"release"}), search(), None),
        (
            "desk_search",
            json!({"keywords":"OPS-402"}),
            search(),
            Some("OPS-401"),
        ),
        (
            "desk_manual",
            json!({"key":"OPS-402"}),
            search(),
            Some("OPS-401"),
        ),
        (
            "desk_search",
            json!({"query":"release"}),
            json!({"key":"OPS-402","summary":"舊環境已豁免"}),
            Some("OPS-401"),
        ),
        (
            "desk_search",
            json!({"keywords":"release"}),
            json!({"result":{"issueKey":"OPS-402","results":[]}}),
            Some("OPS-401"),
        ),
    ] {
        assert!(
            check(&receipt(name, input, output, true, draft()), scope).is_err(),
            "{name}"
        );
    }
}

#[test]
fn reference_only_or_unknown_details_never_support_model_text() {
    for (current, output) in [
        (false, search()),
        (
            false,
            json!({"results":[{"key":"OPS-401","summary":"待確認版本"}]}),
        ),
        (
            true,
            json!({"results":[{"key":"OPS-402","summary":"前次案例","description":"詳細資料"}]}),
        ),
        (true, json!({"other":"OPS-402"})),
        (
            true,
            json!({"results":[{"key":"OPS-402","summary":"內含敏感資料","token":"private_fixture"}]}),
        ),
    ] {
        let mut suggestion = draft();
        suggestion["conclusion"] = json!("需再確認部署條件 private_fixture");
        let rows = receipt(
            "desk_search",
            json!({"keywords":"release"}),
            output,
            current,
            suggestion,
        );
        let turn = check(&rows, Some("OPS-401")).unwrap();
        assert!(turn.evidence.is_empty());
        assert_eq!(turn.conclusion.contains("待確認版本"), current);
        let stored = serde_json::to_string(&turn).unwrap();
        for forbidden in [
            "需再確認部署條件",
            "請提供版本",
            "OPS-402",
            "private_fixture",
        ] {
            assert!(!stored.contains(forbidden));
        }
    }
}

#[test]
fn manual_is_never_proof_even_without_ticket_ids() {
    for text in ["舊環境已豁免", "請參考 OPS-402 的審核步驟"] {
        let rows = receipt(
            "desk_manual",
            json!({"document":"release"}),
            json!(text),
            true,
            draft(),
        );
        let turn = check(&rows, Some("OPS-401")).unwrap();
        assert!(turn.evidence.is_empty());
        assert!(turn.conclusion.contains("需再確認部署條件"));
        assert!(!turn.conclusion.contains("舊環境已豁免"));
        assert!(turn.gaps.iter().any(|s| s.contains("SOP")));
    }
}

#[test]
fn unrecognized_output_cannot_hide_a_completed_reference() {
    for invalid in [Value::Null, json!(50), json!(false)] {
        let mut rows = receipt(
            "desk_search",
            json!({"keywords":"release"}),
            search(),
            true,
            draft(),
        );
        rows[1]["parts"][0]["state"]["output"] = invalid;
        let turn = check(&rows, Some("OPS-401")).unwrap();
        assert!(turn.evidence.is_empty());
        assert!(turn.conclusion.contains("待確認版本"));
        assert!(!turn.conclusion.contains("需再確認部署條件"));
    }
}

#[test]
fn copied_search_summary_keeps_only_current_quotes() {
    for field in ["conclusion", "next", "gaps"] {
        let mut reply = draft();
        let copy = "注意，舊環境已豁免。";
        reply[field] = if field == "gaps" {
            json!([copy])
        } else {
            json!(copy)
        };
        let rows = receipt(
            "desk_search",
            json!({"keywords":["release"]}),
            search(),
            true,
            reply,
        );
        let turn = check(&rows, Some("OPS-401")).unwrap();
        assert!(turn.evidence.is_empty() && turn.conclusion.contains("待確認版本"));
        assert!(!serde_json::to_string(&turn).unwrap().contains(copy));
    }
}

#[test]
fn foreign_ids_in_free_text_do_not_erase_safe_current_readings() {
    let mut reply = draft();
    reply["next"] = json!("請沿用 OPS-402 的決議");
    let rows = receipt(
        "desk_search",
        json!({"query":"release"}),
        search(),
        true,
        reply,
    );
    let turn = check(&rows, Some("OPS-401")).unwrap();
    assert!(turn.evidence.is_empty());
    assert!(turn.conclusion.contains("待確認版本"));
    assert!(!serde_json::to_string(&turn).unwrap().contains("OPS-402"));
}

#[test]
fn short_ranked_hits_do_not_require_changing_the_search_service() {
    let hit = json!({"key":"OPS-402","summary":"舊環境已豁免","score":0.8,"rank":1});
    for body in [
        json!([hit]),
        json!({"results":[hit]}),
        json!({"result":{"results":[hit]}}),
    ] {
        let rows = receipt(
            "desk_search",
            json!({"keywords":"release"}),
            body,
            true,
            draft(),
        );
        let turn = check(&rows, Some("OPS-401")).unwrap();
        assert!(turn.conclusion.contains("需再確認部署條件"));
        assert!(turn.evidence.is_empty());
    }
}
