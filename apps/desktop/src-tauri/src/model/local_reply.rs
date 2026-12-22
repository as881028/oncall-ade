//! Current-run display only. Persist a fixed receipt; never turn this narrative
//! into evidence, an investigation turn, a continuation or an outbound draft.
use super::*;
pub(super) const RECEIPT: &str =
    "本輪分析回覆僅本機暫存，尚未驗證；不保存原文、不列為證據或寫回。重開後不重播。";
#[derive(Clone, PartialEq)]
pub(super) struct Entry {
    narrative: native::Narrative,
    message: u64,
    company: bool,
    reset: u64,
    case: Option<(String, u64, String)>,
    comparison: Option<local_comparison::Input>,
}
use crate::native;
fn eligible(b: &Board, j: &Job, narrative: &native::Narrative) -> bool {
    let Target::Chat(chat) = j.target else {
        return false;
    };
    let authorized = if narrative.is_reference() {
        j.input["investigate"] == true && j.topics.len() == 1
            && narrative.reference_for(&j.topics[0])
            && ticket::executing(b).is_some_and(|(id, generation)| {
                id == j.topics[0] && b.cases.get(&id)
                    .and_then(|c| c.sessions.get("standard"))
                    .is_some_and(|s| s.generation == generation)
            })
    } else if j.topics.is_empty() {
        local_question::for_job(b, j).is_ok_and(|v| v.is_some())
    } else if j.topics.len() == 1 {
        local_analysis::for_prompt(b, &j.topics[0], chat).is_ok_and(|v| v.is_some())
    } else {
        local_comparison::for_job(b, j).is_ok_and(|v| v.is_some())
    };
    authorized
        && chat == b.model.chat_id
        && (j.manual.is_none() || (j.topics.is_empty() && j.input["worker"] == "manual"))
        && b.model.enabled
        && b.model.claimed
        && b.model.cloud_chat
        && b.model.analysis_engine == "opencode"
        && b.model.subscription
        && j.input["question"] == b.model.question
        && !b.model.question.is_empty()
}
pub(super) fn deliver(b: &mut Board, j: &Job, narrative: &native::Narrative, t: u64) -> bool {
    if !narrative.current() || !eligible(b, j, narrative) {
        return false;
    }
    let Target::Chat(chat) = j.target else {
        return false;
    };
    let Ok(comparison) = local_comparison::for_job(b, j) else {return false};
    let case = if let [id] = j.topics.as_slice() {
        let Some(source) = native::source(b, id, t) else {
            return false;
        };
        let Some(s) = b.cases.get(id).and_then(|c| c.sessions.get("standard")) else {
            return false;
        };
        if !s.agent_dispatch || s.state != "running" {
            return false;
        }
        Some((id.clone(), s.generation, source))
    } else {
        None
    };
    let before = b.agent.serial;
    let mut entry = Entry {
        narrative: narrative.clone(),
        message: 0,
        company: b.model.company,
        reset: b.model.reset_at,
        case,
        comparison,
    };
    finish_with_issue(
        b,
        j,
        None,
        Some(InvestigationIssue {
            received: true,
            summary: "回覆已收到｜分析尚未驗證".into(),
            text: RECEIPT.into(),
            chat_message: None,
        }),
        t,
    );
    let Some(m) = b.agent.messages.last_mut() else {
        return false;
    };
    if m.number <= before || b.model.chat_replies.get(&m.number) != Some(&chat) || m.text != RECEIPT
    {
        return false;
    }
    // Receipt delivery succeeded; do not present it as a failed model request.
    m.retry = None;
    m.advice = None;
    m.evidence.clear();
    m.title = "OpenCode · 本機暫存分析".into();
    entry.message = m.number;
    b.model.local_replies.insert(chat, entry);
    while b.model.local_replies.len() > 8 {
        b.model.local_replies.pop_first();
    }
    b.model.status = "已收到本機暫存分析；尚未驗證".into();
    true
}
fn scoped(b: &Board, chat: u64, e: &Entry) -> bool {
    e.narrative.current()
        && b.config.onboarded
        && b.model.enabled
        && b.model.cloud_chat
        && b.model.analysis_engine == "opencode"
        && b.model.company == e.company
        && b.model.reset_at == e.reset
        && b.model.chat_id == chat
        && b.model.chat_replies.get(&e.message) == Some(&chat)
        && b.agent
            .messages
            .iter()
            .any(|m| m.number == e.message && m.sent.is_some())
        && (if let Some(input) = &e.comparison {
            b.model.local_comparisons.get(&chat) == Some(input)
                && input.current_readings(b, now()).is_some()
                && b.model.finals.contains_key(&format!("agent-{}",e.message))
        } else if e.narrative.is_reference() {
            e.case.as_ref().is_some_and(|(id, _, _)| e.narrative.reference_for(id))
        } else {
            b.model.local_analysis.contains_key(&chat) || b.model.local_questions.contains_key(&chat)
        })
        && e.case.as_ref().is_none_or(|(id, generation, source)| {
            dispatch::available(b, id)
                && native::source(b, id, now()).as_deref() == Some(source)
                && b.cases
                    .get(id)
                    .and_then(|c| c.sessions.get("standard"))
                    .is_some_and(|s| s.generation == *generation && s.state == "blocked")
        })
}
pub(super) fn clear(b: &mut Board) {
    b.model.finals.clear();
    for e in b.model.local_replies.values() {
        e.narrative.revoke();
    }
    b.model.local_replies.clear();
}
pub(crate) fn reconcile(b: &mut Board) {
    super::final_text::reconcile(b);
    let stale: Vec<_> = b
        .model
        .local_replies
        .iter()
        .filter(|(chat, e)| !scoped(b, **chat, e))
        .map(|(chat, _)| *chat)
        .collect();
    for chat in stale {
        if let Some(e) = b.model.local_replies.remove(&chat) {
            e.narrative.revoke();
        }
    }
}
fn visible(b: &Board, chat: u64, e: &Entry) -> bool {
    scoped(b, chat, e)
        && b.model
            .question_links
            .as_ref()
            .is_some_and(|links| links.has_reply(chat, e.message))
}
// Called exclusively on the WebView export copy, after existing authorization
// and question-link filtering. The live Board always retains only RECEIPT.
pub(super) fn project(b: &mut Board) -> Vec<String> {
    if b.model.question_links.is_none() {
        return Vec::new();
    }
    let entries: Vec<_> = b
        .model
        .local_replies
        .iter()
        .filter(|(chat, e)| visible(b, **chat, e))
        .map(|(_, e)| e.clone())
        .collect();
    let mut labels = Vec::new();
    for e in entries {
        // In a comparison only show the already supplied case readings.
        // These are never the model's text or tool claims, and never persisted.
        let readings = e.comparison.as_ref()
            .filter(|_| e.narrative.cited_pair())
            .and_then(|v| v.current_readings(b, now()));
        let Some(m) = b
            .agent
            .messages
            .iter_mut()
            .find(|m| m.number == e.message && m.text == RECEIPT && m.evidence.is_empty())
        else {
            continue;
        };
        m.text = e.narrative.render();
        if let Some(readings) = readings {
            m.evidence = readings;
        }
        m.advice = None;
        m.retry = None;
        if let Some((id, _, _)) = &e.case {
            if let Some(issue) = b
                .cases
                .get_mut(id)
                .and_then(|c| c.sessions.get_mut("standard"))
                .and_then(|s| s.issue.as_mut())
                .filter(|i| i.chat_message == Some(e.message))
            {
                issue.text = m.text.clone();
            }
        }
        labels.push(format!("agent-{}", e.message));
    }
    labels
}

#[cfg(test)]
mod tests {
    use super::*;
    const BODY: &str = "ENTRY分析：核對「OAuth access token 自動更新失敗」的變更時序";
    fn pending() -> (Board, Job) {
        let mut b = Board::default();
        b.config.onboarded = true;
        b.model.enabled = true;
        b.model.cloud_chat = true;
        b.model.analysis_engine = "opencode".into();
        b.model.company = true;
        let t = now();
        dispatch::submit_analysis(&mut b, "如何核對服務？；OAuth access token 自動更新失敗", t)
            .unwrap();
        let j = next(&b, t).unwrap();
        assert!(claim(&mut b, &j).unwrap());
        (b, j)
    }
    #[test]
    fn reply_receipt_is_durable_but_text_is_current_and_revocable() {
        let (mut b, j) = pending();
        let narrative = native::Narrative::fixture(BODY).unwrap();
        assert!(deliver(&mut b, &j, &narrative, now()));
        let m = b.agent.messages.last().unwrap();
        assert_eq!(m.text, RECEIPT);
        assert!(m.retry.is_none() && m.evidence.is_empty() && m.advice.is_none());
        let shown = progress::with_question_links(b.clone(), None);
        assert!(shown.agent.messages.last().unwrap().text.contains(BODY));
        assert!(shown
            .agent
            .messages
            .last()
            .unwrap()
            .text
            .contains("非本案證據"));
        assert!(!serde_json::to_string(&b).unwrap().contains(BODY));
        let path = std::env::temp_dir().join(format!(
            "ade-transient-reply-{}-{}.sqlite",
            std::process::id(),
            now()
        ));
        crate::storage::load(&path).unwrap();
        crate::storage::save(&path, &mut b, None).unwrap();
        let db = rusqlite::Connection::open(&path).unwrap();
        let outbox: i64 = db
            .query_row("SELECT count(*) FROM outbox", [], |r| r.get(0))
            .unwrap();
        assert_eq!(outbox, 0);
        drop(db);
        let loaded = crate::storage::load(&path).unwrap();
        assert!(
            !serde_json::to_string(&progress::with_question_links(loaded, None))
                .unwrap()
                .contains(BODY)
        );
        std::fs::remove_file(path).unwrap();
        for kind in 0..5 {
            let mut revoked = b.clone();
            for e in revoked.model.local_replies.values_mut() {
                e.narrative = native::Narrative::fixture(BODY).unwrap();
            }
            let earlier = revoked.clone();
            assert!(
                serde_json::to_string(&progress::with_question_links(earlier.clone(), None))
                    .unwrap()
                    .contains(BODY)
            );
            match kind {
                0 => revoked.model.enabled = false,
                1 => revoked.model.company = !revoked.model.company,
                2 => revoked.model.reset_at += 1,
                3 => revoked.model.chat_id += 1,
                _ => revoked.model.analysis_engine = "gateway".into(),
            };
            reconcile(&mut revoked);
            assert!(revoked.model.local_replies.is_empty());
            assert!(
                !serde_json::to_string(&progress::with_question_links(earlier, None))
                    .unwrap()
                    .contains(BODY)
            );
            let mut restored = b.clone();
            restored.model.local_replies = revoked.model.local_replies;
            assert!(
                !serde_json::to_string(&progress::with_question_links(restored, None))
                    .unwrap()
                    .contains(BODY)
            );
        }
    }
    #[test]
    fn case_reply_disappears_when_live_source_generation_or_link_changes() {
        let t = now();
        let id = "APP-42";
        let mut b = Board::default();
        b.config.onboarded = true;
        b.model.enabled = true;
        b.model.company = true;
        b.model.cloud_chat = true;
        b.model.analysis_engine = "opencode".into();
        b.config.jira = "company".into();
        b.jira_at = t;
        b.assignments =
            Some(serde_json::from_value(json!({"state":"ready","at":t,"count":1})).unwrap());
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
        dispatch::submit_case(&mut b, id, "OAuth access token 自動更新失敗", t).unwrap();
        let j = next(&b, t).unwrap();
        assert!(claim(&mut b, &j).unwrap());
        // A reference must retain its own exact case qualification even when
        // the ordinary analysis-input capability also happens to be present.
        let wrong = native::Narrative::reference_fixture("APP-43", BODY).unwrap();
        assert!(!deliver(&mut b.clone(), &j, &wrong, t));
        let mut reference = b.clone();
        reference.model.local_analysis.clear();
        let qualified = native::Narrative::reference_fixture(id, BODY).unwrap();
        assert!(deliver(&mut reference, &j, &qualified, t));
        assert!(progress::with_question_links(reference.clone(), None)
            .agent.messages.last().unwrap().text.contains(BODY));
        assert!(!serde_json::to_string(&reference).unwrap().contains(BODY));
        reference.assignments = None;
        reconcile(&mut reference);
        assert!(reference.model.local_replies.is_empty() && !qualified.current());
        assert!(deliver(
            &mut b,
            &j,
            &native::Narrative::fixture(BODY).unwrap(),
            t
        ));
        assert!(progress::with_question_links(b.clone(), None)
            .agent
            .messages
            .last()
            .unwrap()
            .text
            .contains(BODY));
        assert!(b.cases[id].sessions["standard"].turns.is_empty());
        for kind in 0..5 {
            let mut revoked = b.clone();
            for e in revoked.model.local_replies.values_mut() {
                e.narrative = native::Narrative::fixture(BODY).unwrap();
            }
            let earlier = revoked.clone();
            assert!(
                serde_json::to_string(&progress::with_question_links(earlier.clone(), None))
                    .unwrap()
                    .contains(BODY)
            );
            match kind {
                0 => {
                    revoked
                        .cases
                        .get_mut(id)
                        .unwrap()
                        .sessions
                        .get_mut("standard")
                        .unwrap()
                        .generation += 1
                }
                1 => revoked.cases.get_mut(id).unwrap().source_version.push('x'),
                2 => revoked.cases.get_mut(id).unwrap().assignee = "someone-else".into(),
                3 => revoked.assignments = None,
                _ => revoked.agent.messages.last_mut().unwrap().sent = None,
            }
            reconcile(&mut revoked);
            assert!(revoked.model.local_replies.is_empty());
            assert!(
                !serde_json::to_string(&progress::with_question_links(earlier, None))
                    .unwrap()
                    .contains(BODY)
            );
            let mut restored = b.clone();
            restored.model.local_replies = revoked.model.local_replies;
            assert!(
                !serde_json::to_string(&progress::with_question_links(restored, None))
                    .unwrap()
                    .contains(BODY)
            );
        }
    }
    #[test]
    fn platform_roundtrip_and_reconciled_scope_changes_permanently_revoke_notes() {
        let (mut b, j) = pending();
        let n = native::Narrative::fixture(BODY).unwrap();
        assert!(deliver(&mut b, &j, &n, now()));
        let saved = b.clone();
        dispatch::select_model(&mut b, "platform").unwrap();
        dispatch::select_model(&mut b, "opencode").unwrap();
        assert!(b.model.local_replies.is_empty());
        assert!(
            !serde_json::to_string(&progress::with_question_links(saved.clone(), None))
                .unwrap()
                .contains(BODY)
        );
        assert!(
            !serde_json::to_string(&progress::with_question_links(b, None))
                .unwrap()
                .contains(BODY)
        );
        for kind in 0..6 {
            let (mut changed, j) = pending();
            assert!(deliver(
                &mut changed,
                &j,
                &native::Narrative::fixture(BODY).unwrap(),
                now()
            ));
            let saved = changed.clone();
            match kind {
                0 => changed.model.company = false,
                1 => changed.model.enabled = false,
                2 => changed.model.analysis_engine = "other".into(),
                3 => changed.model.reset_at += 1,
                4 => changed.model.chat_id += 1,
                _ => changed.config.onboarded = false,
            };
            reconcile(&mut changed);
            assert!(changed.model.local_replies.is_empty());
            assert!(
                !serde_json::to_string(&progress::with_question_links(saved.clone(), None))
                    .unwrap()
                    .contains(BODY)
            );
            let mut restored = saved.clone();
            restored.model.local_replies = changed.model.local_replies;
            assert!(
                !serde_json::to_string(&progress::with_question_links(restored, None))
                    .unwrap()
                    .contains(BODY)
            );
        }
    }
    #[test]
    fn unauthorized_or_late_delivery_does_not_publish() {
        let (mut b, j) = pending();
        assert!(!deliver(&mut b, &j,
            &native::Narrative::reference_fixture("APP-42", BODY).unwrap(), now()));
        let n = native::Narrative::fixture(BODY).unwrap();
        b.model.chat_id += 1;
        let before = serde_json::to_string(&b).unwrap();
        assert!(!deliver(&mut b, &j, &n, now()));
        assert_eq!(serde_json::to_string(&b).unwrap(), before);
        let (mut b, j) = pending();
        b.model.local_questions.clear();
        assert!(!deliver(&mut b, &j, &n, now()));
    }
}
