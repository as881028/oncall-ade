use super::reference_tests::{assert_current_quote, check, draft, receipt};
use super::*;
fn body(n: usize) -> String {
    let mut s = "Review current service status. ".repeat(n / 30 + 1);
    s.truncate(n);
    s
}
fn run(output: Value, answer: Value) -> Candidate<Turn> {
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
#[track_caller]
fn isolated(result: Candidate<Turn>) {
    // An explicit foreign case can still reject the whole turn.
    if let Ok(turn) = result {
        assert_current_quote(&turn);
        assert!(
            turn.gaps
                .iter()
                .any(|s| s.contains("REF_") || s.contains("參考來源查詢失敗")),
            "{:?}",
            turn.gaps
        );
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
        assert_current_quote(&turn);
        assert!(!serde_json::to_string(&turn)
            .unwrap()
            .contains("synthetic-manual-label"));
        assert!(!turn
            .gaps
            .iter()
            .any(|s| s.contains("REF_FORMAT") || s.contains("REF_RESTRICTED")));
    }
}
// The document can contain an example assignment. The adopted analysis
// must be identical to the control, with no SOP text in any saved field.
fn context_only(document: Value) {
    let control = run(json!({"result":"請核對版本"}), draft()).unwrap();
    let mut turn = run(document, draft()).unwrap();
    assert_current_quote(&turn);
    assert!(turn.gaps.iter().any(|s| s.contains("SOP 只供參考")));
    turn.at = control.at;
    assert_eq!(
        serde_json::to_value(turn).unwrap(),
        serde_json::to_value(control).unwrap()
    );
}

#[test]
fn sop_examples_are_context_only_and_cannot_select_a_ticket() {
    for tail in [
        "token=SYNTHETIC_VALUE",
        "%74%6f%6b%65%6e=SYNTHETIC_VALUE",
        r"\u0074oken=SYNTHETIC_VALUE",
        "OPS-402",
        "%4f%50%53%2d%34%30%32",
    ] {
        context_only(json!({"result":body(24*1024)+tail}));
    }
    context_only(json!({"result":body(24*1024)+"%FF"}));
    for tail in [" version %76%32", r" version \u0076\u0032"] {
        let turn = run(json!({"result":body(24*1024)+tail}), draft()).unwrap();
        assert_current_quote(&turn);
        assert!(!turn.gaps.iter().any(|s| s.contains("REF_")));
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
        json!({"result":body(4096),"kb":{"token":"SYNTHETIC_VALUE\u{1}"}}),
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
    assert!(!sop_body::short_text(&body(4097), 4096));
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
    let turn = run(json!({"result":body(14*1024)}), answer).unwrap();
    assert_current_quote(&turn);
    assert!(!serde_json::to_string(&turn)
        .unwrap()
        .contains("token=SYNTHETIC_VALUE"));
}

#[test]
fn sop_envelope_budget_remains_below_global_tool_receipt_limit() {
    let value = json!({"result":"\n".repeat(25 * 1024)});
    let envelope = value.to_string();
    assert!(envelope.len() > 48 * 1024 && envelope.len() < 65536);
    assert!(matches!(
        sop_body::classify(
            &value,
            &envelope,
            Scope {
                text: &|_| true,
                target: &|_| true
            },
            &mut Vec::new()
        ),
        Some(History::Restricted)
    ));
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
        assert_current_quote(&turn);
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
        context_only(json!({"result":body(24 * 1024)+value}));
        context_only(json!({"result":"Azure token 更新失敗","kb":value}));
    }
}

#[test]
fn registered_plain_sop_is_reference_only_with_existing_small_budget() {
    for text in [
        "Azure token 更新失敗",
        "API key 輪替",
        "authorization 設定錯誤",
        "Kubernetes Secret 已過期",
    ] {
        let turn = run(json!(text), draft()).unwrap();
        assert_current_quote(&turn);
        assert!(!turn.gaps.iter().any(|s| s.contains("REF_")));
    }
}

#[test]
fn plain_sop_keeps_size_scope_shape_and_reference_boundaries() {
    for raw in [
        "Azure token 更新失敗",
        "Azure %74oken 更新失敗",
        r"Azure \u0074oken 更新失敗",
        "API key 輪替。https://example.invalid/manual%20v2",
    ] {
        assert!(matches!(
            observations::reference(
                observations::Reference::Sop,
                raw,
                Some(&json!({"document":"release"})),
                Scope {
                    text: &|s| !s.contains("OPS-402"),
                    target: &|id| id == "OPS-401"
                },
                &mut Vec::new(),
                &mut Vec::new()
            ),
            Some(History::References)
        ));
        let mut answer = draft();
        answer["conclusion"] = json!(raw);
        isolated(run(json!(raw), answer));
    }
    for raw in [
        "token=a",
        "token abc",
        "token 機密短語",
        "%74oken=a",
        r"\u0074oken=a",
        "Authorization: Bearer a",
        "secret 私人片語",
        "https://user:fixture@example.invalid",
        "user@example.invalid",
        "OPS-402 token 更新失敗",
        "{malformed",
        "[malformed",
    ] {
        context_only(json!(raw));
    }
    for raw in [
        "token 更新失敗\u{0001}",
        "{\"document\":\"Azure token 更新失敗\"}",
    ] {
        let result = run(json!(raw), draft());
        if let Ok(turn) = &result {
            assert!(
                !turn.conclusion.contains("需再確認部署條件"),
                "unexpected admission: {raw}"
            );
        }
        isolated(result);
    }
    let prefix = "Azure token 更新失敗。";
    let exact = format!("{prefix}{}", " ".repeat(4096 - prefix.len()));
    let turn = run(json!(exact), draft()).unwrap();
    assert_current_quote(&turn);
    assert!(!turn.gaps.iter().any(|s| s.contains("REF_")));
    isolated(run(json!(format!("{exact} ")), draft()));
    for name in ["desk_spoof", "desk_search"] {
        let result = check(
            &receipt(
                name,
                json!({"document":"release"}),
                json!(prefix),
                true,
                draft(),
            ),
            Some("OPS-401"),
        );
        if let Ok(turn) = result {
            assert!(!turn.evidence.iter().any(|text| text.contains(prefix)));
            assert!(!turn.conclusion.contains(prefix));
        }
    }
}

#[test]
fn registered_sop_wording_keeps_current_analysis() {
    let examples = [
        ("control", "請核對服務版本"),
        ("template", "private-token: xxxxxx"),
        ("example", "curl -H 'Authorization: Bearer <example token>'"),
        ("encoded", "參閱 %74oken 與 %40latest"),
        ("chat", "https://chat.example.invalid/l/message/19:abc@thread.tacv2/1730000000000"),
        ("token", "申請 API token"),
        ("secret", "啟用 detect secret 功能"),
        ("header", "Authorization: Bearer <example token>"),
        ("password", "從 vault 取得密碼"),
        ("git", "git clone https://*****:*****@host.example.invalid/demo"),
        ("component", "component@-latest"),
        ("template-ref", "templates/build@demo"),
        ("mention", "@@developer 和 @helper.bot"),
        ("password-expiry", "執行 password expiry 檢查"),
        ("secret-stage", "CI secret detect stage"),
        ("placeholder", "依文件取得 <your example token>"),
        ("timestamp", "Teams 訊息 1730000000000"),
        ("url", "https://kb.example.invalid/guides/abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"),
    ];
    let mut failures = Vec::new();
    for (name, text) in examples {
        let list = json!([{"key":"ARCH-901", "summary":text}]);
        for (shape, output) in [
            ("body", json!({"result":text,"kb":"guide"})),
            ("plain", json!(text)),
            ("list", list.clone()),
            ("results", json!({"results":list})),
            ("nested", json!({"result":{"results":list}})),
        ] {
            let kept = run(output, draft()).is_ok_and(|turn| {
                assert_current_quote(&turn);
                !turn.gaps.iter().any(|s| s.contains("REF_"))
                    && !serde_json::to_string(&turn).unwrap().contains(text)
            });
            if !kept {
                failures.push((shape, name));
            }
        }
    }
    assert!(
        failures.is_empty(),
        "SOP lost the current answer: {failures:?}"
    );
}

#[test]
fn registered_sop_lists_check_each_row_and_the_remaining_metadata() {
    let exact = format!("token{}", " ".repeat(1019));
    let rows = json!([{"key":"ARCH-901", "summary":exact, "rank":1}]);
    context_only(json!({"results":rows, "kb":"guide"}));
    context_only(json!({"results":[{"key":"ARCH-901", "summary":"token %FF"}]}));
    context_only(json!({"results":rows, "kb":{"token":"SYNTHETIC"}}));
    context_only(json!({"results":[{"key":"ARCH-901", "summary":"token %4fPS-402"}]}));
    context_only(json!({"results":[{"key":"ARCH-901", "summary":"token"},
                           {"key":"ARCH-902", "summary":"token OPS-402"}]}));
    for bad in [
        json!({"results":rows, "kb":{"token":"SYNTHETIC\u{1}"}}),
        json!({"results":rows, "kb":"OPS-402"}),
        json!({"results":[{"key":"ARCH-901", "summary":"token", "content":"extra"}]}),
        json!({"results":[{"key":"ARCH-901", "summary":format!("{exact}x")}]}),
    ] {
        isolated(run(bad, draft()));
    }
}

#[test]
fn registered_sop_examples_never_supply_current_evidence_or_a_copied_conclusion() {
    let wording = "請參閱部署流程第七節";
    for output in [
        json!({"result":wording}),
        json!(wording),
        json!({"results":[{"key":"ARCH-901", "summary":wording}]}),
    ] {
        let mut reply = draft();
        reply["evidence"] = json!([wording]);
        let turn = run(output.clone(), reply.clone()).unwrap();
        assert!(turn.proofs.is_empty() && turn.evidence.is_empty());
        assert!(!serde_json::to_string(&turn).unwrap().contains(wording));
        reply["conclusion"] = json!(wording);
        let turn = run(output, reply).unwrap();
        assert!(turn.proofs.is_empty() && turn.evidence.is_empty());
        assert!(!serde_json::to_string(&turn).unwrap().contains(wording));
        assert!(!turn.next.contains("請提供版本"));
    }
}

#[test]
fn registered_sop_preserves_numeric_text_and_bracketed_headlines() {
    for text in ["1730000000000", "20261222", "%31%32%33"] {
        context_only(json!(text));
        context_only(json!({"result": text}));
        context_only(json!([{"key":"ARCH-901","summary":text}]));
    }
    for text in [
        "[部署] 請核對版本",
        "[部署] token 輪替",
        "%5B部署%5D 請核對版本",
    ] {
        context_only(json!(text));
        context_only(json!({"result": text}));
        context_only(json!({"result":{"results":[{"key":"ARCH-901","summary":text}]}}));
    }
    context_only(json!([{"key":"ARCH-901","summary":"[部署] OPS-402"}]));
    context_only(json!([{"key":"ARCH-901","summary":"[malformed"}]));
    for text in ["[{\"id\":\"other\"}]", "%5B%22other%22%5D"] {
        isolated(run(json!([{"key":"ARCH-901","summary":text}]), draft()));
    }
}

#[test]
fn registered_sop_keeps_numeric_metadata_checks() {
    for name in ["rank", "score"] {
        for value in [json!(1), json!(0.92), json!(99_999_999_999_u64)] {
            context_only(json!([{"key":"ARCH-901","summary":"token",name:value}]));
        }
        for value in [
            json!(100_000_000_000_u64),
            json!(1_700_000_000_000_u64),
            json!("1"),
        ] {
            let row = json!({"key":"ARCH-901","summary":"核對版本",name:value});
            for output in [
                json!([row]),
                json!({"results":[row]}),
                json!({"result":{"results":[row]}}),
            ] {
                if value.is_number() {
                    context_only(output);
                } else {
                    isolated(run(output, draft()));
                }
            }
        }
    }
}

const DUPLICATE_SOURCES: &[&str] = &[
    r#"{"isError":true,"isError":false,"results":[{"key":"ARCH-901","summary":"token"}]}"#,
    r#"[{"key":"ARCH-901","summary":"OPS-402","summ\u0061ry":"token"}]"#,
    r#"{"result":{"results":[{"key":"ARCH-901","summary":"token","score":1700000000000,"score":1}]}}"#,
    r#"{"results":[{"key":"ARCH-901","summary":"OPS-402"}],"results":[]}"#,
    r#"{"result":"token","kb":{"nested":[{"id":"OPS-402","id":"OPS-401"}]}}"#,
];

#[test]
fn registered_sop_rejects_duplicate_keys_before_unwrapping_json() {
    for &data in DUPLICATE_SOURCES {
        let mut encoded = data.to_owned();
        for _ in 0..=2 {
            let mut rows = receipt(
                "desk_manual",
                json!({"document":"release"}),
                Value::Null,
                true,
                draft(),
            );
            rows[1]["parts"][0]["state"]["output"] = json!(encoded);
            isolated(check(&rows, Some("OPS-401")));
            encoded = json!(encoded).to_string();
        }
    }
}

#[test]
fn registered_sop_metadata_cannot_shadow_a_case_during_scope_decoding() {
    let duplicate = r#"{"id":"OPS-402","id":"OPS-401","line":"\n"}"#;
    for kb in [
        duplicate.to_owned(),
        duplicate.replace('\\', "%5C"),
        json!({"note": duplicate}).to_string(),
    ] {
        isolated(run(json!({"result":"核對部署","kb":kb}), draft()));
    }
    context_only(json!({"result":"核對部署","kb":"操作說明的範例 {\"id\":1,\"id\":2}"}));
}

#[test]
fn registered_sop_duplicate_direct_output_fails_only_that_source() {
    let mut rows = receipt(
        "desk_manual",
        json!({"document":"release"}),
        Value::Null,
        true,
        draft(),
    );
    rows[1]["parts"][0]["state"]["output"] = json!("__SOURCE__");
    let raw = rows.to_string();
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
    for &data in DUPLICATE_SOURCES {
        let payload = raw.replace(r#""__SOURCE__""#, data);
        let parsed = serde_json::from_str::<crate::native::source_json::Messages>(&payload)
            .unwrap()
            .0;
        let parts = bound_final_parts(&parsed, &binding, &env).unwrap().unwrap();
        assert_eq!(parts, [draft().to_string()]);
        assert_eq!(parsed[1]["parts"][1], rows[1]["parts"][1]);
        assert!(super::tool_failed(&parsed[1]["parts"][0]["state"]));
        isolated(check(&parsed, Some("OPS-401")));
    }
}

#[test]
fn registered_sop_poll_preserves_regular_values_and_verbatim_text() {
    let text = "  \n  {\"isError\":true,\"isError\":false} token=EXAMPLE \n";
    let mut rows = receipt(
        "desk_manual",
        json!({"document":"release"}),
        Value::Null,
        true,
        json!(text),
    );
    rows[1]["parts"][0]["state"]["output"] = json!({
        "results":[
            {"key":"ARCH-901","summary":"[部署] 說明","rank":1,"score":0.92},
            {"key":"ARCH-902","summary":"1730000000000","rank":2,"score":0.8}
        ],
        "kb":{"flags":[true,false,null,-1]}
    });
    let parsed = serde_json::from_str::<crate::native::source_json::Messages>(&rows.to_string())
        .unwrap()
        .0;
    assert_eq!(parsed, rows);
    assert!(!super::tool_failed(&parsed[1]["parts"][0]["state"]));
}
