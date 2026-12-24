use super::*;
const ID: &str = "APP-42";
fn board() -> Board {
    let t = now();
    let mut b = Board::default();
    b.config.onboarded = true;
    b.model.enabled = true;
    b.model.company = true;
    b.model.cloud_chat = true;
    b.model.analysis_engine = "opencode".into();
    b.config.jira = "company".into();
    b.jira_at = t;
    b.assignments =
        Some(serde_json::from_value(json!({"state":"ready","at":t,"count":2})).unwrap());
    for id in ["APP-42", "APP-83"] {
        b.cases.insert(
            id.into(),
            Case {
                id: id.into(),
                assignee: "demo".into(),
                title: "服務延遲".into(),
                service: "catalog".into(),
                opened: t,
                updated: t,
                source_version: t.to_string(),
                signal: Some(crate::unified::Signal {
                    origin: "Jira".into(),
                    owner: id.into(),
                    symptom: String::new(),
                }),
                ..Default::default()
            },
        );
    }
    b
}
#[test]
fn native_questions_are_memory_only_and_source_bound() {
    for term in [
        "Azure token 更新失敗",
        "API key 輪替",
        "authorization 設定錯誤",
        "Kubernetes Secret 已過期",
    ] {
        let mut b = board();
        dispatch::submit_case(&mut b, ID, term, now()).unwrap();
        assert_eq!(
            for_prompt(&b, ID, b.model.chat_id)
                .unwrap()
                .unwrap()
                .as_str(),
            term
        );
        let bytes = serde_json::to_string(&b).unwrap();
        assert!(!bytes.contains(term));
        assert!(bytes.contains("本機暫存分析問題"));
        let loaded: Board = serde_json::from_str(&bytes).unwrap();
        assert!(loaded.model.local_analysis.is_empty());
        let original = b.clone();
        let view = progress::with_question_links(b.clone(), None);
        assert_eq!(view.model.question, term);
        assert!(b == original);
        assert!(for_prompt(&b, "APP-83", b.model.chat_id).is_err());
        for mutation in [
            "generation",
            "company",
            "source",
            "reset",
            "disabled",
            "assignee",
        ] {
            let mut stale = b.clone();
            match mutation {
                "generation" => {
                    stale
                        .cases
                        .get_mut(ID)
                        .unwrap()
                        .sessions
                        .get_mut("standard")
                        .unwrap()
                        .generation += 1
                }
                "company" => stale.model.company = false,
                "source" => stale.cases.get_mut(ID).unwrap().source_version.push('x'),
                "reset" => stale.model.reset_at += 1,
                "disabled" => stale.model.enabled = false,
                _ => stale.cases.get_mut(ID).unwrap().assignee = "someone-else".into(),
            }
            assert!(
                for_prompt(&stale, ID, stale.model.chat_id).is_err(),
                "{mutation}"
            );
        }
    }
}
#[test]
fn completed_ticket_projects_question_only_while_bound() {
    let t = now();
    let mut b = board();
    let q = "請核對最新資料，說明影響範圍與下一步";
    dispatch::submit_case(&mut b, ID, q, t).unwrap();
    let job = next(&b, t).unwrap();
    assert!(claim(&mut b, &job).unwrap());
    progress::accepted(&mut b, &job);
    progress::delegated(&mut b, &job, None, t);
    finish(
        &mut b,
        &job,
        Some(Reply {
            answer: "服務延遲".into(),
            evidence: vec!["MCP OpenCode · 服務延遲".into()],
            advice: None,
            draft: String::new(),
            query: None,
        }),
        t,
    );
    let saved = serde_json::to_string(&b).unwrap();
    assert!(!saved.contains(q));
    let view = progress::with_question_links(b.clone(), None);
    let session = &view.cases[ID].sessions["standard"];
    assert_eq!(session.state, "done");
    assert_eq!(session.turns.last().unwrap().question, q);
    assert_eq!(session.question, q);
    let loaded: Board = serde_json::from_str(&saved).unwrap();
    b.cases.get_mut(ID).unwrap().source_version.push('x');
    for expired in [b, loaded] {
        let view = progress::with_question_links(expired, None);
        assert!(!serde_json::to_string(&view).unwrap().contains(q));
    }
}

#[test]
fn local_analysis_scoped_retry_retains_authority_and_single_use() {
    for term in [
        "Azure token 更新失敗",
        "API key 輪替",
        "authorization 設定錯誤",
        "Kubernetes Secret 已過期",
    ] {
        let t = now();
        let mut b = board();
        dispatch::submit_case(&mut b, ID, "請核對目前狀態", t).unwrap();
        let job = next(&b, t).unwrap();
        assert!(claim(&mut b, &job).unwrap());
        finish(&mut b, &job, None, t);
        let number = b.agent.messages.last().unwrap().number.to_string();
        let view = progress::with_question_links(b.clone(), None);
        let failed = view.agent.messages.last().unwrap();
        assert_eq!(failed.question, "請核對目前狀態");
        let retry = failed.retry.as_ref().unwrap();
        assert!(retry.volatile && retry.prefixed);
        assert_eq!(
            b.agent
                .messages
                .last()
                .unwrap()
                .retry
                .as_ref()
                .unwrap()
                .scope
                .as_deref(),
            Some(ID)
        );
        let before = b.clone();
        assert!(dispatch::submit_retry(&mut b, &number, "APP-83 token=a", t).is_err());
        assert!(b == before);
        dispatch::submit_retry(&mut b, &number, term, t).unwrap();
        assert_eq!(
            for_prompt(&b, ID, b.model.chat_id)
                .unwrap()
                .unwrap()
                .as_str(),
            term
        );
        assert!(dispatch::submit_retry(&mut b, &number, term, t).is_err());
        assert!(!b
            .agent
            .messages
            .last()
            .unwrap()
            .question
            .contains("請核對目前狀態"));
        assert!(!serde_json::to_string(&b).unwrap().contains(term));
    }
}
#[test]
fn explicit_analysis_action_only_binds_one_authorized_case() {
    for term in [
        "Azure token 更新失敗",
        "API key 輪替",
        "authorization 設定錯誤",
        "Kubernetes Secret 已過期",
    ] {
        let mut b = board();
        let q = format!("請分析 {ID} 延遲原因及影響；{term}");
        dispatch::submit_analysis(&mut b, &q, now()).unwrap();
        assert_eq!(
            for_prompt(&b, ID, b.model.chat_id)
                .unwrap()
                .unwrap()
                .as_str(),
            q
        );
        assert!(!serde_json::to_string(&b).unwrap().contains(term));
    }
    for (q, expected) in [
        ("APP-99 token 更新失敗", vec![]),
        ("APP-42 APP-99 token 更新失敗", vec![ID]),
    ] {
        let mut b = board();
        dispatch::submit_analysis(&mut b, q, now()).unwrap();
        assert_eq!(b.model.sent.as_ref().unwrap().cases, expected);
        assert_eq!(
            b.model.ticket.as_ref().map(|link| link.id.as_str()),
            expected.first().copied()
        );
        assert_eq!(progress::with_question_links(b, None).model.question, q);
    }
    let mut b = board();
    let old = b.clone();
    assert!(dispatch::submit_analysis(&mut b, "APP-42 token=a\u{0001}", now()).is_err());
    assert!(b == old);
    let mut b = board();
    let mut old = b.clone();
    dispatch::submit_analysis(&mut b, "工作總覽", now()).unwrap();
    dispatch::submit(&mut old, "工作總覽", now()).unwrap();
    assert!(b == old);
}
#[test]
fn invalid_structure_and_cross_case_questions_reject_atomically() {
    let mut b = board();
    dispatch::submit_case(&mut b, ID, "OPS-499", now()).unwrap();
    assert_eq!(next(&b, now()).unwrap().topics, [ID]);
    assert_eq!(
        for_prompt(&b, ID, b.model.chat_id)
            .unwrap()
            .unwrap()
            .as_str(),
        "OPS-499"
    );
    for raw in [
        "",
        "token 更新失敗\u{0001}",
        "APP-83 token 更新失敗",
        &"字".repeat(901),
    ] {
        let mut b = board();
        let before = b.clone();
        assert!(
            dispatch::submit_case(&mut b, ID, raw, now()).is_err(),
            "unexpected acceptance: {raw}"
        );
        assert!(b == before);
    }
}

#[test]
fn comparison_retry_is_single_use_same_set_and_transient() {
    for term in [
        "Azure token 更新失敗",
        "API key 輪替",
        "authorization 設定錯誤",
        "Kubernetes Secret 已過期",
    ] {
        let t = now();
        let mut b = board();
        dispatch::submit_analysis(&mut b, "比較 APP-42 和 APP-83 的延遲原因", t).unwrap();
        let j = next(&b, t).unwrap();
        assert!(claim(&mut b, &j).unwrap());
        finish(&mut b, &j, None, t);
        let n = b.agent.messages.last().unwrap().number.to_string();
        for bad in [
            "比較 APP-42 和 APP-83：token=a\u{0001}",
            "比較 APP-42 和 OTHER-999：token 更新失敗",
            "APP-42 token 更新失敗",
        ] {
            let before = b.clone();
            assert!(dispatch::submit_retry(&mut b, &n, bad, t).is_err());
            assert!(b == before);
        }
        let q = format!("比較 APP-42 和 APP-83：{term}");
        dispatch::submit_retry(&mut b, &n, &q, t).unwrap();
        let job = next(&b, t).unwrap();
        assert_eq!(for_job(&b, &job, now()).unwrap().unwrap().as_str(), q);
        assert!(!serde_json::to_string(&b).unwrap().contains(term));
        assert!(dispatch::submit_retry(&mut b, &n, &q, t).is_err());
    }
}
#[test]
fn comparison_is_exact_scoped_volatile_and_stale_safe() {
    for term in [
        "Azure token 更新失敗",
        "API key 輪替",
        "authorization 設定錯誤",
        "Kubernetes Secret 已過期",
    ] {
        let mut b = board();
        let q = format!("比較 APP-42 和 APP-83 的延遲原因；{term}");
        dispatch::submit_analysis(&mut b, &q, now()).unwrap();
        let j = next(&b, now()).unwrap();
        let v = for_job(&b, &j, now()).unwrap().unwrap();
        assert_eq!(v.as_str(), q);
        assert_eq!(j.topics, ["APP-42", "APP-83"]);
        assert!(dispatch::check_scope(&b, "OTHER-999", now())
            .unwrap()
            .is_empty());
        assert!(!serde_json::to_string(&b).unwrap().contains(term));
        assert_eq!(
            progress::with_question_links(b.clone(), None)
                .model
                .question,
            q
        );
        let loaded: Board = serde_json::from_str(&serde_json::to_string(&b).unwrap()).unwrap();
        assert!(loaded.model.local_analysis.is_empty());
        for kind in ["source", "assignee", "closed", "reset", "company", "scope"] {
            let mut bad = b.clone();
            match kind {
                "source" => bad
                    .cases
                    .get_mut("APP-83")
                    .unwrap()
                    .source_version
                    .push('x'),
                "assignee" => bad.cases.get_mut("APP-83").unwrap().assignee = "other".into(),
                "closed" => bad.cases.get_mut("APP-83").unwrap().closed = true,
                "reset" => bad.model.reset_at += 1,
                "company" => bad.model.company = false,
                _ => bad.model.scope = Some("APP-42".into()),
            };
            assert!(for_job(&bad, &j, now()).is_err(), "{kind}");
        }
        let mut wrong = next(&b, now()).unwrap();
        wrong.topics.push("APP-99".into());
        assert!(for_job(&b, &wrong, now()).is_err());
        wrong = next(&b, now()).unwrap();
        wrong.input["sources"]["unknown"] = json!("正常");
        assert!(for_job(&b, &wrong, now()).is_err());
    }
}
#[test]
fn comparison_needs_no_fixed_heading_and_accepts_arbitrary_source_text() {
    for q in [
        "APP-42 APP-83 token 更新失敗",
        "OPS不存在 APP-42 APP-83 token=a",
        "比較 APP-42 和 APP-83；authorization: Bearer a",
        "比較 APP-42 和 APP-83；user@example.invalid",
        "比較 APP-42 和 APP-83；%74oken=a",
    ] {
        let mut b = board();
        b.cases.get_mut("APP-83").unwrap().title = "token=a".into();
        dispatch::submit(&mut b, q, now()).unwrap();
        let j = next(&b, now()).unwrap();
        assert_eq!(for_job(&b, &j, now()).unwrap().unwrap().as_str(), q);
    }
}
#[test]
fn zero_case_analysis_stays_typed_and_volatile() {
    for term in [
        "Azure token 更新失敗",
        "API key 輪替",
        "authorization 設定錯誤",
        "Kubernetes Secret 已過期",
    ] {
        for prefix in ["如何判斷服務延遲的影響範圍？；", "查 SOP；"] {
            let mut b = board();
            let q = format!("{prefix}{term}");
            let t = now();
            dispatch::submit_analysis(&mut b, &q, t).unwrap();
            let j = next(&b, t).unwrap();
            assert!(j.topics.is_empty());
            assert_eq!(j.manual.is_some(), prefix.starts_with("查 SOP"));
            assert_eq!(for_job(&b, &j, now()).unwrap().unwrap().as_str(), q);
            assert!(!j.input.to_string().contains(term));
            assert!(!serde_json::to_string(&b).unwrap().contains(term));
            assert_eq!(
                progress::with_question_links(b.clone(), None)
                    .model
                    .question,
                q
            );
            for kind in ["company", "reset", "disabled"] {
                let mut stale = b.clone();
                match kind {
                    "company" => stale.model.company = false,
                    "reset" => stale.model.reset_at += 1,
                    _ => stale.model.enabled = false,
                };
                assert!(for_job(&stale, &j, now()).is_err());
            }
            let mut injected = next(&b, t).unwrap();
            injected.input["sources"] = json!({"Jira APP-42":"unknown"});
            assert!(for_job(&b, &injected, now()).is_err());
            let loaded: Board = serde_json::from_str(&serde_json::to_string(&b).unwrap()).unwrap();
            assert!(loaded.model.local_analysis.is_empty());
        }
    }
}
#[test]
fn zero_case_retry_keeps_original_scope_and_consumes_once() {
    let t = now();
    let mut b = board();
    dispatch::submit(&mut b, "請核對服務影響範圍", t).unwrap();
    let j = next(&b, t).unwrap();
    assert!(claim(&mut b, &j).unwrap());
    finish(&mut b, &j, None, t);
    let n = b.agent.messages.last().unwrap().number.to_string();
    let old = b.clone();
    assert!(dispatch::submit_retry(&mut b, &n, "APP-42 token 更新失敗", t).is_err());
    assert!(old == b);
    dispatch::submit_retry(&mut b, &n, "Azure token 更新失敗", t).unwrap();
    let j = next(&b, t).unwrap();
    assert_eq!(
        for_job(&b, &j, now()).unwrap().unwrap().as_str(),
        "Azure token 更新失敗"
    );
    assert!(dispatch::submit_retry(&mut b, &n, "Azure token 更新失敗", t).is_err());
}
#[test]
fn sop_punctuation_and_body_are_not_an_authorization_grammar() {
    for gap in ["", " ", "\t", "　"] {
        for delimiter in [":", "："] {
            for body in [
                "token=a",
                "token abc",
                "authorization: Bearer a",
                "token 更新失敗。user@example.invalid",
                "token 更新失敗=正常",
            ] {
                let q = format!("查 SOP{gap}{delimiter}{body}");
                let mut b = board();
                dispatch::submit_analysis(&mut b, &q, now()).unwrap();
                let j = next(&b, now()).unwrap();
                assert!(j.manual.is_some());
                assert_eq!(for_job(&b, &j, now()).unwrap().unwrap().as_str(), q);
                assert!(!serde_json::to_string(&b).unwrap().contains(body));
            }
        }
    }
}
#[test]
fn broad_terminology_admission() {
    for q in [
        "token 更新失敗",
        "TOKEN 更新失敗",
        "token\t更新失敗",
        "token　更新失敗",
        "token 更新失敗。",
        "token 更新失敗；請核對",
        "token 更新失敗,請核對",
        "token 更新失敗.",
        "狀態：token 更新失敗",
        "password reset failed",
        "password 已過期",
        "API keys 輪替",
        "API  key 輪替",
        "API-key 輪替",
        "api_key 輪替",
        "authorization is missing",
        "Authorization header missing",
        "secrets 已過期",
        "Secret 已過期",
        "access token expired",
        "token rotation failed",
        "please explain token rotation",
        "token 更新失敗，原因待查",
        "查 SOP ：Azure token 更新失敗",
    ] {
        let mut b = board();
        dispatch::submit_analysis(&mut b, q, now()).unwrap_or_else(|e| panic!("{q}: {e}"));
        assert!(!serde_json::to_string(&b).unwrap().contains(q));
        assert_eq!(progress::with_question_links(b, None).model.question, q);
    }
}
#[test]
fn arbitrary_input_is_forwarded_without_vocabulary_or_encoding_rules() {
    for q in [
        "OAuth access token 自動更新失敗",
        "database password 輪替作業需要核對",
        "Authorization header 設定需要檢查",
        "Kubernetes Secret 掛載更新未生效",
        "API key 到期通知未觸發",
        "worker token 續期排程尚待確認",
        "備援 password 重置通知未送達",
        "Secret 同步流程尚未完成",
        "Authorization header 驗證結果仍需調查",
        "API keys 定期部署任務需要重試",
        "狀態：密碼輪替機制需要驗證；請核對影響範圍",
        "password 輪替作業需要核對 abc",
        "Secret 掛載更新未生效 fixture",
        "API key 到期通知未觸發=fixture",
        "Authorization header 設定需要檢查：fixture",
        "token 續期排程尚待私人片語",
        "password 輪替作業需要核對。credential=正常",
        "token 自動更新失敗。eyJhbGciOiJub25lIn0.synthetic.signature",
        "password 是輪替作業需要核對",
        "secret 的值是掛載更新未生效",
        "token abc",
        "password 私人片語",
        "Authorization header: Bearer a",
        "password reset failed",
        "API keys 輪替",
        "secrets 已過期",
        "token rotation failed",
        "token 更新失敗.",
        "狀態：token 更新失敗",
        "password 已過期",
        "API  key 輪替",
        "please explain token rotation",
        "Why did TOKEN renewal fail?",
        "症狀:密碼重設失敗的原因",
        "Please investigate password reset failures",
        "API keys are missing",
        "Secret 自動輪替失敗",
        "狀態：TOKEN 更新失敗；請核對部署時間",
        "authorization configuration failed after restart",
        "password reset failed, token refresh failed.",
        "token=a",
        "token 機密短語",
        "password reset",
        "password reset failed abc",
        "password is fixture",
        "password 是正常",
        "secret 私人片語",
        "api_key 範例代碼",
        "credential=正常",
        "authorization: Bearer a",
        "Bearer a",
        "token 更新失敗。glpat-syntheticValue",
        "token 更新失敗。user@example.invalid",
        "%74oken=a",
        r"\u0074oken=a",
        "token 更新失敗。https://user:fixture@example.invalid",
        "token 更新失敗，值=正常",
        "token 更新失敗=正常",
        "to\u{200b}ken 更新失敗",
        "status:token abc",
        "status:password reset failed:fixture",
        "token 更新失敗：a",
        "token 更新失敗。ｓｅｃｒｅｔ＝fixture",
        "token 更新失敗。token abc",
        "token 更新失敗。password is fixture",
        "token 更新失敗。credential=正常",
        "token 更新失敗。eyJhbGciOiJub25lIn0.synthetic.signature",
        "token 更新失敗。github_pat_syntheticValue",
        "token 更新失敗。sk-syntheticValue123456789",
        "token 更新失敗。https://example.invalid",
        "token 更新失敗。0912-345-678",
    ] {
        for scoped in [true, false] {
            let mut b = board();
            if scoped {
                dispatch::submit_case(&mut b, ID, q, now()).unwrap();
                assert_eq!(
                    for_prompt(&b, ID, b.model.chat_id)
                        .unwrap()
                        .unwrap()
                        .as_str(),
                    q
                );
            } else {
                dispatch::submit(&mut b, q, now()).unwrap();
                let j = next(&b, now()).unwrap();
                assert_eq!(for_job(&b, &j, now()).unwrap().unwrap().as_str(), q);
            }
            assert_eq!(progress::with_question_links(b, None).model.question, q);
        }
    }
}

#[test]
fn personal_unbound_versions_do_not_select_any_source() {
    for question in [
        "如何部署 release-42",
        "請說明 HTTP-503",
        "查 SOP：release-42 出現 HTTP-503",
    ] {
        let mut b = board();
        b.model.company = false;
        let t = now();
        dispatch::submit(&mut b, question, t).unwrap();
        let job = next(&b, t).unwrap();
        assert!(job.topics.is_empty());
        assert_eq!(job.input["sources"], json!({}));
        assert_eq!(for_job(&b, &job, t).unwrap().unwrap().as_str(), question);
        assert!(dispatch::check_scope(&b, question, t).unwrap().is_empty());
    }
}

#[test]
fn personal_bound_questions_use_only_workspace_ids() {
    let t = now();
    let mut b = board();
    b.model.company = false;
    for (q, expected) in [
        ("APP-42 與 FOREIGN-99", vec![ID]),
        ("FOREIGN-99 和 APP-42", vec![ID]),
        ("APP-99", vec![]),
    ] {
        let mut copy = b.clone();
        dispatch::submit(&mut copy, q, t).unwrap();
        let j = next(&copy, t).unwrap();
        assert_eq!(j.topics, expected);
        assert_eq!(for_job(&copy, &j, t).unwrap().unwrap().as_str(), q);
    }
    let mut copy = b.clone();
    dispatch::submit_case(&mut copy, ID, "也查 FOREIGN-99", t).unwrap();
    assert_eq!(next(&copy, t).unwrap().topics, [ID]);
    assert!(dispatch::check_scope(&b, "FOREIGN-99", t)
        .unwrap()
        .is_empty());
    dispatch::submit_case(&mut b, ID, "請核對部署狀態", t).unwrap();
    assert_eq!(next(&b, t).unwrap().topics, [ID]);
}
