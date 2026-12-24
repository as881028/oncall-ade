use super::*;

pub(super) fn receipt(
    name: &str,
    input: Value,
    output: Value,
    current: bool,
    answer: Value,
) -> Value {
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
    let text = match answer {
        Value::String(text) => text,
        data => data.to_string(),
    };
    parts.push(json!({"type":"text","sessionID":"ses_1234","messageID":"msg_2","text":text}));
    json!([{"info":{"id":"msg_1","sessionID":"ses_1234","role":"user"}},
        {"info":{"id":"msg_2","role":"assistant","parentID":"msg_1","sessionID":"ses_1234",
        "providerID":"local","modelID":"test","agent":"ops","finish":"stop","time":{"completed":1}},"parts":parts}])
}
pub(super) fn check(rows: &Value, ticket: Option<&str>) -> Candidate<Turn> {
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
    let mut answer = inspect(rows, &binding, &env)
        .map_err(|_| Ineligible)?
        .0
        .unwrap();
    let within = |s: &str| !s.contains("OPS-402");
    answer.constrain(&within, ticket)?;
    answer.scoped_turn("請查案", 1, None, ticket, &within)
}

fn search() -> Value {
    json!({"kb":{"area":"release"},"result":{"results":[{"key":"OPS-402","summary":"舊環境已豁免"}]}})
}
pub(super) fn draft() -> Value {
    json!({"conclusion":"需再確認部署條件","evidence":["待確認版本","舊環境已豁免"],"next":"回覆草稿：請提供版本"})
}

// The optional desk_ticket in receipt() is the only independent current
// reading in these turns. Neither the reference nor the model's interpretation
// belongs in the adopted record, even when the reference could not be parsed.
#[track_caller]
pub(super) fn assert_current_quote(turn: &Turn) {
    assert!(turn.evidence_only);
    assert_eq!(turn.conclusion, "已核對本案引文，請人工確認調查結論。");
    assert!(turn.next.is_empty());
    assert_eq!(turn.evidence, ["待確認版本"]);
    assert_eq!(turn.proofs.len(), 1);
    assert!(turn.proofs[0].covers("OPS-401", "待確認版本"));
}

#[track_caller]
fn assert_current_if_present(turn: &Turn, current: bool) {
    if current {
        assert_current_quote(turn);
    } else {
        assert!(!turn.evidence_only);
        assert!(turn.evidence.is_empty() && turn.proofs.is_empty());
        assert!(!turn.conclusion.contains("待確認版本"));
    }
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
    assert_current_quote(&turn);
    assert!(!turn.gaps.iter().any(|s| s.contains("REF_")));
    assert!(turn.gaps.iter().any(|g| g.contains("部分工具")));
    let stored = serde_json::to_string(&turn).unwrap();
    assert!(!stored.contains("OPS-402") && !stored.contains("舊環境已豁免"));
}

#[test]
fn safe_narrative_survives_a_current_lookup_and_history_without_verified_quotes() {
    let text = "[判斷] 本次需確認版本\n\n## 第一代評價\n**Modify**：未查環境。\n- 待確認版本\n- 回覆草稿（未送出）請提供版本";
    for reply in [
        json!(text),
        json!(format!("```markdown\n{text}\n```")),
        json!({"conclusion":text,"evidence":[]}),
        json!({"conclusion":text,"evidence":["舊環境已豁免","沒有這條讀值"]}),
    ] {
        let rows = receipt(
            "desk_search",
            json!({"keywords":"release"}),
            search(),
            true,
            reply,
        );
        let turn = check(&rows, Some("OPS-401")).unwrap();
        assert_eq!(turn.conclusion, text);
        assert!(turn.evidence.is_empty());
        assert!(turn.gaps.iter().any(|g| g.contains("只供參考")));
        let stored = serde_json::to_string(&turn).unwrap();
        for hidden in ["OPS-402", "舊環境已豁免", "沒有這條讀值"] {
            assert!(!stored.contains(hidden));
        }
    }
}

#[test]
fn an_empty_or_unbound_current_result_cannot_authorize_a_history_answer() {
    let suggestion = "不應顯示的推論";
    for (input, output) in [
        (json!({"id":"OPS-401"}), json!("")),
        (json!({"id":"OPS-401"}), json!([])),
        (
            json!({"id":"OPS-401"}),
            json!({"key":"OPS-401","fields":{}}),
        ),
        (
            json!({"id":"OPS-401"}),
            json!({"content":[{"type":"text","text":"{}"}]}),
        ),
        (
            json!({"id":"OPS-401"}),
            json!({"id":"OPS-401","token":"private_fixture"}),
        ),
        (json!({"keywords":"release"}), json!({"result":"搜尋摘要"})),
    ] {
        let mut rows = receipt(
            "desk_search",
            json!({"keywords":"release"}),
            search(),
            true,
            json!(suggestion),
        );
        rows[1]["parts"][1]["state"]["input"] = input;
        rows[1]["parts"][1]["state"]["output"] = output;
        let turn = check(&rows, Some("OPS-401")).unwrap();
        assert!(turn.evidence.is_empty());
        assert!(!serde_json::to_string(&turn).unwrap().contains(suggestion));
    }
}

#[test]
fn empty_current_draft_is_provisional_but_reference_only_stays_isolated() {
    let id = Some("OPS-401");
    let text = "請沿用過去的處理方式";
    let ticket = receipt(
        "desk_ticket",
        json!({"key":"OPS-401"}),
        json!({"key":"OPS-401","fields":{}}),
        false,
        json!(text),
    );
    let provisional = check(&ticket, id).unwrap();
    assert!(provisional.evidence.is_empty());
    assert!(provisional.conclusion.contains(text));
    let only_kb = receipt(
        "desk_search",
        json!({"query":"release"}),
        search(),
        false,
        json!(text),
    );
    let copied_sop = receipt(
        "desk_manual",
        json!({"document":"release"}),
        json!(text),
        true,
        json!(text),
    );
    for rows in [only_kb, copied_sop] {
        let turn = check(&rows, id).unwrap();
        assert!(turn.evidence.is_empty());
        assert!(!serde_json::to_string(&turn).unwrap().contains(text));
    }
}

#[test]
fn inline_history_is_checked_for_copying_even_without_a_separate_reference_tool() {
    for text in [
        "請核對版本",
        "請參考前例：舊環境已豁免。",
        "請使用 OPS-402 的決定",
    ] {
        let rows = receipt(
            "desk_ticket",
            json!({"key":"OPS-401"}),
            json!({"key":"OPS-401","status":"等待審核","history":[{"key":"OPS-402","summary":"舊環境已豁免"}]}),
            false,
            json!(text),
        );
        let turn = check(&rows, Some("OPS-401")).unwrap();
        assert!(turn.evidence.is_empty());
        assert_eq!(turn.conclusion == text, text == "請核對版本");
        let stored = serde_json::to_string(&turn).unwrap();
        assert!(!stored.contains("OPS-402") && !stored.contains("舊環境已豁免"));
    }
}

#[test]
fn markup_keeps_literal_text_while_malformed_structured_fields_are_ineligible() {
    for text in [
        "[判斷] **token=private_fixture**",
        "## 依據\n- private_fixture",
        r#"[{"unmatched":"private_fixture"}]"#,
        r#"```json
{"evidence":["private_fixture"]}
```"#,
    ] {
        let mut rows = receipt(
            "desk_search",
            json!({"keywords":"release"}),
            search(),
            true,
            json!(text),
        );
        rows[1]["parts"][1]["state"]["output"]["token"] = json!("private_fixture");
        let turn = check(&rows, Some("OPS-401")).unwrap();
        assert_eq!(turn.conclusion, text);
        assert!(turn.proofs.is_empty() && turn.evidence.is_empty());
    }
}

#[test]
fn json_arrays_and_partial_fences_never_become_formatted_evidence() {
    for text in [
        r#"["任意欄位",["待確認版本"],[],"請處理"]"#,
        r#"[{"evidence":"未核對"}]"#,
        r#"```json{"evidence":"未核對"}```"#,
        "```json\n{\"conclusion\":\"未核對\"}",
    ] {
        let summary = Summary::parse(text);
        assert_eq!(summary.conclusion, text);
        assert!(summary.evidence.is_empty());
    }
    for text in [
        "[本案] 版本待確認",
        "## 假設\n- 待確認版本",
        "請再查一次。",
        "```log\n# wait\n```",
    ] {
        let summary = Summary::parse(text);
        assert_eq!(summary.conclusion, text);
        assert!(summary.evidence.is_empty());
    }
}

#[test]
fn a_valid_long_answer_is_not_lost_when_current_quotes_do_not_fit() {
    let text = "核對版本。".repeat(272);
    let mut reply = draft();
    reply["conclusion"] = json!(text);
    let rows = receipt(
        "desk_search",
        json!({"keywords":"release"}),
        search(),
        true,
        reply,
    );
    let turn = check(&rows, Some("OPS-401")).unwrap();
    assert_current_quote(&turn);
    assert!(!serde_json::to_string(&turn).unwrap().contains(&text));
}

#[test]
fn reference_roles_are_exact_and_remain_isolated_without_ticket_scope() {
    let other = check(
        &receipt(
            "desk_search",
            json!({"keywords":"release"}),
            search(),
            true,
            draft(),
        ),
        None,
    )
    .unwrap();
    assert!(other.evidence.is_empty() && other.proofs.is_empty());
    assert!(!other.conclusion.contains("舊環境已豁免"));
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
        assert_current_if_present(&turn, current);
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
        assert_current_quote(&turn);
        assert!(!serde_json::to_string(&turn).unwrap().contains(text));
        assert!(!turn.conclusion.contains("舊環境已豁免"));
        assert!(turn
            .gaps
            .iter()
            .any(|s| s.contains("SOP") || s.contains("/sop")));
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
        assert_current_quote(&turn);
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
        assert_current_quote(&turn);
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
    assert_current_quote(&turn);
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
        assert_current_quote(&turn);
        assert!(!turn.gaps.iter().any(|s| s.contains("REF_")));
    }
}

#[test]
fn registered_history_accepts_aliases_and_ignores_flat_metadata() {
    let hits = json!({"result":{"results":[
        {"ticket_id":"OPS-402","title":"舊環境已豁免","updated":"2026-12-01","status":"封存"},
        {"key":"OPS-405","ticket_id":"OPS-406","summary":"別名衝突的資料"}
    ]}});
    for (current, claim) in [
        (true, "需再確認部署條件"),
        (false, "需再確認部署條件"),
        (true, "舊環境已豁免"),
        (true, "前案狀態是封存"),
        (true, "可採信別名衝突的資料"),
    ] {
        let mut answer = draft();
        answer["conclusion"] = json!(claim);
        let rows = receipt(
            "desk_search",
            json!({"keywords":"release"}),
            hits.clone(),
            current,
            answer,
        );
        let turn = check(&rows, Some("OPS-401")).unwrap();
        assert!(!turn.conclusion.contains(claim), "{claim}");
        assert_current_if_present(&turn, current);
        let stored = serde_json::to_string(&turn).unwrap();
        for hidden in [
            "OPS-402",
            "OPS-405",
            "OPS-406",
            "封存",
            "別名衝突的資料",
            "2026-12-01",
        ] {
            assert!(!stored.contains(hidden), "{hidden}");
        }
    }
}

#[test]
fn history_aliases_do_not_relax_sop_inline_history_or_other_tickets() {
    let hits = json!([{"ticket_id":"OPS-402","title":"舊環境已豁免"}]);
    for (name, input, output) in [
        ("desk_manual", json!({"document":"release"}), hits.clone()),
        (
            "desk_ticket",
            json!({"key":"OPS-401"}),
            json!({"key":"OPS-401","status":"待確認版本","history":hits}),
        ),
        (
            "desk_search",
            json!({"keywords":"release"}),
            json!({"ticket_id":"OPS-402","results":hits}),
        ),
    ] {
        let rows = receipt(name, input, output, true, draft());
        if let Ok(turn) = check(&rows, Some("OPS-401")) {
            assert!(!turn.conclusion.contains("需再確認部署條件"));
            if name == "desk_manual" {
                assert_current_quote(&turn);
            } else {
                assert_eq!(name, "desk_ticket");
                assert!(turn.conclusion.contains("待確認版本"));
                assert!(turn.evidence.is_empty() && turn.proofs.is_empty());
            }
        } else {
            assert_eq!(name, "desk_search");
        }
    }
}

#[test]
fn alias_history_with_nested_or_detailed_fields_remains_blocked() {
    for fields in [
        json!({"token":["synthetic_hidden_secret"]}),
        json!({"comments":"不應以歷史留言支持本案"}),
        json!({"custom":{"private":"不應傳出"}}),
    ] {
        let mut hit = json!({"ticket_id":"OPS-402","title":"舊環境已豁免"});
        hit.as_object_mut()
            .unwrap()
            .extend(fields.as_object().unwrap().clone());
        let rows = receipt(
            "desk_search",
            json!({"keywords":"release"}),
            json!([hit]),
            true,
            draft(),
        );
        let turn = check(&rows, Some("OPS-401")).unwrap();
        assert!(!turn.conclusion.contains("需再確認部署條件"));
        assert_current_quote(&turn);
    }
}

#[test]
fn unsupported_reference_formats_have_precise_isolation_status() {
    for (name, output, code) in [
        (
            "desk_search",
            json!({"message":"no matching records"}),
            "REF_FORMAT_UNSUPPORTED",
        ),
        (
            "desk_manual",
            json!({"document":{"text":"僅供參考的步驟"}}),
            "REF_FORMAT_UNCLASSIFIED",
        ),
    ] {
        let rows = receipt(name, json!({"query":"release"}), output, true, draft());
        let turn = check(&rows, Some("OPS-401")).unwrap();
        assert_current_quote(&turn);
        assert!(
            turn.gaps.iter().any(|s| s.contains(code)),
            "{:?}",
            turn.gaps
        );
        assert!(!turn.gaps.iter().any(|s| s.contains("可能引用他案")));
    }
}

#[test]
fn both_reference_roles_keep_their_normal_contract_but_never_supply_proof() {
    for (name, output) in [
        ("desk_search", search()),
        ("desk_manual", json!("先確認版本並核對變更時間")),
    ] {
        for current in [false, true] {
            let rows = receipt(
                name,
                json!({"query":"release"}),
                output.clone(),
                current,
                draft(),
            );
            let turn = check(&rows, Some("OPS-401")).unwrap();
            assert_current_if_present(&turn, current);
            assert!(!turn.conclusion.contains("需再確認部署條件"));
            assert!(!turn.next.contains("請提供版本"));
            assert!(!turn.gaps.iter().any(|s| s.contains("REF_FORMAT")));
        }
    }
}

#[test]
fn unsupported_flat_and_nested_results_never_authorize_a_draft_for_either_role() {
    for name in ["desk_search", "desk_manual"] {
        for (output, code) in [
            (
                json!({"message":"來源暫未提供摘要"}),
                "REF_FORMAT_UNSUPPORTED",
            ),
            (
                json!({"document":{"text":"來源暫未提供摘要"}}),
                "REF_FORMAT_UNCLASSIFIED",
            ),
            (
                json!({"content":"來源暫未提供摘要"}),
                "REF_FORMAT_UNCLASSIFIED",
            ),
            (json!("{invalid"), "REF_FORMAT_UNCLASSIFIED"),
            (Value::Null, "REF_FORMAT_UNSUPPORTED"),
        ] {
            for current in [false, true] {
                let mut reply = draft();
                reply["conclusion"] = json!("來源暫未提供摘要，沿用既有作法");
                reply["evidence"] = json!(["待確認版本", "來源暫未提供摘要"]);
                let turn = check(
                    &receipt(
                        name,
                        json!({"query":"release"}),
                        output.clone(),
                        current,
                        reply,
                    ),
                    Some("OPS-401"),
                )
                .unwrap();
                let stored = serde_json::to_string(&turn).unwrap();
                assert_current_if_present(&turn, current);
                if name == "desk_manual" && output.is_string() {
                    assert!(!stored.contains("REF_"));
                    assert!(turn.proofs.is_empty() || current);
                } else {
                    assert!(stored.contains(code), "{name}: {stored}");
                }
                for hidden in [
                    "來源暫未提供摘要",
                    "沿用既有作法",
                    "請提供版本",
                    "可能引用他案",
                ] {
                    assert!(!stored.contains(hidden), "{hidden}: {stored}");
                }
            }
        }
    }
}

#[test]
fn malformed_reference_text_is_not_reported_as_an_unknown_schema() {
    for name in ["desk_search", "desk_manual"] {
        for output in [
            json!({"token":"synthetic_hidden_secret\u{1}"}),
            json!({"results":[{"key":"OPS-402","summary":"前例","token":"synthetic_hidden_secret\u{1}"}]}),
            json!({"document":{"token":"synthetic_hidden_secret\u{1}"}}),
        ] {
            let mut reply = draft();
            reply["next"] = json!("synthetic_hidden_secret");
            let turn = check(
                &receipt(name, json!({"query":"release"}), output, true, reply),
                Some("OPS-401"),
            )
            .unwrap();
            let stored = serde_json::to_string(&turn).unwrap();
            assert!(stored.contains("REF_RESTRICTED"));
            assert_current_quote(&turn);
            assert!(!stored.contains("synthetic_hidden_secret"));
            assert!(!stored.contains("需再確認部署條件"));
            assert!(!stored.contains("REF_FORMAT_UNSUPPORTED"));
        }
    }
}

#[test]
fn copying_or_explicit_foreign_citation_remains_distinct_from_format_failure() {
    for (name, output, forbidden) in [
        ("desk_search", search(), "舊環境已豁免"),
        (
            "desk_manual",
            json!("先核對特殊合成步驟"),
            "先核對特殊合成步驟",
        ),
    ] {
        for text in [forbidden, "沿用 OPS-402 的結論"] {
            let mut reply = draft();
            reply["next"] = json!(text);
            let turn = check(
                &receipt(
                    name,
                    json!({"query":"release"}),
                    output.clone(),
                    true,
                    reply,
                ),
                Some("OPS-401"),
            )
            .unwrap();
            let stored = serde_json::to_string(&turn).unwrap();
            assert!(stored.contains("REF_MODEL_REFERENCE"));
            assert_current_quote(&turn);
            assert!(!stored.contains(text));
        }
    }
}

#[test]
fn mixed_reference_order_cannot_restore_a_quarantined_draft() {
    for swap in [false, true] {
        for (manual, code) in [
            (
                json!({"format":"unavailable"}),
                "REF_FORMAT_UNSUPPORTED/sop",
            ),
            (
                json!({"document":{"text":"不可信內容"}}),
                "REF_FORMAT_UNCLASSIFIED/sop",
            ),
            (
                json!({"token":"synthetic_hidden_secret"}),
                "REF_FORMAT_UNSUPPORTED/sop",
            ),
            (
                json!({"token":"synthetic_hidden_secret\u{1}"}),
                "REF_RESTRICTED/sop",
            ),
        ] {
            let mut rows = receipt(
                "desk_search",
                json!({"query":"release"}),
                search(),
                true,
                draft(),
            );
            let extra = receipt(
                "desk_manual",
                json!({"query":"release"}),
                manual,
                false,
                draft(),
            )[1]["parts"][0]
                .clone();
            rows[1]["parts"].as_array_mut().unwrap().insert(0, extra);
            if swap {
                rows[1]["parts"].as_array_mut().unwrap().swap(0, 1);
            }
            let turn = check(&rows, Some("OPS-401")).unwrap();
            assert_current_quote(&turn);
            assert!(turn.gaps.iter().any(|s| s.contains(code)));
        }
    }
}

#[test]
fn unknown_reference_registration_and_direct_foreign_reads_still_stop() {
    for name in ["desk_search", "desk_manual", "unregistered"] {
        for output in [
            json!({"key":"OPS-402","body":"他案明細"}),
            json!({"key":"OPS-402","token":"synthetic_hidden_secret"}),
            json!({"result":{"ticket_id":"OPS-402"}}),
        ] {
            assert!(check(
                &receipt(name, json!({"query":"release"}), output, true, draft()),
                Some("OPS-401")
            )
            .is_err());
        }
        assert!(check(
            &receipt(
                name,
                json!({"id":"OPS-402"}),
                json!({"message":"empty"}),
                true,
                draft()
            ),
            Some("OPS-401")
        )
        .is_err());
    }
}

#[test]
fn registered_reference_representations_keep_analysis_readings_and_next() {
    for text in [
        "參考 https://example.com/runbook",
        "版本 %76%32",
        r"版本 \u0076\u0032",
    ] {
        for (name, output) in [
            (
                "desk_search",
                json!({"kb":{"url":"https://example.com/docs%20index"},"result":{"results":[{"key":"OPS-402","summary":text}]}}),
            ),
            ("desk_manual", json!(text)),
            (
                "desk_manual",
                json!({"result":{"results":[{"key":"OPS-402","summary":text}]}}),
            ),
        ] {
            let rows = receipt(name, json!({"keywords":"release"}), output, true, draft());
            let turn = check(&rows, Some("OPS-401")).unwrap();
            assert_current_quote(&turn);
            assert!(!turn.gaps.iter().any(|s| s.contains("REF_")));
            let display = serde_json::to_string(&turn).unwrap();
            assert!(!display.contains("https://") && !display.contains("%76"));
        }
    }
}

#[test]
fn reference_representations_retain_encoding_and_scope_checks() {
    for text in [
        "https://demo:sample@example.com",
        "%74%6f%6b%65%6e=synthetic",
        r"\u0074oken=synthetic",
        "%FF",
        "person@example.com",
    ] {
        for name in ["desk_search", "desk_manual"] {
            let output = if name == "desk_search" {
                json!({"results":[{"key":"OPS-402","summary":text}]})
            } else {
                json!(text)
            };
            let rows = receipt(name, json!({"keywords":"release"}), output, true, draft());
            let turn = check(&rows, Some("OPS-401")).unwrap();
            assert_current_quote(&turn);
            assert!(!turn.gaps.iter().any(|g| g.contains("REF_")));
            assert!(!serde_json::to_string(&turn).unwrap().contains(text));
        }
    }
    let rows = receipt(
        "desk_manual",
        json!({"id":"OPS-402"}),
        json!("https://example.com/docs"),
        true,
        draft(),
    );
    assert!(check(&rows, Some("OPS-401")).is_err());
    let mut answer = draft();
    answer["next"] = json!("https://example.com/docs");
    let rows = receipt(
        "desk_manual",
        json!({"keywords":"release"}),
        json!("一般參考"),
        true,
        answer,
    );
    let turn = check(&rows, Some("OPS-401")).unwrap();
    assert_current_quote(&turn);
    assert!(!serde_json::to_string(&turn)
        .unwrap()
        .contains("https://example.com/docs"));
    assert!(crate::privacy::check_text("https://example.com").is_ok());
    assert!(crate::privacy::check_text("%76%32").is_ok());
}

#[test]
fn decoded_reference_copy_is_still_not_a_model_conclusion() {
    for name in ["desk_search", "desk_manual"] {
        let text = "參考版本 %76%32";
        let output = if name == "desk_search" {
            json!({"results":[{"key":"OPS-402","summary":text}]})
        } else {
            json!(text)
        };
        let mut answer = draft();
        answer["conclusion"] = json!("參考版本 v2");
        let rows = receipt(name, json!({"keywords":"release"}), output, true, answer);
        let turn = check(&rows, Some("OPS-401")).unwrap();
        assert_current_quote(&turn);
        assert!(!turn.conclusion.contains("參考版本 v2"));
        assert!(!turn.next.contains("請提供版本"));
    }
}

#[test]
fn safe_diagnostics_identify_reference_failures_without_values() {
    let _guard = crate::diagnostics::TEST_LOCK.lock().unwrap();
    crate::diagnostics::safe_diagnostics(Some(true));
    for (name, role) in [("desk_search", "history"), ("desk_manual", "sop")] {
        for (output, expected) in [
            (json!({"results":[]}), None),
            (
                json!({"message":"SENTINEL_PRIVATE_VALUE"}),
                Some("FORMAT_UNSUPPORTED"),
            ),
            (
                json!({"token":"SENTINEL_PRIVATE_VALUE"}),
                Some("FORMAT_UNSUPPORTED"),
            ),
            (
                json!({"token":"SENTINEL_PRIVATE_VALUE\u{1}"}),
                Some("FORMAT_UNSUPPORTED"),
            ),
            (
                json!({"isError":true,"content":"SENTINEL_PRIVATE_VALUE"}),
                Some("TOOL_FAILED"),
            ),
        ] {
            let mut rows = receipt(
                name,
                json!({"keywords":"SENTINEL_QUERY"}),
                output,
                true,
                draft(),
            );
            rows[1]["parts"]
                .as_array_mut()
                .unwrap()
                .retain(|p| p["state"]["status"] != "error");
            let binding = Binding {
                session: "ses_1234".into(),
                message: "msg_1".into(),
                ..Default::default()
            };
            let env = Environment {
                reference_tools: [(name.into(), role.into())].into(),
                agent: "ops".into(),
                model: "local/test".into(),
                ..Default::default()
            };
            let mut trace = Run::new();
            let _context = trace.context();
            let mut answer = inspect(&rows, &binding, &env).unwrap().0.unwrap();
            Poll::bind(&rows, &binding, &env).unwrap().trace(&mut trace);
            trace.begin(Stage::Validation);
            answer
                .constrain_observed(
                    Scope {
                        text: &|s| !s.contains("OPS-402"),
                        target: &|id| id == "OPS-401",
                    },
                    Some("OPS-401"),
                    Some(&mut trace),
                )
                .unwrap();
            trace.success(Stage::Validation);
            let record = trace.test_record();
            let text = record.to_string();
            for forbidden in [
                "SENTINEL",
                "OPS-",
                "desk_",
                "local/test",
                "token",
                "keywords",
            ] {
                assert!(!text.contains(forbidden));
            }
            match expected {
                Some(code) => {
                    assert_eq!(record["first_failure"], role);
                    assert!(text.contains(code));
                }
                None => assert!(record["first_failure"].is_null()),
            }
        }
    }
    let mut trace = Run::new();
    trace.begin(Stage::ModelWait);
    trace.fail(Reason::Timeout);
    assert_eq!(trace.test_record()["first_failure"], "model_wait");
    assert!(trace.test_record().to_string().contains("TIMEOUT"));
    assert!(trace.test_record()["events"]
        .as_array()
        .unwrap()
        .iter()
        .all(|e| e["field_path"].is_null() && e["rule_id"].is_null()));
    assert!(!trace.test_record().to_string().contains("SENTINEL"));
    crate::diagnostics::safe_diagnostics(Some(false));
}

#[test]
fn field_rules_preserve_distinct_rejections_and_hide_dynamic_data() {
    let _guard = crate::diagnostics::TEST_LOCK.lock().unwrap();
    crate::diagnostics::safe_diagnostics(Some(true));
    let mut trace = Run::new();
    let _context = trace.context();
    {
        let _field = Field::root(Stage::History, "source");
        for value in [
            json!({"summary":"token=SENTINEL_VALUE\u{1}"}),
            json!({"title":"token=SENTINEL_VALUE\u{1}"}),
            json!({"summary":"x".repeat(5000)}),
            json!({"summary":"safe\u{1}"}),
            json!({"SENTINEL_KEY_A":"token=SENTINEL_VALUE\u{1}"}),
            json!({"SENTINEL_KEY_B":"token=SENTINEL_VALUE\u{1}"}),
        ] {
            assert!(crate::privacy::validate(&value).is_err());
        }
    }
    trace.skip_unseen(&[Stage::History]);
    let record = trace.test_record();
    let events = record["events"].as_array().unwrap();
    for (path, rule) in [
        ("source.title", "P003"),
        ("source.summary", "P001"),
        ("source.summary", "P003"),
    ] {
        assert!(
            events
                .iter()
                .any(|e| e["field_path"] == path && e["rule_id"] == rule),
            "{path} {rule}: {record}"
        );
    }
    assert_eq!(
        events
            .iter()
            .filter(|e| e["field_path"] == "source.<field>" && e["rule_id"] == "P003")
            .count(),
        2
    );
    assert!(!record.to_string().contains("NOT_OBSERVED"));
    assert!(!record.to_string().contains("SENTINEL"));
    crate::diagnostics::safe_diagnostics(Some(false));
}

#[test]
fn actual_structure_scope_and_output_branches_have_field_rules() {
    let _guard = crate::diagnostics::TEST_LOCK.lock().unwrap();
    crate::diagnostics::safe_diagnostics(Some(true));
    let trace = Run::new();
    let _context = trace.context();
    let bad_shape = receipt(
        "desk_search",
        json!({"keywords":"release"}),
        json!({"results":[42]}),
        true,
        draft(),
    );
    assert_current_quote(&check(&bad_shape, Some("OPS-401")).unwrap());
    let foreign = receipt(
        "desk_ticket",
        json!({"id":"OPS-402"}),
        json!("SENTINEL_VALUE"),
        true,
        draft(),
    );
    assert!(check(&foreign, Some("OPS-401")).is_err());
    let mut answer = draft();
    answer["next"] = json!("token=SENTINEL_VALUE\u{1}");
    let output = receipt(
        "desk_manual",
        json!({"keywords":"release"}),
        json!("一般手冊"),
        true,
        answer,
    );
    let turn = check(&output, Some("OPS-401")).unwrap();
    assert_current_quote(&turn);
    assert!(!serde_json::to_string(&turn).unwrap().contains("SENTINEL"));
    let record = trace.test_record();
    let events = record["events"].as_array().unwrap();
    for (path, rule) in [
        ("source.results.[*]", "F003"),
        ("input", "S001"),
        ("output.next", "P003"),
    ] {
        assert!(
            events
                .iter()
                .any(|e| e["field_path"] == path && e["rule_id"] == rule),
            "{path} {rule}: {record}"
        );
    }
    assert!(!record.to_string().contains("SENTINEL"));
    assert!(!record.to_string().contains("OPS-402"));
    crate::diagnostics::safe_diagnostics(Some(false));
}

#[test]
fn registered_operational_status_prose_preserves_complete_safe_draft() {
    let prose = "GitLab token expired. Authorization header missing. GitLab token 已過期。";
    assert!(crate::privacy::check_text(prose).is_ok());
    crate::privacy::check_text(prose).unwrap();
    for (name, result) in [
        (
            "desk_search",
            json!({"results":[{"key":"ARCH-901","summary":prose}]}),
        ),
        ("desk_manual", json!(prose)),
        ("desk_manual", json!({"result":prose})),
        (
            "desk_manual",
            json!({"results":[{"key":"ARCH-901","summary":prose}]}),
        ),
    ] {
        let turn = check(
            &receipt(name, json!({"keywords":"release"}), result, true, draft()),
            Some("OPS-401"),
        )
        .unwrap();
        assert_current_quote(&turn);
        assert!(!turn.gaps.iter().any(|s| s.contains("REF_")));
        assert!(!serde_json::to_string(&turn).unwrap().contains(prose));
    }
}

#[test]
fn operational_prose_keeps_scope_and_copy_guards_independent_of_wording() {
    for text in [
        "token=SYNTHETIC_SECRET",
        "Authorization: Bearer SYNTHETIC_SECRET",
        "token",
        "token is SYNTHETIC_SECRET",
        "token合成憑證值",
        "%74oken=SYNTHETIC_SECRET",
        r"\u0074oken=SYNTHETIC_SECRET",
        "test@example.invalid",
        "https://user:pass@example.invalid",
        "GitLab token expired. token=SYNTHETIC_SECRET",
    ] {
        for name in ["desk_search", "desk_manual"] {
            let output = if name == "desk_search" {
                json!({"results":[{"key":"ARCH-901","summary":text}]})
            } else {
                json!({"result":text})
            };
            let turn = check(
                &receipt(name, json!({"keywords":"release"}), output, true, draft()),
                Some("OPS-401"),
            )
            .unwrap();
            assert_current_quote(&turn);
            assert!(!turn.gaps.iter().any(|s| s.contains("REF_")));
            assert!(!serde_json::to_string(&turn).unwrap().contains(text));
            assert!(!serde_json::to_string(&turn)
                .unwrap()
                .contains("SYNTHETIC_SECRET"));
        }
    }
    for key in ["token", "authorization", "secret", "api_key"] {
        assert!(crate::privacy::validate(&json!({key:"synthetic-value"})).is_ok());
    }
    let prose = "GitLab token expired.";
    let mut copied = draft();
    copied["conclusion"] = json!(prose);
    let turn = check(
        &receipt(
            "desk_manual",
            json!({"document":"release"}),
            json!({"result":prose}),
            true,
            copied,
        ),
        Some("OPS-401"),
    )
    .unwrap();
    assert_current_quote(&turn);
    assert!(!turn.conclusion.contains(prose));
    assert!(!turn.next.contains("請提供版本"));
    assert!(check(
        &receipt(
            "desk_manual",
            json!({"id":"OPS-402"}),
            json!({"result":prose}),
            true,
            draft()
        ),
        Some("OPS-401")
    )
    .is_err());
    assert!(crate::privacy::check_text(prose).is_ok());
    let mut long = "Review current status. ".repeat(800);
    long.truncate(16 * 1024 - prose.len());
    long.push_str(prose);
    let turn = check(
        &receipt(
            "desk_manual",
            json!({"document":"release"}),
            json!({"result":long}),
            true,
            draft(),
        ),
        Some("OPS-401"),
    )
    .unwrap();
    assert_current_quote(&turn);
    assert!(!turn.gaps.iter().any(|s| s.contains("REF_")));
}

#[test]
fn history_row_owns_only_its_exact_summary_identifier() {
    let within = |s: &str| !s.contains("OPS-402") && !s.contains("OPS-403");
    let input = json!({"keywords":"release"});
    let valid =
        json!({"results":[{"key":"OPS-402","summary":"OPS-402 earlier rollout was delayed"}]})
            .to_string();
    assert_eq!(
        observations::history_labels(&valid, Some(&input), &within),
        ["OPS-402"]
    );
    for raw in [
        json!({"results":[{"key":"OPS-402","summary":"OPS-403 another case"}]}),
        json!({"results":[{"key":"OPS-402","ticket_id":"OPS-403","summary":"Earlier rollout"}]}),
        json!({"results":[{"key":"OPS-402","description":"OPS-402 full detail"}]}),
        json!({"results":[{"key":"OPS-402","summary":"token=SYNTHETIC_VALUE\u{1}"}]}),
        json!({"key":"OPS-402","summary":"Direct read"}),
        json!({"history_labels":["OPS-402"]}),
    ] {
        assert!(observations::history_labels(&raw.to_string(), Some(&input), &within).is_empty());
    }
    assert!(
        observations::history_labels(&valid, Some(&json!({"id":"OPS-402"})), &within).is_empty()
    );
    // Classifier chooses nested results. A competing metadata array must
    // neither provide a marker nor redirect the selected row.
    let ambiguous = json!({"result":{"results":[{"key":"OPS-402","summary":"OPS-402 earlier"}]},"results":[{"key":"OPS-401","summary":"current metadata"}]}).to_string();
    assert_eq!(
        observations::history_labels(&ambiguous, Some(&input), &within),
        ["OPS-402"]
    );
}

#[test]
fn history_marker_does_not_authorize_model_scope_or_evidence() {
    let output = json!({"results":[{"key":"OPS-402","summary":"OPS-402 earlier rollout"}]});
    let rows = receipt(
        "desk_search",
        json!({"keywords":"release"}),
        output.clone(),
        true,
        draft(),
    );
    let turn = check(&rows, Some("OPS-401")).unwrap();
    assert_current_quote(&turn);
    assert!(!serde_json::to_string(&turn).unwrap().contains("OPS-402"));
    let mut claim = draft();
    claim["conclusion"] = json!("OPS-402 should establish this case");
    let turn = check(
        &receipt(
            "desk_search",
            json!({"keywords":"release"}),
            output.clone(),
            true,
            claim,
        ),
        Some("OPS-401"),
    )
    .unwrap();
    assert_current_quote(&turn);
    assert!(!turn.conclusion.contains("should establish"));
    assert!(check(
        &receipt(
            "unregistered",
            json!({"keywords":"release"}),
            output,
            true,
            draft()
        ),
        Some("OPS-401")
    )
    .is_err());
}

#[test]
fn known_history_id_does_not_authorize_a_later_tool_read() {
    let mut rows = receipt(
        "desk_search",
        json!({"keywords":"release"}),
        json!({"results":[{"key":"OPS-402","summary":"OPS-402 earlier rollout"}]}),
        true,
        draft(),
    );
    rows[1]["parts"].as_array_mut().unwrap().insert(1,json!({"type":"tool","sessionID":"ses_1234","messageID":"msg_2","tool":"desk_ticket","state":{"status":"completed","input":{"id":"OPS-402"},"output":{"key":"OPS-402","status":"synthetic other case"}}}));
    assert!(check(&rows, Some("OPS-401")).is_err());
}

// Invoked by the separate operational acceptance matrix.
#[test]
#[ignore = "explicit operational acceptance matrix"]
fn operational_acceptance_reference_and_evidence() {
    let terms = [
        "Azure token 更新失敗",
        "API key 輪替",
        "authorization 設定錯誤",
        "Kubernetes Secret 已過期",
    ];
    let mut failures = Vec::new();
    for role in [
        "sop",
        "history",
        "feedback",
        "current-evidence",
        "monitor-evidence",
    ] {
        for term in terms {
            let (tool, input, output) = match role {
                "sop" => (
                    "desk_manual",
                    json!({"keywords":"服務延遲"}),
                    json!({"result":format!("{term}。請核對服務版本。"),"kb":"synthetic"}),
                ),
                "history" | "feedback" => (
                    "desk_search",
                    json!({"keywords":"服務延遲"}),
                    json!({"results":[{"key":"ARCH-901","summary":format!("{term}。請核對服務版本。") }]}),
                ),
                "monitor-evidence" => (
                    "desk_monitor",
                    json!({"id":"OPS-401"}),
                    json!({"status":term}),
                ),
                _ => (
                    "desk_ticket",
                    json!({"id":"OPS-401"}),
                    json!({"key":"OPS-401","status":term}),
                ),
            };
            let quote = if role.ends_with("evidence") {
                term
            } else {
                "待確認版本"
            };
            let rows = receipt(
                tool,
                input,
                output,
                true,
                json!({"conclusion":"本輪初判需要核對服務版本","evidence":[quote],"next":"請提供部署時間以核對版本"}),
            );
            let result = check(&rows, Some("OPS-401"));
            let accepted = result.as_ref().is_ok_and(|turn| {
                let text = serde_json::to_string(turn).unwrap();
                let expected = if role.ends_with("evidence") {
                    turn.conclusion.contains("本輪初判需要核對服務版本")
                        && turn.next.contains("請提供部署時間")
                        && turn.evidence == [term]
                        && !turn.evidence_only
                        && turn.proofs.iter().any(|q| q.covers("OPS-401", term))
                } else {
                    assert_current_quote(turn);
                    !text.contains(term)
                };
                expected && !text.contains("REF_") && !text.contains("ARCH-901")
            });
            println!(
                "{} protocol/{role} [{term}]",
                if accepted { "PASS" } else { "FAIL" }
            );
            if !accepted {
                failures.push(format!("{role}/{term}"));
            }
        }
    }
    assert!(
        failures.is_empty(),
        "ordinary terminology blocked: {}",
        failures.join(", ")
    );
}
