// Only explicit management commands can mutate a local investigation.
// Model output never enters this dispatcher.
use super::*;
use regex::Regex;
use std::sync::LazyLock;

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
    key.filter(|id| visible(&b.cases[*id]))
        .cloned()
        .ok_or_else(|| "找不到可操作的案件".into())
}

// A command submitted from a busy webview can arrive after the reply. It is
// always local, even if the question has ended or the model has changed.
pub(crate) fn local_command(b: &mut Board, q: &str, t: u64) -> Result<(), String> {
    check_text(q)?;
    if !b.model.enabled || q.trim().is_empty() || q.chars().count() > 900 {
        return Err("請輸入 1 到 900 個字的本機指令".into());
    }
    if !dispatch(b, q.trim(), t)? {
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

pub(super) fn dispatch(b: &mut Board, q: &str, t: u64) -> Result<bool, String> {
    let cmd = q.trim_end_matches(['。', '！', '？', '?']).trim();
    if crate::observation::command(b, cmd, t)? || follow::command(b, cmd, t)? {
        return Ok(true);
    }
    if workspace::command(b, cmd, t)? {
        return Ok(true);
    }
    static ACTION: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(
        r"(?i)^(?:請)?(?:幫我)?(?:(重新查證|重新調查|重查|取消調查|取消查證|查狀態)\s*([a-z][a-z0-9_-]*)|([a-z][a-z0-9_-]*)\s*(重新查證|重新調查|重查|取消調查|取消查證|查狀態))$"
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
        .any(|v| verb.starts_with(v))
        {
            return Err("請一次指定一個完整單號，例如「重查 CI-3142」".into());
        }
        return Ok(false);
    };
    let id = case_id(b, cap.get(2).or(cap.get(3)).unwrap().as_str())?;
    let op = cap.get(1).or(cap.get(4)).unwrap().as_str();
    let c = &b.cases[&id];
    let text = match op {
        "查狀態" if c.unlisted || c.followup().is_some() || c.review.at > 0 || c.changed => {
            format!("{id} · {}", status(c))
        }
        "查狀態" if crate::unified::root(c) != id && !c.sessions.contains_key("standard") => {
            let key = crate::unified::root(c);
            match b.cases.get(key).filter(|peer| visible(peer)) {
                Some(owner) => format!(
                    "{id} · 共用 {key} 的調查 · {}。本單仍需獨立覆核。",
                    status(owner)
                ),
                None => format!("{id} · 無法查看原調查，請核對本案。"),
            }
        }
        "查狀態" => format!("{id} · {}", status(c)),
        "取消調查" | "取消查證" => cancel(b, &id, None, t)?,
        _ => {
            if c.followup().is_some() {
                return Err("此單已有回覆跟進，請先核對跟進狀態".into());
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
        ask(&mut b, "查狀態 ci-3142", t).unwrap();
        assert!(b.agent.messages.last().unwrap().text.contains("調查中"));
        prepare(&mut b, t);
        assert!(b.model.question.is_empty() && b.model.queued.is_empty());
    }
}
