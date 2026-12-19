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
    let id = cap
        .get(2)
        .or(cap.get(3))
        .unwrap()
        .as_str()
        .to_ascii_uppercase();
    let op = cap.get(1).or(cap.get(4)).unwrap().as_str();
    let c = b
        .cases
        .get(&id)
        .filter(|c| visible(c))
        .ok_or("找不到可操作的案件")?;
    let text = match op {
        "查狀態" if c.unlisted || c.followup().is_some() || c.review.at > 0 || c.changed => {
            format!("{id} · {}", status(c))
        }
        "查狀態" if crate::unified::root(c) != id && !c.sessions.contains_key("standard") => {
            let key = crate::unified::root(c);
            let state = b.cases.get(key).map(status).unwrap_or("找不到原調查");
            format!("{id} · 共用 {key} 的調查 · {state}。本單仍需獨立覆核。")
        }
        "查狀態" => format!("{id} · {}", status(c)),
        "取消調查" | "取消查證" => {
            if c.closed
                || !c
                    .sessions
                    .get("standard")
                    .is_some_and(|s| s.state == "running")
            {
                return Err("沒有進行中的標準調查".into());
            }
            b.apply("cancel", &id, "standard", t)?;
            format!("{id} 已取消。執行中的工作可能稍後才停止，結果將捨棄。")
        }
        _ => {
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
