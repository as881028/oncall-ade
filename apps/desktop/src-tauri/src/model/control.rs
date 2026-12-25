// Only explicit management commands can mutate a local investigation.
// Model output never enters this dispatcher.
use super::*;
use regex::Regex;
use std::sync::LazyLock;
use unicode_normalization::UnicodeNormalization;

pub(super) fn status(c: &Case) -> &str {
    if c.closed {
        return "已結束";
    }
    if c.unlisted {
        return "未列於最近的 Jira 清單，待確認狀態";
    }
    if let Some(next) = c.followup() {
        return if next == 0 {
            "已在外部回覆，待跟進"
        } else {
            "已在外部回覆，等待工單更新"
        };
    }
    if c.observation.since > 0 {
        return "助手觀察中，異動時提醒";
    }
    if c.review.at > 0 {
        return if c.reply_base.is_some() {
            "已看到本人公開留言，待確認是否為本次回覆"
        } else {
            "建議轉回，尚未送出"
        };
    }
    match c.sessions.get("standard").map(|s| s.state.as_str()) {
        Some("running") => "待執行或調查中",
        Some("cancelled") => "已取消",
        Some("interrupted") => "中斷，可重新查證",
        Some("received" | "blocked")
            if c.sessions["standard"]
                .issue
                .as_ref()
                .is_some_and(|i| i.received) =>
        {
            "已收到回覆，證據待核對"
        }
        Some("blocked") => "受阻，可重新查證",
        _ if c.changed => "資料有更新，待重新查證",
        Some("done") if c.alert => "調查完成，告警尚未解除",
        _ if c
            .prompt
            .as_ref()
            .is_some_and(|p| p.kind == crate::attention::Kind::Review) =>
        {
            "待人工覆核"
        }
        _ if !c.review.reason.is_empty() => &c.review.reason,
        Some("done") => "調查完成",
        _ if crate::unified::root(c) != c.id => "已關聯共用調查",
        _ => "尚未啟動",
    }
}

pub(crate) fn visible(c: &Case) -> bool {
    c.alert || c.assignee == "demo"
}

// Case IDs can originate from different sources and differ only in case.
pub(crate) fn case_id(b: &Board, token: &str) -> Result<String, String> {
    known_case(b, token)?.ok_or_else(|| "找不到可操作的案件".into())
}

// An unknown word carries no authority. A hidden or ambiguous match must
// still fail, even if the caller would otherwise treat it as ordinary prose.
pub(crate) fn known_case(b: &Board, token: &str) -> Result<Option<String>, String> {
    let key = if let Some((key, _)) = b.cases.get_key_value(token) {
        Some(key)
    } else {
        let mut matches = b.cases.keys().filter(|id| id.eq_ignore_ascii_case(token));
        let first = matches.next();
        if matches.next().is_some() {
            return Err("單號有多個大小寫相近的案件，請照原單號輸入".into());
        }
        first
    };
    match key {
        Some(id) if !visible(&b.cases[id]) => Err("找不到可操作的案件".into()),
        _ => Ok(key.cloned()),
    }
}

// A command submitted from a busy webview can arrive after the reply. It is
// always local, even if the question has ended or the model has changed.
pub(crate) fn local_command(b: &mut Board, q: &str, t: u64) -> Result<(), String> {
    check_text(q)?;
    if !b.model.enabled || q.trim().is_empty() || q.chars().count() > 900 {
        return Err("請輸入 1 到 900 個字的本機指令".into());
    }
    if !route(b, q.trim(), t, false)? {
        return Err(
            "無法辨識本機指令，內容已保留，未送給模型。可輸入「工作總覽」或「查狀態 單號」。"
                .into(),
        );
    }
    Ok(())
}

fn cancel(b: &mut Board, id: &str, generation: Option<u64>, t: u64) -> Result<String, String> {
    if !dispatch::available(b, id) {
        return Err("找不到可取消的案件".into());
    }
    let current = b.cases[id]
        .sessions
        .get("standard")
        .filter(|s| s.state == "running")
        .ok_or("沒有進行中的標準調查")?;
    if generation.is_some_and(|expected| current.generation != expected) {
        return Err("調查已換成新一輪，請重新確認".into());
    }
    b.apply("cancel", id, "standard", t)?;
    Ok(format!(
        "{id} 已取消。執行中的工作可能稍後才停止，結果將捨棄。"
    ))
}

pub(crate) fn cancel_standard(b: &mut Board, id: &str, input: &str, t: u64) -> Result<(), String> {
    let generation = input.parse().map_err(|_| "請確認要取消的調查輪次")?;
    let message = cancel(b, id, Some(generation), t)?;
    b.agent.say(
        t,
        &format!("取消調查 {id}"),
        "工作管理",
        message,
        vec![id.into()],
    );
    Ok(())
}

fn request_body(cmd: &str) -> &str {
    let request = cmd.strip_prefix('請').unwrap_or(cmd).trim_start();
    request.strip_prefix("幫我").unwrap_or(request).trim_start()
}

// Require an explicit case. In the case-first form, the space before
// minutes prevents interpreting the last digits of a case ID as a delay.
fn reminder(b: &mut Board, cmd: &str, t: u64) -> Result<bool, String> {
    let request = request_body(cmd);
    let cancel = request.strip_prefix("取消");
    let Some(args) = cancel.unwrap_or(request).trim_start().strip_prefix("提醒") else {
        return Ok(false);
    };
    let syntax = "請指定一張待辦，例如「提醒我 30 分鐘後看 CI-3142」或「取消提醒 CI-3142」。時間為 1 至 1440 分鐘。";
    let args = args.trim_end_matches(['!', '.']).trim();
    let (token, minutes) = if cancel.is_some() {
        if !command_targets(args) {
            return Ok(false);
        }
        if args.is_empty() || args.contains(char::is_whitespace) {
            return Err(syntax.into());
        }
        (args, None)
    } else {
        static DELAY: LazyLock<Regex> = LazyLock::new(|| {
            Regex::new(
                r"(?x)^(?:我\s*)?(?:
                ([0-9]{1,4})\s*分鐘\s*後\s*(?:查看|看)\s*([A-Za-z][A-Za-z0-9_-]*)
                |([A-Za-z][A-Za-z0-9_-]*)\s+([0-9]{1,4})\s*分鐘\s*後
            )$",
            )
            .unwrap()
        });
        let Some(captures) = DELAY.captures(args) else {
            // Report incomplete schedules locally. A sentence about reminders
            // with no schedule or target list remains an ordinary question.
            static SCHEDULE: LazyLock<Regex> = LazyLock::new(|| {
                lookup_pattern(
                    r"^(?:我\s*)?<target>?\s*(?:[+-]?[0-9.]*\s*分鐘\s*後\s*(?:查看|看)?\s*<target>?)?$",
                )
            });
            return if matches_arguments(&SCHEDULE, args) {
                Err(syntax.into())
            } else {
                Ok(false)
            };
        };
        let (id, duration) = if captures.get(1).is_some() {
            (2, 1)
        } else {
            (3, 4)
        };
        let minutes = captures[duration].parse::<u64>().map_err(|_| syntax)?;
        (captures.get(id).unwrap().as_str(), Some(minutes))
    };
    let id = case_id(b, token)?;
    let until = crate::attention::remind(b, &id, minutes, t)?;
    let message = match minutes {
        Some(delay) => format!("已設定 {id} 的 {delay} 分鐘提醒。"),
        None => format!("已取消 {id} 的稍後提醒。"),
    };
    b.agent.say(t, cmd, "待辦提醒", message, vec![id]);
    b.agent.messages.last_mut().unwrap().reminder_at = Some(until);
    Ok(true)
}

pub(super) fn query_body(cmd: &str) -> &str {
    trim_punctuation(request_body(cmd))
}

fn trim_punctuation(text: &str) -> &str {
    text.trim_end_matches(['。', '！', '？', '?', '!', '.'])
        .trim_end()
}

const STATUS_TITLE: &str = "案件狀態";
const STATUS_TEXT: &str = "依目前工作區顯示案件與查證進度。";

// Match the complete read-only question first. Treat lists of references
// as a single argument so a mixed or repeated ordinal can be rejected here
// without dispatching a model question or reparsing a management action.
fn lookup_pattern(syntax: &str) -> Regex {
    let reference = format!(
        r"(?:[A-Za-z][A-Za-z0-9_-]*|{}(?:\s*(?:工?單|告警))?)",
        workspace::ORDINAL
    );
    let targets = format!(r"({reference}(?:\s*(?:和|與|及|跟|或|、|,|/|\+)?\s*{reference})*)");
    Regex::new(&syntax.replace("<target>", &targets)).unwrap()
}

// Only a missing argument or a complete list of command arguments can
// be a target error. A verb prefix does not reserve the rest of a sentence.
pub(crate) fn command_targets(args: &str) -> bool {
    static TARGETS: LazyLock<Regex> = LazyLock::new(|| lookup_pattern(r"^<target>?$"));
    matches_arguments(&TARGETS, args)
}

// Normalize only for recognizing an invalid local command. Never execute
// an action on the basis of a transformed target.
fn matches_arguments(pattern: &Regex, args: &str) -> bool {
    let normalized = args.nfkc().collect::<String>();
    pattern.is_match(trim_punctuation(&normalized))
}

fn lookup_id(b: &Board, token: &str, scope: Option<&str>) -> Result<Option<String>, String> {
    if token.contains('第') {
        if scope.is_some() {
            return Err("清單編號請在一般對話或本機指令使用。追問本案時可省略編號。".into());
        }
        return workspace::lookup_row(b, token).map(Some);
    }
    // Leave explicit multi-case comparisons to the normal question flow.
    if !token
        .bytes()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
    {
        return Ok(None);
    }
    let id = case_id(b, token)?;
    if scope.is_some_and(|selected| selected != id) {
        return Err("問題包含其他單號，請重新確認追問對象".into());
    }
    Ok(Some(id))
}

// Keep read-only lookups separate from the parser for recheck and cancel.
fn status_token(request: &str) -> Option<&str> {
    static QUERY: LazyLock<Regex> =
        LazyLock::new(|| lookup_pattern(r"^(?:查狀態\s*<target>|<target>\s*查狀態)$"));
    let captures = QUERY.captures(request)?;
    captures.get(1).or(captures.get(2)).map(|v| v.as_str())
}

// Older receipts may contain a stale approval or a no-longer-visible owner.
// Keep the original link even if today's case list is different. Never
// resolve a historical ID again or run the stored question as a command.
pub(crate) fn restore_case_status(agent: &mut crate::agent::Agent) {
    for m in &mut agent.messages {
        if m.title != "工作管理"
            || m.sent.is_some()
            || m.sop
            || m.retry.is_some()
            || m.page.is_some()
            || !m.evidence.is_empty()
            || m.advice.is_some()
        {
            continue;
        }
        let [id] = m.topics.as_slice() else { continue };
        if status_token(query_body(m.question.trim()))
            .is_some_and(|key| id.eq_ignore_ascii_case(key))
        {
            m.case_status = true;
            m.title = STATUS_TITLE.into();
            m.text = STATUS_TEXT.into();
        }
    }
}

pub(super) fn case_status(
    b: &mut Board,
    q: &str,
    scope: Option<&str>,
    t: u64,
) -> Result<bool, String> {
    if !q.contains("查狀態") {
        return Ok(false);
    }
    let normalized = q.nfkc().collect::<String>();
    let request = query_body(
        normalized
            .strip_prefix("請問")
            .unwrap_or(&normalized)
            .trim_start(),
    );
    let token = if request == "查狀態" {
        scope.ok_or("請先選擇「追問這件事」或輸入完整單號，例如「查狀態 CI-3142」。")?
    } else if let Some(token) = status_token(request) {
        token
    } else {
        return Ok(false);
    };
    let Some(id) = lookup_id(b, token, scope)? else {
        return Ok(false);
    };
    show_case_status(b, q, id, STATUS_TITLE, t);
    Ok(true)
}

fn show_case_status(b: &mut Board, q: &str, id: String, title: &str, t: u64) {
    b.agent.say(t, q, title, STATUS_TEXT.into(), vec![id]);
    b.agent.messages.last_mut().unwrap().case_status = true;
}

// Decide under the operator lock. The menu is a snapshot, not permission
// to send the version of the Ticket that happened to be in the WebView.
pub(crate) fn ask_shift(b: &mut Board, id: &str, opened: &str, t: u64) -> Result<(), String> {
    let c = b
        .cases
        .get(id)
        .filter(|c| {
            b.model.enabled
                && b.config.onboarded
                && visible(c)
                && !id.is_empty()
                && c.id == id
                && opened == c.opened.to_string()
        })
        .ok_or("案件已變更，請重新選擇")?;
    let question = format!("幫我看一下 {id}，我接下來要做什麼？");
    check_text(&question)?;
    if needs_investigation(b, c, t) {
        if c.alert && ticket::native_mode(b) {
            return request_alert(b, id, &question, t);
        }
        return dispatch::submit_case(b, id, &question, t);
    }
    // Only store a live reference. Never copy a previous answer into chat.
    show_case_status(b, &question, id.into(), "值班助手", t);
    Ok(())
}

fn needs_investigation(b: &Board, c: &Case, t: u64) -> bool {
    use recovery::Check;
    if c.closed
        || c.unlisted
        || c.followup().is_some()
        || c.review.at > 0
        || c.observation.since > 0
        || (c.alert && (c.severity == 0 || (ticket::native_mode(b) && b.kuma.is_none())))
        || crate::review::source_gap(b, t)
        || !dispatch::source_current(b, c, t)
        || !b.model.question.is_empty()
        || !b.model.queued.is_empty()
        || ticket::reserved(b, &c.id)
        || crate::native::active_ticket(b, &c.id)
        || follow::covering_worker(b, c)
        || matches!(
            c.source_check,
            Some(Check::Running | Check::Pending | Check::Tracked)
        )
    {
        return false;
    }
    if let Some(session) = c.sessions.get("standard") {
        if session.state == "running" {
            return false;
        }
        if c.changed || c.source_check == Some(Check::Retry) {
            return true;
        }
        // Plain USER replies need no adopted evidence to be read again.
        if session.state != "done" {
            return session.state != "received"
                || !crate::final_receipt::has_initial_reply(b, &c.id);
        }
        let latest = session.turns.iter().rev().find(|turn| !turn.sop);
        return latest.is_none_or(|turn| {
            turn.time == 0
                || turn.time > t
                || (!c.alert && turn.time < c.updated)
                || !turn.evidence.iter().any(|line| !line.trim().is_empty())
        });
    }
    // A finished worker can only cover a peer with the same source snapshot.
    !ticket::queued(b, c, t)
        && !(b.unified && b.kuma.is_some() && follow::compare(b, c, t) == follow::Check::Same)
}

// Only the explicit binding at submission can select a ticket. Re-check
// case-sensitive references before display. A job's candidate topics may
// include recalled tickets or the owner of a shared investigation.
fn status_target(b: &Board, q: &str, sent: Option<&Sent>) -> Option<String> {
    let [id] = sent?.cases.as_slice() else {
        return None;
    };
    let normalized = q.nfkc().collect::<String>();
    // General chat resolved list positions when the user submitted the
    // question. A remaining ordinal must not be rebound to a scoped ticket.
    if workspace::has_row_reference(&normalized) {
        return None;
    }
    let matches = dispatch::mentioned_cases(b, &normalized).ok()?;
    (matches == [id.as_str()]).then(|| id.clone())
}

// A worker can cite a whole incident. Only the ticket selected by the
// operator at submission can offer a current comment alongside its answer.
pub(super) fn answer_comment(b: &Board, m: &crate::agent::Message, t: u64) -> Option<String> {
    let sent = m.sent.as_ref()?;
    let [id] = sent.cases.as_slice() else {
        return None;
    };
    if m.number <= b.model.reset_at
        || sent.after_message >= m.number
        || sent.time == 0
        || sent.time > m.time
        || m.time > t
        || m.retry.is_some()
        || m.sop
        || m.page.is_some()
        || m.through.is_some()
        || m.daily_start.is_some()
        || m.reminder_at.is_some()
        || m.case_status
        || m.return_status
        || m.text.trim().is_empty()
        || !m.topics.contains(id)
    {
        return None;
    }
    crate::sources::comments::readable(b, id, t)?;
    let prefix = format!("Jira {id} · ");
    if !m.evidence.iter().any(|line| {
        line.strip_prefix(&prefix)
            .is_some_and(|v| !v.trim().is_empty())
    }) || m
        .topics
        .iter()
        .chain(&m.page_owners)
        .any(|key| !b.cases.get(key).is_some_and(|c| c.id == *key && visible(c)))
    {
        return None;
    }
    status_target(b, &m.question, Some(sent))
}

pub(super) fn model_case_status(b: &mut Board, q: &str, sent: Option<&Sent>, t: u64) {
    if let Some(id) = status_target(b, q, sent) {
        b.model.status = "已更新案件狀態".into();
        show_case_status(b, q, id, STATUS_TITLE, t);
    } else {
        b.model.status = "請確認案件".into();
        b.agent.say(
            t,
            q,
            "請確認案件",
            "請指定一個完整單號。使用清單編號時請回一般對話，在工單追問時可省略編號。".into(),
            vec![],
        );
    }
}

// Only the scoped composer may supply an implicit ticket. Elsewhere
// require an explicit ID or an explicit position on a numbered page.
pub(super) fn return_status(
    b: &mut Board,
    q: &str,
    scope: Option<&str>,
    t: u64,
) -> Result<bool, String> {
    if !q.contains("轉回") {
        return Ok(false);
    }
    static QUERY: LazyLock<Regex> = LazyLock::new(|| {
        lookup_pattern(
            r"(?x)^(?:(?:目前|現在)\s*)?(?:
                (?:查詢?|查看)\s*轉回狀態\s*(?:(?:工單|單號)\s*)?<target>?
              | (?:查詢?|查看)?\s*
                (?:(?:(?:工單|單號)\s*)?<target>|這張(?:工?單)?|這單|此單|該單)?
                \s*(?:(?:目前|現在)\s*)?
                (?: (?:的|查詢?|查看)?轉回狀態
                  | (?:可以?|能)轉回(?:給報單人)?了?嗎
                  | (?:是否(?:可以?|能)|可不可以|能不能|還[差缺](?:哪一步|什麼)才(?:能|可以))
                    轉回(?:給報單人)?
                )
            )$",
        )
    });
    let request = query_body(q.strip_prefix("請問").unwrap_or(q).trim_start());
    let normalized = request.nfkc().collect::<String>();
    let Some(captures) = QUERY.captures(&normalized) else {
        return Ok(false);
    };
    // A bare service name in a technical question is not a ticket number.
    if let Some(token) = captures.get(2) {
        let key = token.as_str();
        if key
            .bytes()
            .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, b'-' | b'_'))
            && known_case(b, key)?.is_none()
        {
            return Ok(false);
        }
    }
    let token = captures
        .get(1)
        .or(captures.get(2))
        .map(|v| v.as_str())
        .or(scope)
        .ok_or("請先選擇「追問這件事」或輸入完整單號，例如「查轉回狀態 CI-3142」。")?;
    let Some(id) = lookup_id(b, token, scope)? else {
        return Ok(false);
    };
    if b.cases[&id].alert {
        return Err("告警沒有工單轉回狀態，請指定工單單號。".into());
    }
    b.agent.say(
        t,
        q,
        "轉回狀態",
        "依目前工作區顯示這張工單的轉回狀態。".into(),
        vec![id],
    );
    b.agent.messages.last_mut().unwrap().return_status = true;
    Ok(true)
}

pub(super) fn first_task(b: &mut Board, q: &str, t: u64) {
    b.agent.say(
        t,
        q,
        "優先建議",
        "依目前可處理的待辦顯示優先建議。".into(),
        vec![],
    );
    b.agent.messages.last_mut().unwrap().first_task = true;
}

pub(super) fn unfinished_edits(b: &mut Board, q: &str, t: u64) {
    b.agent.say(
        t,
        q,
        "未完成編輯",
        "只顯示目前視窗正在編輯的覆核筆記與轉回草稿。".into(),
        vec![],
    );
    b.agent.messages.last_mut().unwrap().unfinished_edits = true;
}

pub(super) fn investigations(b: &mut Board, q: &str, t: u64) {
    b.agent.say(
        t,
        q,
        "進行中調查",
        "列出進行中的調查、共用單號，以及你在本視窗發起或從清單看過的調查結果，並標出目前可處理的工作。".into(),
        vec![],
    );
    b.agent.messages.last_mut().unwrap().investigations = true;
}

pub(super) fn return_view(b: &mut Board, q: &str, t: u64) {
    b.agent.say(
        t,
        q,
        "轉回清單",
        "依目前工作區顯示已覆核的工單，請先確認是否已回覆。".into(),
        vec![],
    );
    b.agent.messages.last_mut().unwrap().return_view = true;
}

pub(super) fn dispatch(b: &mut Board, q: &str, t: u64) -> Result<bool, String> {
    route(b, q, t, b.model.cloud_chat)
}
fn route(b: &mut Board, q: &str, t: u64, ai: bool) -> Result<bool, String> {
    let cmd = q.trim_end_matches(['。', '！', '？', '?']).trim();
    let request = query_body(cmd);
    static FIRST_TASK: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(
            r"^(?:我?(?:現在|目前)?|(?:現在|目前)我)(?:應該|該|要)?(?:優先|先)處理哪一?件事?$",
        )
        .unwrap()
    });
    let suggestion = query_body(cmd.strip_prefix("請問").unwrap_or(cmd).trim_start());
    if matches!(suggestion, "優先建議" | "查看優先建議") || FIRST_TASK.is_match(suggestion)
    {
        first_task(b, q, t);
        return Ok(true);
    }
    static UNFINISHED_EDITS: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^我?(?:剛才|剛剛)?有哪些工?單寫到一半$").unwrap());
    if matches!(suggestion, "未完成編輯" | "查看未完成編輯")
        || UNFINISHED_EDITS.is_match(suggestion)
    {
        unfinished_edits(b, q, t);
        return Ok(true);
    }
    if matches!(
        suggestion,
        "進行中調查"
            | "查看進行中調查"
            | "調查清單"
            | "查看調查清單"
            | "調查結果"
            | "查看調查結果"
            | "調查待辦"
            | "查看調查待辦"
    ) {
        investigations(b, q, t);
        return Ok(true);
    }
    static RETURN_QUERY: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"^(?:目前|現在)?有?哪些工?單可以?轉回(?:給報單人)?$").unwrap()
    });
    if matches!(request, "轉回清單" | "查看轉回清單" | "可轉回工單")
        || RETURN_QUERY.is_match(request)
    {
        return_view(b, cmd, t);
        return Ok(true);
    }
    if case_status(b, q, None, t)? || return_status(b, q, None, t)? {
        return Ok(true);
    }
    if matches!(
        request,
        "值班排程" | "排程總覽" | "查看排程" | "接下來有哪些排程" | "接下來有什麼排程"
    ) {
        b.agent.say(
            t,
            cmd,
            "值班排程",
            "依目前工作區顯示，時間與狀態會隨排程更新。".into(),
            vec![],
        );
        b.agent.messages.last_mut().unwrap().schedule_view = true;
        return Ok(true);
    }
    if crate::observation::command(b, cmd, t)? || follow::command(b, cmd, t)? {
        return Ok(true);
    }
    if workspace::command(b, cmd, t)? || reminder(b, cmd, t)? {
        return Ok(true);
    }
    static ACTION: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(
        r"(?i)^(?:請)?(?:幫我)?(?:(重新查證|重新調查|重查|取消調查|取消查證)\s*([a-z][a-z0-9_-]*)|([a-z][a-z0-9_-]*)\s*(重新查證|重新調查|重查|取消調查|取消查證))$"
    ).unwrap()
    });
    let Some(cap) = ACTION.captures(cmd) else {
        let verb = cmd.trim_start_matches("請").trim_start_matches("幫我");
        if [
            "取消調查",
            "取消查證",
            "重查",
            "重新查證",
            "重新調查",
            "查狀態",
        ]
        .iter()
        .any(|v| {
            verb.strip_prefix(v)
                .is_some_and(|args| command_targets(args.trim()))
        }) {
            return Err("請一次指定一個完整單號，例如「重查 CI-3142」".into());
        }
        return Ok(false);
    };
    let id = case_id(b, cap.get(2).or(cap.get(3)).unwrap().as_str())?;
    let op = cap.get(1).or(cap.get(4)).unwrap().as_str();
    let c = &b.cases[&id];
    let text = match op {
        "取消調查" | "取消查證" => cancel(b, &id, None, t)?,
        _ => {
            if c.followup().is_some() {
                return Err("此單已有回覆跟進，請先核對跟進狀態".into());
            }
            if ai && !c.alert {
                ticket::investigate(b, &id, "", t)?;
                return Ok(true);
            }
            if ai && c.alert && b.kuma.is_some() && ticket::native_mode(b) {
                request_alert(b, &id, "重新查證", t)?;
                return Ok(true);
            }
            b.schedule(&id, "standard", "重新查證", t)?;
            format!("{id} 已排入重新查證。")
        }
    };
    b.agent.say(t, q, "工作管理", text, vec![id]);
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn board() -> Board {
        let mut b = Board::default();
        b.config.onboarded = true;
        prepare(&mut b, now());
        b
    }
    fn ready(t: u64) -> Board {
        let mut b = board();
        while let Some(j) = next(&b, t) {
            finish(&mut b, &j, platform::local(&j), t);
        }
        dispatch::select_model(&mut b, "subscription").unwrap();
        b
    }
    fn reminder_board() -> Board {
        let mut b = Board::default();
        b.model.enabled = true;
        b.config.onboarded = true;
        for id in ["JOB-1", "JOB-2", "HIDDEN-3"] {
            let c = Case {
                id: id.into(),
                assignee: if id == "HIDDEN-3" { "other" } else { "demo" }.into(),
                ..Default::default()
            };
            b.cases.insert(c.id.clone(), c);
        }
        crate::review::reconcile(&mut b, 100);
        b.agent.recent = vec!["JOB-2".into()];
        b
    }
    #[test]
    fn unfinished_edits_is_local_and_never_snapshots_an_editor() {
        for cloud in [false, true] {
            let mut b = reminder_board();
            b.model.cloud_chat = cloud;
            dispatch::submit(&mut b, "工作總覽", 101).unwrap();
            let page = workspace::resolve(&b, "第一張").unwrap();
            let before = b.clone();
            for q in [
                "未完成編輯",
                "請幫我查看未完成編輯",
                "我剛才有哪些單寫到一半？",
                "請問剛剛有哪些工單寫到一半？",
            ] {
                dispatch::submit(&mut b, q, 102).unwrap();
                let m = b.agent.messages.last().unwrap();
                assert!(m.unfinished_edits && m.title == "未完成編輯");
                assert_eq!(m.question, q);
                assert!(m.topics.is_empty() && m.evidence.is_empty() && m.sent.is_none());
                assert!(m.advice.is_none() && m.page.is_none() && m.page_state.is_none());
                assert!(!json!(m).to_string().contains("JOB-"));
            }
            assert!(b.model == before.model && b.cases == before.cases && b.pending.is_empty());
            assert_eq!(b.agent.recent, before.agent.recent);
            assert_eq!(b.notifications, before.notifications);
            assert_eq!(workspace::resolve(&b, "第一張").unwrap(), page);
            assert!(next(&b, 102).is_none());
            let saved = json!(b.agent);
            assert!(saved["messages"][0].get("unfinished_edits").is_none());
            assert!(serde_json::from_value::<crate::agent::Agent>(saved).unwrap() == b.agent);
        }
    }

    #[test]
    fn investigations_show_only_a_live_request_and_leave_the_same_job_pending() {
        for cloud in [false, true] {
            let mut b = board();
            let t = now();
            b.model.cloud_chat = cloud;
            dispatch::submit(&mut b, "工作總覽", t).unwrap();
            let before = b.clone();
            let pending = next(&b, t).unwrap();
            assert!(matches!(pending.target, Target::Case(_, _, _)));
            for q in [
                "進行中調查",
                "調查清單",
                "請幫我查看調查清單？",
                "調查結果",
                "查看調查結果",
                "調查待辦",
                "查看調查待辦",
            ] {
                dispatch::submit(&mut b, q, t).unwrap();
                let m = b.agent.messages.last().unwrap();
                assert!(m.investigations && m.title == "進行中調查");
                assert_eq!(m.question, q);
                assert!(m.text.contains("結果") && m.text.contains("視窗"));
                assert!(m.text.contains("目前可處理"));
                assert!(!m.first_task && !m.unfinished_edits && !m.return_view);
                assert!(m.topics.is_empty() && m.evidence.is_empty() && m.sent.is_none());
                assert!(m.page.is_none() && m.page_state.is_none() && m.advice.is_none());
                assert!(!json!(m).to_string().contains("CI-3142"));
                assert!(!json!(m).to_string().contains("REL-4827"));
            }
            assert!(next(&b, t).unwrap().target == pending.target);
            assert!(
                b.model == before.model && b.cases == before.cases && b.pending == before.pending
            );
            assert_eq!(b.agent.recent, before.agent.recent);
            assert_eq!(b.notifications, before.notifications);
            let saved = json!(b.agent);
            assert!(saved["messages"][0].get("investigations").is_none());
            assert!(serde_json::from_value::<crate::agent::Agent>(saved).unwrap() == b.agent);
        }
    }

    fn live_query(query: &str) -> Reply {
        serde_json::from_value(json!({
            "query":query, "answer":"fake JOB-2", "draft":"fake", "evidence":["fake"],
            "advice":{"gap":"fake","next":"fake"}
        }))
        .unwrap()
    }

    #[test]
    fn case_progress_reuses_the_command_and_ignores_model_supplied_content() {
        let mut b = reminder_board();
        b.model.cloud_chat = true;
        local_command(&mut b, "查狀態 JOB-1", 100).unwrap();
        let local = b.agent.messages.last().unwrap().clone();
        dispatch::submit(&mut b, "ＪＯＢ－１ 處理到哪一步了？", 101).unwrap();
        let j = next(&b, 101).unwrap();
        assert!(claim(&mut b, &j).unwrap());
        local_command(&mut b, "工作總覽", 102).unwrap();
        let page = workspace::resolve(&b, "第一張").unwrap();
        let before = b.clone();
        finish(&mut b, &j, Some(live_query("case_status")), 103);
        let m = b.agent.messages.last().unwrap();
        assert!(m.case_status && m.topics == ["JOB-1"] && m.sent.as_ref().unwrap().time == 101);
        assert_eq!((&m.title, &m.text), (&local.title, &local.text));
        assert!(!json!(m).to_string().contains("fake"));
        assert!(m.page.is_none() && m.advice.is_none() && m.evidence.is_empty());
        assert_eq!(workspace::resolve(&b, "第一張").unwrap(), page);
        assert_eq!(b.agent.recent, before.agent.recent);
        assert!(b.cases == before.cases && b.pending == before.pending);
        assert_eq!(b.model.generation, before.model.generation);
        assert!(next(&b, 104).is_none());
    }

    #[test]
    fn case_progress_never_falls_back_to_recall_or_a_different_case() {
        for (q, target) in [
            ("目前辦得怎樣？", None),
            ("JOB-1 跟 JOB-2 的處理進度", None),
            ("JOB-1 和 UNKNOWN-55 的進度", Some("JOB-1")),
        ] {
            let mut b = reminder_board();
            b.model.cloud_chat = true;
            dispatch::submit(&mut b, q, 100).unwrap();
            let j = next(&b, 100).unwrap();
            assert!(claim(&mut b, &j).unwrap());
            finish(&mut b, &j, Some(live_query("case_status")), 101);
            let m = b.agent.messages.last().unwrap();
            assert_eq!(m.case_status, target.is_some());
            assert_eq!(m.topics, target.into_iter().collect::<Vec<_>>());
            assert!(m.page.is_none() && m.evidence.is_empty() && m.advice.is_none());
            assert!(if target.is_some() {
                m.text == STATUS_TEXT
            } else {
                m.text.contains("完整單號")
            });
            assert!(b.pending.is_empty() && next(&b, 102).is_none());
        }
    }

    #[test]
    fn progress_rejects_ambiguous_case_folding_and_a_reused_reference() {
        let mut b = reminder_board();
        let mut peer = b.cases["JOB-1"].clone();
        peer.id = "Job-1".into();
        b.cases.insert(peer.id.clone(), peer);
        let sent = Sent {
            automatic: false,
            time: 100,
            after_message: 0,
            cases: vec!["JOB-1".into()],
        };
        assert_eq!(
            status_target(&b, "JOB-1 的進度", Some(&sent)),
            Some("JOB-1".into())
        );
        assert_eq!(status_target(&b, "Job-1 的進度", Some(&sent)), None);
        assert_eq!(status_target(&b, "job-1 的進度", Some(&sent)), None);
        assert_eq!(status_target(&b, "JOB-2 的進度", Some(&sent)), None);
        assert_eq!(status_target(&b, "JOB-1 的進度", None), None);
    }

    #[test]
    fn case_progress_distinguishes_a_resolved_list_row_from_a_scoped_ordinal() {
        let mut b = reminder_board();
        b.model.cloud_chat = true;
        local_command(&mut b, "工作總覽", 100).unwrap();
        let id = workspace::resolve(&b, "第二張").unwrap();
        let other = if id == "JOB-1" { "JOB-2" } else { "JOB-1" };
        dispatch::submit_case(&mut b, other, "第二張進度呢？", 101).unwrap();
        let j = next(&b, 101).unwrap();
        assert!(claim(&mut b, &j).unwrap());
        finish(&mut b, &j, Some(live_query("case_status")), 101);
        let m = b.agent.messages.last().unwrap();
        assert!(!m.case_status && m.topics.is_empty() && m.text.contains("完整單號"));
        dispatch::submit(&mut b, "第二張進度呢？", 102).unwrap();
        let j = next(&b, 102).unwrap();
        assert!(claim(&mut b, &j).unwrap());
        finish(&mut b, &j, Some(live_query("case_status")), 102);
        let m = b.agent.messages.last().unwrap();
        assert!(m.case_status && m.topics == [id]);
    }

    #[test]
    fn case_progress_drops_a_late_query_on_reassignment() {
        let mut b = reminder_board();
        b.model.cloud_chat = true;
        dispatch::submit_case(&mut b, "JOB-1", "這張查到哪了？", 100).unwrap();
        let j = next(&b, 100).unwrap();
        assert!(claim(&mut b, &j).unwrap());
        b.cases.get_mut("JOB-1").unwrap().assignee = "other".into();
        finish(&mut b, &j, Some(live_query("case_status")), 101);
        let m = b.agent.messages.last().unwrap();
        assert!(!m.case_status && m.sent.is_none() && m.topics.is_empty());
        assert_eq!(m.title, "追問已停止");
        assert!(b.pending.is_empty() && next(&b, 102).is_none());
    }

    #[test]
    fn live_model_views_reuse_native_controls_and_ignore_supplied_content() {
        for (query, command, q) in [
            ("investigations", "調查清單", "還有哪些單在查？"),
            ("investigations", "調查結果", "剛才查的單，結果出來了嗎？"),
            ("investigations", "調查待辦", "這批查完，哪些還要我處理？"),
            (
                "unfinished_edits",
                "未完成編輯",
                "找回剛才還沒寫完的覆核和草稿",
            ),
            (
                "return_view",
                "轉回清單",
                "哪些案件已覆核完可以交回給報單人？",
            ),
        ] {
            assert!(serde_json::from_value::<workspace::Query>(json!(query)).is_err());
            let mut b = reminder_board();
            b.model.cloud_chat = true;
            local_command(&mut b, command, 100).unwrap();
            let local = b.agent.messages.last().unwrap().clone();
            assert!(json!(local)[query] == true);
            dispatch::submit(&mut b, q, 101).unwrap();
            let job = next(&b, 101).unwrap();
            assert!(claim(&mut b, &job).unwrap());
            dispatch::submit(&mut b, "工作總覽", 102).unwrap();
            let page = workspace::resolve(&b, "第一張").unwrap();
            let before = b.clone();
            finish(&mut b, &job, Some(live_query(query)), 103);
            let m = b.agent.messages.last().unwrap();
            assert!(json!(m)[query] == true);
            assert_eq!((&m.title, &m.text), (&local.title, &local.text));
            assert_eq!(m.question, q);
            assert_eq!(m.sent.as_ref().unwrap().time, 101);
            assert!(m.topics.is_empty() && m.page.is_none() && m.advice.is_none());
            assert!(!json!(m).to_string().contains("fake"));
            assert!(!json!(m).to_string().contains("JOB-"));
            assert_eq!(workspace::resolve(&b, "第一張").unwrap(), page);
            assert_eq!(b.agent.recent, before.agent.recent);
            assert!(b.cases == before.cases && next(&b, 103).is_none() && b.pending.is_empty());
        }
    }

    #[test]
    fn workspace_queries_do_not_expand_case_scope_or_supersede_a_busy_request() {
        for query in [
            "investigations",
            "unfinished_edits",
            "return_view",
            "attention",
            "review",
            "open",
        ] {
            let mut b = reminder_board();
            b.model.cloud_chat = true;
            dispatch::submit(&mut b, "工作總覽", 101).unwrap();
            for (scoped, q) in [
                (true, "調查清單"),
                (true, "調查結果"),
                (true, "調查待辦"),
                (true, "未完成編輯"),
                (false, "JOB-1 調查待辦"),
                (false, "JOB-1 有哪些草稿？"),
                (false, "第一張有沒有寫完？"),
                (false, "其他來源 ＰＲＯＪ－９ 的草稿？"),
            ] {
                if scoped {
                    dispatch::submit_case(&mut b, "JOB-1", q, 102).unwrap();
                } else {
                    dispatch::submit(&mut b, q, 102).unwrap();
                }
                let job = next(&b, 102).unwrap();
                assert!(claim(&mut b, &job).unwrap());
                let active = b.model.clone();
                dispatch::submit(&mut b, "未完成編輯", 103).unwrap();
                assert!(b.agent.messages.last().unwrap().unfinished_edits);
                dispatch::submit(&mut b, "進行中調查", 103).unwrap();
                assert!(b.agent.messages.last().unwrap().investigations);
                dispatch::submit(&mut b, "查看調查結果", 103).unwrap();
                assert!(b.agent.messages.last().unwrap().investigations);
                dispatch::submit(&mut b, "查看調查待辦", 103).unwrap();
                assert!(b.agent.messages.last().unwrap().investigations);
                for mixed in [
                    "調查清單 JOB-1",
                    "查看調查待辦 JOB-1",
                    "第二張調查待辦",
                    "調查待辦並重查 JOB-2",
                    "這批查完，哪些還要我處理？",
                    "查看調查結果 JOB-1",
                    "查看調查結果並重查 JOB-2",
                    "第二張調查結果",
                    "剛才查的單，結果出來了嗎？",
                    "查看進行中調查並重查 JOB-2",
                    "第一張調查清單",
                    "還有哪些單在查？",
                    "未完成編輯 JOB-1",
                    "有哪些單寫到一半？另重查 JOB-2",
                    "第一張未完成編輯",
                ] {
                    assert!(local_command(&mut b, mixed, 103).is_err());
                }
                assert!(b.model == active);
                finish(&mut b, &job, Some(live_query(query)), 104);
                let m = b.agent.messages.last().unwrap();
                if !scoped && active.sent.as_ref().unwrap().cases.is_empty() {
                    assert_eq!(m.investigations, query == "investigations");
                    assert_eq!(m.unfinished_edits, query == "unfinished_edits");
                    assert_eq!(m.return_view, query == "return_view");
                    assert_eq!(
                        m.page.is_some(),
                        matches!(query, "attention" | "review" | "open")
                    );
                } else {
                    assert!(
                        !m.investigations
                            && !m.unfinished_edits
                            && !m.return_view
                            && m.page.is_none(),
                        "{q} redirected to {query}"
                    );
                    assert!(m.text.contains("一般對話"));
                }
                assert!(!json!(m).to_string().contains("fake"));
                assert!(next(&b, 104).is_none() && b.pending.is_empty());
            }
        }
    }

    #[test]
    fn live_queries_preserve_the_previous_manual_context() {
        let mut b = reminder_board();
        dispatch::submit(&mut b, "SOP 步驟", 101).unwrap();
        let job = next(&b, 101).unwrap();
        finish(&mut b, &job, platform::local(&job), 102);
        assert!(b.agent.messages.last().unwrap().sop);
        local_command(&mut b, "未完成編輯", 103).unwrap();
        local_command(&mut b, "轉回清單", 104).unwrap();
        local_command(&mut b, "進行中調查", 104).unwrap();
        dispatch::submit(&mut b, "還有嗎？", 105).unwrap();
        assert_eq!(next(&b, 105).unwrap().manual, Some(Manual::More));
    }

    #[test]
    fn first_task_keeps_the_page_and_records_no_recommendation() {
        let mut b = reminder_board();
        changes::record(&Board::default(), &mut b, 100);
        dispatch::submit(&mut b, "優先處理", 101).unwrap();
        assert_eq!(
            b.agent.messages[0].page,
            Some((workspace::Query::Attention, 0))
        );
        let first = workspace::resolve(&b, "第一張").unwrap();
        let before = b.clone();
        for q in [
            "優先建議",
            "先處理哪一件",
            "現在先處理哪一件？",
            "我現在應該先處理哪一件？",
            "請問我該先處理哪件事？",
            "目前我應該優先處理哪一件？",
        ] {
            dispatch::submit(&mut b, q, 102).unwrap();
            let m = b.agent.messages.last().unwrap();
            assert_eq!(m.question, q);
            assert!(m.first_task && m.title == "優先建議");
            assert!(m.topics.is_empty() && m.evidence.is_empty() && m.advice.is_none());
            assert!(m.page.is_none() && m.page_state.is_none() && m.sent.is_none());
            assert!(!json!(m).to_string().contains("JOB-"));
        }
        assert!(b.cases == before.cases && b.model == before.model && b.pending.is_empty());
        assert_eq!(b.notifications, before.notifications);
        assert_eq!(b.agent.recent, before.agent.recent);
        assert!(next(&b, 102).is_none());
        let saved = json!(b.agent);
        assert!(saved["messages"][0].get("first_task").is_none());
        let restored: crate::agent::Agent = serde_json::from_value(saved).unwrap();
        assert!(restored == b.agent);
        assert_eq!(workspace::resolve(&b, "第一張").unwrap(), first);
    }

    #[test]
    fn first_task_does_not_redirect_a_scoped_or_busy_request() {
        for cloud in [false, true] {
            let mut b = reminder_board();
            b.model.cloud_chat = cloud;
            dispatch::submit_case(&mut b, "JOB-1", "先處理哪一件？", 101).unwrap();
            assert_eq!(b.model.question, "JOB-1 先處理哪一件？");
            let job = next(&b, 101).unwrap();
            assert_eq!(claim(&mut b, &job).unwrap(), cloud);
            let active = b.model.clone();
            dispatch::submit(&mut b, "我現在應該先處理哪一件？", 102).unwrap();
            local_command(&mut b, "請幫我查看優先建議", 103).unwrap();
            assert!(b.model == active && b.pending.is_empty());
            assert_eq!(b.agent.messages.len(), 2);
            assert!(b.agent.messages.iter().all(|m| m.first_task));
            let before = b.clone();
            for q in [
                "JOB-1 該先處理哪一件？",
                "本頁先處理哪一件？",
                "請優先處理第一張",
                "優先建議的規則是什麼？",
                "先處理哪件，並重查 JOB-2",
            ] {
                assert!(!dispatch(&mut b, q, 104).unwrap(), "{q}");
                assert!(local_command(&mut b, q, 104).is_err());
            }
            assert!(b == before);
            if cloud {
                finish(&mut b, &job, Some(first_task_reply()), 105);
                let m = b.agent.messages.last().unwrap();
                assert!(!m.first_task && m.text.contains("一般對話"));
            }
        }
    }

    fn first_task_reply() -> Reply {
        serde_json::from_value(json!({
            "query":"first_task", "answer":"JOB-2", "draft":"JOB-2", "evidence":["JOB-2"]
        }))
        .unwrap()
    }

    #[test]
    fn first_task_cannot_expand_explicit_case_references() {
        let mut b = reminder_board();
        b.model.cloud_chat = true;
        dispatch::submit(&mut b, "工作總覽", 101).unwrap();
        for (q, ids) in [
            ("JOB-1 先處理哪件事？", vec!["JOB-1"]),
            ("第一張和第二張先處理哪一件？", vec!["JOB-1", "JOB-2"]),
        ] {
            dispatch::submit(&mut b, q, 102).unwrap();
            let job = next(&b, 102).unwrap();
            assert!(claim(&mut b, &job).unwrap());
            finish(&mut b, &job, Some(first_task_reply()), 103);
            let m = b.agent.messages.last().unwrap();
            assert_eq!(m.sent.as_ref().unwrap().cases, ids);
            assert!(!m.first_task && m.page.is_none(), "{q}");
            assert!(m.text.contains("全部待辦"));
        }
    }

    #[test]
    fn first_task_from_model_is_a_read_only_request_and_not_a_page() {
        let mut b = reminder_board();
        b.model.cloud_chat = true;
        let q = "現在手上的事最值得先做哪一件？";
        dispatch::submit(&mut b, q, 101).unwrap();
        let job = next(&b, 101).unwrap();
        assert!(claim(&mut b, &job).unwrap());
        dispatch::submit(&mut b, "工作總覽", 102).unwrap();
        let page = workspace::resolve(&b, "第一張").unwrap();
        finish(&mut b, &job, Some(first_task_reply()), 103);
        let m = b.agent.messages.last().unwrap();
        assert!(m.first_task && m.question == q && m.page.is_none());
        assert!(!json!(m).to_string().contains("JOB-"));
        assert_eq!(m.sent.as_ref().unwrap().time, 101);
        assert_eq!(workspace::resolve(&b, "第一張").unwrap(), page);
        assert!(next(&b, 103).is_none() && b.pending.is_empty());
        assert!(serde_json::from_value::<workspace::Query>(json!("first_task")).is_err());
        assert!(serde_json::from_value::<ReadQuery>(json!("cancel")).is_err());
    }

    #[test]
    fn schedule_view_is_live_without_copying_cases_or_changing_the_numbered_list() {
        let mut b = reminder_board();
        changes::record(&Board::default(), &mut b, 100);
        dispatch::submit(&mut b, "追蹤 JOB-1 每 5 分鐘 共 20 分鐘", 101).unwrap();
        dispatch::submit(&mut b, "提醒 JOB-2 30 分鐘後", 102).unwrap();
        dispatch::submit(&mut b, "工作總覽", 103).unwrap();
        let first = workspace::resolve(&b, "第一張").unwrap();
        let before = b.clone();
        for cmd in [
            "值班排程",
            "排程總覽。",
            "請幫我查看排程！",
            "請 幫我 接下來有哪些排程？",
            "接下來有什麼排程?!",
        ] {
            dispatch::submit(&mut b, cmd, 104).unwrap();
            assert!(b.model == before.model && b.cases == before.cases && b.pending.is_empty());
            assert_eq!(b.agent.recent, before.agent.recent);
            assert_eq!(workspace::resolve(&b, "第一張").unwrap(), first);
            let m = b.agent.messages.last().unwrap();
            assert_eq!(m.title, "值班排程");
            assert_eq!(m.text, "依目前工作區顯示，時間與狀態會隨排程更新。");
            assert!(m.topics.is_empty() && m.page.is_none() && m.sent.is_none());
            assert!(m.schedule_view);
        }
        let saved = json!(b.agent);
        assert!(saved["messages"][0].get("schedule_view").is_none());
        let loaded: crate::agent::Agent = serde_json::from_value(saved).unwrap();
        assert!(loaded == b.agent);
    }

    #[test]
    fn schedule_query_preserves_busy_chat_and_does_not_intercept_scoped_or_other_questions() {
        for cloud in [false, true] {
            let mut b = reminder_board();
            b.model.cloud_chat = cloud;
            dispatch::submit(&mut b, "值班排程", 100).unwrap();
            assert!(next(&b, 100).is_none());
            dispatch::submit_case(&mut b, "JOB-1", "值班排程", 101).unwrap();
            assert_eq!(b.model.question, "JOB-1 值班排程");
            assert_eq!(b.model.subscription, cloud);
            if !cloud {
                dispatch::submit(&mut b, "JOB-2 進度如何", 102).unwrap();
                assert_eq!(b.model.queued.len(), 1);
            }
            let active = b.model.clone();
            dispatch::submit(&mut b, "請幫我查看排程!", 103).unwrap();
            local_command(&mut b, "值班排程", 104).unwrap();
            assert!(b.model == active && b.pending.is_empty());
            assert_eq!(b.agent.messages.len(), 3);
            assert!(b.agent.messages.iter().all(|m| m.schedule_view));
            for cmd in [
                "值班排程為何延誤",
                "查證 JOB-1 的值班排程",
                "查看排程 JOB-1",
            ] {
                assert!(!dispatch(&mut b, cmd, 105).unwrap());
                assert!(local_command(&mut b, cmd, 105).is_err());
            }
            assert!(b.model == active && b.agent.messages.len() == 3);
        }
    }

    #[test]
    fn return_view_persists_only_the_request_and_preserves_the_numbered_list() {
        let mut b = reminder_board();
        changes::record(&Board::default(), &mut b, 100);
        dispatch::submit(&mut b, "工作總覽", 101).unwrap();
        dispatch::submit(&mut b, "值班排程", 102).unwrap();
        let first = workspace::resolve(&b, "第一張").unwrap();
        let before = b.clone();
        for cmd in [
            "轉回清單",
            "查看轉回清單",
            "請幫我查看轉回清單。",
            "可轉回工單",
            "哪些單可以轉回？",
            "哪些工單可以轉回?",
            "有哪些單可以轉回",
            "有哪些工單可以轉回？",
            "哪些單可轉回",
            "哪些工單可轉回",
            "目前有哪些工單可以轉回給報單人？",
            "現在哪些單可轉回？",
        ] {
            dispatch::submit(&mut b, cmd, 103).unwrap();
            let m = b.agent.messages.last().unwrap();
            assert_eq!(m.title, "轉回清單");
            assert_eq!(m.text, "依目前工作區顯示已覆核的工單，請先確認是否已回覆。");
            assert!(m.topics.is_empty() && m.page.is_none() && m.sent.is_none());
            assert!(m.evidence.is_empty() && m.advice.is_none());
            assert!(m.return_view);
            assert!(!m.schedule_view);
        }
        assert!(b.model == before.model && b.cases == before.cases && b.pending.is_empty());
        assert_eq!(b.agent.recent, before.agent.recent);
        assert_eq!(workspace::resolve(&b, "第一張").unwrap(), first);
        let saved = json!(b.agent);
        assert!(saved["messages"][0].get("return_view").is_none());
        assert!(saved["messages"][1].get("return_view").is_none());
        let restored: crate::agent::Agent = serde_json::from_value(saved).unwrap();
        assert!(restored == b.agent);
        b.model.reset_at = b.agent.serial;
        local_command(&mut b, "轉回清單", 104).unwrap();
        assert!(workspace::resolve(&b, "第一張").is_err());
        assert!(b.agent.messages.last().unwrap().number > b.model.reset_at);
    }

    #[test]
    fn return_view_is_local_even_when_busy_and_never_matches_a_transfer() {
        for cloud in [false, true] {
            let mut b = reminder_board();
            b.model.cloud_chat = cloud;
            dispatch::submit(&mut b, "哪些工單可以轉回？", 100).unwrap();
            assert!(next(&b, 100).is_none());
            dispatch::submit_case(&mut b, "JOB-1", "轉回清單", 101).unwrap();
            assert_eq!(b.model.question, "JOB-1 轉回清單");
            assert_eq!(b.model.subscription, cloud);
            let busy = b.model.clone();
            dispatch::submit(&mut b, "哪些單可以轉回？", 102).unwrap();
            local_command(&mut b, "轉回清單", 103).unwrap();
            assert!(b.model == busy && b.pending.is_empty());
            assert_eq!(b.agent.messages.len(), 3);
            assert!(b.agent.messages.iter().all(|m| m.title == "轉回清單"));
            let original = b.clone();
            for q in [
                "幫我轉回工單",
                "請轉回 JOB-1",
                "哪些單可以轉回？直接送出",
                "JOB-1 可以轉回嗎？可以就直接送出",
                "查證 JOB-1 的轉回清單",
            ] {
                assert!(!dispatch(&mut b, q, 104).unwrap());
                assert!(local_command(&mut b, q, 104).is_err());
            }
            assert!(b == original);
        }
    }

    #[test]
    fn case_status_is_a_live_reference_even_during_a_claimed_question() {
        for cloud in [false, true] {
            let mut b = reminder_board();
            b.model.cloud_chat = cloud;
            changes::record(&Board::default(), &mut b, 100);
            dispatch::submit(&mut b, "追蹤 JOB-1 每 5 分鐘 共 20 分鐘", 101).unwrap();
            dispatch::submit(&mut b, "工作總覽", 102).unwrap();
            let first = workspace::resolve(&b, "第一張").unwrap();
            dispatch::submit(&mut b, "JOB-2 有何進展？", 103).unwrap();
            let job = next(&b, 103).unwrap();
            assert_eq!(claim(&mut b, &job).unwrap(), cloud);
            let before = b.clone();
            dispatch::submit(&mut b, "請幫我查狀態 job-1？", 104).unwrap();
            local_command(&mut b, "JOB-1 查狀態", 105).unwrap();
            dispatch::submit_case(&mut b, "JOB-1", "查狀態", 106).unwrap();
            let replies = &b.agent.messages[before.agent.messages.len()..];
            assert_eq!(replies.len(), 3);
            assert_eq!(replies[0].question, "請幫我查狀態 job-1？");
            assert_eq!(replies[2].question, "查狀態");
            for m in replies {
                assert!(m.case_status && m.topics == ["JOB-1"]);
                assert_eq!(m.title, STATUS_TITLE);
                assert_eq!(m.text, STATUS_TEXT);
                assert!(m.sent.is_none() && m.evidence.is_empty() && m.advice.is_none());
            }
            assert!(before.model == b.model && before.cases == b.cases && b.pending.is_empty());
            assert_eq!(b.agent.recent, before.agent.recent);
            assert_eq!(workspace::resolve(&b, "第一張").unwrap(), first);
            assert_eq!(next(&b, 106).unwrap().input, job.input);
        }
    }

    #[test]
    fn case_status_checks_visibility_scope_and_explicit_ids() {
        let mut b = reminder_board();
        for id in ["Two-1", "TWO-1", "KUMA-1"] {
            let c = Case {
                id: id.into(),
                assignee: "demo".into(),
                alert: id == "KUMA-1",
                ..Default::default()
            };
            b.cases.insert(c.id.clone(), c);
        }
        let before = b.clone();
        for q in [
            "查狀態",
            "查狀態 JOB-1 JOB-2",
            "查狀態 two-1",
            "HIDDEN-3 查狀態",
            "查狀態 MISSING-1",
        ] {
            assert!(local_command(&mut b, q, 102).is_err(), "{q}");
        }
        for q in ["JOB-2 查狀態", "查狀態 HIDDEN-3", "查狀態 MISSING-1"] {
            assert!(
                dispatch::submit_case(&mut b, "JOB-1", q, 102).is_err(),
                "{q}"
            );
        }
        assert!(b == before);
        for q in ["查狀態", "查狀態 KUMA-1", "kuma-1 查狀態？"] {
            dispatch::submit_case(&mut b, "KUMA-1", q, 103).unwrap();
            let m = b.agent.messages.last().unwrap();
            assert!(m.case_status && m.topics == ["KUMA-1"]);
        }
        dispatch::submit_case(&mut b, "Two-1", "查狀態 Two-1", 103).unwrap();
        assert_eq!(b.agent.messages.last().unwrap().topics, ["Two-1"]);
        assert!(dispatch::submit_case(&mut b, "Two-1", "查狀態 TWO-1", 103).is_err());
        assert!(dispatch::submit_case(&mut b, "Two-1", "查狀態 two-1", 103).is_err());
        let too_long = format!("查狀態{}JOB-1", " ".repeat(900));
        assert!(dispatch::submit_case(&mut b, "JOB-1", &too_long, 103).is_err());
        for id in ["JOB-1", "JOB-2"] {
            let c = b.cases.get_mut(id).unwrap();
            c.unlisted = id == "JOB-1";
            c.closed = id == "JOB-2";
            dispatch::submit(&mut b, &format!("查狀態 {id}"), 104).unwrap();
            assert!(dispatch::submit_case(&mut b, id, "查狀態", 104).is_err());
        }
        assert!(next(&b, 104).is_none());
        dispatch::submit_case(&mut b, "KUMA-1", "如何查狀態異常的原因？", 105).unwrap();
        assert_eq!(b.model.question, "KUMA-1 如何查狀態異常的原因？");
    }

    #[test]
    fn restart_converts_only_legacy_lookup_receipts_without_rebinding_them() {
        let mut b = reminder_board();
        for (q, text, id) in [
            ("請幫我查狀態 job-1？", "JOB-1 · 共用 OLD-4 的調查", "JOB-1"),
            ("JOB-2 查狀態", "JOB-2 · 建議轉回，尚未送出", "JOB-2"),
            ("重查 JOB-1", "JOB-1 已排入重新查證。", "JOB-1"),
            ("取消調查 JOB-1", "JOB-1 已取消。", "JOB-1"),
            ("查狀態 JOB-2", "不同單號", "JOB-1"),
            ("查狀態 JOB-1", "查證回答", "JOB-1"),
        ] {
            b.agent
                .say(100, q, "工作管理", text.into(), vec![id.into()]);
        }
        b.agent
            .messages
            .last_mut()
            .unwrap()
            .evidence
            .push("證據".into());
        let history = b.agent.messages[2..].to_vec();
        b.cases.get_mut("JOB-2").unwrap().assignee = "other".into();
        let dir =
            std::env::temp_dir().join(format!("ade-case-query-{}-{}", std::process::id(), now()));
        std::fs::create_dir(&dir).unwrap();
        let path = dir.join("test.sqlite");
        crate::storage::load(&path).unwrap();
        crate::storage::save(&path, &mut b, None).unwrap();
        let mut loaded = crate::storage::load(&path).unwrap();
        crate::storage::save(&path, &mut loaded, None).unwrap();
        let restored = crate::storage::load(&path).unwrap();
        std::fs::remove_file(path).unwrap();
        std::fs::remove_dir(dir).unwrap();
        assert!(restored.agent == loaded.agent);
        for (m, original) in loaded.agent.messages[..2].iter().zip(&b.agent.messages) {
            assert!(m.case_status && m.title == STATUS_TITLE && m.text == STATUS_TEXT);
            assert_eq!(m.topics, original.topics);
            assert_eq!(m.question, original.question);
            assert_eq!((m.number, m.time), (original.number, original.time));
        }
        assert!(loaded.agent.messages[2..] == history);
        let saved = json!(loaded.agent);
        assert!(saved["messages"][2].get("case_status").is_none());
        assert!(!saved.to_string().contains("OLD-4"));
        assert!(local_command(&mut loaded, "查狀態 JOB-2", 101).is_err());
        assert!(next(&loaded, 101).is_none());
    }

    #[test]
    fn return_status_keeps_the_ticket_reference_and_preserves_context() {
        let mut b = reminder_board();
        changes::record(&Board::default(), &mut b, 100);
        dispatch::submit(&mut b, "工作總覽", 101).unwrap();
        dispatch::submit(&mut b, "轉回清單", 102).unwrap();
        let c = b.cases.get_mut("JOB-1").unwrap();
        c.review.draft = "草稿內容".into();
        c.review.reason = "覆核狀態".into();
        c.description = "工單明細".into();
        let first = workspace::resolve(&b, "第一張").unwrap();
        let before = b.clone();
        for q in [
            "查轉回狀態 JOB-1",
            "請幫我查看轉回狀態 工單 job-1。",
            "查詢 JOB-1 的轉回狀態",
            "單號 ＪＯＢ－１ 查轉回狀態",
            "JOB-1 可以轉回嗎？",
            "請問工單 JOB-1 目前能轉回給報單人嗎？",
            "現在工單 job-1 是否可以轉回？",
            "JOB-1 還缺哪一步才能轉回？",
            "工單 JOB-1 現在還差什麼才可以轉回給報單人？",
        ] {
            dispatch::submit(&mut b, q, 103).unwrap();
            let m = b.agent.messages.last().unwrap();
            assert!(m.return_status && !m.return_view && !m.schedule_view, "{q}");
            assert_eq!(m.topics, ["JOB-1"]);
            assert_eq!(m.title, "轉回狀態");
            assert_eq!(m.text, "依目前工作區顯示這張工單的轉回狀態。");
            assert_eq!(m.question, q);
            assert!(m.sent.is_none() && m.evidence.is_empty() && m.advice.is_none());
            assert!(m.page.is_none() && m.through.is_none() && m.retry.is_none());
        }
        assert!(b.model == before.model && b.cases == before.cases && b.pending.is_empty());
        assert_eq!(b.agent.recent, before.agent.recent);
        assert_eq!(workspace::resolve(&b, "第一張").unwrap(), first);
        assert!(next(&b, 103).is_none());
        let saved = json!(b.agent);
        assert!(saved["messages"][1].get("return_status").is_none());
        assert_eq!(saved["messages"][2]["return_status"], true);
        for private in ["草稿內容", "覆核狀態", "工單明細"] {
            assert!(!saved.to_string().contains(private));
        }
        let restored: crate::agent::Agent = serde_json::from_value(saved).unwrap();
        assert!(restored == b.agent);
        dispatch::submit(&mut b, "有新進展嗎？", 104).unwrap();
        assert_eq!(next(&b, 104).unwrap().topics, ["JOB-2"]);
    }

    #[test]
    fn return_status_allows_visible_history_only_from_general_chat() {
        let mut b = reminder_board();
        b.cases.get_mut("JOB-1").unwrap().closed = true;
        b.cases.get_mut("JOB-2").unwrap().unlisted = true;
        for id in ["JOB-1", "JOB-2"] {
            dispatch::submit(&mut b, &format!("查轉回狀態 {id}"), 101).unwrap();
            let m = b.agent.messages.last().unwrap();
            assert!(m.return_status && m.topics == [id]);
            assert!(dispatch::submit_case(&mut b, id, "可以轉回嗎？", 102).is_err());
        }
        assert!(next(&b, 103).is_none());
    }

    #[test]
    fn return_status_after_restart_cannot_reopen_a_reassigned_ticket() {
        let mut b = reminder_board();
        dispatch::submit_case(&mut b, "JOB-1", "這張單可以轉回嗎？", 100).unwrap();
        b.cases.get_mut("JOB-1").unwrap().assignee = "other".into();
        let dir = std::env::temp_dir().join(format!("ade-status-{}-{}", std::process::id(), now()));
        std::fs::create_dir(&dir).unwrap();
        let path = dir.join("test.sqlite");
        crate::storage::load(&path).unwrap();
        crate::storage::save(&path, &mut b, None).unwrap();
        let mut loaded = crate::storage::load(&path).unwrap();
        std::fs::remove_file(path).unwrap();
        std::fs::remove_dir(dir).unwrap();

        let m = loaded.agent.messages.last().unwrap();
        assert!(m.return_status && m.topics == ["JOB-1"]);
        assert!(!visible(&loaded.cases[&m.topics[0]]));
        assert!(local_command(&mut loaded, "查轉回狀態 JOB-1", 101).is_err());
        assert!(dispatch::submit_case(&mut loaded, "JOB-1", "可以轉回嗎？", 102).is_err());
        assert!(next(&loaded, 103).is_none());
        loaded.agent.forget("JOB-1");
        assert!(loaded.agent.messages.is_empty());
    }

    #[test]
    fn return_status_in_scoped_and_busy_chat_leaves_other_work_alone() {
        for cloud in [false, true] {
            let mut b = reminder_board();
            b.model.cloud_chat = cloud;
            dispatch::submit_case(&mut b, "JOB-1", "這張單可以轉回嗎？", 100).unwrap();
            assert!(next(&b, 100).is_none());
            dispatch::submit(&mut b, "JOB-2 如何修復？", 101).unwrap();
            let job = next(&b, 101).unwrap();
            assert_eq!(claim(&mut b, &job).unwrap(), cloud);
            let busy = b.model.clone();
            local_command(&mut b, "查轉回狀態 JOB-1", 102).unwrap();
            dispatch::submit(&mut b, "JOB-1 可以轉回嗎？", 103).unwrap();
            for q in [
                "還缺哪一步才能轉回？",
                "這張工單目前可以轉回嗎",
                "工單 job-1 的轉回狀態",
                "查轉回狀態",
            ] {
                dispatch::submit_case(&mut b, "JOB-1", q, 104).unwrap();
            }
            assert_eq!(b.agent.messages.len(), 7);
            assert!(b
                .agent
                .messages
                .iter()
                .all(|m| m.return_status && m.topics == ["JOB-1"]));
            assert!(b.model == busy && b.pending.is_empty());
            assert_eq!(next(&b, 105).unwrap().input, job.input);
        }
    }

    #[test]
    fn return_status_never_guesses_a_target_or_intercepts_other_requests() {
        let mut b = reminder_board();
        for id in ["Two-1", "TWO-1", "KUMA-1"] {
            let mut c = b.cases["JOB-1"].clone();
            c.id = id.into();
            c.alert = id == "KUMA-1";
            b.cases.insert(c.id.clone(), c);
        }
        let original = b.clone();
        for q in ["查轉回狀態", "這張單還缺哪一步才能轉回", "可以轉回嗎？"] {
            assert!(dispatch::submit(&mut b, q, 100)
                .unwrap_err()
                .contains("單號"));
        }
        for q in [
            "查轉回狀態 HIDDEN-3",
            "查轉回狀態 two-1",
            "查轉回狀態 KUMA-1",
        ] {
            assert!(dispatch::submit(&mut b, q, 101).is_err(), "{q}");
        }
        for q in [
            "請幫我轉回 JOB-1",
            "JOB-1 可以轉回嗎？那就送出",
            "JOB-1 的資料庫可以轉回嗎？",
            "GitLab 可以轉回嗎？",
            "MISSING-6 可以轉回嗎？",
            "查證 JOB-1 為何不能轉回",
            "JOB-1 和 JOB-2 可以轉回嗎？",
            "查轉回狀態 JOB-1 JOB-2",
        ] {
            assert!(!dispatch(&mut b, q, 102).unwrap(), "{q}");
            assert!(local_command(&mut b, q, 102).is_err());
        }
        for q in [
            "JOB-2 可以轉回嗎？",
            "查轉回狀態 OTHER-9",
            "JOB-1 JOB-2 可以轉回嗎？",
        ] {
            assert!(dispatch::submit_case(&mut b, "JOB-1", q, 103).is_err());
        }
        assert!(b == original);
        dispatch::submit_case(&mut b, "JOB-1", "資料庫可以轉回嗎？", 104).unwrap();
        assert_eq!(b.model.question, "JOB-1 資料庫可以轉回嗎？");
    }

    #[test]
    fn reminder_commands_set_replace_and_cancel_without_touching_tracking() {
        for cloud in [false, true] {
            let mut b = reminder_board();
            b.model.cloud_chat = cloud;
            dispatch::submit(&mut b, "追蹤 JOB-1 每 5 分鐘 共 20 分鐘", 100).unwrap();
            let model = b.model.clone();
            for (at, q, minutes) in [
                (101, "請 幫我 提醒我 30 分鐘後看 job-1！", 30),
                (102, "提醒 JOB-1 17 分鐘後", 17),
                (103, "提醒我1分鐘後查看JOB-1。", 1),
                (104, "請幫我提醒 JOB-1 1440 分鐘後!", 1440),
                (105, "取消提醒 JOB-1", 0),
            ] {
                dispatch::submit(&mut b, q, at).unwrap();
                let m = b.agent.messages.last().unwrap();
                let deadline = if minutes == 0 { 0 } else { at + minutes * 60 };
                assert_eq!(m.title, "待辦提醒");
                assert_eq!(m.topics, ["JOB-1"]);
                assert_eq!(m.reminder_at, Some(deadline));
                assert_eq!(b.cases["JOB-1"].prompt.as_ref().unwrap().until, deadline);
                assert_eq!(b.cases["JOB-2"].prompt.as_ref().unwrap().until, 0);
                assert_eq!(b.agent.recent, ["JOB-2"]);
                assert!(
                    b.model == model
                        && b.cases["JOB-1"].sessions.is_empty()
                        && b.pending.is_empty()
                );
            }
            assert!(dispatch::submit(&mut b, "取消提醒 JOB-1", 106).is_err());
        }
    }
    #[test]
    fn reminder_errors_never_become_model_questions_or_partial_changes() {
        let mut b = reminder_board();
        b.model.cloud_chat = true;
        let before = b.clone();
        for q in [
            "提醒我",
            "請幫我提醒 JOB-1",
            "提醒 JOB-130分鐘後",
            "提醒我 0 分鐘後看 JOB-1",
            "提醒我 -1 分鐘後看 JOB-1",
            "提醒 JOB-1 1.5 分鐘後",
            "提醒 JOB-1 1441 分鐘後",
            "提醒我 30 分鐘後看 JOB-1、JOB-2",
            "提醒 JOB-1 JOB-2 30 分鐘後",
            "取消提醒 JOB-1 JOB-2",
            "提醒我 30 分鐘後看第 1 張",
            "提醒 HIDDEN-3 30 分鐘後",
            "取消提醒 UNKNOWN-1",
        ] {
            assert!(dispatch::submit(&mut b, q, 101).is_err(), "{q}");
            assert!(b == before, "{q}");
        }
    }
    #[test]
    fn reminder_commands_preserve_busy_chat_and_case_questions_never_schedule() {
        let mut b = reminder_board();
        b.model.cloud_chat = true;
        let scoped = "提醒 JOB-1 30 分鐘後";
        dispatch::submit_case(&mut b, "JOB-1", scoped, 101).unwrap();
        assert_eq!(b.model.question, scoped);
        assert_eq!(b.cases["JOB-1"].prompt.as_ref().unwrap().until, 0);
        assert!(b.model.subscription && b.agent.messages.is_empty());
        let active = b.model.clone();
        dispatch::submit(&mut b, "提醒我 5 分鐘後看 JOB-2", 102).unwrap();
        assert_eq!(b.cases["JOB-2"].prompt.as_ref().unwrap().until, 402);
        local_command(&mut b, "取消提醒 JOB-2", 103).unwrap();
        assert_eq!(b.cases["JOB-2"].prompt.as_ref().unwrap().until, 0);
        assert!(b.model == active && b.pending.is_empty());
    }
    #[test]
    fn busy_management_preserves_the_claimed_case_and_its_result() {
        let t = now();
        let mut b = ready(t);
        dispatch::submit_case(&mut b, "CI-3142", "目前進度如何？", t).unwrap();
        let job = next(&b, t).unwrap();
        assert!(claim(&mut b, &job).unwrap());
        progress::delegated(&mut b, &job, None, t);
        assert!(!progress::hidden(&b.model.progress));
        let active = b.model.clone();
        for cmd in [
            "值班有什麼？",
            "值班排程",
            "轉回清單",
            "查狀態 REL-4827",
            "追蹤 REL-4827 每 2 分鐘 共 12 分鐘",
            "停止追蹤 REL-4827",
        ] {
            dispatch::submit(&mut b, cmd, t + 1).unwrap();
        }
        assert!(b.model == active);
        local_command(&mut b, "重查 REL-4827", t + 1).unwrap();
        let generation = b.cases["REL-4827"].sessions["standard"]
            .generation
            .to_string();
        cancel_standard(&mut b, "REL-4827", &generation, t + 1).unwrap();
        local_command(&mut b, "重查 REL-4827", t + 1).unwrap();
        let before = b.clone();
        assert!(cancel_standard(&mut b, "REL-4827", &generation, t + 1).is_err());
        assert!(dispatch::submit_case(&mut b, "REL-4827", "取消調查", t + 1).is_err());
        assert!(b == before);
        let current = next(&b, t + 1).unwrap();
        assert!(current.target == job.target && current.topics == job.topics);
        assert_eq!(current.input["sources"], job.input["sources"]);
        assert!(b.model.progress == active.progress);
        assert!(claim(&mut b, &current).is_err());
        finish(&mut b, &job, platform::local(&job), t + 2);
        assert_eq!(b.agent.messages.last().unwrap().topics, ["CI-3142"]);
        assert_eq!(b.agent.recent, ["CI-3142"]);
        assert!(b.model.question.is_empty() && b.model.queued.is_empty());
        let remaining = next(&b, t + 2).unwrap();
        assert_eq!(remaining.topics, ["REL-4827"]);
        assert!(!claim(&mut b, &remaining).unwrap());
    }
    #[test]
    fn busy_management_never_promotes_a_command_to_a_model_question() {
        let t = now();
        for company in [false, true] {
            let mut b = ready(t);
            b.model.company = company;
            dispatch::select_model(&mut b, if company { "company" } else { "subscription" })
                .unwrap();
            dispatch::submit(&mut b, "請幫我找原因", t).unwrap();
            let job = next(&b, t).unwrap();
            assert!(claim(&mut b, &job).unwrap());
            let active = b.model.clone();
            local_command(&mut b, "工作總覽", t + 1).unwrap();
            assert!(b.model == active);
            let before = b.clone();
            for input in ["另一個問題", "重查 CI-3142 REL-4827", &"字".repeat(901)] {
                assert!(dispatch::submit(&mut b, input, t + 1).is_err());
                assert!(b == before);
            }
            finish(&mut b, &job, None, t + 2);
            let completed = b.clone();
            assert!(local_command(&mut b, "另一個問題", t + 3).is_err());
            assert!(b == completed);
            local_command(&mut b, "查狀態 CI-3142", t + 3).unwrap();
            assert!(next(&b, t + 3).is_none());
        }
    }
    #[test]
    fn busy_management_does_not_redirect_a_manual_followup() {
        let t = now();
        let mut b = ready(t);
        dispatch::submit(&mut b, "查 SOP", t).unwrap();
        let sop = next(&b, t).unwrap();
        finish(&mut b, &sop, sop.sop_reply(), t);
        dispatch::submit(&mut b, "CI-3142 可以轉回嗎？", t).unwrap();
        dispatch::submit(&mut b, "查狀態 REL-4827", t).unwrap();
        dispatch::submit(&mut b, "先處理哪件事？", t).unwrap();
        dispatch::submit(&mut b, "還有嗎？", t + 1).unwrap();
        let expected = next(&b, t + 1).unwrap().manual;
        assert!(expected.is_some());
        dispatch::submit(&mut b, "工作總覽", t + 1).unwrap();
        let current = next(&b, t + 1).unwrap();
        assert_eq!(current.manual, expected);
        assert!(!claim(&mut b, &current).unwrap());
    }
    #[test]
    fn busy_management_never_cancels_a_different_case() {
        let t = now();
        let mut b = ready(t);
        for id in ["GAP-api-2", "GAP-API-2"] {
            let mut c = b.cases["CI-3142"].clone();
            c.id = id.into();
            b.cases.insert(c.id.clone(), c);
            b.schedule(id, "standard", "重新查證", t).unwrap();
        }
        dispatch::submit(&mut b, "取消調查 GAP-api-2", t + 1).unwrap();
        assert_eq!(b.cases["GAP-api-2"].sessions["standard"].state, "cancelled");
        assert_eq!(b.cases["GAP-API-2"].sessions["standard"].state, "running");
        let original = b.clone();
        assert!(dispatch::submit(&mut b, "取消調查 gap-api-2", t + 1).is_err());
        assert!(original == b);
    }
    #[test]
    fn busy_management_recheck_cannot_retire_a_reply_deadline() {
        let t = now();
        let mut b = ready(t);
        let id = "CI-3142";
        b.cases.get_mut(id).unwrap().contact = Some(crate::review::Contact {
            at: t,
            next: Some(t + 900),
            stopped_follow: false,
        });
        let original = b.clone();
        assert!(dispatch::submit(&mut b, "重查 CI-3142", t + 1).is_err());
        assert!(b == original);
    }
    #[test]
    fn controls_bypass_queue_and_ignore_cancelled_result() {
        let mut b = board();
        let t = now();
        let old = next(&b, t).unwrap();
        let id = old.topics[0].clone();
        ask(&mut b, "第一問", t).unwrap();
        ask(&mut b, "第二問", t).unwrap();
        ask(&mut b, "工作總覽", t).unwrap();
        ask(&mut b, &format!("幫我取消調查 {id}"), t).unwrap();
        assert_eq!(b.cases[&id].sessions["standard"].state, "cancelled");
        ask(&mut b, &format!("{id} 重查"), t).unwrap();
        assert!(ask(&mut b, &format!("重查 {id}"), t).is_err());
        finish(&mut b, &old, None, t);
        assert_eq!(b.cases[&id].sessions["standard"].state, "running");
        let first = next(&b, t).unwrap();
        assert_eq!(first.input["question"], "第一問");
        finish(&mut b, &first, None, t);
        assert_eq!(next(&b, t).unwrap().input["question"], "第二問");
        assert_eq!(b.agent.recent.len(), 0);
    }
    #[test]
    fn reject_unknown_ambiguous_and_overflow() {
        let mut b = board();
        let t = now();
        for q in ["重查", "重查 CI-3142 REL-4827", "取消調查 XYZ-88"] {
            assert!(ask(&mut b, q, t).is_err())
        }
        assert!(b.model.question.is_empty());
        for i in 0..9 {
            ask(&mut b, &format!("問題{i}"), t).unwrap()
        }
        assert!(ask(&mut b, "額外一題", t).is_err());
        let busy = b.model.clone();
        ask(&mut b, "查狀態 ci-3142", t).unwrap();
        let status = b.agent.messages.last().unwrap();
        assert!(status.case_status && status.topics == ["CI-3142"]);
        assert_eq!(status.text, STATUS_TEXT);
        assert_eq!(b.cases["CI-3142"].sessions["standard"].state, "running");
        assert!(b.model == busy);
        prepare(&mut b, t);
        assert!(b.model.question.is_empty() && b.model.queued.is_empty());
    }
}
