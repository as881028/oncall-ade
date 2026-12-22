use super::*;
use crate::domain::Case;
use serde_json::json;

const ID: &str = "LAB-42";
const FROM: &str = "1970-01-01T00:00:10Z";
const THROUGH: &str = "1970-01-01T00:00:20Z";
const BODY: &str = " 重新登入後可以付款。\n請協助核對紀錄。 ";

fn page() -> Value {
    json!({"isLast":true,"issues":[{
        "key":ID,
        "fields":{"assignee":{"accountId":"lab-user"},"status":{"name":"Open"},
            "summary":"付款異常","service":"payment","environment":"lab",
            "symptom":"availability","updated":THROUGH},
        "oncallActivity":{"complete":true,"from":FROM,"through":THROUGH,"events":[
            {"kind":"comment_added","actor":"account-7","verifiedActor":true,"public":true,
             "created":"1970-01-01T08:00:17.800+0800","body":BODY},
            {"kind":"comment_added","actor":"account-2","verifiedActor":true,"public":true,
             "created":"1970-01-01T00:00:17.100Z"},
            {"kind":"comment_added","actor":"lab-user","verifiedActor":true,"public":true,
             "created":THROUGH}
        ]}
    }]})
}

fn proof() -> ReplyComment {
    serde_json::from_value(json!({"from":FROM,"through":THROUGH,"registered":12,"at":17})).unwrap()
}

fn board() -> Mutex<Board> {
    let mut b = Board::default();
    b.unified = true;
    b.comment_epoch = 1;
    b.model.enabled = true;
    let c = Case {
        id: ID.into(),
        assignee: "demo".into(),
        title: "付款異常".into(),
        service: "payment".into(),
        env: "lab".into(),
        source_version: THROUGH.into(),
        updated: 21,
        signal: Some(crate::unified::Signal {
            origin: "Jira".into(),
            owner: ID.into(),
            symptom: "availability".into(),
        }),
        changed: true,
        reply_comment: Some(proof()),
        comment_epoch: Some(1),
        contact: Some(crate::review::Contact {
            at: 12,
            next: None,
            stopped_follow: false,
        }),
        ..Default::default()
    };
    b.cases.insert(ID.into(), c);
    Mutex::new(b)
}

struct Fake<F>(F);
impl<F: Fn() -> Value + Send + Sync> CommentSource for Fake<F> {
    fn read(&self, id: &str) -> Result<(Ticket, String), &'static str> {
        assert_eq!(id, ID);
        parse(&(self.0)().to_string()).ok_or(UNAVAILABLE)
    }
}

#[test]
fn reads_only_the_latest_other_public_body_without_mutating_the_workspace() {
    let b = board();
    let before = b.lock().unwrap().clone();
    assert_eq!(preview(&b, &Fake(page), ID, &proof(), 1).unwrap(), BODY);
    let mut p = page();
    let events = p["issues"][0]["oncallActivity"]["events"]
        .as_array_mut()
        .unwrap();
    events.swap(0, 1);
    events[2]["created"] = json!("1970-01-01T00:00:17.8Z");
    assert_eq!(
        preview(&b, &Fake(|| p.clone()), ID, &proof(), 1).unwrap(),
        BODY
    );
    assert!(*b.lock().unwrap() == before);
}

#[test]
fn rejects_ambiguous_or_misplaced_text_and_incomplete_activity() {
    for change in [
        "tie",
        "own",
        "older",
        "extra",
        "absent",
        "internal",
        "unknown",
        "edit",
        "missing page",
        "partial",
        "wrong owner",
        "closed",
        "extra issue",
    ] {
        let mut p = page();
        let events = &mut p["issues"][0]["oncallActivity"]["events"];
        match change {
            "tie" => events[1]["created"] = json!("1970-01-01T00:00:17.800Z"),
            "own" | "older" => {
                events[0].as_object_mut().unwrap().remove("body");
                events[if change == "own" { 2 } else { 1 }]["body"] = json!(BODY);
            }
            "extra" => events[2]["body"] = json!(BODY),
            "absent" => {
                events[0].as_object_mut().unwrap().remove("body");
            }
            "internal" => events[0]["public"] = json!(false),
            "unknown" => events[0]["verifiedActor"] = json!(false),
            "edit" => events[1]["kind"] = json!("comment_edited"),
            "missing page" => p["isLast"] = json!(false),
            "partial" => p["issues"][0]["oncallActivity"]["complete"] = json!(false),
            "wrong owner" => p["issues"][0]["fields"]["assignee"]["accountId"] = json!("other"),
            "closed" => p["issues"][0]["fields"]["status"]["name"] = json!("Done"),
            _ => p["issues"]
                .as_array_mut()
                .unwrap()
                .push(page()["issues"][0].clone()),
        }
        assert!(parse(&p.to_string()).is_none(), "{change}");
    }
}

#[test]
fn checks_ticket_version_and_limits_without_filtering_words() {
    let b = board();
    let before = b.lock().unwrap().clone();
    for (field, value) in [
        ("/key", "LAB-43"),
        ("/fields/summary", "另一件事"),
        ("/fields/service", "billing"),
        ("/fields/environment", "other"),
        ("/fields/symptom", "other"),
        ("/oncallActivity/from", "1970-01-01T00:00:11Z"),
        ("/oncallActivity/events/0/created", "1970-01-01T00:00:18Z"),
    ] {
        let mut p = page();
        *p["issues"][0].pointer_mut(field).unwrap() = json!(value);
        assert_eq!(
            preview(&b, &Fake(|| p.clone()), ID, &proof(), 1),
            Err(STALE),
            "{field}"
        );
    }
    let mut p = page();
    let other = "1970-01-01T00:00:21Z";
    p["issues"][0]["fields"]["updated"] = json!(other);
    p["issues"][0]["oncallActivity"]["through"] = json!(other);
    assert_eq!(
        preview(&b, &Fake(|| p.clone()), ID, &proof(), 1),
        Err(STALE)
    );
    let mut current = page();
    current["issues"][0]["oncallActivity"]["events"][0]["body"] = json!("demo@example.invalid");
    assert_eq!(
        preview(&b, &Fake(|| current.clone()), ID, &proof(), 1).unwrap(),
        "demo@example.invalid"
    );
    for body in [" \n\t".to_owned(), "a\0b".into(), "單".repeat(1366)] {
        let mut p = page();
        p["issues"][0]["oncallActivity"]["events"][0]["body"] = json!(body);
        assert_eq!(
            preview(&b, &Fake(|| p.clone()), ID, &proof(), 1),
            Err(UNAVAILABLE)
        );
    }
    assert!(*b.lock().unwrap() == before);
}

#[test]
fn validates_before_read_and_rechecks_after_unlocked_io() {
    let no_io = Fake(|| panic!("unexpected source read"));
    let mut stale = proof();
    stale.at -= 1;
    assert_eq!(preview(&board(), &no_io, ID, &stale, 1), Err(STALE));
    for change in [
        "off",
        "startup",
        "gap",
        "reassigned",
        "unlisted",
        "closed",
        "registered",
        "revision",
        "reason",
        "service",
    ] {
        let b = board();
        let source = Fake(|| {
            let mut current = b.try_lock().expect("board locked during source read");
            let c = current.cases.get_mut(ID).unwrap();
            match change {
                "off" => current.model.enabled = false,
                "startup" => current.model.awaiting_poll = true,
                "gap" => current.jira_error = "gap".into(),
                "reassigned" => c.assignee = "other".into(),
                "unlisted" => c.unlisted = true,
                "closed" => c.closed = true,
                "registered" => c.contact.as_mut().unwrap().at += 1,
                "revision" => c.source_version = "replacement".into(),
                "reason" => c.reply_comment = None,
                _ => c.service = "billing".into(),
            }
            page()
        });
        assert_eq!(
            preview(&b, &source, ID, &proof(), 1),
            Err(STALE),
            "{change}"
        );
        if change != "service" {
            assert_eq!(preview(&b, &no_io, ID, &proof(), 1), Err(STALE), "{change}");
        }
    }
}

#[test]
fn an_ordinary_poll_does_not_revoke_current_evidence() {
    let b = board();
    let source = Fake(|| {
        let mut current = b.try_lock().unwrap();
        let before = current.clone();
        current.jira_at = crate::now();
        crate::reconcile_board(&before, &mut current, crate::now(), false);
        page()
    });
    assert_eq!(preview(&b, &source, ID, &proof(), 1).unwrap(), BODY);
}

#[test]
fn recovery_while_reading_must_not_reopen_a_revoked_preview() {
    for change in ["gap", "reassigned", "withdrawn"] {
        let b = board();
        let source = Fake(|| {
            let mut current = b.try_lock().unwrap();
            let before = current.clone();
            match change {
                "gap" => current.jira_error = "offline".into(),
                "reassigned" => current.cases.get_mut(ID).unwrap().assignee = "other".into(),
                _ => current.cases.get_mut(ID).unwrap().reply_comment = None,
            }
            crate::reconcile_board(&before, &mut current, crate::now(), false);
            let lost = current.clone();
            // Replay the original snapshot. The operation started before access
            // was lost must still fail even though the end state matches.
            current.jira_error.clear();
            current.cases = before.cases;
            crate::reconcile_board(&lost, &mut current, crate::now(), false);
            page()
        });
        assert_eq!(
            preview(&b, &source, ID, &proof(), 1),
            Err(STALE),
            "{change}"
        );
        let no_io = Fake(|| panic!("stale view read the source"));
        assert_eq!(preview(&b, &no_io, ID, &proof(), 1), Err(STALE));
        let epoch = b.lock().unwrap().cases[ID].comment_epoch.unwrap();
        assert_eq!(preview(&b, &Fake(page), ID, &proof(), epoch).unwrap(), BODY);
    }
}
