// The coordinator owns routing. Workers never receive the Board or the chat transcript.
use super::*;
use std::collections::BTreeSet;
use unicode_normalization::UnicodeNormalization;

pub fn select_model(b: &mut Board, value: &str) -> Result<(), String> {
    if !b.model.question.is_empty() || !b.model.queued.is_empty() {
        return Err("請等目前問題與佇列完成後再切換對話模式".into());
    }
    if b.model.executing.is_some() && ticket::native_mode(b) {
        return Err("請先完成或取消目前的分析".into());
    }
    let cloud_chat = match value {
        "platform" => false,
        "opencode" => true,
        // V2.83 clients may still send the original mode names. Both only
        // enable the same native integration, without choosing a model.
        "company" if b.model.company => true,
        "subscription" if !b.model.company => true,
        _ => return Err("未知的對話模式".into()),
    };
    if b.model.cloud_chat != cloud_chat {super::local_reply::clear(b);}
    b.model.cloud_chat=cloud_chat;
    Ok(())
}

pub fn submit(b: &mut Board, q: &str, t: u64) -> Result<(), String> {
    if b.model.cloud_chat {
        ask_subscription(b, q, t)
    } else {
        ask(b, q, t)
    }
}

// Explicit analysis intent from the normal non-command composer. Text cannot
// select this entry through the legacy command parser. Its only new capability
// is the existing typed, readonly, single-current-case input channel.
pub fn submit_analysis(b: &mut Board, q: &str, t: u64) -> Result<(), String> {
    let strict = { let _mute = crate::diagnostics::Mute::new(); check_text(q) };
    if strict.is_ok() { return submit(b, q, t); }
    if !b.config.onboarded || !b.model.enabled || !b.model.cloud_chat
        || b.model.analysis_engine != "opencode" || !b.model.question.is_empty()
        || !b.model.queued.is_empty() {
        return Err("目前無法確認分析範圍，未送出".into());
    }
    let ids = check_scope(b, q, t)?;
    if ids.is_empty() { return super::local_question::submit(b,q,t); }
    if ids.len() > 1 { return super::local_comparison::submit(b,q,t); }
    let id = ids.into_iter().next().unwrap();
    super::local_analysis::submit(b, &id, q, t)
}

pub(super) fn available(b: &Board, id: &str) -> bool {
    b.cases
        .get(id)
        .is_some_and(|c| control::visible(c) && !c.closed && !c.unlisted)
}

pub(crate) const ASSIGNMENT_GAP: &str = "公司 Ticket 清單尚待確認，請更新後再查證";

// A cached assignment remains visible during a gap, but cannot supply evidence.
pub(crate) fn source_current(b: &Board, c: &Case, t: u64) -> bool {
    if !b.model.company {
        return true;
    }
    if c.alert {
        return b.kuma.is_some();
    }
    control::visible(c)
        && !c.closed
        && !c.unlisted
        && c.signal
            .as_ref()
            .is_some_and(|s| s.origin == "Jira" && s.owner == c.id)
        && company::assigned::fresh(b, t)
}

pub(super) fn source_gap(b: &Board, topics: &[String], t: u64) -> bool {
    b.model.company
        && topics
            .iter()
            .any(|id| b.cases.get(id).is_none_or(|c| !source_current(b, c, t)))
}

// A scoped lookup is read-only. Never run management actions or resolve list ordinals here.
pub fn submit_case(b: &mut Board, id: &str, text: &str, t: u64) -> Result<(), String> {
    case_input(b, id, text, t, true)
}

fn case_input(
    b: &mut Board,
    id: &str,
    text: &str,
    t: u64,
    allow_lookup: bool,
) -> Result<(), String> {
    if !b.config.onboarded || !available(b, id) {
        return Err("案件狀態已變更，請重新確認追問對象".into());
    }
    let strict = { let _mute=crate::diagnostics::Mute::new(); check_text(text) };
    if strict.is_err() {
        return super::local_analysis::submit(b,id,text,t);
    }
    check_text(text)?;
    let text = text.trim();
    // Resolve a single explicit lookup before check_scope folds every token
    // to uppercase. Two sources may have distinct IDs such as Ab-1 and AB-1.
    if allow_lookup
        && b.model.enabled
        && text.chars().count() <= 900
        && control::case_status(b, text, Some(id), t)?
    {
        return Ok(());
    }
    let ids = check_scope(b, text, t)?;
    if ids.iter().any(|other| other != id) {
        return Err("問題包含其他單號。要比對多件，請回一般對話並指定單號。".into());
    }
    let q = if ids.contains(id) {
        text.to_owned()
    } else {
        format!("{id} {text}")
    };
    if text.is_empty() || q.chars().count() > 900 {
        return Err("請輸入問題，含單號最多 900 個字".into());
    }
    check_text(&q)?;
    if !b.model.enabled {
        return b.answer_topics(vec![id.to_owned()], &q, t);
    }
    if allow_lookup && control::return_status(b, text, Some(id), t)? {
        return Ok(());
    }
    if !source_current(b, &b.cases[id], t) {
        return Err(ASSIGNMENT_GAP.into());
    }
    if !b.model.question.is_empty() {
        return Err("請等目前的問題完成後再送出追問".into());
    }
    accept_chat(b, q, Some(id.to_owned()), vec![id.to_owned()], t)?;
    b.model.scope_prefixed = !ids.contains(id);
    b.model.subscription = b.model.cloud_chat;
    Ok(())
}

// The user sent an edited question, not the text of a management command.
// A resolved ordinal can look exactly like "CI-3142 重查". Never route it
// through the general command parser or silently rebind it to today's list.
pub fn submit_retry(b: &mut Board, number: &str, text: &str, t: u64) -> Result<(), String> {
    if !b.model.enabled || !b.config.onboarded || !b.model.cloud_chat {
        return Err("請先確認原本的模型設定".into());
    }
    if !b.model.question.is_empty() || !b.model.queued.is_empty() {
        return Err("請等目前的提問完成再送出".into());
    }
    let number = number.parse::<u64>().map_err(|_| "找不到原問題")?;
    let (index, message) = b
        .agent
        .messages
        .iter()
        .enumerate()
        .find(|(_, m)| m.number == number)
        .ok_or("原問題已不在對話中")?;
    let retry = message
        .retry
        .as_ref()
        .ok_or("這筆問題已送出或無法重新編輯")?;
    let sent = message.sent.as_ref().ok_or("缺少原問題的範圍")?;
    if retry.company != b.model.company {
        return Err("模型設定已改變，請使用原本的模型".into());
    }
    if sent.cases.iter().any(|id| !available(b, id)) {
        return Err("案件狀態已變更，請核對後再提問".into());
    }
    if let Some(id) = retry.scope.clone() {
        if sent.cases != [id.as_str()] {
            return Err("無法確認原本的追問案件".into());
        }
        case_input(b, &id, text, t, false)?;
    } else if {let _mute=crate::diagnostics::Mute::new();check_text(text).is_err()} && sent.cases.is_empty() {
        super::local_question::submit(b,text,t)?;
    } else if {let _mute=crate::diagnostics::Mute::new();check_text(text).is_err()} && sent.cases.len()==2 {
        // A retry may reuse only the exact original authorized comparison set.
        // The typed comparison path rechecks live sources and the model route;
        // neither generic management input nor saved questions are relaxed.
        let cases=check_scope(b,text,t)?.into_iter().collect::<Vec<_>>();
        if cases!=sent.cases {return Err("請保留原比較的兩張工單，未重新送出".into());}
        super::local_comparison::submit(b,text,t)?;
    } else {
        check_text(text)?;
        let text = text.trim();
        if text.is_empty() || text.chars().count() > 900 {
            return Err("請輸入 1 到 900 個字的問題".into());
        }
        if workspace::resolve(b, text)? != text {
            return Err("重新編輯時請直接指定完整單號".into());
        }
        let cases = check_scope(b, text, t)?.into_iter().collect::<Vec<_>>();
        if !sent.cases.is_empty() && cases != sent.cases {
            return Err("請保留原問題的單號。若要改問其他案件，請另開提問。".into());
        }
        if cases.iter().any(|id| !available(b, id)) {
            return Err("請核對案件狀態，再送出問題".into());
        }
        accept_chat(b, text.to_owned(), None, cases, t)?;
        b.model.subscription = true;
    }
    // Consume the old action only after validation, in the same transaction.
    b.agent.messages[index].retry = None;
    Ok(())
}

// A named case must not silently be replaced by recall after reassignment.
// General questions can refer to visible history, while scoped ones require
// a current, open case.
pub(super) fn lost_scope(b: &Board) -> bool {
    b.model.scope.as_deref().is_some_and(|id| !available(b, id))
        || b.model.sent.as_ref().is_some_and(|sent| {
            sent.cases
                .iter()
                .any(|id| !b.cases.get(id).is_some_and(control::visible))
        })
}

pub(crate) fn expire_scope(b: &mut Board, t: u64) -> bool {
    if !lost_scope(b) {
        return false;
    }
    while lost_scope(b) {
        b.model.end_chat(t, false);
    }
    b.model.status = "追問已停止".into();
    b.agent.say(
        t,
        "",
        "追問已停止",
        "案件已結束或不在目前清單，請重新確認追問對象。".into(),
        vec![],
    );
    true
}

// Normalize only for matching. Keep the operator's original text in the chat.
pub(super) fn tokens(q: &str) -> BTreeSet<String> {
    q.nfkc()
        .collect::<String>()
        .split(|c: char| !c.is_ascii_alphanumeric() && c != '-' && c != '_')
        .filter(|token| !token.is_empty())
        .map(str::to_ascii_uppercase)
        .collect()
}

pub(super) fn check_scope(b: &Board, q: &str, t: u64) -> Result<BTreeSet<String>, String> {
    let mut ids = BTreeSet::new();
    for key in tokens(q) {
        if let Some(c) = b
            .cases
            .get(&key)
            .or_else(|| b.cases.values().find(|c| c.id.eq_ignore_ascii_case(&key)))
        {
            if !control::visible(c) {
                return Err("找不到可見的案件".into());
            }
            if !source_current(b, c, t) {
                return Err(ASSIGNMENT_GAP.into());
            }
            ids.insert(c.id.clone());
        } else if let Some((prefix, suffix)) = key.rsplit_once('-') {
            if b.model.company
                && b.model.analysis_engine == "opencode"
                && (company::assigned::valid_id(&key)
                    || (prefix == "KUMA"
                        && !suffix.is_empty()
                        && suffix.bytes().all(|c| c.is_ascii_digit())))
            {
                return Err("找不到指定 Ticket，請核對後再提問".into());
            }
            if !suffix.is_empty()
                && suffix.bytes().all(|v| v.is_ascii_digit())
                && b.cases.keys().any(|id| {
                    id.rsplit_once('-')
                        .is_some_and(|(p, _)| p.eq_ignore_ascii_case(prefix))
                })
            {
                return Err("找不到指定單號，請核對後再提問".into());
            }
        }
    }
    if ids.len() > 3 {
        return Err("一次最多比較三件，請縮小範圍".into());
    }
    Ok(ids)
}

// Explicit OpenCode hand-off uses the same page and scope parser as chat.
// Resolve the destination before displaying the draft. Never send this input
// to the ordinary subscription/company worker as a side effect of routing.
// The explicit advanced UI action only moves a draft into the same local
// authorized case pane. It never queues, persists, dispatches or changes route.
pub(crate) fn native_draft_target(b:&Board,scope:&str,text:&str,page:Option<u64>,t:u64)->Result<(String,String),String> {
    let strict={let _mute=crate::diagnostics::Mute::new();check_text(text).is_ok()};
    if strict {return native_target(b,scope,text,page,t);}
    if !b.config.advanced_ui || !b.config.onboarded || !b.model.enabled || b.model.company || b.model.cloud_chat
        || workspace::has_row_reference(text) {return Err("請由已授權的本案草稿入口操作，未轉送".into());}
    let typed=super::local_analysis::Text::parse(text)?;
    let mut ids=ticket_scope(b,text,t)?;
    if !scope.is_empty(){ids.insert(scope.into());}
    if ids.len()!=1 {return Err("請明確指定一張已授權工單，未轉送".into());}
    let id=ids.pop_first().unwrap();
    if text.nfkc().collect::<String>().split(|c:char|!c.is_ascii_alphanumeric() && c!='-' && c!='_')
        .any(|v|company::assigned::valid_id(&v.to_ascii_uppercase()) && !v.eq_ignore_ascii_case(&id))
        || !within_ticket(b,&id,text,t) {return Err("草稿包含其他案件範圍，未轉送".into());}
    native_target(b,&id,"本機暫存分析草稿",page,t)?;
    Ok((id,typed.as_str().into()))
}

pub(crate) fn native_target(
    b: &Board,
    scope: &str,
    text: &str,
    page: Option<u64>,
    t: u64,
) -> Result<(String, String), String> {
    check_text(text)?;
    let text = text.trim();
    if text.is_empty() || text.chars().count() > 900 {
        return Err("請輸入 1 到 900 字的查案問題".into());
    }
    if let Some(number) = page {
        workspace::check_draft(b, &format!("page:{number}"))?;
    }
    let q = if scope.is_empty() {
        if page.is_none() && workspace::has_row_reference(text) {
            return Err("請核對工作總覽編號或輸入完整單號".into());
        }
        workspace::resolve(b, text)?
    } else {
        text.into()
    };
    if q.chars().count() > 900 {
        return Err("請縮短問題，含單號最多 900 個字".into());
    }
    let mut ids = ticket_scope(b, &q, t)?;
    if !scope.is_empty() {
        ids.insert(scope.into());
    }
    if ids.len() != 1 {
        return Err("請指定一張工單，或從工單直接查案".into());
    }
    let id = ids.pop_first().unwrap();
    if !available(b, &id) || b.cases[&id].alert || !source_current(b, &b.cases[&id], t) {
        return Err("請重新確認工單狀態與來源".into());
    }
    Ok((id, q))
}

// Do not collapse case-distinct keys. An exact key is authoritative and an
// ambiguous case-insensitive reference must fail instead of selecting a row.
fn ticket_scope(b: &Board, text: &str, t: u64) -> Result<BTreeSet<String>, String> {
    let normalized = text.nfkc().collect::<String>();
    let mut ids = BTreeSet::new();
    for token in normalized
        .split(|c: char| !c.is_ascii_alphanumeric() && c != '-' && c != '_')
        .filter(|s| !s.is_empty())
    {
        let id = if b.cases.contains_key(token) {
            token.to_string()
        } else if b.cases.keys().any(|id| id.eq_ignore_ascii_case(token)) {
            control::case_id(b, token)?
        } else {
            if token.contains('-') {
                if b.model.company && company::assigned::valid_id(&token.to_ascii_uppercase()) {
                    return Err("包含未確認的 Ticket 編號，請核對範圍".into());
                }
                check_scope(b, token, t)?;
            }
            continue;
        };
        if !available(b, &id) || !source_current(b, &b.cases[&id], t) {
            return Err("引用的案件目前無法查證".into());
        }
        ids.insert(id);
        if ids.len() > 1 {
            return Err("請指定一張工單，或從工單直接查案".into());
        }
    }
    Ok(ids)
}

pub(crate) fn within_ticket(b: &Board, id: &str, text: &str, t: u64) -> bool {
    ticket_scope(b, text, t).is_ok_and(|ids| ids.iter().all(|other| other == id))
}

impl Job {
    pub(super) fn role(&self) -> &'static str {
        match self.input["worker"].as_str() {
            Some("correlation") => "跨案關聯",
            Some("monitor") => "監控查證",
            _ => "案件查證",
        }
    }
}

pub(super) fn next(b: &Board, t: u64) -> Option<Job> {
    let mut job = plan(b, t)?;
    if job.manual.is_some() {
        if ticket::native_mode(b) {
            job.input["worker"] = json!("manual");
        }
        return Some(job);
    }
    let worker = match job.target {
        Target::Chat(_) if ticket::explicit(b) => {
            job.input["investigate"] = json!(true);
            "investigation"
        }
        Target::Runner(_) => "monitor",
        Target::Chat(_) if b.unified && job.topics.len() > 1 => "correlation",
        _ if b.kuma.is_some()
            && !b.unified
            && !ticket::native_mode(b)
            && (!b.model.company || job.topics.is_empty()) =>
        {
            "monitor"
        }
        Target::Chat(_) if job.topics.len() > 1 => "correlation",
        _ if job.topics.first().is_some_and(|id| b.cases[id].alert) => "monitor",
        _ => "investigation",
    };
    let input = &mut job.input;
    input["worker"] = json!(worker);
    // Filter before crossing the process boundary, including background tasks.
    let mut keys = input["required"].as_array()?.clone();
    keys.truncate(8);
    input["sources"].as_object_mut()?.retain(|name, value| {
        if !keys.iter().any(|key| key == name) {
            return false;
        }
        *value = json!(short(value.as_str().unwrap_or_default(), 320));
        true
    });
    input["required"] = Value::Array(keys);
    input["context"] = json!(short(input["context"].as_str()?, 1200));
    Some(job)
}

#[cfg(test)]
mod retry_tests;

#[cfg(test)]
mod tests {
    use super::*;
    fn setup() -> Board {
        let mut b = Board::default();
        b.config.onboarded = true;
        prepare(&mut b, now());
        b
    }

    #[test]
    fn sent_position_survives_commands_and_a_later_answer() {
        let mut b = setup();
        let t = now();
        select_model(&mut b, "subscription").unwrap();
        submit(&mut b, "工作總覽", t).unwrap();
        let serial = b.agent.serial;
        submit_case(&mut b, "CI-3142", "現況", t).unwrap();
        let job = next(&b, t).unwrap();
        assert!(claim(&mut b, &job).unwrap());
        submit(&mut b, "查狀態 REL-4827", t + 1).unwrap();
        finish(&mut b, &job, platform::local(&job), t + 7);
        let m = b.agent.messages.last().unwrap();
        assert_eq!(m.time, t + 7);
        assert_eq!(m.number, serial + 2);
        assert_eq!(m.topics, ["CI-3142"]);
        let stored = serde_json::to_vec(&b.agent).unwrap();
        let loaded: crate::agent::Agent = serde_json::from_slice(&stored).unwrap();
        let saved = json!(loaded.messages.last().unwrap());
        assert_eq!(
            saved["sent"],
            json!({"time":t,"after_message":serial,"cases":["CI-3142"]})
        );
        assert!(loaded == b.agent);
        assert!(json!(b.model).get("sent").is_none());
    }

    #[test]
    fn sent_position_also_applies_to_same_second_list_answers() {
        for scoped in [true, false] {
            let mut b = setup();
            let t = now();
            select_model(&mut b, "subscription").unwrap();
            submit(&mut b, "工作總覽", t).unwrap();
            let serial = b.agent.serial;
            if scoped {
                submit_case(&mut b, "CI-3142", "進度如何", t).unwrap();
            } else {
                submit(&mut b, "幫我看看有哪些還沒做完的事", t).unwrap();
            }
            let job = next(&b, t).unwrap();
            assert!(claim(&mut b, &job).unwrap());
            submit(&mut b, "查狀態 REL-4827", t).unwrap();
            let mut answer = platform::local(&job).unwrap();
            answer.query = Some(ReadQuery::List(workspace::Query::Open));
            finish(&mut b, &job, Some(answer), t);
            let m = b.agent.messages.last().unwrap();
            assert_eq!(m.page.is_some(), !scoped);
            assert_eq!(m.number, serial + 2);
            let sent = &json!(m)["sent"];
            assert_eq!(sent["time"], t);
            assert_eq!(sent["after_message"], serial);
            assert_eq!(
                sent["cases"],
                if scoped {
                    json!(["CI-3142"])
                } else {
                    Value::Null
                }
            );
        }
    }

    #[test]
    fn sent_position_uses_enqueue_time_even_for_identical_questions() {
        let mut b = setup();
        let t = now();
        select_model(&mut b, "platform").unwrap();
        let serial = b.agent.serial;
        for dt in [0, 1, 1] {
            submit(&mut b, "CI-3142 進度", t + dt).unwrap();
        }
        submit(&mut b, "查狀態 REL-4827", t + 2).unwrap();
        for (index, dt) in [0, 1, 1].into_iter().enumerate() {
            let completed = t + 10 + index as u64;
            let job = next(&b, completed).unwrap();
            finish(&mut b, &job, platform::local(&job), completed);
            let m = b.agent.messages.last().unwrap();
            assert_eq!(m.time, completed);
            assert_eq!(
                json!(m)["sent"],
                json!({"time":t+dt,"after_message":serial,"cases":["CI-3142"]})
            );
        }
        assert!(b.model.queued.is_empty() && b.model.question.is_empty());
    }

    #[test]
    fn sent_position_keeps_visibility_separate_from_citations() {
        let mut b = setup();
        let t = now();
        select_model(&mut b, "subscription").unwrap();
        submit(&mut b, "ＣＩ－３１４２ 進度", t).unwrap();
        let job = next(&b, t).unwrap();
        assert!(claim(&mut b, &job).unwrap());
        for _ in 0..35 {
            submit(&mut b, "查狀態 REL-4827", t).unwrap();
        }
        finish(&mut b, &job, None, t);
        assert_eq!(b.agent.messages.len(), 32);
        let reply = b.agent.messages.last().unwrap();
        assert!(reply.topics.is_empty() && reply.evidence.is_empty());
        let sent = reply.sent.as_ref().unwrap();
        assert_eq!(sent.cases, ["CI-3142"]);
        assert!(sent.after_message < b.agent.messages[0].number);
        b.agent.forget("CI-3142");
        assert_eq!(b.agent.messages.len(), 31);
        assert!(b.agent.messages.iter().all(|m| m.sent.is_none()));
    }

    #[test]
    fn sent_position_never_replays_an_interrupted_queue() {
        let mut b = setup();
        let t = now();
        select_model(&mut b, "platform").unwrap();
        submit(&mut b, "第一題", t).unwrap();
        submit(&mut b, "第二題", t).unwrap();
        for legacy in [true, false] {
            let mut data = json!(b.model);
            if legacy {
                data.as_object_mut().unwrap().remove("sent");
                data["queued"] = json!(["第二題"]);
            }
            let mut loaded = b.clone();
            loaded.model = serde_json::from_value(data).unwrap();
            prepare(&mut loaded, t + 1);
            assert!(loaded.model.queued.is_empty() && loaded.model.question.is_empty());
            assert!(loaded.model.sent.is_none() && !loaded.model.subscription);
            assert!(loaded.agent == b.agent);
        }
    }

    #[test]
    fn scoped_question_pins_sources_without_running_commands() {
        let t = now();
        let mut b = setup();
        b.agent.recent = vec!["REL-4827".into()];
        select_model(&mut b, "subscription").unwrap();
        let generation = b.model.generation;
        for text in [
            "取消調查",
            "第 1 張",
            "工作總覽",
            "Harbor 有影響嗎？",
            "查ci-3142？",
        ] {
            submit_case(&mut b, "CI-3142", text, t).unwrap();
            let j = next(&b, t).unwrap();
            assert_eq!(j.topics, ["CI-3142"]);
            assert_eq!(j.input["worker"], "investigation");
            assert_eq!(j.input["required"], json!(["GitLab"]));
            assert!(!j.input.to_string().contains("REL-4827"));
            assert_eq!(
                b.model.question.to_uppercase().matches("CI-3142").count(),
                1
            );
            assert!(claim(&mut b, &j).unwrap());
            assert!(submit_case(&mut b, "REL-4827", "新問題", t).is_err());
            assert!(b.model.queued.is_empty());
            assert_eq!(b.model.generation, generation);
            assert!(json!(b.model).get("scope").is_none());
            finish(&mut b, &j, None, t);
            assert!(!b.model.subscription && b.model.scope.is_none());
        }
        submit(&mut b, "CI-3142 與 REL-4827 比較", t).unwrap();
        assert_eq!(next(&b, t).unwrap().input["worker"], "correlation");
    }

    #[test]
    fn scope_checks_fullwidth_and_mixed_case_ids() {
        let mut b = setup();
        let t = now();
        let mut gap = b.cases["CI-3142"].clone();
        gap.id = "GAP-api-33-8".into();
        b.cases.insert(gap.id.clone(), gap);
        for other in ["ＲＥＬ－４８２７", "gap-API-33-8"] {
            assert!(submit_case(&mut b, "CI-3142", other, t).is_err(), "{other}");
        }
        submit_case(&mut b, "CI-3142", "ＣＩ－３１４２和 Harbor 有關嗎", t).unwrap();
        let j = next(&b, t).unwrap();
        assert_eq!(j.input["question"], "ＣＩ－３１４２和 Harbor 有關嗎");
        assert_eq!(j.topics, ["CI-3142"]);
        assert_eq!(j.input["required"], json!(["GitLab"]));
    }

    #[test]
    fn rejected_scope_never_queues_or_authorizes() {
        let mut b = setup();
        select_model(&mut b, "subscription").unwrap();
        let t = now();
        for text in [" ", "比較 rel-4827", "CI-999", &"問".repeat(900)] {
            assert!(submit_case(&mut b, "CI-3142", text, t).is_err());
        }
        for change in ["closed", "unlisted", "other", "missing"] {
            let mut copy = b.clone();
            let c = copy.cases.get_mut("CI-3142").unwrap();
            match change {
                "closed" => c.closed = true,
                "unlisted" => c.unlisted = true,
                "other" => c.assignee = "other".into(),
                _ => {
                    copy.cases.remove("CI-3142");
                }
            }
            assert!(submit_case(&mut copy, "CI-3142", "狀態", t).is_err());
            assert!(copy.model.question.is_empty() && copy.model.queued.is_empty());
            assert!(!copy.model.subscription && copy.model.scope.is_none());
        }
    }

    #[test]
    fn reassignment_discards_late_answer_even_after_same_second_resubmit() {
        let t = now();
        let mut b = setup();
        select_model(&mut b, "subscription").unwrap();
        submit_case(&mut b, "CI-3142", "現況", t).unwrap();
        let old = next(&b, t).unwrap();
        assert!(claim(&mut b, &old).unwrap());
        let previous = b.clone();
        b.cases.get_mut("CI-3142").unwrap().assignee = "other".into();
        assert!(next(&b, t).is_none());
        crate::reconcile_board(&previous, &mut b, t, false);
        assert!(b.model.question.is_empty() && !b.model.subscription && !b.model.claimed);
        assert!(b.model.progress.is_none());
        assert_eq!(b.agent.messages.last().unwrap().title, "追問已停止");
        b.cases.get_mut("CI-3142").unwrap().assignee = "demo".into();
        submit_case(&mut b, "CI-3142", "現況", t).unwrap();
        let current = next(&b, t).unwrap();
        assert!(claim(&mut b, &current).unwrap());
        let before = b.clone();
        progress::delegated(&mut b, &old, None, t);
        finish(&mut b, &old, platform::local(&old), t);
        assert!(b.model == before.model && b.agent == before.agent);
        finish(&mut b, &current, platform::local(&current), t);
        assert_eq!(b.agent.messages.last().unwrap().topics, ["CI-3142"]);
    }

    #[test]
    fn scoped_manual_keeps_ticket_on_shared_board() {
        let mut b = setup();
        let t = now();
        b.kuma = Some(Default::default());
        b.unified = true;
        select_model(&mut b, "subscription").unwrap();
        submit_case(&mut b, "CI-3142", "SOP 步驟", t).unwrap();
        let j = next(&b, t).unwrap();
        assert_eq!(j.topics, ["CI-3142"]);
        assert!(!claim(&mut b, &j).unwrap());
        let r = platform::local(&j).unwrap();
        assert!(r.answer.contains("無法確認適用於本案"));
        finish(&mut b, &j, Some(r), t);
        assert_eq!(b.agent.recent, ["CI-3142"]);
        assert!(b.agent.messages.last().unwrap().sop);
        assert!(b.model.scope.is_none() && !b.model.subscription);
        submit_case(&mut b, "CI-3142", "還有嗎？", t).unwrap();
        let more = next(&b, t).unwrap();
        assert_eq!(more.manual, Some(Manual::More));
        assert!(!claim(&mut b, &more).unwrap());
        finish(&mut b, &more, platform::local(&more), t);
        submit_case(&mut b, "REL-4827", "還有嗎？", t).unwrap();
        let other = next(&b, t).unwrap();
        assert!(other.manual.is_none());
        assert_eq!(other.topics, ["REL-4827"]);
    }

    #[test]
    fn scoped_answer_cannot_redirect_to_workspace() {
        let mut b = setup();
        let t = now();
        select_model(&mut b, "subscription").unwrap();
        submit_case(&mut b, "CI-3142", "還有什麼待辦？", t).unwrap();
        let j = next(&b, t).unwrap();
        assert!(claim(&mut b, &j).unwrap());
        let mut answer = platform::local(&j).unwrap();
        answer.query = Some(ReadQuery::List(workspace::Query::Open));
        finish(&mut b, &j, Some(answer), t);
        let m = b.agent.messages.last().unwrap();
        assert!(m.page.is_none() && m.topics.is_empty() && m.text.contains("一般對話"));
        assert!(b.model.question.is_empty() && b.model.scope.is_none() && !b.model.subscription);
    }

    #[test]
    fn workspace_choice_survives_questions_only() {
        let mut b = setup();
        let t = now();
        assert!(select_model(&mut b, "other").is_err());
        select_model(&mut b, "subscription").unwrap();
        for n in 1..=2 {
            submit(&mut b, "CI-3142 現況", t + n).unwrap();
            assert!(select_model(&mut b, "platform").is_err());
            let job = next(&b, t + n).unwrap();
            assert!(claim(&mut b, &job).unwrap());
            assert!(submit(&mut b, "排隊", t + n).is_err());
            submit(&mut b, "優先處理", t + n).unwrap();
            assert_eq!(b.agent.messages.last().unwrap().title, "工作總覽");
            assert_eq!(b.model.question, "CI-3142 現況");
            assert!(b.model.subscription && b.model.claimed && b.model.queued.is_empty());
            finish(&mut b, &job, None, t + n);
            assert!(b.model.cloud_chat && !b.model.subscription);
        }
        let background = next(&b, t + 3).unwrap();
        assert!(!claim(&mut b, &background).unwrap());
        assert!(
            !serde_json::from_value::<State>(json!(b.model))
                .unwrap()
                .cloud_chat
        );
        prepare(&mut b, t + 4);
        assert!(!b.model.cloud_chat);
    }

    #[test]
    fn cross_case_to_single_case_never_replays_other_data() {
        let t = now();
        let mut b = setup();
        submit(&mut b, "CI-3142 與 REL-4827", t).unwrap();
        let pair = next(&b, t).unwrap();
        assert_eq!(pair.input["worker"], "correlation");
        assert_eq!(pair.input["sources"].as_object().unwrap().len(), 4);
        finish(
            &mut b,
            &pair,
            Some(Reply {
                advice: None,
                query: None,
                answer: "跨案私有摘要".into(),
                draft: String::new(),
                evidence: vec![],
            }),
            t,
        );
        submit(&mut b, "ci-3142上次和現在", t + 1).unwrap();
        let single = next(&b, t + 1).unwrap();
        assert_eq!(single.input["worker"], "investigation");
        assert_eq!(single.topics, ["CI-3142"]);
        assert_eq!(single.input["required"], json!(["GitLab"]));
        for denied in ["Harbor", "REL-4827", "跨案私有摘要"] {
            assert!(!single.input.to_string().contains(denied));
        }
        finish(
            &mut b,
            &single,
            Some(Reply {
                advice: None,
                query: None,
                answer: "已回報".into(),
                draft: String::new(),
                evidence: vec![],
            }),
            t + 2,
        );
        assert_eq!(recall(&b, "接下來呢"), ["CI-3142"]);
        b.agent.reset();
        assert!(recall(&b, "接下來呢").len() > 1);
    }

    #[test]
    fn exact_ids_visibility_and_budget() {
        let t = now();
        let mut b = setup();
        for id in ["ABC-1", "ABC-10", "ABC-100", "ABC-11", "ABC-9"] {
            let mut c = b.cases["CI-3142"].clone();
            c.id = id.into();
            c.title = "長摘要".repeat(1000);
            if id == "ABC-9" {
                c.assignee = "other".into();
            }
            b.cases.insert(id.into(), c);
        }
        for q in ["ABC-9", "ABC-101", "ABC-1 ABC-10 ABC-100 ABC-11"] {
            assert!(submit(&mut b, q, t).is_err());
        }
        assert_eq!(recall(&b, "查abc-100"), ["ABC-100"]);
        submit(&mut b, "ABC-10、ABC-100、ABC-11", t).unwrap();
        let j = next(&b, t).unwrap();
        let ctx = j.input["context"].as_str().unwrap();
        assert!(ctx.chars().count() <= 1200);
        for id in ["ABC-10 ", "ABC-100 ", "ABC-11 "] {
            assert!(ctx.contains(id));
        }
    }

    #[test]
    fn monitor_cannot_read_other_sources() {
        let t = now();
        let mut b = setup();
        let id = b.cases.values().find(|c| c.alert).unwrap().id.clone();
        submit(&mut b, &id, t).unwrap();
        let j = next(&b, t).unwrap();
        assert_eq!(j.input["worker"], "monitor");
        assert_eq!(j.input["sources"].as_object().unwrap().len(), 1);
        assert!(j.input["sources"].get("GitLab").is_none());
    }

    #[test]
    fn kuma_isolates_monitors_and_discards_late_results() {
        let t = now();
        let mut b = Board::default();
        b.kuma = Some(Default::default());
        prepare(&mut b, t);
        let mut items = crate::kuma::Rows::from([
            (41, ("web".into(), Some(false))),
            (78, ("database".into(), Some(false))),
        ]);
        crate::kuma::apply(&mut b, Some(items.clone()), t);
        let first = next(&b, t).unwrap();
        assert_eq!(first.input["worker"], "monitor");
        assert_eq!(first.input["sources"].as_object().unwrap().len(), 1);
        assert!(first.input.to_string().contains("web"));
        assert!(!first.input.to_string().contains("database"));
        submit(&mut b, "KUMA-1 現況", t).unwrap();
        let chat = next(&b, t).unwrap();
        items.get_mut(&41).unwrap().1 = Some(true);
        crate::kuma::apply(&mut b, Some(items), t + 1);
        for job in [first, chat] {
            finish(
                &mut b,
                &job,
                Some(Reply {
                    advice: None,
                    query: None,
                    answer: "過時結果".into(),
                    draft: String::new(),
                    evidence: vec![],
                }),
                t + 2,
            );
        }
        assert!(b.cases["KUMA-1"].sessions["standard"].turns.is_empty());
        assert!(b.agent.messages.last().unwrap().text.contains("已捨棄"));
        let other = next(&b, t + 3).unwrap();
        assert_eq!(other.topics, ["KUMA-2"]);
        crate::kuma::apply(&mut b, None, t + 4);
        finish(&mut b, &other, None, t + 5);
        assert_eq!(b.cases["KUMA-2"].sessions["standard"].state, "blocked");
        assert!(!b.cases["KUMA-2"].closed);
    }

    #[test]
    fn unified_followup_uses_only_linked_sources() {
        let t = now();
        let mut b = Board::default();
        b.kuma = Some(Default::default());
        b.unified = true;
        prepare(&mut b, t);
        crate::kuma::apply(
            &mut b,
            Some(crate::kuma::Rows::from([
                (5, ("service-x".into(), Some(false))),
                (6, ("another".into(), Some(false))),
            ])),
            t,
        );
        crate::unified::update(
            &mut b,
            crate::unified::Sample {
                queue: Some(2),
                observations: Some(vec![]),
                tickets: Ok(vec![crate::unified::Ticket {
                    id: "LAB-804".into(),
                    updated: String::new(),
                    activity: crate::unified::Activity::Absent,
                    title: "使用者無法存取".into(),
                    service: "service-x".into(),
                    env: "lab".into(),
                    symptom: "availability".into(),
                }]),
            },
            t,
        );
        assert_eq!(b.model.generation, 2);
        submit(&mut b, "查狀態 LAB-804", t + 1).unwrap();
        let status = b.agent.messages.last().unwrap();
        assert!(status.case_status && status.topics == ["LAB-804"]);
        assert_eq!(crate::unified::root(&b.cases["LAB-804"]), "KUMA-1");
        assert!(!json!(status).to_string().contains("KUMA-1"));
        submit(&mut b, "LAB-804 調查現況", t + 2).unwrap();
        let j = next(&b, t + 2).unwrap();
        assert_eq!(j.input["worker"], "correlation");
        assert_eq!(j.input["sources"].as_object().unwrap().len(), 2);
        assert!(j.input["sources"].get("Uptime Kuma KUMA-1").is_some());
        assert!(j.input["sources"].get("Jira LAB-804").is_some());
        assert!(!j.input.to_string().contains("another"));
        assert_eq!(b.model.generation, 2);
        finish(&mut b, &j, platform::local(&j), t + 3);
        b.config.onboarded = true;
        b.cases.get_mut("LAB-804").unwrap().unlisted = true;
        submit_case(&mut b, "KUMA-1", "現在有恢復嗎？", t + 4).unwrap();
        let alert = next(&b, t + 4).unwrap();
        assert_eq!(alert.topics, ["KUMA-1"]);
        assert!(!alert.input.to_string().contains("LAB-804"));
    }
}
