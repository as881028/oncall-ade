use super::reference_tests::{check, receipt};
use super::*;
fn answer() -> Value {
    json!({"conclusion":"本輪需要核對部署版本","evidence":["待確認版本"],"next":"請核對部署時間"})
}
fn accepted(output: Value) -> bool {
    check(
        &receipt(
            "desk_search",
            json!({"keywords":"release"}),
            output,
            true,
            answer(),
        ),
        Some("OPS-401"),
    )
    .is_ok_and(|t| {
        t.conclusion.contains("本輪需要核對部署版本")
            && t.next.contains("核對部署時間")
            && !serde_json::to_string(&t).unwrap().contains("REF_")
    })
}
#[test]
fn registered_history_concepts_are_references_not_evidence() {
    for term in [
        "服務版本需要核對",
        "Azure token 更新失敗",
        "API key 輪替",
        "authorization 設定錯誤",
        "Kubernetes Secret 已過期",
    ] {
        let summary = format!("{term}。請核對服務版本。");
        let row = json!({"key":"ARCH-901","summary":summary});
        for output in [
            json!({"results":[row.clone()]}),
            json!({"result":{"results":[row.clone()]},"kb":{"kind":"history"}}),
            json!([row.clone()]),
        ] {
            assert!(accepted(output.clone()));
            let input = json!({"keywords":"release"});
            assert_eq!(
                observations::history_labels(&output.to_string(), Some(&input), &|s| !s
                    .contains("OPS-402")),
                ["ARCH-901"]
            );
            let t = check(
                &receipt("desk_search", input, output, true, answer()),
                Some("OPS-401"),
            )
            .unwrap();
            assert!(!t
                .evidence
                .iter()
                .any(|e| e.contains(term) || e.contains("ARCH-901")));
        }
    }
}
#[test]
fn history_terms_use_the_same_metadata_scope_and_schema_limits() {
    for value in [
        "token=a",
        "token abc",
        "token 機密短語",
        "token 更新失敗，值=短值",
        "Authorization: Bearer a",
        "api_key: a",
        "glpat-syntheticValue",
        "%74oken=a",
        r"\u0074oken=a",
        "user@example.invalid",
        "https://user:fixture@example.invalid",
    ] {
        assert!(accepted(
            json!({"results":[{"key":"ARCH-901","summary":value}]})
        ));
        assert!(accepted(
            json!({"results":[{"key":"ARCH-901","summary":"Azure token 更新失敗"}],"kb":value})
        ));
    }
    for output in [
        json!({"results":[{"key":"ARCH-901","summary":"token 更新失敗\u{0001}"}]}),
        json!({"results":[{"key":"ARCH-901","summary":"OPS-402 token 更新失敗"}]}),
        json!({"results":[{"key":"ARCH-901","summary":"Azure token 更新失敗","description":"full detail"}]}),
        json!({"results":[{"key":"ARCH-901","summary":{"text":"Azure token 更新失敗"}}]}),
        json!({"results":[{"key":"ARCH-901","summary":"Azure token 更新失敗"}],"unknown":"token=a\u{0001}"}),
        json!({"key":"ARCH-901","summary":"Azure token 更新失敗"}),
        json!({"results":[{"key":"ARCH-901","summary":"字".repeat(400)}]}),
    ] {
        assert!(!accepted(output));
    }
}
#[test]
fn history_concepts_do_not_grant_unknown_tool_or_direct_read_permission() {
    let output = json!({"results":[{"key":"OPS-402","summary":"Azure token 更新失敗"}]});
    for (tool, input) in [
        ("desk_spoof", json!({"keywords":"release"})),
        ("desk_search", json!({"id":"OPS-402"})),
        ("desk_ticket", json!({"id":"OPS-402"})),
    ] {
        let result = check(
            &receipt(tool, input, output.clone(), true, answer()),
            Some("OPS-401"),
        );
        assert!(
            !result.is_ok_and(|t| t.conclusion.contains("本輪需要核對部署版本")
                && !serde_json::to_string(&t).unwrap().contains("REF_"))
        );
    }
}

#[test]
fn admitted_history_concept_still_cannot_be_copied_or_cited_as_current_evidence() {
    let summary = "Azure token 更新失敗。請核對服務版本。";
    let output = json!({"results":[{"key":"OPS-402","summary":summary}]});
    let mut claim = answer();
    claim["conclusion"] = json!(summary);
    claim["evidence"] = json!([summary, "待確認版本"]);
    let result = check(
        &receipt(
            "desk_search",
            json!({"keywords":"release"}),
            output.clone(),
            true,
            claim,
        ),
        Some("OPS-401"),
    );
    if let Ok(turn) = result {
        assert!(!turn.conclusion.contains(summary));
        assert!(!turn.evidence.iter().any(|e| e == summary));
    }
    let mut rows = receipt(
        "desk_search",
        json!({"keywords":"release"}),
        output,
        true,
        answer(),
    );
    rows[1]["parts"].as_array_mut().unwrap().insert(1,json!({"type":"tool","sessionID":"ses_1234","messageID":"msg_2","tool":"desk_ticket","state":{"status":"completed","input":{"id":"OPS-402"},"output":{"key":"OPS-402","status":"synthetic other case"}}}));
    assert!(check(&rows, Some("OPS-401")).is_err());
}

#[test]
fn history_concepts_follow_existing_identifier_and_summary_aliases() {
    for id_field in ["key", "ticket_id"] {
        for summary_field in ["summary", "title"] {
            let row = json!({id_field: "ARCH-901", summary_field: "Azure token 更新失敗"});
            for output in [
                json!([row.clone()]),
                json!({"results":[row.clone()]}),
                json!({"result":{"results":[row.clone()]},"kb":{"kind":"history"}}),
            ] {
                assert!(accepted(output.clone()), "{output}");
                assert_eq!(
                    observations::history_labels(
                        &output.to_string(),
                        Some(&json!({"keywords":"release"})),
                        &|s| !s.contains("OPS-402")
                    ),
                    ["ARCH-901"]
                );
            }
        }
    }
}

#[test]
fn history_aliases_preserve_value_scope_shape_and_copy_checks() {
    for id_field in ["key", "ticket_id"] {
        for summary_field in ["summary", "title"] {
            for text in [
                "token=a",
                "token abc",
                "token 機密短語",
                "Authorization: Bearer a",
                "%74oken=a",
                r"\u0074oken=a",
                "OPS-402 token 更新失敗",
                "user@example.invalid",
                "https://user:fixture@example.invalid",
            ] {
                assert_eq!(
                    accepted(json!({"results":[{id_field:"ARCH-901",summary_field:text}]})),
                    !text.contains("OPS-402")
                );
            }
            for text in [
                "API key 輪替",
                "authorization 設定錯誤",
                "Kubernetes Secret 已過期",
                "Azure token 更新失敗。https://example.invalid/runbook%20v2",
                r"Azure \u0074oken 更新失敗",
                "Azure %74oken 更新失敗",
            ] {
                let output = json!({"results":[{id_field:"ARCH-901",summary_field:text}]});
                assert!(accepted(output.clone()), "{output}");
                let turn = check(
                    &receipt(
                        "desk_search",
                        json!({"keywords":"release"}),
                        output,
                        true,
                        json!({"conclusion":text,"evidence":[text],"next":"請核對部署時間"}),
                    ),
                    Some("OPS-401"),
                );
                assert!(!turn
                    .is_ok_and(|t| t.conclusion.contains(text)
                        || t.evidence.iter().any(|e| e.contains(text))));
            }
            let valid = "Azure token 更新失敗";
            let exact = format!("{valid}。{}", " ".repeat(1024 - valid.len() - 3));
            assert!(accepted(
                json!({"results":[{id_field:"ARCH-901",summary_field:exact}]})
            ));
            assert!(!accepted(
                json!({"results":[{id_field:"ARCH-901",summary_field:format!("{exact} ")}]})
            ));
            for extra in [
                json!({"key":"ARCH-902"}),
                json!({"ticket_id":"ARCH-902"}),
                json!({"description":"full detail"}),
                json!({"token":{"nested":"a"}}),
            ] {
                let mut row = json!({id_field:"ARCH-901",summary_field:valid});
                // Skip overwrites; the test concerns additional/conflicting fields.
                if extra
                    .as_object()
                    .unwrap()
                    .keys()
                    .any(|k| row.get(k).is_some())
                {
                    continue;
                }
                row.as_object_mut()
                    .unwrap()
                    .extend(extra.as_object().unwrap().clone());
                assert!(!accepted(json!({"results":[row]})));
            }
        }
    }
}

#[test]
fn maintenance_prose_is_equivalent_across_registered_references() {
    let mut rejected = Vec::new();
    for text in [
        "password reset",
        "Passwords were reset successfully.",
        "Rotate API keys.",
        "credential rotation",
        "bearer token expiration",
        "OAuth authorization configuration",
        "Maintenance: password reset required.",
        "請先更新 passwords。",
        "API keys 輪替完成。",
        "Review token rotation after deployment.",
        "Rotate the API keys today.",
        "Secrets are missing.",
        "The access tokens have expired.",
        "Password reset: pending.",
        "Maintenance (password reset).",
        "Rotate \"API keys\".",
        "Authorization header 缺少必要資訊。",
        "請確認「password」reset。",
        "%70assword reset",
        r"\u0070assword reset",
        "ｐａｓｓｗｏｒｄ reset",
        "password reset。https://example.invalid/runbook%20v2",
        "GitLab token expired while checking deployment.",
        "Metric value: 5; verify latency.",
    ] {
        for (name, output) in [
            ("desk_manual", json!({"result":text})),
            ("desk_manual", json!(text)),
            (
                "desk_search",
                json!({"results":[{"key":"ARCH-901","summary":text}]}),
            ),
            (
                "desk_search",
                json!({"result":{"results":[{"ticket_id":"ARCH-901","title":text}]},"kb":{"kind":"feedback"}}),
            ),
        ] {
            let turn = check(
                &receipt(
                    name,
                    json!({"keywords":"maintenance"}),
                    output,
                    true,
                    answer(),
                ),
                Some("OPS-401"),
            );
            if !turn.is_ok_and(|t| {
                t.conclusion.contains("本輪需要核對部署版本")
                    && t.next.contains("核對部署時間")
                    && !serde_json::to_string(&t).unwrap().contains("REF_")
            }) {
                rejected.push(format!("{name}: {text}"));
            }
        }
    }
    assert!(
        rejected.is_empty(),
        "rejected maintenance prose: {rejected:?}"
    );
}

// Both registered roles are context only. Neither can supply evidence.
fn check_reference_boundary(name: &str, output: Value, text: &str) {
    let result = check(
        &receipt(
            name,
            json!({"keywords":"maintenance"}),
            output,
            true,
            answer(),
        ),
        Some("OPS-401"),
    );
    let malformed_or_foreign = (name == "desk_search" && text.contains("OPS-402"))
        || text.contains(['\u{0001}', '\u{200b}'])
        || (name == "desk_manual" && text.starts_with('"'));
    if !malformed_or_foreign {
        let turn = result.unwrap();
        assert!(turn.conclusion.contains("本輪需要核對部署版本"));
        assert!(turn.next.contains("核對部署時間"));
        assert!(turn.gaps.iter().any(|s| s.contains("SOP 只供參考")));
        assert!(turn.evidence.is_empty() && turn.proofs.is_empty());
        let stored = serde_json::to_string(&turn).unwrap();
        assert!(!stored.contains("REF_") && !stored.contains(text));
    } else if let Ok(turn) = result {
        assert!(
            !turn.conclusion.contains("本輪需要核對部署版本"),
            "{name}: {text}"
        );
        assert!(!turn.next.contains("核對部署時間"));
        assert!(turn.evidence.is_empty());
    }
}

#[test]
fn reference_wording_never_changes_source_eligibility() {
    for text in [
        "password=synthetic",
        "password: reset",
        "password synthetic",
        "passwords synthetic",
        "credentials=synthetic",
        "credential synthetic",
        "credentials: rotation",
        "bearer token: synthetic",
        "API keys: synthetic",
        "Rotate API keys: synthetic",
        "password reset to synthetic",
        "password reset: synthetic",
        "password reset=synthetic",
        "authorization configuration=synthetic",
        "password reset. value: synthetic",
        "password reset。值=短值",
        "password reset;\tvalue: synthetic",
        "password reset;\n內容：短值",
        "password reset; token=a",
        "password reset; glpat-syntheticValue",
        "password reset; user@example.invalid",
        "password reset; https://user:fixture@example.invalid",
        "password reset; ghp_abcdefghijklmnopq",
        "password reset\u{0001}",
        "pass\u{200b}word reset",
        "auth_token rotation",
        "mysecret rotation",
        "password_fixture reset",
        "%70assword=synthetic",
        r"\u0070assword=synthetic",
        "OPS-402 password reset",
        "\"password\":\"reset\"",
    ] {
        for (name, output) in [
            ("desk_manual", json!({"result":text})),
            ("desk_manual", json!(text)),
            (
                "desk_search",
                json!({"results":[{"key":"ARCH-901","summary":text}]}),
            ),
            (
                "desk_search",
                json!({"result":{"results":[{"ticket_id":"ARCH-901","title":text}]},"kb":{"kind":"feedback"}}),
            ),
        ] {
            check_reference_boundary(name, output, text);
        }
    }
    for text in [
        "password reset",
        "Rotate API keys.",
        "bearer token expiration",
        "OAuth authorization configuration",
    ] {
        let output = json!({"results":[{"ticket_id":"ARCH-901","title":text}]});
        let reply = json!({"conclusion":text,"evidence":[text],"next":"請核對部署時間"});
        if let Ok(t) = check(
            &receipt(
                "desk_search",
                json!({"keywords":"maintenance"}),
                output.clone(),
                true,
                reply,
            ),
            Some("OPS-401"),
        ) {
            assert!(!t.conclusion.contains(text));
            assert!(!t.evidence.iter().any(|e| e.contains(text)));
        }
        assert!(accepted(
            json!({"result":{"results":[{"ticket_id":"ARCH-901","title":text}]},"kb":{"token":"a"}})
        ));
        for bad in [
            json!({"result":{"results":[{"ticket_id":"ARCH-901","title":text}]},"kb":{"opaque":"OPS-402"}}),
            json!({"results":[{"ticket_id":"ARCH-901","title":text,"description":"full record"}]}),
        ] {
            assert!(!accepted(bad));
        }
        assert!(check(
            &receipt(
                "desk_search",
                json!({"id":"OPS-402"}),
                output,
                true,
                answer()
            ),
            Some("OPS-401")
        )
        .is_err());
    }
}

#[test]
fn maintenance_prose_preserves_decoded_summary_budget() {
    let text = format!("password reset。{}", "ﷺ".repeat(100));
    assert!(text.len() < 1024);
    assert!(!accepted(
        json!({"results":[{"key":"ARCH-901","summary":text}]})
    ));
    let text = format!(
        "password reset。{}",
        " ".repeat(1024 - "password reset。".len())
    );
    assert!(accepted(
        json!({"results":[{"key":"ARCH-901","summary":text}]})
    ));
}

#[test]
fn composed_operational_descriptions_qualify_as_registered_references() {
    for text in [
        "OAuth access token 自動更新失敗",
        "database password 輪替作業需要核對",
        "Authorization header 設定需要檢查",
        "Kubernetes Secret 掛載更新未生效",
        "API key 到期通知未觸發",
        "service credentials 定期換發流程尚待驗證",
        "API keys 批次撤銷作業已完成",
        "access tokens 手動重設後需要確認",
        "Secret 注入設定仍未套用",
    ] {
        for (tool, output) in [
            ("desk_manual", json!({"result":text})),
            (
                "desk_search",
                json!({"results":[{"key":"ARCH-901","summary":text}]}),
            ),
            (
                "desk_search",
                json!({"result":{"results":[{"ticket_id":"ARCH-901","title":text}]},"kb":{"kind":"feedback"}}),
            ),
        ] {
            if tool == "desk_search" {
                assert_eq!(
                    observations::history_labels(
                        &output.to_string(),
                        Some(&json!({"keywords":"maintenance"})),
                        &|s| !s.contains("OPS-402")
                    ),
                    ["ARCH-901"]
                );
            }
            let t = check(
                &receipt(
                    tool,
                    json!({"keywords":"maintenance"}),
                    output,
                    true,
                    answer(),
                ),
                Some("OPS-401"),
            )
            .unwrap();
            assert!(
                t.conclusion.contains("本輪需要核對部署版本")
                    && !serde_json::to_string(&t).unwrap().contains("REF_"),
                "{tool}: {text}"
            );
        }
    }
}

#[test]
fn composed_references_keep_schema_and_scope_checks() {
    for text in [
        "token 自動更新失敗=synthetic",
        "password 輪替作業需要核對：synthetic",
        "Secret 掛載更新未生效 synthetic",
        "API key 到期通知未觸發，值=synthetic",
        "token 更新機密短語",
        "credential 作業",
        "token 自動正在",
        "token 自動更新後",
        "token 自動更新失敗; glpat-syntheticValue",
        "token 自動更新失敗; user@example.invalid",
        "OPS-402 token 自動更新失敗",
        "token 自動更新失敗\u{0001}",
        "token 自動更新失敗，實際值為synthetic",
        "token 自動更新失敗; actual value=synthetic",
    ] {
        for (name, output) in [
            ("desk_manual", json!({"result":text})),
            ("desk_manual", json!(text)),
            (
                "desk_search",
                json!({"results":[{"key":"ARCH-901","summary":text}]}),
            ),
        ] {
            check_reference_boundary(name, output, text);
        }
    }
    let summary = "token 自動更新失敗";
    assert!(!accepted(
        json!({"results":[{"key":"ARCH-901","summary":summary,"description":"full record"}]})
    ));
    assert!(accepted(
        json!({"results":[{"key":"ARCH-901","summary":summary}],"kb":{"token":"synthetic"}})
    ));
}

#[test]
fn typed_reference_narrative_remains_visible_but_unverified() {
    let _lock = crate::diagnostics::TEST_LOCK.lock().unwrap();
    crate::diagnostics::safe_diagnostics(Some(true));
    for term in [
        "OAuth access token 自動更新失敗",
        "database password 輪替作業需要核對",
        "Authorization header 設定需要檢查",
        "Kubernetes Secret 掛載更新未生效",
        "API key 到期通知未觸發",
    ] {
        let trace = Run::new();
        let _context = trace.context();
        let result = check(
            &receipt(
                "desk_search",
                json!({"keywords":"maintenance"}),
                json!({"results":[{"key":"ARCH-901","summary":format!("{term}。前例回饋記錄")}]}),
                true,
                json!({"conclusion":format!("OPS-401 ENTRY分析：核對「{term}」的變更時序"),"evidence":["待確認版本"],"next":"核對部署時間"}),
            ),
            Some("OPS-401"),
        );
        if result.is_err() {
            println!("REFERENCE_DIAGNOSTIC={}", trace.test_record());
        }
        let turn = result.unwrap();
        assert!(turn.conclusion.contains(term));
        assert!(turn.evidence.is_empty() && turn.proofs.is_empty());
        assert!(turn.gaps.iter().any(|g| g.contains("只供參考")));
        let restored: Turn = serde_json::from_str(&serde_json::to_string(&turn).unwrap()).unwrap();
        assert!(restored.evidence.is_empty() && restored.proofs.is_empty());
    }
    crate::diagnostics::safe_diagnostics(Some(false));
}

#[test]
fn reference_reply_keeps_literal_text_without_certifying_the_source() {
    for text in [
        "token=a",
        "token abc",
        "Authorization: Bearer fixture",
        "password 輪替作業需要核對，值=fixture",
        "API key 到期通知未觸發：fixture",
        "OAuth access token 自動更新失敗=fixture",
        "user@example.invalid",
        "%74oken=a",
        r"\u0074oken=a",
    ] {
        let result = check(
            &receipt(
                "desk_search",
                json!({"keywords":"maintenance"}),
                json!({"results":[{"key":"ARCH-901","summary":"OAuth access token 自動更新失敗。前例回饋記錄"}]}),
                true,
                json!({"conclusion":format!("OPS-401 {text}"),"evidence":["待確認版本"],"next":"核對部署時間"}),
            ),
            Some("OPS-401"),
        );
        let turn = result.unwrap();
        assert!(
            turn.conclusion.contains(text) && turn.proofs.is_empty() && turn.evidence.is_empty()
        );
    }
    for (tool, source, current, narrative) in [
        (
            "desk_search",
            json!({"unknown":"OAuth access token 自動更新失敗"}),
            true,
            "OPS-401 核對 OAuth access token 自動更新失敗。",
        ),
        (
            "desk_spoof",
            json!({"results":[{"key":"ARCH-901","summary":"OAuth access token 自動更新失敗。前例回饋記錄"}]}),
            true,
            "OPS-401 核對 OAuth access token 自動更新失敗。",
        ),
        (
            "desk_search",
            json!({"results":[{"key":"ARCH-901","summary":"OAuth access token 自動更新失敗。前例回饋記錄"}]}),
            false,
            "OPS-401 核對 OAuth access token 自動更新失敗。",
        ),
        (
            "desk_search",
            json!({"results":[{"key":"ARCH-901","summary":"OAuth access token 自動更新失敗。前例回饋記錄"}]}),
            true,
            "OPS-402 核對 OAuth access token 自動更新失敗。",
        ),
        (
            "desk_search",
            json!({"results":[{"key":"ARCH-901","summary":"OAuth access token 自動更新失敗。前例回饋記錄"}]}),
            true,
            "OPS-401 OAuth access token 自動更新失敗。前例回饋記錄",
        ),
    ] {
        let result = check(
            &receipt(
                tool,
                json!({"keywords":"maintenance"}),
                source,
                current,
                json!({"conclusion":narrative,"evidence":["待確認版本"],"next":"核對部署時間"}),
            ),
            Some("OPS-401"),
        );
        if let Ok(t) = result {
            assert!(
                t.evidence.is_empty() && t.proofs.is_empty() && !t.conclusion.contains(narrative),
                "{tool} {current} {narrative}"
            );
        }
    }
}
