use super::*;
fn board() -> Board {
    let mut b = Board::default();
    b.model.enabled = true;
    b.config.onboarded = true;
    for id in ["OPS-401", "OPS-402"] {
        b.cases.insert(
            id.into(),
            Case {
                id: id.into(),
                title: "服務延遲".into(),
                assignee: "demo".into(),
                updated: now(),
                opened: now(),
                ..Default::default()
            },
        );
    }
    b
}
fn env() -> Environment {
    Environment {
        model: "fixture/analyst".into(),
        agent: "watcher".into(),
        connected: true,
        ..Default::default()
    }
}
#[test]
fn legacy_book_keeps_strict_questions_but_typed_terms_are_transient() {
    let mut b = board();
    reserve(
        &mut b,
        "start",
        "OPS-401",
        "請核對目前狀態",
        0,
        &env(),
        now(),
    )
    .unwrap();
    // Storage writes Book separately: Board serialization alone cannot prove absence.
    assert!(serde_json::to_string(&b.investigations)
        .unwrap()
        .contains("請核對目前狀態"));
    for term in [
        "Azure token 更新失敗",
        "API key 輪替",
        "authorization 設定錯誤",
        "Kubernetes Secret 已過期",
    ] {
        let mut b = board();
        let job=reserve(&mut b,"start","OPS-401",term,0,&env(),now()).unwrap();
        assert!(job.prompt.as_ref().unwrap().contains(term));
        assert!(!job.question.contains(term));
        assert_eq!(b.investigations.records["OPS-401"].local_question.as_ref().unwrap().as_str(),term);
        let saved=serde_json::to_string(&b.investigations).unwrap();
        assert!(!saved.contains(term));
        let loaded:Book=serde_json::from_str(&saved).unwrap();
        assert!(loaded.records["OPS-401"].local_question.is_none());
        reconcile(&mut b,now(),true);
        assert!(b.investigations.records["OPS-401"].local_question.is_none());
    }
}
#[test]
fn personal_pane_rejects_values_foreign_ids_and_row_indirection() {
    for q in [
        "token=a",
        "token 機密短語",
        "authorization: Bearer a",
        "user@example.invalid",
        "%74oken=a",
        "OPS-402 token 更新失敗",
        "OPS-499 token 更新失敗",
        "OTHER-999 token 更新失敗",
        "token abc",
        r"\u0074oken=a",
        "token 更新失敗 https://user:fixture@example.invalid",
        "請查第一張 token 更新失敗",
    ] {
        let mut b = board();
        let old = b.clone();
        assert!(
            reserve(&mut b, "start", "OPS-401", q, 0, &env(), now()).is_err(),
            "synthetic negative rejected"
        );
        assert!(b == old);
    }
}

#[test]
fn transient_personal_follow_recovery_and_staleness_keep_fixed_receipts() {
    let mut b=board();let t=now();let term="Azure token 更新失敗";
    let job=reserve(&mut b,"start","OPS-401",term,0,&env(),t).unwrap();
    let e=b.investigations.records.get_mut("OPS-401").unwrap();
    e.record.state="done".into();e.binding.session="ses_synthetic123".into();
    let revision=e.record.revision;
    let next=reserve(&mut b,"follow","OPS-401","API key 輪替",revision,&env(),t).unwrap();
    assert!(next.prompt.as_ref().unwrap().contains("API key 輪替"));
    assert!(!next.prompt.as_ref().unwrap().contains(term));
    assert!(!job.owns(&b));assert!(next.owns(&b));
    let e=b.investigations.records.get_mut("OPS-401").unwrap();
    e.record.state="interrupted".into();e.binding.message="msg_synthetic123".into();
    let revision=e.record.revision;
    let recovered=reserve(&mut b,"recover","OPS-401","ignored",revision,&env(),t).unwrap();
    assert!(recovered.prompt.is_none());
    assert_eq!(recovered.question,"本機暫存分析問題（原文不保存）");
    let saved=serde_json::to_string(&b.investigations).unwrap();
    assert!(!saved.contains(term) && !saved.contains("API key 輪替"));
    b.cases.get_mut("OPS-401").unwrap().updated+=1;
    assert!(!recovered.owns(&b));
    reconcile(&mut b,t,false);
    assert!(b.investigations.records["OPS-401"].local_question.is_none());
}

#[test]
fn personal_transient_evidence_is_exact_private_and_non_deserializable() {
    let quote="OPS-401 Azure token 更新失敗";
    let mut turn:Turn=serde_json::from_value(json!({"question":LOCAL_RECEIPT,"conclusion":"更新作業需要核對","evidence":[quote],"gaps":[],"next":"核對時間","tools":[],"at":1,"round":1,"model":"fixture/analyst","agent":"watcher"})).unwrap();
    turn.proofs.push(VerifiedQuote::fixture_quote("OPS-401",quote).unwrap());
    turn.keep_transient_evidence("OPS-401");
    assert!(turn.evidence.is_empty());assert_eq!(turn.ephemeral_evidence,[quote]);
    let saved=serde_json::to_string(&turn).unwrap();assert!(!saved.contains(quote));
    let mut forged:Value=serde_json::from_str(&saved).unwrap();
    forged["ephemeral_evidence"]=json!([quote]);forged["proofs"]=json!([quote]);
    let loaded:Turn=serde_json::from_value(forged).unwrap();
    assert!(loaded.proofs.is_empty() && loaded.ephemeral_evidence.is_empty());
    for rejected in ["OPS-402 Azure token 更新失敗","OPS-401 token=a","OPS-401 token 機密短語"] {
        let mut t=loaded.clone();t.evidence=vec![rejected.into()];t.proofs=turn.proofs.clone();
        t.keep_transient_evidence("OPS-401");assert!(t.ephemeral_evidence.is_empty());
    }
}

#[test]
fn advanced_draft_transfer_is_local_scoped_and_revalidated() {
 let mut b=board();b.config.advanced_ui=true;
 for term in ["Azure token 更新失敗","API key 輪替","authorization 設定錯誤","Kubernetes Secret 已過期"] {
  let old=b.clone();let q=format!("請分析 OPS-401；{term}");
  assert!(model::dispatch::native_target(&b,"",&q,None,now()).is_err());
  assert_eq!(model::dispatch::native_draft_target(&b,"",&q,None,now()).unwrap(),("OPS-401".into(),q));
  assert!(b==old);assert!(b.investigations.records.is_empty());
 }
 for q in ["OPS-401 API key=sk-proj-syntheticNotARealKey1234567890123456","OPS-401 authorization: Bearer a","OPS-401 token 機密短語","OPS-401 token=abc123","OPS-401 OTHER-999 token 更新失敗","OPS-401 OPS-402 token 更新失敗","請查第一張 token 更新失敗","OPS-401 token 更新失敗 user@example.invalid"] {
  let old=b.clone();assert!(model::dispatch::native_draft_target(&b,"",q,None,now()).is_err());assert!(b==old);
 }
 for mode in ["company","cloud","advanced","assignment"] {
  let mut changed=b.clone();match mode {"company"=>changed.model.company=true,"cloud"=>changed.model.cloud_chat=true,"advanced"=>changed.config.advanced_ui=false,_=>changed.cases.get_mut("OPS-401").unwrap().assignee="someone-else".into()};
  assert!(model::dispatch::native_draft_target(&changed,"","OPS-401 token 更新失敗",None,now()).is_err());
 }
}
