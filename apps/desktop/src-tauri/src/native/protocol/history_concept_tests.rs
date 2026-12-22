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
fn history_concepts_keep_values_metadata_scope_and_schema_closed() {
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
        "token 更新失敗\u{0001}",
    ] {
        assert!(!accepted(
            json!({"results":[{"key":"ARCH-901","summary":value}]})
        ));
        assert!(!accepted(
            json!({"results":[{"key":"ARCH-901","summary":"Azure token 更新失敗"}],"kb":value})
        ));
    }
    for output in [
        json!({"results":[{"key":"ARCH-901","summary":"OPS-402 token 更新失敗"}]}),
        json!({"results":[{"key":"ARCH-901","summary":"Azure token 更新失敗","description":"full detail"}]}),
        json!({"results":[{"key":"ARCH-901","summary":{"text":"Azure token 更新失敗"}}]}),
        json!({"results":[{"key":"ARCH-901","summary":"Azure token 更新失敗"}],"unknown":"token=a"}),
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
