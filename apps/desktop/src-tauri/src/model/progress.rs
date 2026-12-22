// In-memory signals from the worker. The coordinator never
// supplies source values, ticket IDs, or progress text.
use super::*;
use std::collections::BTreeMap;

#[cfg(test)]
mod answer_comment_tests;

#[derive(Clone, PartialEq, Serialize)]
pub(crate) struct QuestionLinks {
    #[serde(skip_serializing_if = "Option::is_none")]
    active: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    interrupted: Option<u64>,
    queued: Vec<u64>,
    replies: Vec<(u64, u64)>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    volatile: Vec<String>,
}

impl QuestionLinks {
    pub(super) fn has_reply(&self, chat: u64, message: u64) -> bool {
        self.replies.contains(&(chat, message))
    }
}

// A successful completion and a failed attempt both have a message.
// Expiring an inaccessible question never creates a link to its successor.
pub(super) fn attach_reply(b: &mut Board, id: u64, sent: Option<Sent>) {
    let Some(m) = b.agent.messages.last_mut() else {
        return;
    };
    m.sent = sent;
    if m.sent.is_some() {
        b.model.chat_replies.insert(m.number, id);
        // Only the bounded conversation can still be a navigation target.
        b.model.chat_replies.retain(|number, _| {
            b.agent
                .messages
                .iter()
                .any(|message| message.number == *number)
        });
    }
}

pub(crate) fn active_question(b: &Board) -> Option<u64> {
    (b.model.enabled
        && !b.model.question.is_empty()
        && b.model.sent.is_some()
        && !dispatch::lost_scope(b))
    .then_some(b.model.chat_id)
}

// Called only for an accepted operator action, before background reconciliation.
// The same chat endpoints can submit a new question or issue a local command.
// Only a command produces its own immediate receipt.
pub(crate) fn interrupts(b: &Board, op: &str, id: &str, serial: u64) -> bool {
    match op {
        "agent" | "ask_analysis" | "ask_case" | "ask_shift" | "local_command" | "daily" | "list_page" => b
            .agent
            .messages
            .last()
            .is_some_and(|m| m.number > serial && !m.question.is_empty() && m.sent.is_none()),
        "standard" | "personal" | "cancel_standard" | "observe" | "take_back" | "snooze"
        | "resume_prompt" | "remind_prompt" | "set_follow" | "confirm_review" | "track_reply"
        | "ack_case" | "related" | "reply" | "correction" => {
            b.cases
                .get(id)
                .is_some_and(|c| c.id == id && control::visible(c))
                && b.model
                    .sent
                    .as_ref()
                    .is_some_and(|s| !s.cases.iter().any(|key| key == id))
        }
        _ => false,
    }
}

// Derive links on an exported copy. Do not reconstruct them from persisted
// text, timestamps or case IDs, which can be identical across requests.
pub(crate) fn with_question_links(mut b: Board, interrupted: Option<u64>) -> Board {
    b.model.answer_comments = if b.unified && b.model.enabled {
        let t = now();
        b.agent
            .messages
            .iter()
            .filter_map(|m| control::answer_comment(&b, m, t).map(|id| (m.number, id)))
            .collect()
    } else {
        BTreeMap::new()
    };
    b.can_open_jira = crate::jira::available(&b, now());
    b.model.initial_queue = ticket::queue(&b, now());
    let active = active_question(&b);
    let state = &mut b.model;
    let replies: Vec<_> = b
        .agent
        .messages
        .iter()
        .filter_map(|m| {
            if m.number <= state.reset_at {
                return None;
            }
            let id = state.chat_replies.get(&m.number)?;
            let sent = m.sent.as_ref()?;
            let visible = sent
                .cases
                .iter()
                .chain(&m.topics)
                .chain(&m.page_owners)
                .all(|case| {
                    b.cases
                        .get(case)
                        .is_some_and(|c| c.id == *case && control::visible(c))
                });
            visible.then_some((*id, m.number))
        })
        .collect();
    state.question_links =
        (state.enabled && (active.is_some() || !replies.is_empty())).then(|| QuestionLinks {
            active,
            interrupted: active.filter(|id| Some(*id) == interrupted),
            queued: state
                .queued
                .iter()
                .filter(|_| active.is_some())
                .map(|q| q.chat_id)
                .collect(),
            replies,
            volatile: Vec::new(),
        });
    b.model.final_keys = super::final_text::keys(&b);
    super::final_text::project(&mut b);
    let mut volatile=super::local_analysis::project(&mut b);
    volatile.extend(super::local_comparison::project(&mut b));
    volatile.extend(super::local_question::project(&mut b));
    volatile.extend(super::local_reply::project(&mut b));
    if let Some(links)=b.model.question_links.as_mut() { links.volatile=volatile; }
    b
}

#[derive(Clone, PartialEq, Serialize)]
pub(crate) struct Progress {
    pub role: &'static str,
    pub readings: BTreeMap<String, String>,
    pub stale: bool,
    #[serde(skip)]
    topics: Vec<String>,
    #[serde(skip)]
    pub(super) delegated: bool,
}
pub(super) fn hidden(p: &Option<Progress>) -> bool {
    !p.as_ref().is_some_and(|p| p.delegated)
}
fn owns(b: &Board, j: &Job) -> bool {
    b.model.subscription
        && b.model.claimed
        && !b.model.question.is_empty()
        && j.target == Target::Chat(b.model.chat_id)
        && j.input["question"] == b.model.question
}
pub(super) fn begin(b: &mut Board, j: &Job) {
    if !owns(b, j) {
        return;
    }
    // dispatch::next already dropped unselected sources and capped each value.
    let Ok(readings) = serde_json::from_value(j.input["sources"].clone()) else {
        return;
    };
    b.model.progress = Some(Progress {
        role: j.role(),
        topics: j.topics.clone(),
        readings,
        stale: false,
        delegated: false,
    });
}
// This callback is invoked by the actual worker adapter, never by an elapsed timer.
pub(super) fn delegated(b: &mut Board, j: &Job, tool: Option<(&str, &str)>, t: u64) {
    if !owns(b, j) {
        return;
    }
    let company = b.model.company;
    // A native Ticket reservation authorizes an ID lookup, not forwarding
    // these local progress labels as model inputs or verified evidence.
    let bound_ticket = ticket::native_mode(b)
        && ticket::current(b, t)
        && b.model
            .ticket
            .as_ref()
            .is_some_and(|link| j.topics == [link.id.clone()]);
    let Some(p) = b.model.progress.as_mut().filter(|p| !p.delegated) else {
        return;
    };
    if let Some((name, text)) = tool {
        if !company
            || p.readings.len() >= 8
            || check_text(name).is_err()
            || check_text(text).is_err()
        {
            return;
        }
        if !p.stale {
            p.readings.insert(format!("MCP {name}"), short(text, 320));
        }
    }
    if !bound_ticket
        && !p.stale
        && (p.readings.is_empty()
            || p.readings
                .iter()
                .any(|(k, v)| check_text(k).is_err() || check_text(v).is_err()))
    {
        return;
    }
    p.delegated = true;
    refresh(b, t);
    ticket::delegated(b, t);
}
impl Progress {
    fn valid(&self, b: &Board, t: u64) -> bool {
        if self.topics.iter().any(|id| {
            b.cases
                .get(id)
                .is_none_or(|c| !control::visible(c) || c.unlisted)
        }) {
            return false;
        }
        if b.kuma.is_some() || b.model.company || ticket::native_mode(b) {
            // Compare only selected sources. Independent feeds may fail or
            // recover during a lookup without changing its evidence.
            if dispatch::source_gap(b, &self.topics, t) {
                return false;
            }
            let (_, mut selected) = incident_sources(b, self.topics.clone());
            if let Some(state) = &b.kuma {
                let uses_kuma = (!b.model.company && !self.topics.is_empty())
                    || (self.topics.is_empty() && !ticket::native_mode(b))
                    || self.topics.iter().any(|id| b.cases[id].alert);
                if uses_kuma
                    && (!state.fresh(b.sample, t)
                        || (self.readings.contains_key("Uptime Kuma")
                            && !b.monitor_error.is_empty()))
                {
                    return false;
                }
                if self.topics.is_empty() && uses_kuma {
                    selected.insert("Uptime Kuma".into(), json!(state.summary()));
                }
            }
            return selected.len()
                == self
                    .readings
                    .keys()
                    .filter(|k| !k.starts_with("MCP "))
                    .count()
                && selected.iter().all(|(key, value)| {
                    self.readings
                        .get(key)
                        .is_some_and(|v| value.as_str().is_some_and(|s| short(s, 320) == *v))
                });
        }
        let latest = sources(b);
        self.readings.iter().all(|(key, value)| {
            latest[key]
                .as_str()
                .is_some_and(|s| short(s, 320) == *value)
        })
    }
}
// Standard actions name their case. For chat commands the parser has already
// resolved spelling and scope, so use its new single-case receipt.
pub(crate) fn requested(
    b: &Board,
    op: &str,
    id: &str,
    (generation, serial): (u64, u64),
) -> Option<(String, u64)> {
    if !b.model.enabled || b.model.generation != generation.checked_add(1)? {
        return None;
    }
    let id = match op {
        "standard" | "investigate" | "ask_shift" => id,
        "agent" | "ask_analysis" if ticket::explicit(b) => &b.model.ticket.as_ref()?.id,
        "agent" | "ask_analysis" | "local_command" => {
            let receipt = b.agent.messages.last()?;
            if receipt.number <= serial || receipt.topics.len() != 1 {
                return None;
            }
            &receipt.topics[0]
        }
        _ => return None,
    };
    if !dispatch::available(b, id) {
        return None;
    }
    let c = &b.cases[id];
    let s = c.sessions.get("standard")?;
    if c.id != id
        || s.state != "running"
        || s.generation != b.model.generation
        || s.new_alert
        || (!s.agent_dispatch
            && manual_intent(&s.question, s.turns.last().is_some_and(|v| v.sop)).is_some())
    {
        return None;
    }
    Some((id.to_owned(), s.generation))
}

// Called inside the committed claim, after the host rechecked the target and inputs.
pub(super) fn accepted(b: &mut Board, j: &Job) {
    b.model.executing = match &j.target {
        Target::Chat(_) if owns(b, j) => ticket::executing(b),
        Target::Case(id, round, generation) if round == "standard" => {
            Some((id.clone(), *generation))
        }
        _ => None,
    };
}

// Latch changes, including an outage that recovers before the final answer.
pub(crate) fn refresh(b: &mut Board, t: u64) {
    if let Some((id, generation)) = &b.model.executing {
        let same = b.cases.get(id).is_some_and(|c| {
            control::visible(c)
                && !c.unlisted
                && !c.closed
                && c.sessions
                    .get("standard")
                    .is_some_and(|s| s.state == "running" && s.generation == *generation)
        });
        if !same {
            b.model.executing = None;
        }
    }
    if !b.model.subscription || !b.model.claimed || b.model.question.is_empty() {
        b.model.progress = None;
    } else if b
        .model
        .progress
        .as_ref()
        .is_some_and(|p| !p.stale && !p.valid(b, t))
    {
        let p = b.model.progress.as_mut().unwrap();
        p.stale = true;
        p.readings.clear();
    }
}
pub(super) fn finish(b: &mut Board, j: &Job, t: u64) -> bool {
    if !owns(b, j) {
        return false;
    }
    refresh(b, t);
    b.model
        .progress
        .take()
        .is_some_and(|p| p.delegated && p.stale)
}

#[cfg(test)]
mod tests {
    use super::*;
    const ID: &str = "CI-3142";

    fn idle(t: u64) -> Board {
        let mut b = Board::default();
        b.config.onboarded = true;
        b.config.auto = false;
        prepare(&mut b, t);
        b
    }

    fn links(b: &Board) -> Option<QuestionLinks> {
        with_question_links(b.clone(), None).model.question_links
    }

    #[test]
    fn interruption_is_only_in_the_successful_local_response() {
        let t = now();
        let dir = std::env::temp_dir().join(format!("ade-interruption-{}-{t}", std::process::id()));
        std::fs::create_dir(&dir).unwrap();
        let path = dir.join("chat.sqlite");
        crate::storage::load(&path).unwrap();
        let mut b = idle(t);
        dispatch::select_model(&mut b, "subscription").unwrap();
        crate::storage::save(&path, &mut b, None).unwrap();
        let app = App {
            board: std::sync::Mutex::new(b),
            path,
        };
        let first = app
            .operator_action("agent", "", |b| dispatch::submit(b, "CI-3142 進度", t))
            .unwrap();
        assert!(first.model.question_links.unwrap().interrupted.is_none());
        let local =
            |q: &str| app.operator_action("local_command", "", |b| control::local_command(b, q, t));
        assert!(local("重查 CI-3142 REL-4827").is_err());
        assert_eq!(app.board.lock().unwrap().agent.serial, 0);
        let mut current = local("重查 REL-4827").unwrap();
        assert_eq!(current.model.requested, Some(("REL-4827".into(), 1)));
        assert_eq!(
            json!(current.model)["question_links"],
            json!({"active":1,"interrupted":1,"queued":[],"replies":[]})
        );
        assert!(app.board.lock().unwrap().model.question_links.is_none());
        assert!(links(&app.board.lock().unwrap())
            .unwrap()
            .interrupted
            .is_none());
        assert!(!next(&current, t)
            .unwrap()
            .input
            .to_string()
            .contains("interrupted"));
        crate::storage::save(&app.path, &mut current, None).unwrap();
        let raw: String = rusqlite::Connection::open(&app.path)
            .unwrap()
            .query_row("SELECT data FROM workspace WHERE id=1", [], |r| r.get(0))
            .unwrap();
        assert!(!raw.contains("question_links"));
        // The active chat now reserves the Ticket's standard investigation.
        // A competing request is rejected without affecting the active link.
        assert!(app
            .operator_action("standard", ID, |b| b.apply("standard", ID, "重新查證", t))
            .is_err());
        assert_eq!(active_question(&app.board.lock().unwrap()), Some(1));
        let same = app
            .operator_action("personal", ID, |b| b.apply("personal", ID, "重新查證", t))
            .unwrap();
        assert!(same.model.question_links.unwrap().interrupted.is_none());
        let other = app
            .operator_action("cancel_standard", "REL-4827", |b| {
                control::cancel_standard(b, "REL-4827", "1", t)
            })
            .unwrap();
        assert_eq!(other.model.question_links.unwrap().interrupted, Some(1));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn interruption_cannot_follow_a_replacement_or_an_ordinary_queue_entry() {
        let t = now();
        let mut b = idle(t);
        dispatch::submit(&mut b, "CI-3142 進度", t).unwrap();
        let token = active_question(&b);
        let serial = b.agent.serial;
        dispatch::submit(&mut b, "查狀態 REL-4827", t).unwrap();
        assert!(interrupts(&b, "agent", "", serial));
        let serial = b.agent.serial;
        dispatch::submit(&mut b, "REL-4827 進度", t).unwrap();
        assert!(!interrupts(&b, "agent", "", serial));
        assert!(!interrupts(&b, "local_command", "", serial));
        assert!(!interrupts(&b, "read", "REL-4827", 0));
        assert!(!interrupts(&b, "auto", "REL-4827", 0));
        assert!(!interrupts(&b, "ack_case", ID, serial));
        assert!(interrupts(&b, "ack_case", "REL-4827", serial));
        b.cases.get_mut("REL-4827").unwrap().assignee = "other".into();
        assert!(!interrupts(&b, "ack_case", "REL-4827", serial));
        b.cases.get_mut("REL-4827").unwrap().assignee = "demo".into();
        b.cases.get_mut(ID).unwrap().assignee = "other".into();
        assert!(active_question(&b).is_none());
        assert!(!interrupts(&b, "ack_case", ID, serial));
        assert!(dispatch::expire_scope(&mut b, t));
        let after = with_question_links(b, token).model.question_links.unwrap();
        assert_eq!(after.active, Some(2));
        assert!(after.interrupted.is_none());
    }

    #[test]
    fn question_links_survive_same_second_duplicate_queue_and_management_receipts() {
        let t = now();
        let mut b = idle(t);
        for _ in 0..3 {
            dispatch::submit(&mut b, "CI-3142 進度", t).unwrap();
        }
        let first = links(&b).unwrap();
        assert_eq!(first.active, Some(1));
        assert_eq!(first.queued, [2, 3]);
        assert!(first.replies.is_empty());
        assert_eq!(json!(b.model.queued[0]), json!(b.model.queued[1]));
        dispatch::submit(&mut b, "查狀態 REL-4827", t).unwrap();
        let mut expected = vec![];
        for id in 1..=3 {
            let job = next(&b, t).unwrap();
            assert!(job.target == Target::Chat(id));
            super::super::finish(&mut b, &job, platform::local(&job), t);
            expected.push((id, b.agent.serial));
            let current = links(&b).unwrap();
            assert_eq!(current.active, (id < 3).then_some(id + 1));
            assert_eq!(current.queued, if id == 1 { vec![3] } else { vec![] });
            assert_eq!(current.replies, expected);
        }
        assert!(b.model.question_links.is_none());
        b.cases.get_mut(ID).unwrap().assignee = "other".into();
        assert!(links(&b).is_none());
        b.agent.forget(ID);
        b.cases.get_mut(ID).unwrap().assignee = "demo".into();
        assert!(links(&b).is_none());
    }

    #[test]
    fn question_links_drop_revoked_and_trimmed_turns_without_retargeting() {
        let t = now();
        let mut b = idle(t);
        for q in ["CI-3142 進度", "CI-3142 進度", "REL-4827 進度"] {
            dispatch::submit(&mut b, q, t).unwrap();
        }
        let old = next(&b, t).unwrap();
        b.cases.get_mut(ID).unwrap().assignee = "other".into();
        assert!(dispatch::expire_scope(&mut b, t));
        assert_eq!(links(&b).unwrap().active, Some(3));
        super::super::finish(&mut b, &old, platform::local(&old), t);
        assert!(links(&b).unwrap().replies.is_empty());
        let job = next(&b, t).unwrap();
        super::super::finish(&mut b, &job, None, t);
        assert_eq!(links(&b).unwrap().replies, [(3, b.agent.serial)]);
        b.model.reset_at = b.agent.serial;
        assert!(links(&b).is_none());
        b.cases.get_mut(ID).unwrap().assignee = "demo".into();
        for _ in 0..35 {
            dispatch::submit(&mut b, "CI-3142 進度", t).unwrap();
            let job = next(&b, t).unwrap();
            super::super::finish(&mut b, &job, platform::local(&job), t);
        }
        assert_eq!(b.model.chat_replies.len(), b.agent.messages.len());
        let visible = links(&b).unwrap();
        assert_eq!(visible.replies.len(), 32);
        assert_eq!(visible.replies.last(), Some(&(38, b.agent.serial)));
        for _ in 0..32 {
            dispatch::submit(&mut b, "查狀態 REL-4827", t).unwrap();
        }
        assert!(links(&b).is_none());
    }

    #[test]
    fn question_links_exported_on_actions_only_and_never_reloaded() {
        let t = now();
        let dir = std::env::temp_dir().join(format!("ade-question-{}-{t}", std::process::id()));
        std::fs::create_dir(&dir).unwrap();
        let path = dir.join("question.sqlite");
        crate::storage::load(&path).unwrap();
        let mut b = idle(t);
        dispatch::select_model(&mut b, "subscription").unwrap();
        crate::storage::save(&path, &mut b, None).unwrap();
        let app = App {
            board: std::sync::Mutex::new(b),
            path,
        };
        let mut current = app
            .operator_action("agent", "", |b| dispatch::submit(b, "現在需要做什麼？", t))
            .unwrap();
        assert_eq!(
            json!(current.model)["question_links"],
            json!({"active":1,"queued":[],"replies":[]})
        );
        let job = next(&current, t).unwrap();
        assert!(!job.input.to_string().contains("question_links"));
        app.change(|b| {
            assert!(b.model.question_links.is_none());
            assert!(claim(b, &job)?);
            let mut answer = platform::local(&job).unwrap();
            answer.query = Some(ReadQuery::List(workspace::Query::Open));
            super::super::finish(b, &job, Some(answer), t);
            Ok(())
        })
        .unwrap();
        current = with_question_links(app.board.lock().unwrap().clone(), None);
        let m = current.agent.messages.last().unwrap();
        assert!(m.sent.is_some() && m.page.is_some());
        assert_eq!(
            json!(current.model)["question_links"],
            json!({"queued":[],"replies":[[1,m.number]]})
        );
        crate::storage::save(&app.path, &mut current, None).unwrap();
        let raw: String = rusqlite::Connection::open(&app.path)
            .unwrap()
            .query_row("SELECT data FROM workspace WHERE id=1", [], |r| r.get(0))
            .unwrap();
        for key in ["question_links", "chat_id", "chat_replies", "chat_serial"] {
            assert!(!raw.contains(key));
        }
        assert!(serde_json::from_value::<State>(json!(current.model))
            .unwrap()
            .question_links
            .is_none());
        let reloaded = crate::storage::load(&app.path).unwrap();
        assert!(reloaded.agent == current.agent);
        assert!(links(&reloaded).is_none());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn requested_is_only_on_the_committed_action_reply_even_on_same_second_retry() {
        let t = now();
        let dir = std::env::temp_dir().join(format!("ade-request-{}-{t}", std::process::id()));
        std::fs::create_dir(&dir).unwrap();
        let path = dir.join("request.sqlite");
        crate::storage::load(&path).unwrap();
        let mut b = idle(t);
        crate::storage::save(&path, &mut b, None).unwrap();
        let app = App {
            board: std::sync::Mutex::new(b),
            path,
        };
        let first = app
            .operator_action("standard", ID, |b| b.apply("standard", ID, "重新查證", t))
            .unwrap();
        assert_eq!(json!(first.model)["requested"], json!([ID, 1]));
        assert!(app.board.lock().unwrap().model.requested.is_none());
        assert!(app
            .operator_action("agent", "", |b| dispatch::submit(b, "重查 CI-3142", t))
            .is_err());
        assert_eq!(app.board.lock().unwrap().model.generation, 1);
        let cancelled = app
            .operator_action("local_command", "", |b| {
                control::local_command(b, "取消調查 CI-3142", t)
            })
            .unwrap();
        assert!(cancelled.model.requested.is_none());
        let mut retry = app
            .operator_action("agent", "", |b| dispatch::submit(b, "ci-3142 重查", t))
            .unwrap();
        assert_eq!(json!(retry.model)["requested"], json!([ID, 2]));
        assert_eq!(retry.cases[ID].sessions["standard"].started, t);
        assert_eq!(first.model.requested, Some((ID.into(), 1)));
        assert!(app.board.lock().unwrap().model.requested.is_none());
        let read = app
            .operator_action("local_command", "", |b| {
                control::local_command(b, "調查結果", t)
            })
            .unwrap();
        assert!(read.model.requested.is_none());
        let check_disk = || {
            let raw: String = rusqlite::Connection::open(&app.path)
                .unwrap()
                .query_row("SELECT data FROM workspace WHERE id=1", [], |r| r.get(0))
                .unwrap();
            assert!(serde_json::from_str::<Value>(&raw).unwrap()["model"]
                .get("requested")
                .is_none());
        };
        check_disk();
        // Even saving an exported return value or loading stale JSON cannot replay it.
        crate::storage::save(&app.path, &mut retry, None).unwrap();
        check_disk();
        assert!(serde_json::from_value::<State>(json!(retry.model))
            .unwrap()
            .requested
            .is_none());
        let reloaded = crate::storage::load(&app.path).unwrap();
        assert!(reloaded.model.requested.is_none());
        assert_eq!(reloaded.model.generation, 2);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn requested_matches_only_the_new_visible_standard_session_and_current_receipt() {
        let t = now();
        let mut b = idle(t);
        dispatch::select_model(&mut b, "subscription").unwrap();
        dispatch::submit(&mut b, "其他來源的現況", t).unwrap();
        assert!(requested(&b, "agent", "", (0, 0)).is_none());
        let before = (b.model.generation, b.agent.serial);
        control::local_command(&mut b, "請幫我重新調查 CI-3142", t).unwrap();
        assert_eq!(
            requested(&b, "local_command", "", before),
            Some((ID.into(), 1))
        );
        assert_eq!(b.model.question, "其他來源的現況");
        assert!(requested(&b, "agent", "", (0, b.agent.serial)).is_none());
        assert!(requested(&b, "standard", "REL-4827", before).is_none());
        let mut hidden = b.clone();
        hidden.cases.get_mut(ID).unwrap().assignee = "other".into();
        assert!(requested(&hidden, "local_command", "", before).is_none());
        let mut stale = b.clone();
        stale
            .cases
            .get_mut(ID)
            .unwrap()
            .sessions
            .get_mut("standard")
            .unwrap()
            .generation = 0;
        assert!(requested(&stale, "standard", ID, before).is_none());
        for (round, q) in [("personal", "重新查證"), ("standard", "Harbor SOP")] {
            let mut other = idle(t);
            other.apply(round, ID, q, t).unwrap();
            assert_eq!(other.model.generation, 1);
            assert!(requested(&other, round, ID, (0, 0)).is_none());
        }
    }

    #[test]
    fn requested_excludes_automatic_and_scheduled_investigations() {
        let t = now();
        let mut b = idle(t);
        schedule_event(&mut b, ID, t);
        assert_eq!(b.model.generation, 1);
        assert!(requested(&b, "auto", ID, (0, 0)).is_none());
        assert!(requested(&b, "local_command", "", (0, 0)).is_none());
        let job = next(&b, t).unwrap();
        super::super::finish(&mut b, &job, platform::local(&job), t);
        dispatch::submit(&mut b, "追蹤 CI-3142 每 1 分鐘 共 10 分鐘", t).unwrap();
        let before = (b.model.generation, b.agent.serial);
        b.start_watch("30", "10", t + 1).unwrap();
        follow::tick(&mut b, t + 60);
        assert_eq!(b.model.generation, 2);
        assert_eq!(b.cases[ID].sessions["standard"].state, "running");
        assert!(requested(&b, "agent", "", before).is_none());
        assert!(b.model.requested.is_none());
    }

    #[test]
    fn executing_is_live_only_and_bound_to_an_accepted_standard_generation() {
        let t = now();
        let mut b = Board::default();
        b.config.onboarded = true;
        b.config.auto = false;
        prepare(&mut b, t);
        b.schedule("CI-3142", "standard", "重新查證", t).unwrap();
        let job = next(&b, t).unwrap();
        let generation = b.cases["CI-3142"].sessions["standard"].generation;
        assert!(b.model.executing.is_none());
        assert!(!claim(&mut b, &job).unwrap());
        accepted(&mut b, &job);
        refresh(&mut b, t);
        let marker = json!(["CI-3142", generation]);
        assert_eq!(json!(b.model)["executing"], marker);

        // A concurrent question doesn't mean the case worker released its job.
        dispatch::submit(&mut b, "CI-3142 目前進度", t).unwrap();
        refresh(&mut b, t);
        assert_eq!(json!(b.model)["executing"], marker);
        let dir = std::env::temp_dir().join(format!("ade-worker-{}-{t}", std::process::id()));
        std::fs::create_dir(&dir).unwrap();
        let file = dir.join("session.sqlite");
        crate::storage::load(&file).unwrap();
        crate::storage::save(&file, &mut b, None).unwrap();
        assert_eq!(json!(b.model)["executing"], marker);
        let raw: String = rusqlite::Connection::open(&file)
            .unwrap()
            .query_row("SELECT data FROM workspace WHERE id=1", [], |r| r.get(0))
            .unwrap();
        assert!(serde_json::from_str::<Value>(&raw).unwrap()["model"]
            .get("executing")
            .is_none());
        assert!(serde_json::from_value::<State>(json!(b.model))
            .unwrap()
            .executing
            .is_none());
        std::fs::remove_dir_all(dir).unwrap();

        for action in [
            "complete", "blocked", "cancel", "reassign", "retry", "unlist",
        ] {
            let mut trial = b.clone();
            let c = trial.cases.get_mut("CI-3142").unwrap();
            let session = c.sessions.get_mut("standard").unwrap();
            match action {
                "complete" => super::super::finish(&mut trial, &job, platform::local(&job), t),
                "blocked" => super::super::finish(&mut trial, &job, None, t),
                "cancel" => session.state = "cancelled".into(),
                "reassign" => c.assignee = "other".into(),
                "retry" => session.generation += 1,
                _ => c.unlisted = true,
            }
            refresh(&mut trial, t);
            assert!(trial.model.executing.is_none(), "{action}");
        }
        let chat = next(&b, t).unwrap();
        assert!(matches!(chat.target, Target::Chat(_)));
        accepted(&mut b, &chat);
        assert!(b.model.executing.is_none());
    }

    fn setup() -> (Board, Job) {
        let t = now();
        let mut b = Board::default();
        b.config.onboarded = true;
        prepare(&mut b, t);
        dispatch::select_model(&mut b, "subscription").unwrap();
        dispatch::submit(&mut b, "CI-3142 請查看排隊狀態", t).unwrap();
        let j = next(&b, t).unwrap();
        assert!(claim(&mut b, &j).unwrap());
        (b, j)
    }

    #[test]
    fn advice_persists_with_the_correct_answer_only() {
        let (mut b, j) = setup();
        let t = now();
        delegated(&mut b, &j, None, t);
        let mut r = platform::local(&j).unwrap();
        r.answer = "需要確認".into();
        r.advice = Some(Advice {
            gap: "缺少工作紀錄".into(),
            next: "核對先前的工作狀態".into(),
        });
        let evidence = r.evidence.clone();
        super::super::finish(&mut b, &j, Some(r), t + 1);
        b.agent
            .say(t + 2, "您好", "主 Agent", "你好".into(), vec![]);
        let dir = std::env::temp_dir().join(format!("ade-advice-{}-{t}", std::process::id()));
        std::fs::create_dir(&dir).unwrap();
        let file = dir.join("session.sqlite");
        crate::storage::load(&file).unwrap();
        crate::storage::save(&file, &mut b, None).unwrap();
        let mut saved = crate::storage::load(&file).unwrap();
        std::fs::remove_dir_all(dir).unwrap();
        let messages = &saved.agent.messages;
        let report = &messages[messages.len() - 2];
        assert_eq!(report.text, "需要確認");
        assert!(report.title.ends_with("案件查證"));
        assert_eq!(report.evidence, evidence);
        assert_eq!(report.advice.as_ref().unwrap().gap, "缺少工作紀錄");
        assert_eq!(report.advice.as_ref().unwrap().next, "核對先前的工作狀態");
        assert!(messages.last().unwrap().advice.is_none());
        assert!(json!(messages.last()).get("advice").is_none());
        assert!(saved.pending.is_empty());
        saved
            .agent
            .messages
            .iter_mut()
            .find_map(|m| m.advice.as_mut())
            .unwrap()
            .next = "查閱 PREV-123".into();
        saved.agent.forget("PREV-123");
        assert!(saved.agent.messages.iter().all(|m| m.advice.is_none()));
    }

    #[test]
    fn only_activated_child_shows_scoped_transient_data() {
        let (mut b, j) = setup();
        assert!(json!(&b.model).get("progress").is_none());
        let t = now();
        let count = b.agent.messages.len();
        let generation = b.model.generation;
        delegated(&mut b, &j, None, t);
        let view = json!(&b.model);
        let p = &view["progress"];
        assert_eq!(p["role"], "案件查證");
        assert_eq!(p["stale"], false);
        assert_eq!(p["readings"], j.input["sources"]);
        assert_eq!(p["readings"].as_object().unwrap().len(), 1);
        assert!(p["readings"]["GitLab"].as_str().unwrap().contains("42"));
        assert!(!p.to_string().contains("Harbor"));
        assert_eq!(b.agent.messages.len(), count);
        assert_eq!(b.model.generation, generation);
        let dir = std::env::temp_dir().join(format!("ade-progress-{}-{t}", std::process::id()));
        std::fs::create_dir(&dir).unwrap();
        let file = dir.join("temp.sqlite");
        crate::storage::load(&file).unwrap();
        crate::storage::save(&file, &mut b, None).unwrap();
        {
            let db = rusqlite::Connection::open(&file).unwrap();
            let data: String = db
                .query_row("SELECT data FROM workspace", [], |r| r.get(0))
                .unwrap();
            assert!(serde_json::from_str::<Value>(&data).unwrap()["model"]
                .get("progress")
                .is_none());
        }
        assert!(crate::storage::load(&file)
            .unwrap()
            .model
            .progress
            .is_none());
        std::fs::remove_dir_all(dir).unwrap();
        assert_eq!(json!(&b.model)["progress"], *p);
        dispatch::submit(&mut b, "優先處理", t).unwrap();
        assert_eq!(json!(&b.model)["progress"], *p);
        assert!(dispatch::submit(&mut b, "再問一次", t).is_err());
        super::super::finish(&mut b, &j, platform::local(&j), t + 5);
        assert!(b.model.progress.is_none() && b.model.question.is_empty());
        delegated(&mut b, &j, None, t + 6);
        assert!(b.model.progress.is_none());
    }
    #[test]
    fn stale_worker_cannot_publish_after_recovery() {
        let t = now();
        let mut b = Board::default();
        b.kuma = Some(Default::default());
        prepare(&mut b, t);
        let rows = |up| {
            Some(crate::kuma::Rows::from([(
                19,
                ("tickets".into(), Some(up)),
            )]))
        };
        crate::kuma::apply(&mut b, rows(false), t);
        dispatch::select_model(&mut b, "subscription").unwrap();
        dispatch::submit(&mut b, "KUMA-1 現況", t).unwrap();
        let j = next(&b, t).unwrap();
        assert!(claim(&mut b, &j).unwrap());
        delegated(&mut b, &j, None, t);
        assert_eq!(json!(&b.model)["progress"]["role"], "監控查證");
        assert!(!b.model.progress.as_ref().unwrap().stale);
        crate::kuma::apply(&mut b, rows(true), t + 1);
        refresh(&mut b, t + 1);
        let p = b.model.progress.as_ref().unwrap();
        assert!(p.stale && p.readings.is_empty());
        crate::kuma::apply(&mut b, rows(false), t + 2);
        let mut old = platform::local(&j).unwrap();
        old.advice = Some(Advice {
            gap: String::new(),
            next: "失效的建議".into(),
        });
        super::super::finish(&mut b, &j, Some(old), t + 3);
        let m = b.agent.messages.last().unwrap();
        assert!(m.advice.is_none());
        assert!(m.text.contains("已撤下") && m.evidence.is_empty() && m.topics.is_empty());
        assert!(b.model.progress.is_none());
    }
    #[test]
    fn one_gap_withdraws_a_worker_without_losing_unrelated_work() {
        let (mut b, j) = setup();
        let t = now();
        delegated(&mut b, &j, None, t);
        b.jira_error = "Jira 限流".into();
        b.demo_outage = true;
        refresh(&mut b, t);
        assert!(!b.model.progress.as_ref().unwrap().stale);
        b.cases.get_mut("CI-3142").unwrap().assignee = "other".into();
        refresh(&mut b, t);
        assert!(b.model.progress.as_ref().unwrap().stale);
        assert!(b.model.progress.as_ref().unwrap().readings.is_empty());
    }
    #[test]
    fn monitoring_readings_expire_without_a_new_poll() {
        let mut b = Board::default();
        let t = now();
        b.kuma = Some(Default::default());
        prepare(&mut b, t);
        crate::kuma::apply(
            &mut b,
            Some(crate::kuma::Rows::from([(
                7,
                ("build".into(), Some(false)),
            )])),
            t,
        );
        dispatch::select_model(&mut b, "subscription").unwrap();
        dispatch::submit(&mut b, "KUMA-1 現況", t).unwrap();
        let j = next(&b, t).unwrap();
        assert!(claim(&mut b, &j).unwrap());
        delegated(&mut b, &j, None, t);
        let expiry = t + 3600;
        refresh(&mut b, expiry);
        assert!(b.model.progress.as_ref().unwrap().stale);
        assert!(b.model.progress.as_ref().unwrap().readings.is_empty());
    }
    #[test]
    fn failed_and_read_only_requests_clear_progress() {
        for delegated_first in [true, false] {
            let (mut b, j) = setup();
            let result = if delegated_first {
                delegated(&mut b, &j, None, now());
                None
            } else {
                Some(Reply {
                    advice: None,
                    answer: "工作總覽".into(),
                    query: Some(ReadQuery::List(workspace::Query::Open)),
                    draft: String::new(),
                    evidence: vec![],
                })
            };
            super::super::finish(&mut b, &j, result, now());
            assert!(b.model.progress.is_none() && b.model.question.is_empty());
            assert!(b.agent.messages.last().unwrap().evidence.is_empty());
        }
    }
}
