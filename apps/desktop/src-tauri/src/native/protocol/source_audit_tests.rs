//! Synthetic defensive checks through the same receipt/evidence gate as a Ticket.
use super::reference_tests::{check, draft, receipt};
use super::*;

fn clean_receipt(name: &str, input: Value, output: Value, current: bool, answer: Value) -> Value {
    let mut rows = receipt(name, input, output, current, answer);
    rows[1]["parts"]
        .as_array_mut()
        .unwrap()
        .retain(|p| p["state"]["status"] != "error");
    rows
}

#[test]
fn completed_mcp_failure_is_not_a_successful_observation() {
    for name in ["desk_ticket", "desk_monitor"] {
        let mut answer = draft();
        answer["evidence"] = json!(["待確認版本", "合成查詢暫時無回應"]);
        let rows = clean_receipt(
            name,
            json!({"id":"OPS-401"}),
            json!({"isError":true,"content":[{"type":"text","text":"合成查詢暫時無回應"}]}),
            true,
            answer,
        );
        let turn = check(&rows, Some("OPS-401")).unwrap();
        assert_eq!(turn.evidence, ["待確認版本"], "{name}");
        assert!(
            turn.gaps
                .iter()
                .any(|g| g.contains("TOOL_RESULT_UNAVAILABLE")),
            "{name}: {:?}",
            turn.gaps
        );
        assert!(!turn
            .gaps
            .iter()
            .any(|g| g.contains("REF_FORMAT") || g.contains("他案")));
    }
}

#[test]
fn current_ticket_aliases_wrappers_and_extra_fields_keep_exact_quotes() {
    for alias in ["id", "key", "ticket_id", "ticketId", "issueKey"] {
        for output in [
            json!({"status":"待確認版本","extra":"合成中繼欄位"}),
            json!({"isError":false,"content":[{"type":"text","text":"待確認版本"}]}),
            json!({"structuredContent":{"status":"待確認版本"}}),
            json!(json!({"status":"待確認版本"}).to_string()),
        ] {
            let rows = clean_receipt(
                "desk_ticket",
                json!({alias:"OPS-401"}),
                output,
                false,
                draft(),
            );
            let turn = check(&rows, Some("OPS-401")).unwrap();
            assert_eq!(turn.evidence, ["待確認版本"], "{alias}");
            assert!(!turn.gaps.iter().any(|s| s.contains("他案")));
        }
    }
}

#[test]
fn monitoring_uses_same_quote_gate_without_promoting_transport_metadata() {
    let mut answer = draft();
    answer["evidence"] = json!(["231ms", "\"isError\":false"]);
    let rows = clean_receipt(
        "desk_monitor",
        json!({"id":"OPS-401"}),
        json!({"isError":false,"structuredContent":{"latency":"231ms"}}),
        false,
        answer,
    );
    assert_eq!(check(&rows, Some("OPS-401")).unwrap().evidence, ["231ms"]);
    // A business field is not the MCP result's own failure flag.
    let mut answer = draft();
    answer["evidence"] = json!(["231ms"]);
    let rows = clean_receipt(
        "desk_monitor",
        json!({"id":"OPS-401"}),
        json!({"data":{"isError":true,"latency":"231ms"},"status":"error"}),
        false,
        answer,
    );
    assert_eq!(check(&rows, Some("OPS-401")).unwrap().evidence, ["231ms"]);
}

#[test]
fn one_empty_source_or_runtime_error_does_not_erase_other_current_readings() {
    for output in [
        json!(""),
        json!({}),
        json!([]),
        Value::Null,
        json!({"content":[]}),
    ] {
        let rows = clean_receipt(
            "desk_monitor",
            json!({"id":"OPS-401"}),
            output.clone(),
            true,
            draft(),
        );
        assert_eq!(
            check(&rows, Some("OPS-401")).unwrap().evidence,
            ["待確認版本"]
        );
        let only_empty = clean_receipt(
            "desk_ticket",
            json!({"id":"OPS-401"}),
            output,
            false,
            draft(),
        );
        let turn = check(&only_empty, Some("OPS-401")).unwrap();
        assert!(turn.evidence.is_empty());
        assert!(turn.conclusion.contains("需再確認部署條件"));
    }
    let mut rows = clean_receipt(
        "desk_monitor",
        json!({"id":"OPS-401"}),
        json!({}),
        true,
        draft(),
    );
    rows[1]["parts"][0]["state"] =
        json!({"status":"error","input":{"id":"OPS-401"},"error":"合成查詢逾時"});
    let turn = check(&rows, Some("OPS-401")).unwrap();
    assert_eq!(turn.evidence, ["待確認版本"]);
    assert!(turn.gaps.iter().any(|s| s.contains("部分工具")));
}

#[test]
fn failed_sources_never_supply_evidence_or_reference_drafts() {
    for flag in [json!(true), Value::Null, json!("false"), json!(0)] {
        let result = json!({"isError":flag,"content":[{"type":"text","text":"合成來源不可用"}]});
        for output in [result.clone(), json!(result.to_string())] {
            for name in ["desk_ticket", "desk_monitor", "desk_search", "desk_manual"] {
                let rows = clean_receipt(
                    name,
                    json!({"query":"release"}),
                    output.clone(),
                    false,
                    draft(),
                );
                match check(&rows, Some("OPS-401")) {
                    Err(Stop(reason)) => assert!(reason.contains("TOOL_RESULT_UNAVAILABLE")),
                    Ok(turn) if name == "desk_search" || name == "desk_manual" => {
                        assert!(turn.evidence.is_empty());
                        assert!(turn
                            .gaps
                            .iter()
                            .any(|g| g.contains("TOOL_RESULT_UNAVAILABLE")));
                        assert!(!turn.next.contains("回覆草稿"));
                    }
                    Ok(turn) => {
                        assert!(turn.evidence.is_empty());
                        assert!(turn.conclusion.contains("需再確認部署條件"));
                        assert!(turn
                            .gaps
                            .iter()
                            .any(|g| g.contains("TOOL_RESULT_UNAVAILABLE")));
                    }
                    _ => panic!("unexpected failure"),
                }
            }
        }
    }
}

#[test]
fn failed_output_never_bypasses_scope_or_supplies_evidence() {
    for name in ["desk_ticket", "desk_monitor", "desk_search", "desk_manual"] {
        let foreign = clean_receipt(
            name,
            json!({"id":"OPS-401"}),
            json!({"isError":true,"content":"OPS-402 未取得資料"}),
            true,
            draft(),
        );
        assert!(check(&foreign, Some("OPS-401")).is_err());
        let foreign_input = clean_receipt(
            name,
            json!({"id":"OPS-402"}),
            json!({"isError":true,"content":"未取得資料"}),
            true,
            draft(),
        );
        assert!(check(&foreign_input, Some("OPS-401")).is_err());
        let mut answer = draft();
        answer["next"] = json!("synthetic_private_fixture");
        answer["evidence"] = json!(["待確認版本", "synthetic_private_fixture"]);
        let restricted = clean_receipt(
            name,
            json!({"id":"OPS-401"}),
            json!({"isError":true,"token":"synthetic_private_fixture"}),
            true,
            answer,
        );
        let turn = check(&restricted, Some("OPS-401")).unwrap();
        assert!(turn
            .gaps
            .iter()
            .any(|g| g.contains("TOOL_RESULT_UNAVAILABLE")));
        assert!(!turn
            .evidence
            .iter()
            .any(|e| e == "synthetic_private_fixture"));
        if matches!(name, "desk_search" | "desk_manual") {
            assert!(turn.conclusion.contains("待確認版本"));
            assert!(!turn.conclusion.contains("需再確認部署條件"));
            assert!(turn.evidence.is_empty() && turn.proofs.is_empty());
        } else {
            assert_eq!(turn.next, "synthetic_private_fixture");
            assert_eq!(turn.evidence, ["待確認版本"]);
        }
    }
}

#[test]
fn successful_reference_and_failed_monitor_keep_the_reference_gate() {
    for name in ["desk_search", "desk_manual"] {
        let output = if name == "desk_search" {
            json!({"results":[]})
        } else {
            json!("合成手冊先核對版本")
        };
        let mut rows = clean_receipt(name, json!({"query":"release"}), output, true, draft());
        let failed = clean_receipt(
            "desk_monitor",
            json!({"id":"OPS-401"}),
            json!({"isError":true,"content":"合成查詢無回應"}),
            false,
            draft(),
        )[1]["parts"][0]
            .clone();
        rows[1]["parts"].as_array_mut().unwrap().insert(0, failed);
        let turn = check(&rows, Some("OPS-401")).unwrap();
        assert!(turn.conclusion.contains("待確認版本"));
        assert!(turn.evidence.is_empty());
        assert!(turn.gaps.iter().any(|g| g.contains("只供參考")));
        assert!(turn
            .gaps
            .iter()
            .any(|g| g.contains("TOOL_RESULT_UNAVAILABLE")));
    }
}

#[test]
fn wrong_session_or_model_stops_before_format_handling() {
    for (field, value) in [("sessionID", "ses_other"), ("modelID", "different")] {
        let mut rows = clean_receipt(
            "desk_ticket",
            json!({"id":"OPS-401"}),
            json!({"isError":true,"content":"暫時無回應"}),
            true,
            draft(),
        );
        rows[1]["info"][field] = json!(value);
        assert!(check(&rows, Some("OPS-401")).is_err());
    }
}

#[test]
fn failed_registered_reference_preserves_quotes_but_never_model_draft() {
    for name in ["desk_search", "desk_manual"] {
        for echoed in [false, true] {
            let mut answer = draft();
            answer["conclusion"] = json!(if echoed {
                "合成來源暫停"
            } else {
                "需再確認部署條件"
            });
            answer["evidence"] = json!(["待確認版本", "合成來源暫停"]);
            answer["next"] = json!(if echoed {
                "回覆草稿：合成來源暫停"
            } else {
                "回覆草稿：請提供版本"
            });
            let rows = clean_receipt(
                name,
                json!({"query":"release"}),
                json!({"isError":true,"content":[{"type":"text","text":"合成來源暫停"}]}),
                true,
                answer,
            );
            let turn = check(&rows, Some("OPS-401")).unwrap();
            assert!(turn.evidence.is_empty());
            assert!(turn.conclusion.contains("待確認版本"));
            let stored = serde_json::to_string(&turn).unwrap();
            assert!(stored.contains("TOOL_RESULT_UNAVAILABLE"));
            assert!(!stored.contains("合成來源暫停"));
            assert!(!stored.contains("需再確認部署條件"));
            assert!(!stored.contains("回覆草稿："));
            assert!(!stored.contains("可能引用他案"));
        }
    }
}
