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
fn legacy_final_is_verbatim_even_when_adoption_fails_and_is_never_persisted() {
    let mut b = board();
    let id = "OPS-401";
    let job = reserve(&mut b, "start", id, "調查延遲", 0, &env(), now()).unwrap();
    let text = format!(
        "  # 手冊\r\nAPI key=LEGACY_SYNTHETIC\n{}<em>結尾</em>  \n",
        "授權".repeat(5000)
    );
    let entry = b.investigations.records.get_mut(id).unwrap();
    job.settle(
        entry,
        Err(protocol::Failure::Stop(
            "回覆含受限欄位的內容，已停止顯示".into(),
        )),
        Some(FinalText::fixture(&text)),
    );
    assert_eq!(entry.record.state, "received");
    assert!(!entry.record.reviewed && entry.record.turns.is_empty());
    assert_eq!(legacy_final(&b, id, job.revision).unwrap().text(), text);
    assert!(legacy_final(&b, id, job.revision + 1).is_none());
    assert!(legacy_final(&b, "OPS-402", job.revision).is_none());
    let app = App {
        board: Mutex::new(b.clone()),
        path: Default::default(),
    };
    let status = Hub::default().status(&app).unwrap();
    assert!(status.records[id].has_final);
    assert!(!serde_json::to_string(&status)
        .unwrap()
        .contains("LEGACY_SYNTHETIC"));
    assert!(reserve(&mut b, "follow", id, "追問", job.revision, &env(), now()).is_err());
    let saved = serde_json::to_string(&b.investigations).unwrap();
    assert!(!saved.contains("LEGACY_SYNTHETIC") && !saved.contains("has_final"));
    let mut loaded: Value = serde_json::from_str(&saved).unwrap();
    loaded["records"][id]["final_text"] = json!(text);
    let mut reopened = b.clone();
    reopened.investigations = serde_json::from_value(loaded).unwrap();
    assert!(legacy_final(&reopened, id, job.revision).is_none());
    for kind in 0..6 {
        let mut changed = b.clone();
        match kind {
            0 => changed.model.reset_at += 1,
            1 => changed.cases.get_mut(id).unwrap().updated += 1,
            2 => changed.cases.get_mut(id).unwrap().assignee = "someone-else".into(),
            3 => changed.model.enabled = false,
            4 => changed.cases.get_mut(id).unwrap().comment_epoch = Some(1),
            _ => {
                changed
                    .investigations
                    .records
                    .get_mut(id)
                    .unwrap()
                    .record
                    .state = "cancelled".into()
            }
        }
        assert!(legacy_final(&changed, id, job.revision).is_none());
    }
    reconcile(&mut b, now(), true);
    assert!(legacy_final(&b, id, job.revision).is_none());
}

#[test]
fn legacy_unverified_turn_stays_out_of_sqlite_and_cannot_resume() {
    let id = "OPS-401";
    let mut b = board();
    let job = reserve(&mut b, "start", id, "核對延遲", 0, &env(), now()).unwrap();
    let raw = "  **未查證** LEGACY_DRAFT_BODY\r\nLEGACY_DRAFT_GAP\nLEGACY_DRAFT_NEXT  ";
    let turn = serde_json::from_value(json!({
        "question":"核對延遲", "conclusion":"未查證 LEGACY_DRAFT_BODY", "evidence":[],
        "gaps":["LEGACY_DRAFT_GAP"], "next":"LEGACY_DRAFT_NEXT", "tools":["desk_ticket"],
        "at":1, "round":1, "agent":"watcher", "model":"fixture/analyst"
    }))
    .unwrap();
    let path = std::env::temp_dir().join(format!(
        "ade-legacy-draft-{}-{}.sqlite",
        std::process::id(),
        now()
    ));
    crate::storage::load(&path).unwrap();
    let app = Arc::new(App {
        board: Mutex::new(b),
        path: path.clone(),
    });
    job.publish(&app, |e| {
        e.binding.session = "ses_legacy_fixture".into();
        job.settle(e, Ok(Some(turn)), Some(FinalText::fixture(raw)));
    })
    .unwrap();
    let hub = Hub::default();
    let review = hub.act(app.clone(), "review", id, "", job.revision);
    let db = rusqlite::Connection::open(&path).unwrap();
    let saved: String = db
        .query_row("SELECT data FROM investigations WHERE id=1", [], |r| {
            r.get(0)
        })
        .unwrap();
    let outbox: u64 = db
        .query_row("SELECT count(*) FROM outbox", [], |r| r.get(0))
        .unwrap();
    drop(db);
    let reopened = crate::storage::load(&path).unwrap();
    std::fs::remove_file(path).unwrap();
    assert!(
        !saved.contains("LEGACY_DRAFT_"),
        "unverified text reached investigations"
    );
    assert!(!saved.contains("ses_legacy_fixture"));
    assert_eq!(outbox, 0);
    let record = &reopened.investigations.records[id].record;
    assert_eq!(record.state, "received");
    assert!(!record.reviewed && record.turns.is_empty());
    assert!(legacy_final(&reopened, id, job.revision).is_none());
    let status = hub.status(&app).unwrap();
    assert!(status.records[id].has_final && status.records[id].turns.is_empty());
    assert!(matches!(review, Err(reason) if reason == CHANGED));
    let mut b = app.board.lock().unwrap();
    assert_eq!(legacy_final(&b, id, job.revision).unwrap().text(), raw);
    assert!(reserve(&mut b, "follow", id, "追問", job.revision, &env(), now()).is_err());
}

#[test]
fn legacy_unverified_followup_never_replaces_verified_history() {
    let mut b = board();
    let id = "OPS-401";
    let first = reserve(&mut b, "start", id, "查證", 0, &env(), now()).unwrap();
    let entry = b.investigations.records.get_mut(id).unwrap();
    entry.binding.session = "ses_fixture".into();
    let mut turn: Turn = serde_json::from_value(json!({
        "question":"查證", "conclusion":"服務延遲", "evidence":["OPS-401 監控 231ms"],
        "gaps":[], "next":"核對時間", "tools":[], "at":1, "round":1,
        "model":"fixture/analyst", "agent":"watcher"
    }))
    .unwrap();
    first.settle(
        entry,
        Ok(Some(turn.clone())),
        Some(FinalText::fixture("服務延遲")),
    );
    let follow = reserve(
        &mut b,
        "follow",
        id,
        "擴大調查",
        first.revision,
        &env(),
        now(),
    )
    .unwrap();
    let entry = b.investigations.records.get_mut(id).unwrap();
    turn.evidence.clear();
    turn.conclusion = "LEGACY_DRAFT_FOLLOW".into();
    // A missing or expired display lease must not fall back to saving a draft.
    follow.settle(entry, Ok(Some(turn)), None);
    assert_eq!(entry.record.state, "failed");
    assert_eq!(entry.record.turns.len(), 1);
    assert_eq!(entry.record.turns[0].evidence, ["OPS-401 監控 231ms"]);
    assert!(!serde_json::to_string(&b.investigations)
        .unwrap()
        .contains("LEGACY_DRAFT_FOLLOW"));
}

#[test]
fn legacy_followup_clears_previous_raw_final_and_no_text_is_not_a_success() {
    let mut b = board();
    let id = "OPS-401";
    let first = reserve(&mut b, "start", id, "查證", 0, &env(), now()).unwrap();
    let entry = b.investigations.records.get_mut(id).unwrap();
    entry.binding.session = "ses_fixture".into();
    let turn = serde_json::from_value(json!({
        "question":"查證","conclusion":"服務延遲","evidence":["OPS-401 監控 231ms"],
        "gaps":[],"next":"核對時間","tools":[],"at":1,"round":1,
        "model":"fixture/analyst","agent":"watcher"
    }))
    .unwrap();
    first.settle(
        entry,
        Ok(Some(turn)),
        Some(FinalText::fixture(" **服務延遲**  ")),
    );
    assert_eq!(entry.record.state, "done");
    assert_eq!(
        legacy_final(&b, id, first.revision).unwrap().text(),
        " **服務延遲**  "
    );
    let follow = reserve(
        &mut b,
        "follow",
        id,
        "影響範圍",
        first.revision,
        &env(),
        now(),
    )
    .unwrap();
    assert!(!first.owns(&b));
    assert!(legacy_final(&b, id, first.revision).is_none());
    let entry = b.investigations.records.get_mut(id).unwrap();
    assert!(entry.final_text.is_none());
    follow.settle(entry, Err(protocol::Failure::Stop("無回覆".into())), None);
    assert_eq!(entry.record.state, "failed");
    assert!(legacy_final(&b, id, follow.revision).is_none());
}

#[test]
fn legacy_book_keeps_fixed_receipts_for_all_operator_text() {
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
    assert!(!serde_json::to_string(&b.investigations)
        .unwrap()
        .contains("請核對目前狀態"));
    for term in [
        "token=a",
        "token 機密短語",
        "authorization: Bearer a",
        "user@example.invalid",
        "%74oken=a",
        "token abc",
        "token 更新失敗 https://user:fixture@example.invalid",
        "Azure token 更新失敗",
        "API key 輪替",
        "authorization 設定錯誤",
        "Kubernetes Secret 已過期",
    ] {
        let mut b = board();
        let job = reserve(&mut b, "start", "OPS-401", term, 0, &env(), now()).unwrap();
        assert!(job.prompt.as_ref().unwrap().contains(term));
        assert!(!job.question.contains(term));
        assert_eq!(
            b.investigations.records["OPS-401"]
                .local_question
                .as_ref()
                .unwrap()
                .as_str(),
            term
        );
        let saved = serde_json::to_string(&b.investigations).unwrap();
        assert!(!saved.contains(term));
        let loaded: Book = serde_json::from_str(&saved).unwrap();
        assert!(loaded.records["OPS-401"].local_question.is_none());
        reconcile(&mut b, now(), true);
        assert!(b.investigations.records["OPS-401"].local_question.is_none());
    }
}
#[test]
fn personal_pane_rejects_foreign_ids_malformed_text_and_row_indirection() {
    for (q, accepted) in [
        ("", false),
        ("token=abc\u{0001}", false),
        ("OPS-402 token 更新失敗", false),
        ("OPS-499 token 更新失敗", true),
        ("OTHER-999 token 更新失敗", true),
        ("請查第一張 token 更新失敗", false),
    ] {
        let mut b = board();
        let old = b.clone();
        let result = reserve(&mut b, "start", "OPS-401", q, 0, &env(), now());
        if accepted {
            let job = result.unwrap();
            assert_eq!(job.id, "OPS-401");
            assert!(job.owns(&b));
            assert_eq!(b.investigations.records.len(), 1);
            assert!(job.prompt.as_ref().unwrap().contains(q));
            assert!(!serde_json::to_string(&b.investigations)
                .unwrap()
                .contains(q));
        } else {
            assert!(result.is_err(), "{q}");
            assert!(b == old);
        }
    }
}

#[test]
fn transient_personal_follow_recovery_and_staleness_keep_fixed_receipts() {
    let mut b = board();
    let t = now();
    let term = "Azure token 更新失敗";
    let job = reserve(&mut b, "start", "OPS-401", term, 0, &env(), t).unwrap();
    let e = b.investigations.records.get_mut("OPS-401").unwrap();
    e.record.state = "done".into();
    e.binding.session = "ses_synthetic123".into();
    let revision = e.record.revision;
    let next = reserve(
        &mut b,
        "follow",
        "OPS-401",
        "API key 輪替",
        revision,
        &env(),
        t,
    )
    .unwrap();
    assert!(next.prompt.as_ref().unwrap().contains("API key 輪替"));
    assert!(!next.prompt.as_ref().unwrap().contains(term));
    assert!(!job.owns(&b));
    assert!(next.owns(&b));
    let e = b.investigations.records.get_mut("OPS-401").unwrap();
    e.record.state = "interrupted".into();
    e.binding.message = "msg_synthetic123".into();
    let revision = e.record.revision;
    let recovered = reserve(&mut b, "recover", "OPS-401", "ignored", revision, &env(), t).unwrap();
    assert!(recovered.prompt.is_none());
    assert_eq!(recovered.question, "本機暫存分析問題（原文不保存）");
    let saved = serde_json::to_string(&b.investigations).unwrap();
    assert!(!saved.contains(term) && !saved.contains("API key 輪替"));
    b.cases.get_mut("OPS-401").unwrap().updated += 1;
    assert!(!recovered.owns(&b));
    reconcile(&mut b, t, false);
    assert!(b.investigations.records["OPS-401"].local_question.is_none());
}

#[test]
fn personal_verified_evidence_survives_restart_but_proof_capabilities_do_not() {
    let quote = "OPS-401 Azure token 更新失敗";
    let mut turn:Turn=serde_json::from_value(json!({"question":LOCAL_RECEIPT,"conclusion":"更新作業需要核對","evidence":[quote],"gaps":[],"next":"核對時間","tools":[],"at":1,"round":1,"model":"fixture/analyst","agent":"watcher"})).unwrap();
    turn.proofs
        .push(VerifiedQuote::fixture_quote("OPS-401", quote).unwrap());
    let saved = serde_json::to_string(&turn).unwrap();
    assert!(saved.contains(quote));
    let mut forged: Value = serde_json::from_str(&saved).unwrap();
    forged["proofs"] = json!([quote]);
    let loaded: Turn = serde_json::from_value(forged).unwrap();
    assert!(loaded.proofs.is_empty());
    assert_eq!(loaded.evidence, [quote]);
}

#[test]
fn advanced_draft_transfer_is_local_scoped_and_revalidated() {
    let mut b = board();
    b.config.advanced_ui = true;
    for term in [
        "Azure token 更新失敗",
        "API key 輪替",
        "authorization 設定錯誤",
        "Kubernetes Secret 已過期",
        "API key=sk-proj-syntheticNotARealKey1234567890123456",
        "authorization: Bearer a",
        "token 機密短語",
        "token=abc123",
        "token 更新失敗 user@example.invalid",
    ] {
        let old = b.clone();
        let q = format!("請分析 OPS-401；{term}");
        assert_eq!(
            model::dispatch::native_target(&b, "", &q, None, now())
                .unwrap()
                .1,
            q
        );
        assert_eq!(
            model::dispatch::native_draft_target(&b, "", &q, None, now()).unwrap(),
            ("OPS-401".into(), q)
        );
        assert!(b == old);
        assert!(b.investigations.records.is_empty());
    }
    let q = "OPS-401 OTHER-999 token 更新失敗";
    let old = b.clone();
    assert_eq!(
        model::dispatch::native_draft_target(&b, "", q, None, now()).unwrap(),
        ("OPS-401".into(), q.into())
    );
    assert!(b == old);
    for q in [
        "OPS-401 OPS-402 token 更新失敗",
        "請查第一張 token 更新失敗",
        "OPS-401\u{0001}",
    ] {
        let old = b.clone();
        assert!(model::dispatch::native_draft_target(&b, "", q, None, now()).is_err());
        assert!(b == old);
    }
    for mode in ["company", "cloud", "advanced", "assignment"] {
        let mut changed = b.clone();
        match mode {
            "company" => changed.model.company = true,
            "cloud" => changed.model.cloud_chat = true,
            "advanced" => changed.config.advanced_ui = false,
            _ => changed.cases.get_mut("OPS-401").unwrap().assignee = "someone-else".into(),
        };
        assert!(model::dispatch::native_draft_target(
            &changed,
            "",
            "OPS-401 token 更新失敗",
            None,
            now()
        )
        .is_err());
    }
}
