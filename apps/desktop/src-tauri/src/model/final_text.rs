//! Display receipts for jobs without a Ticket investigation session.
//! The Board carries only opaque lookup keys over IPC. The original never
//! becomes a prompt, evidence, a notification or an outgoing feedback event.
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

#[derive(Clone, PartialEq, Serialize, Deserialize)]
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

// Only final assistant text and its ownership metadata are durable. Live
// leases, drafts, question bodies, tool payloads and model sessions stay out.
#[derive(PartialEq, Serialize, Deserialize)]
pub(crate) struct Saved {
    #[serde(skip)]
    pub(crate) restored: bool,
    reset: u64,
    company: bool,
    sources: Vec<Source>,
    target: TargetKey,
    pub(crate) reply: FinalView,
    pub(crate) progress: Option<crate::final_receipt::progress::View>,
    pub(crate) initial: bool,
}

#[derive(PartialEq, Serialize, Deserialize)]
enum TargetKey {
    Message(u64),
    Alert(String, u64),
    Ticket(String, u64),
    Native(String, u64),
}

impl TargetKey {
    fn key(&self) -> String {
        match self {
            Self::Message(number) => format!("agent-{number}"),
            Self::Alert(id, generation) => format!("alert-{id}-{generation}"),
            Self::Ticket(id, _) => format!("ticket-{id}"),
            Self::Native(id, _) => format!("native-{id}"),
        }
    }
}

impl Saved {
    fn insert(
        b: &mut Board,
        target: TargetKey,
        sources: Vec<Source>,
        reply: FinalView,
        initial: bool,
        progress: Option<crate::final_receipt::progress::View>,
    ) {
        let key = target.key();
        b.saved_replies.insert(
            key,
            Arc::new(Self {
                restored: false,
                reset: b.model.reset_at,
                company: b.model.company,
                sources,
                target,
                reply,
                initial,
                progress,
            }),
        );
    }

    // Retain through an incomplete company poll. Never authorize a read
    // merely because a row still exists on disk.
    fn owned(&self, b: &Board) -> bool {
        if self.company != b.model.company || self.reset != b.model.reset_at {
            return false;
        }
        for source in &self.sources {
            if b.unconfirmed.cases.contains_key(&source.id) {
                continue;
            }
            let Some(c) = b.cases.get(&source.id) else {
                return false;
            };
            if c.closed
                || c.unlisted
                || c.comment_epoch != source.epoch
                || c.sessions.get("standard").map(|s| s.generation) != source.generation
            {
                return false;
            }
        }
        match &self.target {
            TargetKey::Message(number) => {
                *number > self.reset
                    && (!b.unconfirmed.cases.is_empty()
                        || b.agent
                            .messages
                            .iter()
                            .any(|m| m.number == *number && m.sent.is_some()))
            }
            TargetKey::Ticket(id, generation) | TargetKey::Alert(id, generation) => {
                b.unconfirmed.cases.contains_key(id)
                    || b.cases
                        .get(id)
                        .and_then(|c| c.sessions.get("standard"))
                        .is_some_and(|s| {
                            s.generation == *generation
                                && matches!(s.state.as_str(), "done" | "received" | "blocked")
                        })
            }
            TargetKey::Native(id, revision) => b.investigations.has_revision(id, *revision),
        }
    }
    fn readable(&self, b: &Board, key: &str, t: u64) -> bool {
        // A ticket may outlive its in-memory receipt during a temporary
        // assignment outage. For other routes keep checking live leases.
        (self.restored || matches!(self.target, TargetKey::Ticket(..)))
            && self.target.key() == key
            && b.config.onboarded
            && b.model.enabled
            && (!b.model.company
                || !crate::profile::company().is_some_and(|c| c.assigned.is_some())
                || company::assigned::fresh(b, t))
            && (matches!(self.target, TargetKey::Native(..)) || ticket::native_mode(b))
            && self.owned(b)
            && self
                .sources
                .iter()
                .all(|s| Source::snapshot(b, &s.id, t).as_ref() == Some(s))
            && match &self.target {
                TargetKey::Message(number) => b
                    .agent
                    .messages
                    .iter()
                    .any(|m| m.number == *number && m.sent.is_some()),
                TargetKey::Alert(id, _) => {
                    b.cases.get(id).is_some_and(|c| c.alert)
                        && self.sources.iter().any(|s| &s.id == id)
                }
                TargetKey::Native(id, _) | TargetKey::Ticket(id, _) => {
                    self.sources.len() == 1 && &self.sources[0].id == id
                }
            }
    }
}

pub(crate) fn save_ticket(
    b: &mut Board,
    id: &str,
    generation: u64,
    reply: FinalView,
    initial: bool,
    progress: crate::final_receipt::progress::View,
) {
    if let Some(source) = Source::snapshot(b, id, now()) {
        Saved::insert(
            b,
            TargetKey::Ticket(id.into(), generation),
            vec![source],
            reply,
            initial,
            Some(progress),
        );
    }
}
pub(crate) fn saved_ticket<'a>(b: &'a Board, id: &str, generation: u64) -> Option<&'a Saved> {
    let target = TargetKey::Ticket(id.into(), generation);
    let key = target.key();
    b.saved_replies
        .get(&key)
        .filter(|v| v.target == target && v.readable(b, &key, now()))
        .map(AsRef::as_ref)
}
pub(crate) fn save_native(b: &mut Board, id: &str, revision: u64, reply: FinalView) {
    if let Some(source) = Source::snapshot(b, id, now()) {
        Saved::insert(
            b,
            TargetKey::Native(id.into(), revision),
            vec![source],
            reply,
            false,
            None,
        );
    }
}
pub(crate) fn saved_native<'a>(b: &'a Board, id: &str, revision: u64) -> Option<&'a FinalView> {
    let target = TargetKey::Native(id.into(), revision);
    let key = target.key();
    b.saved_replies
        .get(&key)
        .filter(|v| v.target == target && v.readable(b, &key, now()))
        .map(|v| &v.reply)
}

pub(super) fn issue() -> InvestigationIssue {
    InvestigationIssue {
        received: true,
        summary: "回覆已收到｜尚未驗證".into(),
        text: "已收到 OpenCode 回覆。原文保存在本機，未列為證據。".into(),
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
    let saved_target = match &target {
        Owner::Chat { message, .. } => TargetKey::Message(*message),
        Owner::Alert { id, generation } => TargetKey::Alert(id.clone(), *generation),
    };
    Saved::insert(
        b,
        saved_target,
        sources.clone(),
        FinalView::from(text),
        false,
        None,
    );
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

pub(super) const RECEIPT: &str = "原文已保存在本機，尚未驗證，未列為證據或寫回。";
pub(super) fn clear(b: &mut Board) {
    b.model.finals.clear();
    b.model.local_analysis.clear();
}

pub(crate) fn reconcile(b: &mut Board) {
    let mut saved = std::mem::take(&mut b.saved_replies);
    saved.retain(|_, r| r.owned(b));
    b.saved_replies = saved;
    reconcile_live(b);
}

pub(crate) fn reconcile_live(b: &mut Board) {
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
        .chain(
            b.saved_replies
                .iter()
                .filter(|(key, r)| {
                    matches!(r.target, TargetKey::Message(_) | TargetKey::Alert(..))
                        && r.readable(b, key, t)
                })
                .map(|(key, _)| key.clone()),
        )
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
    if let Some(entry) = b.model.finals.get(&key) {
        return entry
            .current(&b, now())
            .then(|| FinalView::from(&entry.text));
    }
    let r = b.saved_replies.get(&key)?;
    (matches!(r.target, TargetKey::Message(_) | TargetKey::Alert(..))
        && r.readable(&b, &key, now()))
    .then(|| r.reply.clone())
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
    fn saved_chat_round_trip_preserves_exact_text_only_while_owned() {
        let path = std::env::temp_dir().join(format!(
            "ade-replies-{}-{}.sqlite",
            std::process::id(),
            now()
        ));
        crate::storage::load(&path).unwrap();
        let mut b = ready();
        let raw = format!(
            "  # 中文\r\n密碼 token=SYNTHETIC_ONLY\n{}  ",
            "完整保留".repeat(6000)
        );
        let key = answered(&mut b, "如何查服務延遲？", &raw);
        crate::storage::save(&path, &mut b, None).unwrap();
        let mut restored = crate::storage::load(&path).unwrap();
        restored.model.cloud_chat = true;
        restored.model.analysis_engine = "opencode".into();
        assert_eq!(keys(&restored), [key.clone()]);
        assert_eq!(restored.saved_replies[&key].reply.text, raw);
        assert!(restored.pending.is_empty());
        assert!(!serde_json::to_string(&restored)
            .unwrap()
            .contains("SYNTHETIC_ONLY"));
        let before = restored.clone();
        restored.model.reset_at += 1;
        reconcile(&mut restored);
        assert!(keys(&restored).is_empty());
        crate::storage::save(&path, &mut restored, Some(&before)).unwrap();
        assert!(crate::storage::load(&path)
            .unwrap()
            .saved_replies
            .is_empty());
        std::fs::remove_file(path).unwrap();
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
    fn restored_alert_keeps_all_incident_sources_bound() {
        let mut b = ready();
        let t = now();
        b.kuma = Some(Default::default());
        crate::kuma::apply(
            &mut b,
            Some([(7, ("checkout".into(), Some(false)))].into()),
            t,
        );
        let id = "KUMA-1";
        b.cases.get_mut(id).unwrap().sessions.insert(
            "standard".into(),
            crate::domain::Session {
                state: "received".into(),
                generation: 1,
                ..Default::default()
            },
        );
        b.cases.insert(
            "APP-1".into(),
            Case {
                id: "APP-1".into(),
                assignee: "demo".into(),
                updated: t,
                opened: t,
                ..Default::default()
            },
        );
        let sources = [id, "APP-1"]
            .iter()
            .map(|k| Source::snapshot(&b, k, t).unwrap())
            .collect();
        let target = TargetKey::Alert(id.into(), 1);
        let key = target.key();
        Saved::insert(
            &mut b,
            target,
            sources,
            FinalView::from(&FinalText::fixture("原文")),
            false,
            None,
        );
        Arc::get_mut(b.saved_replies.get_mut(&key).unwrap())
            .unwrap()
            .restored = true;
        assert_eq!(keys(&b), [key]);
        b.cases.get_mut("APP-1").unwrap().updated += 1;
        assert!(keys(&b).is_empty());
        b.cases.get_mut(id).unwrap().closed = true;
        reconcile(&mut b);
        assert!(b.saved_replies.is_empty());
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
