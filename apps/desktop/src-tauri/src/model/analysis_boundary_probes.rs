// Contract probes, NOT terminology acceptance. The original red suite is unchanged.
#[test]
fn boundary_probe_explicit_case_action_is_still_a_saved_question() {
    let t = now();
    let mut b = personal(t);
    let q = "請核對部署時間";
    dispatch::submit_case(&mut b, "CI-3142", q, t).unwrap();
    assert!(b.model.question.contains(q));
    let path = std::env::temp_dir().join(format!("ade-boundary-proof-{}-{}.sqlite", std::process::id(), t));
    crate::storage::load(&path).unwrap();
    crate::storage::save(&path, &mut b, None).unwrap();
    let db = rusqlite::Connection::open(&path).unwrap();
    let raw: String = db.query_row("SELECT data FROM workspace WHERE id=1", [], |r| r.get(0)).unwrap();
    assert!(raw.contains(q));
    let outbox: i64 = db.query_row("SELECT count(*) FROM outbox", [], |r| r.get(0)).unwrap();
    assert_eq!(outbox, 0);
    drop(db);
    std::fs::remove_file(path).unwrap();
    println!("BOUNDARY explicit case action -> model question -> saved workspace; no outbox");
}
#[test]
fn boundary_probe_value_controls_fail_before_case_state_mutation() {
    for q in ["token=a", "Authorization: Bearer a", "api_key: a", "%74oken=a", r"\u0074oken=a", "user@example.invalid", "https://user:fixture@example.invalid"] {
        let t = now();
        let mut b = personal(t);
        let before = serde_json::to_value(&b).unwrap();
        assert!(dispatch::submit_case(&mut b, "CI-3142", q, t).is_err());
        assert_eq!(serde_json::to_value(&b).unwrap(), before);
    }
    println!("BOUNDARY 7 synthetic value controls rejected before state mutation");
}
#[test]
fn boundary_probe_exact_concept_quote_cannot_enter_existing_durable_reply() {
    let t=now();
    let mut b=personal(t);
    ticket::investigate(&mut b,"CI-3142","",t).unwrap();
    let j=next(&b,t).unwrap();
    let mut info=native::Analysis {source_reply: None, transient_reply: None,proofs:Vec::new(),answer:"請核對部署版本".into(),next:"查看部署時間".into(),evidence:vec!["等待時間 20 分鐘".into()],gap:String::new(),tools:vec![],model:"fixture/analyst".into(),agent:"watcher".into()};
    assert!(reply(&j,&info).is_some());
    for text in ["Azure token 更新失敗","API key 輪替","authorization 設定錯誤","Kubernetes Secret 已過期"] {
        info.evidence=vec![text.into()];
        assert!(reply(&j,&info).is_none());
    }
    println!("BOUNDARY neutral exact quote accepted; 4 concept quotes rejected by durable reply gate (known product failures)");
}

#[test]
fn typed_exact_quote_is_required_for_local_durable_evidence() {
    let t=now();let mut b=personal(t);ticket::investigate(&mut b,"CI-3142","",t).unwrap();let j=next(&b,t).unwrap();
    for text in ["Azure token 更新失敗","API key 輪替","authorization 設定錯誤","Kubernetes Secret 已過期"] {
        let mut info=native::Analysis{source_reply: None, transient_reply: None,proofs:vec![native::VerifiedQuote::fixture_quote("CI-3142",text).unwrap()],answer:"請核對部署版本".into(),gap:String::new(),next:"查看部署時間".into(),evidence:vec![text.into()],model:"fixture/analyst".into(),agent:"watcher".into(),tools:vec![]};
        assert!(reply(&j,&info).unwrap().evidence.iter().any(|v|v==&format!("MCP OpenCode · {text}")));
        info.proofs=vec![native::VerifiedQuote::fixture_quote("OPS-402",text).unwrap()];assert!(reply(&j,&info).is_none());
        info.proofs=vec![native::VerifiedQuote::fixture_quote("CI-3142",text).unwrap()];info.evidence=vec![format!("{text} 已確認")];assert!(reply(&j,&info).is_none());
    }
}
