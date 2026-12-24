//! Display receipts for jobs without a Ticket investigation session.
//! The Board carries only opaque lookup keys over IPC. The original never
//! becomes a Reply, evidence, a prompt, a notification or a database field.
use super::*;
use crate::final_receipt::{main_window, FinalText, FinalView};

#[derive(Clone, PartialEq)]
pub(super) struct Entry {
    text: FinalText,
    detail: Option<Arc<str>>,
    company: bool,
    reset: u64,
    target: Owner,
    sources: Vec<Source>,
}

#[derive(Clone, PartialEq)]
enum Owner {
    Chat { chat: u64, message: u64 },
    Alert { id: String, generation: u64 },
}

#[derive(Clone, PartialEq)]
pub(super) struct Source {
    pub(super) id: String,
    stamp: String,
    pub(super) epoch: Option<u64>,
    pub(super) generation: Option<u64>,
}

impl Source {
    pub(super) fn snapshot(b: &Board, id: &str, t: u64) -> Option<Self> {
        let c = b.cases.get(id)?;
        if !dispatch::available(b, id) || b.unconfirmed.cases.contains_key(id) {
            return None;
        }
        let stamp = if c.alert {
            if b.unknown || !b.monitor_error.is_empty() || !b.kuma.as_ref()?.fresh(b.sample, t) {
                return None;
            }
            let (origin, reading) = crate::unified::evidence(b, c);
            format!("{origin} · {reading}")
        } else {
            crate::native::source(b, id, t)?
        };
        Some(Self {
            id: id.into(),
            stamp,
            epoch: c.comment_epoch,
            generation: c.sessions.get("standard").map(|s| s.generation),
        })
    }
}

pub(super) fn issue() -> InvestigationIssue {
    InvestigationIssue {
        received: true,
        summary: "回覆已收到｜尚未驗證".into(),
        text: "已收到 OpenCode 回覆。原文只留在本機記憶體，未列為證據，重開後不保留。".into(),
        chat_message: None,
    }
}

pub(super) fn attach(b: &mut Board, j: &Job, text: &FinalText, detail: Option<String>, t: u64) {
    let (key, target) = match &j.target {
        Target::Chat(chat) => {
            let Some(m) = b.agent.messages.last() else {
                return;
            };
            if b.model.chat_replies.get(&m.number) != Some(chat) {
                return;
            }
            (
                format!("agent-{}", m.number),
                Owner::Chat {
                    chat: *chat,
                    message: m.number,
                },
            )
        }
        Target::Case(id, round, generation) if round == "standard" => (
            format!("alert-{id}-{generation}"),
            Owner::Alert {
                id: id.clone(),
                generation: *generation,
            },
        ),
        _ => return,
    };
    // Bind all incident members, including any monitor selected by chat.
    let Some(sources) = j
        .topics
        .iter()
        .map(|id| Source::snapshot(b, id, t))
        .collect::<Option<Vec<_>>>()
    else {
        return;
    };
    b.model.finals.insert(
        key,
        Entry {
            text: text.clone(),
            detail: detail.map(Arc::from),
            target,
            sources,
            company: b.model.company,
            reset: b.model.reset_at,
        },
    );
}

impl Entry {
    fn current(&self, b: &Board, t: u64) -> bool {
        if !b.config.onboarded
            || !b.model.enabled
            || !ticket::native_mode(b)
            || self.company != b.model.company
            || self.reset != b.model.reset_at
            || !self.text.current()
        {
            return false;
        }
        if !self
            .sources
            .iter()
            .all(|s| Source::snapshot(b, &s.id, t).as_ref() == Some(s))
        {
            return false;
        }
        match &self.target {
            Owner::Chat { chat, message } => {
                *message > self.reset
                    && b.model.chat_replies.get(message) == Some(chat)
                    && b.agent
                        .messages
                        .iter()
                        .any(|m| m.number == *message && m.sent.is_some())
            }
            Owner::Alert { id, generation } => b.cases.get(id).is_some_and(|c| {
                c.alert
                    && c.sessions.get("standard").is_some_and(|s| {
                        s.generation == *generation
                            && matches!(s.state.as_str(), "done" | "received" | "blocked")
                    })
            }),
        }
    }
}

pub(super) const RECEIPT: &str =
    "本輪分析回覆僅本機暫存，尚未驗證；不保存原文、不列為證據或寫回。重開後不重播。";
pub(super) fn clear(b: &mut Board) {
    b.model.finals.clear();
    b.model.local_analysis.clear();
}

pub(crate) fn reconcile(b: &mut Board) {
    let t = now();
    let mut entries = std::mem::take(&mut b.model.finals);
    entries.retain(|_, e| e.current(b, t));
    b.model.finals = entries;
}

pub(super) fn keys(b: &Board) -> Vec<String> {
    let t = now();
    b.model
        .finals
        .iter()
        .filter(|(_, e)| e.current(b, t))
        .map(|(key, _)| key.clone())
        .collect()
}

// Only project provisional ADE details on the authorized WebView copy.
// The host Board always keeps the fixed receipt.
pub(super) fn project(b: &mut Board) {
    let visible = |number: u64| {
        b.model.chat_replies.get(&number).is_some_and(|chat| {
            b.model
                .question_links
                .as_ref()
                .is_some_and(|links| links.has_reply(*chat, number))
        })
    };
    let mut details = crate::final_receipt::details(b);
    let mut replies = Vec::new();
    for entry in b
        .model
        .final_keys
        .iter()
        .filter_map(|k| b.model.finals.get(k))
    {
        let Some(detail) = &entry.detail else {
            continue;
        };
        match &entry.target {
            Owner::Chat { message, .. } => {
                if visible(*message) {
                    replies.push((*message, detail.clone()));
                }
            }
            Owner::Alert { id, generation } => {
                details.push((id.clone(), *generation, detail.clone()))
            }
        }
    }
    for (id, generation, detail) in details {
        let Some(issue) = b
            .cases
            .get_mut(&id)
            .and_then(|c| c.sessions.get_mut("standard"))
            .filter(|s| {
                s.generation == generation && matches!(s.state.as_str(), "received" | "blocked")
            })
            .and_then(|s| s.issue.as_mut())
            .filter(|i| i.received && i.text == RECEIPT)
        else {
            continue;
        };
        // The case was authorized independently. Expiring a chat message
        // must not erase the detail on its still-current investigation.
        if let Some(number) = issue.chat_message.filter(|number| visible(*number)) {
            replies.push((number, detail.clone()));
        }
        issue.text = detail.to_string();
    }
    for (number, detail) in replies {
        if let Some(m) = b.agent.messages.iter_mut().find(|m| {
            m.number == number && m.text == RECEIPT && m.advice.is_none() && m.evidence.is_empty()
        }) {
            m.text = detail.to_string();
        }
    }
}

#[tauri::command]
pub(crate) fn opencode_reply(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Arc<App>>,
    key: String,
) -> Option<FinalView> {
    if !main_window(&window) {
        return None;
    }
    let b = state.board.lock().ok()?;
    let entry = b.model.finals.get(&key)?;
    entry
        .current(&b, now())
        .then(|| FinalView::from(&entry.text))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ready() -> Board {
        let mut b = Board::default();
        b.config.onboarded = true;
        b.config.auto = false;
        b.model.enabled = true;
        b.model.cloud_chat = true;
        b.model.analysis_engine = "opencode".into();
        b
    }

    fn answered(b: &mut Board, q: &str, text: &str) -> String {
        let t = now();
        dispatch::submit_analysis(b, q, t).unwrap();
        let job = next(b, t).unwrap();
        assert!(claim(b, &job).unwrap());
        progress::delegated(b, &job, None, t);
        finish_with_issue(b, &job, None, Some(issue()), t);
        attach(b, &job, &FinalText::fixture(text), None, t);
        let m = b.agent.messages.last().unwrap();
        let key = format!("agent-{}", m.number);
        assert!(m.retry.is_none() && m.advice.is_none() && m.evidence.is_empty());
        assert_eq!(b.model.finals[&key].text.text(), text);
        assert!(keys(b).contains(&key));
        key
    }

    #[test]
    fn originals_stay_with_each_reply_and_never_serialize() {
        let mut b = ready();
        let raw = format!(
            "  ## 原文\r\ntoken=SYNTHETIC_FINAL_ONLY\n{}  ",
            "完整保留".repeat(4000)
        );
        let first = answered(&mut b, "如何查服務延遲？", &raw);
        let second = answered(&mut b, "查 SOP", "  <b>SYNTHETIC_FINAL_ONLY</b>  ");
        assert_ne!(first, second);
        reconcile(&mut b);
        assert_eq!(keys(&b).len(), 2);
        assert_eq!(b.model.finals[&first].text.text(), raw);
        let view = progress::with_question_links(b.clone(), None);
        assert_eq!(view.model.final_keys.len(), 2);
        for snapshot in [&b, &view] {
            let saved = serde_json::to_string(snapshot).unwrap();
            assert!(!saved.contains("SYNTHETIC_FINAL_ONLY"));
            let reloaded: Board = serde_json::from_str(&saved).unwrap();
            assert!(reloaded.model.final_keys.is_empty() && keys(&reloaded).is_empty());
        }
        for action in 0..5 {
            let mut changed = b.clone();
            match action {
                0 => changed.model.enabled = false,
                1 => changed.model.company = true,
                2 => changed.model.reset_at += 1,
                3 => changed.model.chat_replies.clear(),
                _ => dispatch::select_model(&mut changed, "platform").unwrap(),
            }
            reconcile(&mut changed);
            assert!(changed.model.finals.is_empty());
        }
        b.agent.messages.remove(0);
        reconcile(&mut b);
        assert_eq!(keys(&b), [second]);
    }

    #[test]
    fn comparison_loses_the_entire_original_when_either_source_changes() {
        let mut b = ready();
        for id in ["APP-42", "APP-83"] {
            b.cases.insert(
                id.into(),
                Case {
                    id: id.into(),
                    assignee: "demo".into(),
                    title: "服務延遲".into(),
                    updated: now(),
                    opened: now(),
                    ..Default::default()
                },
            );
        }
        answered(&mut b, "比較 APP-42 和 APP-83 的延遲原因", "原文");
        for id in ["APP-42", "APP-83"] {
            let mut changed = b.clone();
            changed.cases.get_mut(id).unwrap().updated += 1;
            assert!(keys(&changed).is_empty());
            reconcile(&mut changed);
            changed.cases = b.cases.clone();
            assert!(keys(&changed).is_empty());
        }
    }

    #[test]
    fn chat_on_a_monitor_is_bound_to_the_selected_alert() {
        let mut b = ready();
        b.kuma = Some(Default::default());
        crate::kuma::apply(
            &mut b,
            Some([(7, ("checkout".into(), Some(false)))].into()),
            now(),
        );
        answered(
            &mut b,
            "請分析 KUMA-1 的異常原因",
            "password=SYNTHETIC_FINAL_ONLY",
        );
        b.cases.get_mut("KUMA-1").unwrap().closed = true;
        assert!(keys(&b).is_empty());
    }
}
