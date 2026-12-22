// Native user text is scoped to the in-memory request, including explicit case actions.
#[test]
fn explicit_case_question_is_not_in_workspace_or_outbox() {
    let t = now();
    let mut b = personal(t);
    let q = "請核對部署時間 token=fixture";
    dispatch::submit_case(&mut b, "CI-3142", q, t).unwrap();
    let job = next(&b, t).unwrap();
    assert!(local_analysis::for_job(&b, &job, t)
        .unwrap()
        .unwrap()
        .as_str()
        .contains(q));
    let path = std::env::temp_dir().join(format!(
        "ade-boundary-proof-{}-{}.sqlite",
        std::process::id(),
        t
    ));
    crate::storage::load(&path).unwrap();
    crate::storage::save(&path, &mut b, None).unwrap();
    let db = rusqlite::Connection::open(&path).unwrap();
    let raw: String = db
        .query_row("SELECT data FROM workspace WHERE id=1", [], |r| r.get(0))
        .unwrap();
    assert!(!raw.contains(q));
    let outbox: i64 = db
        .query_row("SELECT count(*) FROM outbox", [], |r| r.get(0))
        .unwrap();
    assert_eq!(outbox, 0);
    drop(db);
    std::fs::remove_file(path).unwrap();
}
#[test]
fn ordinary_quote_admission_is_word_independent() {
    let t = now();
    let mut b = personal(t);
    ticket::investigate(&mut b, "CI-3142", "", t).unwrap();
    let j = next(&b, t).unwrap();
    let mut info = native::Analysis {
        proofs: Vec::new(),
        answer: "請核對部署版本".into(),
        next: "查看部署時間".into(),
        evidence: vec!["等待時間 20 分鐘".into()],
        gap: String::new(),
        tools: vec![],
        model: "fixture/analyst".into(),
        agent: "watcher".into(),
    };
    assert!(reply(&j, &info).is_some());
    for text in [
        "Azure token 更新失敗",
        "API key 輪替",
        "authorization 設定錯誤",
        "Kubernetes Secret 已過期",
    ] {
        info.evidence = vec![text.into()];
        assert!(reply(&j, &info).is_some());
    }
}

#[test]
fn typed_exact_quote_is_required_for_local_durable_evidence() {
    let t = now();
    let mut b = personal(t);
    ticket::investigate(&mut b, "CI-3142", "", t).unwrap();
    let j = next(&b, t).unwrap();
    for text in [
        "Azure token 更新失敗",
        "API key 輪替",
        "authorization 設定錯誤",
        "Kubernetes Secret 已過期",
    ] {
        let mut info = native::Analysis {
            proofs: vec![native::VerifiedQuote::fixture_quote("CI-3142", text).unwrap()],
            answer: "請核對部署版本".into(),
            gap: String::new(),
            next: "查看部署時間".into(),
            evidence: vec![text.into()],
            model: "fixture/analyst".into(),
            agent: "watcher".into(),
            tools: vec![],
        };
        assert!(reply(&j, &info)
            .unwrap()
            .evidence
            .iter()
            .any(|v| v == &format!("MCP OpenCode · {text}")));
        info.proofs = vec![native::VerifiedQuote::fixture_quote("OPS-402", text).unwrap()];
        assert!(reply(&j, &info).is_none());
        info.proofs = vec![native::VerifiedQuote::fixture_quote("CI-3142", text).unwrap()];
        info.evidence = vec![format!("{text} 已確認")];
        assert!(reply(&j, &info).is_none());
    }
}
