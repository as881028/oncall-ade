use super::*;

const TICKET: &str = "LAB-101";
const ALERT: &str = "KUMA-1";

fn answer() -> Board {
    let t = crate::now();
    let mut b = Board::default();
    b.unified = true;
    b.model.enabled = true;
    b.comment_epoch = 7;
    b.sample = t;
    b.kuma = Some(Default::default());
    for (id, origin) in [(TICKET, "Jira"), (ALERT, "Uptime Kuma")] {
        let c = Case {
            id: id.into(),
            assignee: "demo".into(),
            alert: id == ALERT,
            signal: Some(crate::unified::Signal {
                origin: origin.into(),
                owner: ALERT.into(),
                symptom: "availability".into(),
            }),
            service: "payment".into(),
            env: "lab".into(),
            updated: t,
            ..Default::default()
        };
        b.cases.insert(id.into(), c);
    }
    // A platform check can cite both records and have no model advice.
    // The verified comment belongs to a later revision, not to the answer.
    b.agent.say(
        t - 10,
        "LAB-101 目前影響？",
        "平台 · 跨案關聯",
        "核對付款狀態".into(),
        vec![TICKET.into(), ALERT.into()],
    );
    attach_reply(
        &mut b,
        3,
        Some(Sent {
            automatic: false,
            time: t - 11,
            after_message: 0,
            cases: vec![TICKET.into()],
        }),
    );
    b.agent.messages[0].evidence = vec![
        "Jira LAB-101 · 付款異常".into(),
        "Uptime Kuma KUMA-1 · 探測異常".into(),
    ];
    let c = b.cases.get_mut(TICKET).unwrap();
    c.contact = Some(crate::review::Contact {
        at: t - 8,
        next: None,
        stopped_follow: false,
    });
    c.changed = true;
    c.source_version = "r2".into();
    c.comment_epoch = Some(7);
    c.reply_comment = Some(
        serde_json::from_value(json!({
            "registered":t-8, "from":"r1", "through":"r2", "at":t-2
        }))
        .unwrap(),
    );
    b
}

fn links(b: &Board) -> BTreeMap<u64, String> {
    with_question_links(b.clone(), None).model.answer_comments
}

#[test]
fn a_shared_investigation_only_links_the_explicit_ticket() {
    let mut b = answer();
    let expected = BTreeMap::from([(1, TICKET.to_owned())]);
    assert_eq!(links(&b), expected);
    let m = &mut b.agent.messages[0];
    m.topics.reverse();
    m.advice = Some(Advice {
        gap: "需確認付款明細".into(),
        next: "核對來源".into(),
    });
    assert_eq!(links(&b), expected);

    for (q, cases, linked) in [
        ("KUMA-1 查證現況", vec![ALERT], false),
        ("LAB-101 和 KUMA-1", vec![TICKET, ALERT], false),
        ("付款異常", vec![], false),
        ("LAB-101 和 UNKNOWN-55", vec![TICKET], true),
        ("LAB-101 第二張呢？", vec![TICKET], false),
        ("LAB-1010 影響範圍", vec![TICKET], false),
    ] {
        let m = &mut b.agent.messages[0];
        m.question = q.into();
        m.sent.as_mut().unwrap().cases = cases.into_iter().map(String::from).collect();
        if linked {
            assert_eq!(links(&b), expected, "{q}");
        } else {
            assert!(links(&b).is_empty(), "{q}");
        }
    }
}

#[test]
fn missing_proof_or_lost_access_revokes_even_an_already_exported_link() {
    let live = with_question_links(answer(), None);
    assert_eq!(live.model.answer_comments.len(), 1);
    for change in [
        "reset",
        "no receipt",
        "late",
        "order",
        "no evidence",
        "alert only",
        "similar id",
        "manual",
        "gap",
        "disabled",
        "switched",
        "hidden",
        "unlisted",
        "no epoch",
        "new version",
        "withdrawn",
    ] {
        let mut b = live.clone();
        let m = &mut b.agent.messages[0];
        let c = b.cases.get_mut(TICKET).unwrap();
        match change {
            "reset" => b.model.reset_at = m.number,
            "no receipt" => m.sent = None,
            "late" => m.sent.as_mut().unwrap().time = m.time + 1,
            "order" => m.sent.as_mut().unwrap().after_message = m.number,
            "no evidence" => m.evidence.clear(),
            "alert only" => m.evidence.retain(|line| line.starts_with("Uptime Kuma")),
            "similar id" => m.evidence[0] = "Jira LAB-1010 · 另一張單".into(),
            "manual" => m.sop = true,
            "gap" => b.jira_error = "offline".into(),
            "disabled" => b.model.enabled = false,
            "switched" => b.unified = false,
            "hidden" => c.assignee = "other".into(),
            "unlisted" => c.unlisted = true,
            "no epoch" => c.comment_epoch = None,
            "new version" => c.source_version = "r3".into(),
            "withdrawn" => c.reply_comment = None,
            _ => unreachable!(),
        }
        assert!(links(&b).is_empty(), "{change}");
    }
}

#[test]
fn answer_links_are_display_only_and_never_loaded_from_a_snapshot() {
    let mut live = with_question_links(answer(), None);
    assert_eq!(json!(&live.model)["answer_comments"], json!({"1":TICKET}));
    let dir = std::env::temp_dir().join(format!(
        "ade-comment-links-{}-{}",
        std::process::id(),
        now()
    ));
    std::fs::create_dir(&dir).unwrap();
    let file = dir.join("test.sqlite");
    crate::storage::load(&file).unwrap();
    crate::storage::save(&file, &mut live, None).unwrap();
    assert_eq!(live.model.answer_comments[&1], TICKET);
    {
        let db = rusqlite::Connection::open(&file).unwrap();
        let raw: String = db
            .query_row("SELECT data FROM workspace", [], |row| row.get(0))
            .unwrap();
        let mut saved: Value = serde_json::from_str(&raw).unwrap();
        assert!(saved["model"].get("answer_comments").is_none());
        // Old or fabricated UI metadata cannot restore a grant, or inject a body.
        saved["model"]["answer_comments"] = json!({"1":ALERT,"2":"合成留言原文"});
        db.execute("UPDATE workspace SET data=?1", [saved.to_string()])
            .unwrap();
    }
    let loaded = crate::storage::load(&file).unwrap();
    std::fs::remove_dir_all(dir).unwrap();
    assert!(loaded.model.answer_comments.is_empty());
    assert!(!json!(&loaded).to_string().contains("合成留言原文"));
    assert_eq!(links(&loaded), BTreeMap::from([(1, TICKET.to_owned())]));
}
