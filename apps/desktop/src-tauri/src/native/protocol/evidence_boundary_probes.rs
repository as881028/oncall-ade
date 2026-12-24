use super::*;
#[test]
fn boundary_probe_preserves_exact_quote_identity() {
    for text in [
        "Azure token 更新失敗",
        "API key 輪替",
        "authorization 設定錯誤",
        "Kubernetes Secret 已過期",
    ] {
        let mut observed = observations::Observations::default();
        observed.add(&json!({"key":"OPS-401","status":text}).to_string());
        assert!(observed.matches(text));
        crate::privacy::check_text(text).unwrap();
        assert!(!observed.matches(&format!("{text} fabricated")));
    }
}

#[test]
fn unverified_replies_keep_original_fields_without_forging_proofs() {
    for text in [
        "token=a",
        "secret 私人片語",
        "Authorization: Bearer fixture",
        "OAuth token 自動更新失敗。",
        "password reset",
        "user@example.invalid",
        "https://example.invalid",
        "輸出：   Ａ\nB\t 說明",
    ] {
        let rows = reference_tests::receipt(
            "desk_catalog",
            json!({"query":"service"}),
            json!({"extra":text}),
            false,
            json!({"conclusion":text,"gaps":[text],"next":text,"evidence":[text]}),
        );
        let turn = reference_tests::check(&rows, Some("OPS-401")).unwrap();
        assert_eq!(turn.conclusion, text);
        assert!(turn.gaps.iter().any(|gap| gap == text));
        assert_eq!(turn.next, text);
        assert!(turn.proofs.is_empty() && turn.evidence.is_empty());
        let mut forged = serde_json::to_value(turn).unwrap();
        forged["transient_reply"] = json!({"answer":text});
        forged["proofs"] = json!([{"case_id":"OPS-401","text":text}]);
        let restored: Turn = serde_json::from_value(forged).unwrap();
        assert!(restored.proofs.is_empty() && restored.evidence.is_empty());
    }
    for text in ["x\u{0001}".to_owned(), "字".repeat(4097)] {
        let rows = reference_tests::receipt(
            "desk_ticket",
            json!({"id":"OPS-401"}),
            json!({"status":"正常"}),
            false,
            json!({"conclusion":text,"evidence":["正常"]}),
        );
        let turn = reference_tests::check(&rows, Some("OPS-401")).unwrap();
        assert!(turn.evidence_only && turn.next.is_empty());
        assert_eq!(turn.evidence, ["正常"]);
        assert!(turn.proofs.iter().any(|p| p.covers("OPS-401", "正常")));
        assert!(!turn.conclusion.contains(&text));
    }
}

#[test]
fn reference_roles_stay_reference_only_outside_ticket_turns() {
    for (tool, output) in [
        ("desk_manual", json!({"result":"token=manual"})),
        (
            "desk_search",
            json!({"results":[{"key":"ARCH-901","summary":"token=manual"}]}),
        ),
    ] {
        let rows = reference_tests::receipt(
            tool,
            json!({"query":"manual"}),
            output,
            false,
            json!({"conclusion":"token=manual","evidence":["token=manual","231ms"]}),
        );
        let binding = Binding {
            session: "ses_1234".into(),
            message: "msg_1".into(),
            ..Default::default()
        };
        let env = Environment {
            reference_tools: [
                ("desk_manual".into(), "sop".into()),
                ("desk_search".into(), "history".into()),
            ]
            .into(),
            agent: "ops".into(),
            model: "local/test".into(),
            ..Default::default()
        };
        for sources in [vec![], vec!["監控 · 231ms".into()]] {
            let poll = Poll::bind(&rows, &binding, &env).unwrap();
            let raw = poll.parts.as_ref().unwrap().concat();
            assert_eq!(
                raw,
                rows[1]["parts"].as_array().unwrap().last().unwrap()["text"]
            );
            let mut answer = poll.inspect(Some(raw)).unwrap().0.unwrap();
            answer.constrain(&|_| true, None).unwrap();
            let turn = answer
                .scoped_turn("比較", 1, Some(&sources), None, &|_| true)
                .unwrap();
            assert!(turn.evidence.is_empty() && turn.proofs.is_empty());
        }
    }
}

#[test]
fn inline_history_is_reference_only_even_without_a_known_foreign_id() {
    for row in [
        json!({"summary":"unbound"}),
        json!({"key":"ARCH-999","summary":"unbound"}),
    ] {
        for output in [
            json!({"key":"OPS-401","status":"current","history":[row]}),
            json!({"structuredContent":{"status":"current","history":[row]}}),
        ] {
            let rows = reference_tests::receipt(
                "desk_ticket",
                json!({"id":"OPS-401"}),
                output,
                false,
                json!({"conclusion":"unbound","evidence":["current","unbound"],"next":"draft"}),
            );
            let turn = reference_tests::check(&rows, Some("OPS-401")).unwrap();
            assert!(turn.evidence.is_empty() && turn.proofs.is_empty());
            assert!(!turn.conclusion.contains("unbound") && !turn.next.contains("draft"));
        }
    }
}

#[test]
fn related_only_result_never_certifies_a_draft_beside_an_independent_reading() {
    for (output, related) in [
        (json!({"history":[{"summary":"earlier record"}]}), true),
        (
            json!({"structuredContent":{"relatedTickets":[{"summary":"earlier record"}]}}),
            true,
        ),
        (
            json!({"data":{"changelog":[{"text":"earlier record"}]}}),
            true,
        ),
        (json!({"opaque":[{"summary":"earlier record"}]}), false),
        (json!({"history":[]}), false),
    ] {
        let rows = reference_tests::receipt(
            "desk_catalog",
            json!({"id":"OPS-401"}),
            output,
            true,
            json!({"conclusion":"draft","evidence":["待確認版本","earlier record"]}),
        );
        let turn = reference_tests::check(&rows, Some("OPS-401")).unwrap();
        if related {
            assert!(turn.conclusion.contains("待確認版本") && !turn.conclusion.contains("draft"));
            assert!(turn.proofs.is_empty() && turn.evidence.is_empty());
        } else {
            assert_eq!(turn.conclusion, "draft");
            assert_eq!(turn.evidence, ["待確認版本"]);
        }
    }
}

#[test]
fn direct_sop_keeps_analysis_and_next_without_ticket_evidence() {
    let rows = reference_tests::receipt(
        "desk_manual",
        json!({"query":"manual"}),
        json!({"result":"password expiry 檢查。合成手冊建議核對變更時序及服務健康。"}),
        false,
        json!({"conclusion":"核對 password expiry 檢查的變更時序","evidence":[],"gaps":["手冊參考"],"next":"核對部署時間"}),
    );
    let binding = Binding {
        session: "ses_1234".into(),
        message: "msg_1".into(),
        ..Default::default()
    };
    let env = Environment {
        reference_tools: [("desk_manual".into(), "sop".into())].into(),
        agent: "ops".into(),
        model: "local/test".into(),
        ..Default::default()
    };
    let poll = Poll::bind(&rows, &binding, &env).unwrap();
    let raw = poll.parts.as_ref().unwrap().concat();
    let mut answer = poll.inspect(Some(raw)).unwrap().0.unwrap();
    answer.constrain(&|_| true, None).unwrap();
    let turn = answer
        .scoped_turn("查 SOP", 1, Some(&[]), None, &|_| true)
        .unwrap();
    assert_eq!(turn.conclusion, "核對 password expiry 檢查的變更時序");
    assert_eq!(turn.next, "核對部署時間");
    assert!(turn.gaps.iter().any(|s| s == "手冊參考"));
    assert!(turn.evidence.is_empty() && turn.proofs.is_empty());
}
