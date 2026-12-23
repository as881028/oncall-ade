// A suspended OpenCode tool owns its original Ticket generation, but not
// the main Agent's single dispatch slot. Never persist or replay an answer.
use super::*;
use crate::{
    native,
    requests::{Card, Decision},
};
use std::collections::BTreeMap;

const GONE: &str = "本輪問題已失效或已回覆，請核對原案";

#[derive(Clone, PartialEq)]
pub(super) struct Entry {
    link: ticket::Binding,
    chat: QueuedQuestion,
    scope: Option<String>,
    prefixed: bool,
    source: final_text::Source,
    reset: u64,
    pending: Arc<native::Pending>,
    answer: Option<Arc<Decision>>,
}
#[derive(Clone, PartialEq, Serialize)]
pub(crate) struct View {
    key: String,
    queued: bool,
}

pub(crate) fn waiting(b: &Board) -> bool {
    !b.model.waiting.is_empty()
}

impl Entry {
    fn current(&self, b: &Board, t: u64) -> bool {
        let id = &self.link.id;
        b.model.enabled
            && b.config.onboarded
            && ticket::native_mode(b)
            && b.model.reset_at == self.reset
            && (!self.chat.sent.automatic || b.config.auto)
            && b.cases
                .get(id)
                .and_then(|c| c.sessions.get("standard"))
                .is_some_and(|s| {
                    s.agent_dispatch
                        && s.state == "running"
                        && Some(s.generation) == self.source.generation
                })
            && final_text::Source::snapshot(b, id, t).as_ref() == Some(&self.source)
            && self.pending.current()
    }
}

pub(crate) fn views(b: &Board, only: Option<&str>, t: u64) -> BTreeMap<String, View> {
    b.model
        .waiting
        .iter()
        .filter(|(id, e)| only.is_none_or(|key| key == *id) && e.current(b, t))
        .map(|(id, e)| {
            (
                id.clone(),
                View {
                    key: e.pending.card().key.clone(),
                    queued: e.answer.is_some(),
                },
            )
        })
        .collect()
}

pub(crate) fn park(
    b: &mut Board,
    id: &str,
    pending: Arc<native::Pending>,
    t: u64,
) -> Result<(), String> {
    let link = b
        .model
        .ticket
        .clone()
        .filter(|link| link.id == id)
        .ok_or(GONE)?;
    let source = final_text::Source::snapshot(b, id, t).ok_or(GONE)?;
    if !pending.current() || b.model.waiting.contains_key(id) {
        return Err(GONE.into());
    }
    let scope = b.model.scope.clone();
    let prefixed = b.model.scope_prefixed;
    let chat_id = b.model.chat_id;
    let (question, sent) = b.model.end_chat(t, false);
    let chat = QueuedQuestion {
        chat_id,
        question,
        sent: sent.ok_or(GONE)?,
    };
    b.model.executing = None;
    b.model.waiting.insert(
        id.into(),
        Entry {
            link,
            chat,
            scope,
            prefixed,
            source,
            reset: b.model.reset_at,
            pending,
            answer: None,
        },
    );
    b.model.status = "等待人工補充".into();
    b.notice(format!("{id} 等待人工補充，請開啟待回覆"));
    Ok(())
}

pub(crate) fn decide(b: &mut Board, id: &str, raw: &str, t: u64) -> Result<(), String> {
    if raw.len() > 32 * 1024 {
        return Err("回答內容過長".into());
    }
    let d: Decision = serde_json::from_str(raw).map_err(|_| GONE)?;
    let e = b
        .model
        .waiting
        .get(id)
        .filter(|e| e.answer.is_none() && e.pending.card().key == d.key && e.current(b, t))
        .ok_or(GONE)?;
    if d.action == "reject" {
        // Rejecting the remote tool can automatically run the model again.
        // Cancel this exact local generation and abort the owned session instead.
        return control::cancel_standard(b, id, &e.source.generation.ok_or(GONE)?.to_string(), t);
    }
    if d.action != "answer"
        || d.answers
            .iter()
            .flatten()
            .any(|v| !dispatch::within_ticket(b, id, v, t))
    {
        return Err("請只補充本案資料".into());
    }
    e.pending.card().payload(&d)?;
    b.model.waiting.get_mut(id).unwrap().answer = Some(Arc::new(d));
    Ok(())
}

pub(super) fn reconcile(b: &mut Board, t: u64) {
    if !waiting(b) {
        return;
    }
    let mut waiting = std::mem::take(&mut b.model.waiting);
    waiting.retain(|id, e| {
        if e.current(b, t) {
            return true;
        }
        if let Some(s) = b
            .cases
            .get_mut(id)
            .and_then(|c| c.sessions.get_mut("standard"))
        {
            if s.state == "running" && Some(s.generation) == e.source.generation {
                s.state = "cancelled".into();
            }
        }
        b.model.retired.push(e.pending.clone());
        false
    });
    b.model.waiting = waiting;
}

// Executed by the existing worker between jobs. No parked thread, timer,
// HTTP polls or separate worker per question. Never hold the lock for HTTP.
pub(super) fn ready(b: &Board) -> bool {
    b.model.question.is_empty() && b.model.waiting.values().any(|e| e.answer.is_some())
}

pub(super) fn take_ready(app: &Arc<App>) -> Option<(Job, analysis::Request)> {
    let mut result = None;
    app.change(|b| {
        let t = now();
        reconcile(b, t);
        if !b.model.question.is_empty() {
            return Ok(());
        }
        let Some(id) = b
            .model
            .waiting
            .iter()
            .filter(|(_, e)| e.answer.is_some())
            .min_by_key(|(_, e)| e.chat.chat_id)
            .map(|(id, _)| id.clone())
        else {
            return Ok(());
        };
        let entry = b.model.waiting.remove(&id).ok_or(GONE)?;
        b.model.begin_chat(entry.chat, entry.scope, t, false);
        b.model.scope_prefixed = entry.prefixed;
        b.model.ticket = Some(entry.link);
        b.model.subscription = true;
        let job = next(b, t).ok_or(GONE)?;
        if !claim(b, &job)? {
            return Err(GONE.into());
        }
        progress::accepted(b, &job);
        let mut request = analysis::Request::from_job(b, &job, t);
        let analysis::Request::Ticket {
            id: target, resume, ..
        } = &mut request
        else {
            return Err(GONE.into());
        };
        if target != &id || !ticket::current(b, t) {
            return Err(GONE.into());
        }
        *resume = Some(native::Answer {
            pending: entry.pending,
            decision: entry.answer.ok_or(GONE)?,
            epoch: entry.source.epoch,
        });
        b.model.status = "已補充，接續原案".into();
        result = Some((job, request));
        Ok(())
    })
    .ok()?;
    result
}

// The 400 ms board refresh and CLI receive only status and an opaque key.
// Fetch the full question once when its card opens in the main WebView.
#[tauri::command]
pub(crate) fn ticket_question(
    window: tauri::WebviewWindow,
    state: tauri::State<Arc<App>>,
    id: String,
    key: String,
) -> Option<Card> {
    if !crate::final_receipt::main_window(&window) {
        return None;
    }
    let b = state.board.lock().ok()?;
    let e = b.model.waiting.get(&id)?;
    (e.answer.is_none() && e.pending.card().key == key && e.current(&b, now()))
        .then(|| e.pending.card().for_display())
}

#[cfg(test)]
mod tests {
    use super::*;
    const ID: &str = "OPS-401";

    fn parked() -> (Board, String, u64) {
        let t = now();
        let mut b = native::probe::isolated(ID, t).unwrap();
        b.config.auto = true;
        ticket::initial(&mut b, t).unwrap();
        let j = next(&b, t).unwrap();
        assert!(claim(&mut b, &j).unwrap());
        progress::accepted(&mut b, &j);
        assert!(matches!(
            analysis::Request::from_job(&mut b, &j, t),
            analysis::Request::Ticket { .. }
        ));
        let pending = Arc::new(native::Pending::fixture(&b, ID));
        let raw = json!({"key":pending.card().key,"action":"answer","answers":[["SYNTHETIC_A"]]})
            .to_string();
        park(&mut b, ID, pending, t).unwrap();
        (b, raw, t)
    }

    #[test]
    fn only_a_live_answer_can_wake_the_worker_and_neither_side_is_saved() {
        let (mut b, raw, t) = parked();
        assert!(next(&b, t).is_none() && !ready(&b));
        assert!(ticket::investigate(&mut b, ID, "", t).is_err());
        assert!(decide(&mut b, ID, &raw.replace("answer", "once"), t).is_err());
        decide(&mut b, ID, &raw, t).unwrap();
        assert!(ready(&b));
        assert!(decide(&mut b, ID, &raw, t).is_err());
        let saved = serde_json::to_string(&b.model).unwrap();
        assert!(!saved.contains("SYNTHETIC_") && !saved.contains("que_test"));
        b.model = serde_json::from_str(&saved).unwrap();
        assert!(!waiting(&b) && !ready(&b));
        assert!(decide(&mut b, ID, &raw, t).is_err());
    }

    #[test]
    fn revocation_after_acceptance_discards_the_answer_before_dispatch() {
        for change in 0..5 {
            let (mut b, raw, t) = parked();
            decide(&mut b, ID, &raw, t).unwrap();
            match change {
                0 => b.config.auto = false,
                1 => b.model.reset_at += 1,
                2 => b.model.enabled = false,
                3 => b.cases.get_mut(ID).unwrap().comment_epoch = Some(t + 5),
                _ => {
                    b.cases
                        .get_mut(ID)
                        .unwrap()
                        .sessions
                        .get_mut("standard")
                        .unwrap()
                        .generation += 1
                }
            }
            reconcile(&mut b, t);
            assert!(!waiting(&b) && !ready(&b));
            assert_eq!(b.model.retired.len(), 1);
            let state = &b.cases[ID].sessions["standard"].state;
            assert_eq!(state, if change == 4 { "running" } else { "cancelled" });
        }
    }
}
