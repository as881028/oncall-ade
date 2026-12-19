// Read-only queries run over the full visible board. A page is not a model context.
use super::*;
use serde::{Deserialize, Serialize};
use std::cmp::Reverse;
const PAGE: usize = 10;
#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Query {
    Open,
    Alerts,
    Tickets,
    Attention,
    Review,
    Changes,
    Observing,
    Waiting,
}
impl Query {
    fn label(self) -> &'static str {
        match self {
            Self::Waiting => "等待更新",
            Self::Observing => "助手觀察中",
            Self::Open => "未結工作",
            Self::Alerts => "未結告警",
            Self::Tickets => "未結工單",
            Self::Attention => "優先處理",
            Self::Changes => "未讀異動",
            Self::Review => "待覆核",
        }
    }
}
fn blocked(c: &Case) -> bool {
    c.changed
        || c.sessions
            .get("standard")
            .is_some_and(|s| matches!(s.state.as_str(), "blocked" | "interrupted"))
}
pub(super) fn show(b: &mut Board, q: &str, query: Query, page: usize, t: u64) {
    crate::review::reconcile(b, t);
    let mut cases: Vec<_> = b
        .cases
        .values()
        .filter(|c| control::visible(c) && (query == Query::Changes || !c.closed))
        .filter(|c| match query {
            Query::Open => true,
            Query::Changes => c.update.is_some(),
            Query::Alerts => c.alert,
            Query::Tickets => !c.alert,
            Query::Observing => c.observation.since > 0,
            Query::Waiting => c.followup().is_some(),
            Query::Attention => {
                c.followup().unwrap_or(0) == 0 && c.prompt.is_some() && c.observation.since == 0
            }
            Query::Review => c
                .prompt
                .as_ref()
                .is_some_and(|p| p.kind == crate::attention::Kind::Review),
        })
        .collect();
    cases.sort_by_key(|c| {
        let (delay, priority) = if matches!(query, Query::Attention | Query::Waiting) {
            c.prompt.as_ref().map_or((0, false), |p| {
                (p.until, p.kind == crate::attention::Kind::Retry)
            })
        } else {
            (0, blocked(c))
        };
        (delay, Reverse(c.severity), !priority, c.opened, &c.id)
    });
    if query == Query::Changes {
        cases.sort_by_key(|c| Reverse(c.update.as_ref().map(|u| u.seq)));
    }
    let total = cases.len();
    let pages = total.div_ceil(PAGE).max(1);
    let page = page.min(pages - 1);
    let mut lines = vec![format!(
        "{}共 {} 件 · 第 {}/{} 頁",
        query.label(),
        total,
        page + 1,
        pages
    )];
    if b.unknown || !b.jira_error.is_empty() || !b.monitor_error.is_empty() {
        lines.push("部分來源狀態未知，僅統計目前工作區已知資料。".into())
    }
    let mut ids = vec![];
    for (i, c) in cases.into_iter().skip(page * PAGE).take(PAGE).enumerate() {
        let state = control::status(c);
        let reason = if !c.observation.reason.is_empty() && !c.closed {
            format!(" · 上次停止觀察原因為{}", c.observation.reason)
        } else {
            String::new()
        };
        let delta = if query == Query::Changes {
            format!("{} · 目前", c.update.as_ref().unwrap().summary(t))
        } else {
            String::new()
        };
        let later = if let Some(next) = c.followup().filter(|next| *next > t) {
            format!(" · {} 分鐘後跟進", (next - t).div_ceil(60))
        } else if c.prompt.as_ref().is_some_and(|p| p.until > t) {
            " · 稍後提醒".into()
        } else {
            String::new()
        };
        let owner = crate::unified::root(c);
        let link = if owner != c.id {
            format!(" · 關聯 {owner}")
        } else {
            String::new()
        };
        lines.push(format!(
            "{}. {} · {delta}{}{later} · {}{}{reason}",
            i + 1,
            c.id,
            state,
            short(&c.title, 38),
            link
        ));
        ids.push(c.id.clone());
    }
    if page + 1 < pages {
        lines.push("輸入「下一頁」繼續查看。".into());
    }
    if ids.len() > 1 {
        lines.push("可輸入「第 2 張」查看本頁案件。".into());
    }
    let title = if query == Query::Changes {
        "異動摘要"
    } else {
        "工作總覽"
    };
    b.agent.say(t, q, title, lines.join("\n"), ids);
    if query == Query::Changes {
        b.agent.messages.last_mut().unwrap().through = Some(b.model.update_seq);
    }
    b.agent.messages.last_mut().unwrap().page = Some((query, page));
}
fn last(b: &Board) -> Option<&crate::agent::Message> {
    b.agent
        .messages
        .iter()
        .rev()
        .find(|m| m.number > b.model.reset_at && m.page.is_some())
}
pub(super) fn command(b: &mut Board, cmd: &str, t: u64) -> Result<bool, String> {
    let query = match cmd {
        "工作總覽"
        | "列出工作"
        | "目前有哪些工作"
        | "有什麼事要處理"
        | "值班有什麼"
        | "現在值班有什麼" => Query::Open,
        "等待更新" | "等待回覆" => Query::Waiting,
        "觀察中" | "助手觀察中" => Query::Observing,
        "異動摘要" | "未讀異動" => Query::Changes,
        "待覆核" => Query::Review,
        "優先處理" => Query::Attention,
        "未結告警" => Query::Alerts,
        "未結工單" => Query::Tickets,
        "下一頁" | "上一頁" => {
            let message = last(b).ok_or("請先開啟工作總覽")?;
            let (query, n) = message.page.unwrap();
            // Acknowledgement shrinks the list. Restart at the newest unread item
            // instead of skipping the next ten or jumping over concurrent arrivals.
            if let Some(through) = message.through {
                if b.model.update_seq != through
                    || message
                        .topics
                        .iter()
                        .any(|id| b.cases.get(id).is_none_or(|c| c.update.is_none()))
                {
                    show(b, cmd, query, 0, t);
                    return Ok(true);
                }
            }
            show(
                b,
                cmd,
                query,
                if cmd == "下一頁" {
                    n + 1
                } else {
                    n.saturating_sub(1)
                },
                t,
            );
            return Ok(true);
        }
        _ => return Ok(false),
    };
    show(b, cmd, query, 0, t);
    Ok(true)
}
pub(super) fn resolve(b: &Board, q: &str) -> Result<String, String> {
    static INDEX: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
        regex::Regex::new(r"第\s*([0-9]+|[一二兩三四五六七八九十])\s*[張件筆]").unwrap()
    });
    let Some(cap) = INDEX.captures(q) else {
        return Ok(q.into());
    };
    let n = match &cap[1] {
        "兩" => 2,
        s => s.parse::<usize>().unwrap_or_else(|_| {
            " 一二三四五六七八九十"
                .chars()
                .position(|c| s.starts_with(c))
                .unwrap_or(0)
        }),
    };
    let id = last(b)
        .and_then(|m| n.checked_sub(1).and_then(|i| m.topics.get(i)))
        .ok_or("請先開啟清單並指定本頁的有效編號")?;
    let c = b
        .cases
        .get(id)
        .filter(|c| control::visible(c))
        .ok_or("該案件已無法查看，請更新清單")?;
    if c.closed && !last(b).is_some_and(|m| matches!(m.page, Some((Query::Changes, _)))) {
        return Err(format!("{id} 已結束，請更新工作總覽"));
    }
    let token = cap.get(0).unwrap();
    let tail = resolve(b, &q[token.end()..])?;
    Ok(format!("{} {id} {}", &q[..token.start()], tail)
        .trim()
        .to_owned())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn review_list_matches_confirmation_while_incident_is_active() {
        use crate::domain::{Session, Turn};
        let mut b = Board::default();
        b.model.enabled = true;
        let mut c = Case {
            id: "T-9".into(),
            service: "service".into(),
            assignee: "demo".into(),
            ..Default::default()
        };
        c.sessions.insert(
            "standard".into(),
            Session {
                state: "done".into(),
                turns: vec![Turn {
                    advice: None,
                    sop: false,
                    question: "q".into(),
                    answer: "answer".into(),
                    time: 1,
                    evidence: vec!["proof".into()],
                }],
                ..Default::default()
            },
        );
        b.cases.insert(c.id.clone(), c);
        b.cases.insert(
            "A".into(),
            Case {
                id: "A".into(),
                alert: true,
                service: "service".into(),
                ..Default::default()
            },
        );
        crate::review::reconcile(&mut b, 2);
        assert!(!b.cases["T-9"].review.reason.is_empty());
        command(&mut b, "待覆核", 2).unwrap();
        assert!(last(&b).unwrap().topics.is_empty());
        b.cases.get_mut("A").unwrap().closed = true;
        crate::review::reconcile(&mut b, 3);
        command(&mut b, "待覆核", 3).unwrap();
        assert_eq!(last(&b).unwrap().topics, ["T-9"]);
        b.unknown = true;
        crate::review::reconcile(&mut b, 4);
        command(&mut b, "待覆核", 4).unwrap();
        assert!(last(&b).unwrap().topics.is_empty());
    }
    #[test]
    fn agent_only_requests_read_only_filters() {
        let mut b = Board::default();
        b.config.onboarded = true;
        prepare(&mut b, now());
        ask_subscription(&mut b, "請列出還沒完成的工單", 2).unwrap();
        let j = next(&b, 2).unwrap();
        let reply = serde_json::from_value(
            json!({"query":"tickets","answer":"工作總覽","draft":"","evidence":[]}),
        )
        .unwrap();
        finish(&mut b, &j, Some(reply), 3);
        assert_eq!(last(&b).unwrap().topics.len(), 2);
        assert!(b.model.question.is_empty() && !b.model.subscription);
        assert!(serde_json::from_str::<Query>(r#""cancel""#).is_err());
    }
    #[test]
    fn full_board_pages_and_frozen_references() {
        let mut b = Board::default();
        for n in 0..25 {
            let id = format!("ITEM-{n}");
            b.cases.insert(
                id.clone(),
                Case {
                    id,
                    assignee: "demo".into(),
                    opened: n,
                    ..Default::default()
                },
            );
        }
        b.cases.get_mut("ITEM-5").unwrap().closed = true;
        b.cases.get_mut("ITEM-3").unwrap().assignee = "other".into();
        b.cases.get_mut("ITEM-20").unwrap().severity = 3;
        command(&mut b, "工作總覽", 1).unwrap();
        assert!(last(&b).unwrap().text.contains("23 件"));
        assert_eq!(resolve(&b, "第一張").unwrap(), "ITEM-20");
        b.cases.get_mut("ITEM-20").unwrap().closed = true;
        assert!(resolve(&b, "第一張").is_err());
        assert_eq!(resolve(&b, "第二張和第三張").unwrap(), "ITEM-0 和 ITEM-1");
        command(&mut b, "下一頁", 2).unwrap();
        assert_eq!(last(&b).unwrap().page, Some((Query::Open, 1)));
        assert!(resolve(&b, "第11張").is_err());
    }
}
