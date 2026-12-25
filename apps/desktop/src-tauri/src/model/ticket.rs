//! A chat dispatch and its standard Ticket investigation are one job. The
//! worker only consumes Target::Chat. The Ticket session is its durable view.
use super::*;

#[derive(Clone, PartialEq)]
pub(super) struct Binding {
    pub(super) id: String,
    source: String,
    button: bool,
    pub(super) follow: bool,
    generation: Option<u64>,
}

pub(crate) fn reserved(b: &Board, id: &str) -> bool {
    b.model.ticket.as_ref().is_some_and(|link| link.id == id)
}

pub(super) fn native_mode(b: &Board) -> bool {
    b.model.cloud_chat && b.model.analysis_engine == "opencode"
}

pub(crate) fn owns_chat(b: &Board, id: &str, chat_id: u64, t: u64) -> bool {
    b.model.chat_id == chat_id
        && b.model.claimed
        && reserved(b, id)
        && current(b, t)
        && b.model
            .progress
            .as_ref()
            .is_some_and(|p| !p.stale && p.delegated)
}

// In OpenCode mode an explicit single-Ticket chat is a delegation
// by the host coordinator. Status/management commands already returned locally.
pub(super) fn route(b: &mut Board, t: u64) -> Result<(), String> {
    if native_mode(b) {
        if let Some(link) = &mut b.model.ticket {
            link.button = true;
            reserve(b, t)?;
        }
    }
    Ok(())
}

pub(super) fn explicit(b: &Board) -> bool {
    b.model.ticket.as_ref().is_some_and(|link| link.button)
}

pub(super) fn executing(b: &Board) -> Option<(String, u64)> {
    let link = b.model.ticket.as_ref()?;
    Some((link.id.clone(), link.generation?))
}

// Use only the operator's explicit selection. Recalled Tickets, correlated
// peers and text produced by the model must never select a write target.
pub(super) fn capture(
    b: &Board,
    cases: &[String],
    question: &str,
    t: u64,
) -> Result<Option<Binding>, String> {
    let [id] = cases else { return Ok(None) };
    if !b.model.enabled || !b.model.cloud_chat || !dispatch::available(b, id) || b.cases[id].alert {
        return Ok(None);
    }
    if crate::native::active_ticket(b, id) {
        return Err("這張 Ticket 正由 OpenCode 調查，請先查看原任務".into());
    }
    if workspace::has_row_reference(question) {
        // A scoped subscription chat may ask for clarification, but an
        // unresolved list position never selects a Ticket to update.
        if b.model.company {
            return Err("請確認清單序號或直接指定 Ticket 編號".into());
        }
        return Ok(None);
    }
    if !dispatch::within_ticket(b, id, question, t) {
        return Err("請核對問題中的 Ticket 編號與目前查證對象".into());
    }
    let c = &b.cases[id];
    if c.followup().is_some()
        || c.sessions
            .get("standard")
            .is_some_and(|s| s.state == "running")
    {
        if native_mode(b) {
            return Err("這張 Ticket 已有調查或回覆跟進，請先核對狀態".into());
        }
        // A question may read an existing local task or a follow-up. Never
        // replace it, or clear an operator's pending response deadline.
        return Ok(None);
    }
    let source = crate::native::source(b, id, t).ok_or("Ticket 來源待確認，請先更新")?;
    Ok(Some(Binding {
        id: id.clone(),
        source,
        button: false,
        follow: true,
        generation: None,
    }))
}

pub(super) fn current(b: &Board, t: u64) -> bool {
    let Some(link) = &b.model.ticket else {
        return true;
    };
    (b.config.auto || !b.model.automatic())
        && crate::native::source(b, &link.id, t).as_deref() == Some(link.source.as_str())
        && link.generation.is_none_or(|generation| {
            b.cases[&link.id].sessions.get("standard").is_some_and(|s| {
                s.agent_dispatch && s.generation == generation && s.state == "running"
            })
        })
}

// Explicit actions reserve immediately. Ordinary chat only reserves a
// standard investigation when the adapter actually delegates to the worker.
fn reserve(b: &mut Board, t: u64) -> Result<(), String> {
    let link = b
        .model
        .ticket
        .as_ref()
        .ok_or("請確認這張 Ticket 目前是否可調查")?;
    let id = link.id.clone();
    if !current(b, t) || b.cases[&id].followup().is_some() {
        return Err("Ticket 已異動或正在等待回覆，請先核對狀態".into());
    }
    if link.generation.is_some() {
        return Ok(());
    }
    // This is an investigation even if the question mentions a runbook.
    b.start_agent_session(&id, t)?;
    let s = b
        .cases
        .get_mut(&id)
        .unwrap()
        .sessions
        .get_mut("standard")
        .unwrap();
    s.agent_dispatch = true;
    s.question = b.model.question.clone();
    s.runtime = "OpenCode".into();
    s.skill.clear();
    b.model.ticket.as_mut().unwrap().generation = Some(s.generation);
    Ok(())
}

pub(crate) fn investigate(b: &mut Board, id: &str, question: &str, t: u64) -> Result<(), String> {
    if !b.model.enabled || !b.model.cloud_chat || !b.config.onboarded {
        return Err("請先啟用 OpenCode，未送出調查".into());
    }
    if !b.model.question.is_empty() || !b.model.queued.is_empty() {
        return Err("主 Agent 正在處理問題，請先查看進度".into());
    }
    if !dispatch::available(b, id)
        || b.cases[id].alert
        || !dispatch::source_current(b, &b.cases[id], t)
    {
        return Err("請先確認本人未結 Ticket 與最新來源".into());
    }
    if b.cases[id].followup().is_some()
        || b.cases[id]
            .sessions
            .get("standard")
            .is_some_and(|s| s.state == "running")
    {
        return Err("已有調查或回覆跟進，請先核對狀態".into());
    }
    let text = if question.trim().is_empty() {
        "請用可用的唯讀資料查清本案影響、原因與目前進度，只回傳給報單人的最終回覆。"
    } else {
        question.trim()
    };
    let (target, mut q) = dispatch::native_target(b, id, text, None, t)?;
    if workspace::has_row_reference(&q) {
        return Err("查案已指定 Ticket，請勿混用清單序號".into());
    }
    let prefixed = !dispatch::tokens(&q).contains(&target.to_ascii_uppercase());
    if prefixed {
        q = format!("{target} {q}");
    }
    if q.chars().count() > 900 {
        return Err("請縮短問題，含 Ticket 編號最多 900 字".into());
    }
    check_text(&q)?;
    accept_chat(
        b,
        q,
        Some(target.clone()),
        vec![target],
        (!question.trim().is_empty()).then_some(text),
        t,
    )?;
    b.model.scope_prefixed = prefixed;
    b.model.subscription = true;
    let link = b.model.ticket.as_mut().ok_or("請先核對 Ticket 狀態")?;
    link.button = true;
    link.follow = !question.trim().is_empty();
    reserve(b, t)
}

pub(crate) fn preview_auto(b: &Board) -> bool {
    b.model.enabled
        && native_mode(b)
        && b.config.auto
        && !b.model.company
        && !b.unified
        && b.kuma.is_none()
        && b.config.jira == "preview"
}

// The standard session is the durable receipt. It is stored before OpenCode
// starts, even if the call later fails, is cancelled or the process exits.
fn queue_enabled(b: &Board, t: u64) -> bool {
    native_mode(b)
        && b.model.enabled
        && b.config.onboarded
        && b.config.auto
        && !b.model.initial_paused
        && (company::assigned::fresh(b, t) || (preview_auto(b) && !b.unknown))
        && b.jira_error.is_empty()
}

fn eligible(b: &Board, c: &Case, t: u64) -> bool {
    (b.model.company || (c.preview_assignment && dispatch::available(b, &c.id)))
        && !c.alert
        && c.contact.is_none()
        && !c.sessions.contains_key("standard")
        && !b.investigations.has_record(&c.id)
        && !b.investigations.attempted(c)
        && dispatch::source_current(b, c, t)
}

pub(crate) fn queued(b: &Board, c: &Case, t: u64) -> bool {
    queue_enabled(b, t) && eligible(b, c, t)
}

fn candidates(b: &Board, t: u64) -> Option<impl Iterator<Item = &Case>> {
    queue_enabled(b, t).then(|| b.cases.values().filter(move |c| eligible(b, c, t)))
}

fn priority(c: &Case) -> (std::cmp::Reverse<u8>, u64, &str) {
    (std::cmp::Reverse(c.severity), c.opened, &c.id)
}

pub(super) fn queue(b: &Board, t: u64) -> Vec<String> {
    let Some(items) = candidates(b, t) else {
        return Vec::new();
    };
    let mut rows: Vec<_> = items.collect();
    rows.sort_unstable_by_key(|c| priority(c));
    rows.into_iter().map(|c| c.id.clone()).collect()
}

// Recompute eligibility under the board lock, after any operator action or
// assignment update. Do not persist a queue of authorizations or stale IDs.
pub(super) fn initial(b: &mut Board, t: u64) -> Result<(), String> {
    if next(b, t).is_some() {
        return Err("工作區尚有任務".into());
    }
    let id = candidates(b, t)
        .and_then(|items| items.min_by_key(|c| priority(c)))
        .map(|c| c.id.clone())
        .ok_or("目前沒有待初查的 Ticket")?;
    investigate(b, &id, "", t)?;
    b.model.sent.as_mut().ok_or("缺少初查紀錄")?.automatic = true;
    Ok(())
}

pub(super) fn waiting(b: &Board, t: u64) -> bool {
    queue_enabled(b, t) && b.cases.values().any(|c| eligible(b, c, t))
}

pub(super) fn delegated(b: &mut Board, t: u64) {
    if b.model.ticket.is_none() || b.model.progress.as_ref().is_none_or(|p| p.stale) {
        return;
    }
    if reserve(b, t).is_ok() {
        b.model.executing = executing(b);
    }
}

// Cancellation, reassignment and expiry invalidate the chat receipt too.
// A delayed answer cannot attach to a new request with an identical question.
pub(crate) fn reconcile(b: &mut Board, t: u64) {
    human::reconcile(b, t);
    let disabled = native_mode(b) && !b.config.auto;
    if disabled {
        for c in b.cases.values_mut().filter(|c| c.alert) {
            if let Some(s) = c
                .sessions
                .get_mut("standard")
                .filter(|s| s.automatic_alert && s.state == "running")
            {
                s.state = "cancelled".into();
            }
        }
    }
    if current(b, t) {
        return;
    }
    let cancelled = disabled && b.model.automatic();
    if let Some((id, generation)) = executing(b) {
        if let Some(s) = b
            .cases
            .get_mut(&id)
            .and_then(|c| c.sessions.get_mut("standard"))
        {
            if s.generation == generation && s.state == "running" {
                s.state = if cancelled { "cancelled" } else { "blocked" }.into();
            }
        }
    }
    b.model.end_chat(t, false);
    b.model.status = if cancelled {
        "已關閉自動調查，本輪初查已停止"
    } else {
        "調查已停止，請核對 Ticket 最新狀態"
    }
    .into();
}

pub(super) fn settle(
    b: &mut Board,
    binding: Option<Binding>,
    issue: Option<InvestigationIssue>,
    t: u64,
) {
    let Some(link) = binding else { return };
    let Some(generation) = link.generation else {
        return;
    };
    let valid = crate::native::source(b, &link.id, t).as_deref() == Some(link.source.as_str());
    let Some(s) = b
        .cases
        .get_mut(&link.id)
        .and_then(|c| c.sessions.get_mut("standard"))
    else {
        return;
    };
    if s.generation != generation || !s.agent_dispatch || s.state != "running" {
        return;
    }
    b.model.executing = None;
    let m = b.agent.messages.last().unwrap();
    if !valid || m.evidence.is_empty() || m.text.trim().is_empty() {
        let issue = issue.filter(|_| valid);
        s.state = receipt_state(issue.as_ref()).into();
        if let Some(mut issue) = issue {
            issue.chat_message = Some(m.number);
            let notice = if issue.received {
                let detail = if issue.summary.starts_with("AI 初版回覆") {
                    issue.summary.as_str()
                } else {
                    "證據待核對"
                };
                format!("{} 已收到 OpenCode 回覆，{detail}", link.id)
            } else {
                format!("{} 調查受阻，{}", link.id, issue.summary)
            };
            s.issue = Some(issue);
            b.notice(notice);
            return;
        }
        b.model.status = "調查受阻，請核對來源與 OpenCode 設定".into();
        b.notice(format!("{} 調查受阻，請核對資料後重試", link.id));
        return;
    }
    s.state = "done".into();
    s.turns.push(Turn {
        provenance: Vec::new(),
        automatic: m.sent.as_ref().is_some_and(|s| s.automatic),
        chat_message: Some(m.number),
        after_message: Some(m.number),
        advice: m.advice.clone(),
        sop: false,
        time: m.time,
        question: m.question.clone(),
        answer: m.text.clone(),
        evidence: m.evidence.clone(),
    });
    b.notice(format!("查證完成 1 件 · {}", link.id))
}
