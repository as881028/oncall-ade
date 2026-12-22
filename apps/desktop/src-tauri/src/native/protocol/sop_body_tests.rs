use super::reference_tests::{check, draft, receipt};
use super::*;
fn body(n: usize) -> String {
    let mut s = "Review current service status. ".repeat(n / 30 + 1);
    s.truncate(n);
    s
}
fn run(output: Value, answer: Value) -> Result<Turn> {
    check(
        &receipt(
            "desk_manual",
            json!({"document":"release"}),
            output,
            true,
            answer,
        ),
        Some("OPS-401"),
    )
}
fn isolated(result: Result<Turn>) {
    if let Ok(turn) = result {
        assert!(!turn.conclusion.contains("需再確認部署條件"));
        assert!(!turn.next.contains("請提供版本"));
        assert!(turn.evidence.is_empty());
    }
}
#[test]
fn registered_sop_body_budget_keeps_analysis_current_quote_and_next() {
    for n in [4096, 14 * 1024, 16 * 1024, 24 * 1024, 32 * 1024] {
        let turn = run(
            json!({"result":body(n),"kb":"synthetic-manual-label"}),
            draft(),
        )
        .unwrap();
        assert!(turn.conclusion.contains("需再確認部署條件"));
        assert!(turn.conclusion.contains("待確認版本"));
        assert!(turn.next.contains("請提供版本"));
        assert!(turn.evidence.is_empty());
        assert!(!serde_json::to_string(&turn)
            .unwrap()
            .contains("synthetic-manual-label"));
        assert!(!turn
            .gaps
            .iter()
            .any(|s| s.contains("REF_FORMAT") || s.contains("REF_RESTRICTED")));
    }
}
#[test]
fn sop_body_scans_sensitive_and_encoded_tail_and_scope() {
    for tail in [
        "token=SYNTHETIC_VALUE",
        "%74%6f%6b%65%6e=SYNTHETIC_VALUE",
        r"\u0074oken=SYNTHETIC_VALUE",
        "OPS-402",
        "%4f%50%53%2d%34%30%32",
        "%FF",
    ] {
        isolated(run(json!({"result":body(24*1024)+tail}), draft()));
    }
    for tail in [" version %76%32", r" version \u0076\u0032"] {
        assert!(run(json!({"result":body(24*1024)+tail}), draft())
            .unwrap()
            .conclusion
            .contains("需再確認部署條件"));
    }
    assert!(check(
        &receipt(
            "desk_manual",
            json!({"id":"OPS-402"}),
            json!({"result":body(14*1024)}),
            true,
            draft()
        ),
        Some("OPS-401")
    )
    .is_err());
}
#[test]
fn sop_body_limits_and_exact_envelope_only() {
    for output in [
        json!({"result":body(32*1024+1)}),
        json!({"result":body(4096),"kb":"x".repeat(1025)}),
        json!({"result":{"text":body(4096)}}),
        json!({"result":[body(4096)]}),
        json!({"result":body(4096),"other":"extra"}),
        json!({"result":"{}"}),
        json!({"result":""}),
        json!({"result":body(4096),"kb":{"token":"SYNTHETIC_VALUE"}}),
        json!({"result":body(4096),"kb":"OPS-402"}),
    ] {
        isolated(run(output, draft()));
    }
    let mut duplicate = receipt(
        "desk_manual",
        json!({"document":"release"}),
        json!({}),
        true,
        draft(),
    );
    duplicate[1]["parts"][0]["state"]["output"] =
        json!(r#"{"result":"First synthetic text","result":"Second synthetic text"}"#);
    isolated(check(&duplicate, Some("OPS-401")));
    // Escaping can make the transport envelope exceed its own budget.
    isolated(run(json!({"result":"\n".repeat(14*1024)}), draft()));
    // Neither raw text nor an outer serialized string gets the larger limit.
    isolated(run(json!(body(14 * 1024)), draft()));
    isolated(run(
        json!(json!({"result":body(14*1024)}).to_string()),
        draft(),
    ));
    assert!(!sop_body::matches(&json!(
        "Synthetic output truncated; file pointer unavailable"
    )));
    assert!(!sop_body::matches(
        &json!({"path":"synthetic-file-pointer"})
    ));
}
#[test]
fn history_and_unregistered_sources_do_not_get_sop_role_or_limit() {
    let long = body(14 * 1024);
    isolated(check(
        &receipt(
            "desk_search",
            json!({"keywords":"release"}),
            json!({"result":long}),
            true,
            draft(),
        ),
        Some("OPS-401"),
    ));
    assert!(crate::privacy::check_text(&body(4097)).is_err());
    assert!(reference_privacy::check_text(&body(4097)).is_err());
    let rows = receipt(
        "unregistered",
        json!({"id":"OPS-401"}),
        json!({"result":body(14*1024)}),
        true,
        draft(),
    );
    let binding = Binding {
        session: "ses_1234".into(),
        message: "msg_1".into(),
        ..Default::default()
    };
    let env = Environment {
        agent: "ops".into(),
        model: "local/test".into(),
        ..Default::default()
    };
    let mut answer = inspect(&rows, &binding, &env).unwrap().0.unwrap();
    answer
        .constrain(&|s| !s.contains("OPS-402"), Some("OPS-401"))
        .unwrap();
    assert!(answer.history == History::None);
    assert!(answer.outputs.iter().all(|o| o.reference.is_none()));
}
#[test]
fn sop_body_and_metadata_cannot_be_copied_or_be_evidence() {
    for text in [body(100), body(14 * 1024), "synthetic-manual-label".into()] {
        let mut answer = draft();
        answer["conclusion"] = json!(text);
        answer["evidence"] = json!(["待確認版本", text]);
        isolated(run(
            json!({"result":if text=="synthetic-manual-label" {body(100)}else{text.clone()},"kb":"synthetic-manual-label"}),
            answer,
        ));
    }
    let mut answer = draft();
    answer["next"] = json!("token=SYNTHETIC_VALUE");
    assert!(run(json!({"result":body(14*1024)}), answer).is_err());
}

#[test]
fn sop_envelope_budget_remains_below_global_tool_receipt_limit() {
    let value = json!({"result":"\n".repeat(25 * 1024)});
    let envelope = value.to_string();
    assert!(envelope.len() > 48 * 1024 && envelope.len() < 65536);
    assert!(matches!(sop_body::classify(&value, &envelope, &|_| true, &mut Vec::new()), Some(History::Restricted)));
}

#[test]
fn sop_concept_phrases_keep_reference_analysis_but_never_become_evidence() {
    for text in [
        "Azure token 更新失敗",
        "API key 輪替",
        "authorization 設定錯誤",
        "Kubernetes Secret 已過期",
    ] {
        let turn = run(json!({"result":text,"kb":"synthetic"}), draft()).unwrap();
        assert!(turn.conclusion.contains("需再確認部署條件"));
        assert!(turn.next.contains("請提供版本"));
        assert!(turn.evidence.is_empty());
        assert!(!turn.gaps.iter().any(|g| g.contains("REF_RESTRICTED")));
    }
    for value in [
        "token=a",
        "%74oken=a",
        r"\u0074oken=a",
        "token 更新失敗，值=測試短值",
        "Authorization: Bearer synthetic",
        "glpat-syntheticValue",
        "token 機密短語",
        "secret 私人片語",
        "api_key 範例代碼",
    ] {
        isolated(run(json!({"result":body(24 * 1024)+value}), draft()));
        isolated(run(json!({"result":"Azure token 更新失敗","kb":value}), draft()));
    }
}

#[test]
fn registered_plain_sop_uses_same_prose_policy_with_existing_small_budget() {
    for text in ["Azure token 更新失敗", "API key 輪替", "authorization 設定錯誤", "Kubernetes Secret 已過期"] {
        let turn = run(json!(text), draft()).unwrap();
        assert!(turn.conclusion.contains("需再確認部署條件"), "{text}");
        assert!(turn.next.contains("請提供版本"));
        assert!(turn.evidence.is_empty());
    }
}

#[test]
fn plain_sop_keeps_size_scope_shape_privacy_and_reference_boundaries() {
    for raw in ["Azure token 更新失敗", "Azure %74oken 更新失敗", r"Azure \u0074oken 更新失敗",
        "API key 輪替。https://example.invalid/manual%20v2"] {
        assert!(matches!(observations::reference(observations::Reference::Sop, raw,
            Some(&json!({"document":"release"})), &|s| !s.contains("OPS-402"), &mut Vec::new()), Some(History::References)));
        let mut answer = draft();
        answer["conclusion"] = json!(raw);
        isolated(run(json!(raw), answer));
    }
    for raw in ["token=a", "token abc", "token 機密短語", "%74oken=a", r"\u0074oken=a",
        "Authorization: Bearer a", "secret 私人片語", "OPS-402 token 更新失敗",
        "https://user:fixture@example.invalid", "user@example.invalid", "token 更新失敗\u{0001}",
        "{malformed", "[malformed", "{\"document\":\"Azure token 更新失敗\"}"] {
        let result = run(json!(raw), draft());
        if let Ok(turn) = &result { assert!(!turn.conclusion.contains("需再確認部署條件"), "unexpected admission: {raw}"); }
        isolated(result);
    }
    let prefix = "Azure token 更新失敗。";
    let exact = format!("{prefix}{}", " ".repeat(4096-prefix.len()));
    assert!(run(json!(exact), draft()).unwrap().conclusion.contains("需再確認部署條件"));
    isolated(run(json!(format!("{exact} ")), draft()));
    for name in ["desk_spoof", "desk_search"] {
        let result = check(&receipt(name, json!({"document":"release"}), json!(prefix), true, draft()), Some("OPS-401"));
        if let Ok(turn) = result {
            assert!(!turn.evidence.iter().any(|text| text.contains(prefix)));
            assert!(!turn.conclusion.contains(prefix));
        }
    }
}
