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
    ReplyTasks,
}
impl Query {
    fn label(self) -> &'static str {
        match self {
            Self::Waiting => "回覆跟進",
            Self::ReplyTasks => "回覆後待辦",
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

// Only the numbered rows on this page are compared with current work.
// Roles, permissions and available actions always come from the live board.
#[derive(Clone, PartialEq, Serialize, Deserialize)]
pub(crate) struct PageState {
    total: usize,
    gap: bool,
    restarted: bool,
    // Only a fresh daily query carries aggregate counts, even on a quiet day.
    #[serde(default)]
    opening: bool,
    rows: Vec<PageRow>,
}

#[derive(Clone, PartialEq, Serialize, Deserialize)]
struct PageRow {
    id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    kind: Option<crate::attention::Kind>,
    until: u64,
    revision: u64,
    updated: u64,
    severity: u8,
    state: String,
    observing: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    owner: Option<String>,
    own: bool,
    unlisted: bool,
    changed: bool,
}

impl PageRow {
    fn capture(c: &Case, owner: Option<&str>) -> Self {
        Self {
            id: c.id.clone(),
            kind: c.prompt.as_ref().map(|p| p.kind),
            until: c.prompt.as_ref().map_or(0, |p| p.until),
            revision: c.review.revision,
            // A monitor heartbeat can advance updated without changing the alert.
            updated: if c.alert { 0 } else { c.updated },
            severity: c.severity,
            state: c
                .sessions
                .get("standard")
                .map(|s| s.state.clone())
                .unwrap_or_default(),
            observing: c.observation.since > 0,
            owner: owner.map(str::to_owned),
            own: c.reply_base.is_some(),
            unlisted: c.unlisted,
            changed: c.changed,
        }
    }
}

fn blocked(c: &Case) -> bool {
    c.changed
        || c.sessions
            .get("standard")
            .is_some_and(|s| matches!(s.state.as_str(), "blocked" | "interrupted"))
}
#[derive(Clone, Copy, PartialEq, Eq)]
enum Bucket {
    Now,
    Later,
    Waiting,
    Observing,
    Other,
}
impl Bucket {
    fn of(c: &Case) -> Self {
        match &c.prompt {
            None => Self::Other,
            Some(_) if c.observation.since > 0 => Self::Observing,
            Some(p) if p.until == 0 => Self::Now,
            Some(p) if p.kind == crate::attention::Kind::FollowUp => Self::Waiting,
            Some(_) => Self::Later,
        }
    }

    fn label(self) -> &'static str {
        match self {
            Self::Now => "待處理",
            Self::Later => "稍後提醒",
            Self::Waiting => "等待更新",
            Self::Observing => "觀察中",
            Self::Other => "其他未結",
        }
    }
}

// A Jira edit can clear the deadline while retaining the registration.
// Use the current prompt, independent of the registration day and unread state.
fn reply_task(c: &Case, t: u64) -> bool {
    use recovery::Check;
    let (Some(contact), Some(prompt)) = (&c.contact, &c.prompt) else {
        return false;
    };
    !c.alert
        && contact.at > 0
        && contact.at <= t
        && Bucket::of(c) == Bucket::Now
        && !c
            .sessions
            .get("standard")
            .is_some_and(|s| s.state == "running")
        && !matches!(c.source_check, Some(Check::Running | Check::Tracked))
        && match prompt.kind {
            crate::attention::Kind::FollowUp => contact.next == Some(0),
            _ => contact.next.is_none(),
        }
}

fn counts(cases: &[&Case]) -> String {
    use Bucket::*;
    let mut sizes = [0; 5];
    for c in cases {
        sizes[Bucket::of(c) as usize] += 1;
    }
    [Now, Later, Waiting, Observing, Other]
        .into_iter()
        .filter_map(|kind| {
            let n = sizes[kind as usize];
            (n > 0 || kind == Now).then(|| format!("{} {n} 件", kind.label()))
        })
        .collect::<Vec<_>>()
        .join(" · ")
}

// Keep the order of actionable and timed work identical to NextAction.taskOrder.
// Unfinished work without a prompt remains visible below all reminders.
fn order(c: &Case) -> (bool, bool, u64, Reverse<u8>, bool, u64, &str) {
    let (until, retry) = c.prompt.as_ref().map_or((0, false), |p| {
        (p.until, p.kind == crate::attention::Kind::Retry)
    });
    (
        c.prompt.is_none(),
        c.observation.since > 0,
        until,
        Reverse(c.severity),
        !retry,
        c.opened,
        &c.id,
    )
}

// A compact change detector for earlier pages. Do not keep a copy of the
// whole workspace or use the unread sequence to track ordinary lists.
fn prefix(cases: &[&Case], page: usize) -> u64 {
    use std::hash::{DefaultHasher, Hash, Hasher};
    let mut h = DefaultHasher::new();
    for c in cases
        .iter()
        .take(page.saturating_add(1).saturating_mul(PAGE))
    {
        c.id.hash(&mut h);
    }
    h.finish()
}

pub(super) fn show(b: &mut Board, q: &str, query: Query, t: u64) {
    display(b, q, query, None, None, t)
}
pub(super) fn daily(b: &mut Board, start: u64, t: u64) {
    display(b, "每日總結", Query::Open, Some(start), None, t)
}
fn display(
    b: &mut Board,
    q: &str,
    query: Query,
    start: Option<u64>,
    target: Option<usize>,
    t: u64,
) {
    crate::review::reconcile(b, t);
    crate::observation::refresh_clock(b, t);
    let mut cases: Vec<_> = b
        .cases
        .iter()
        .filter(|(_, c)| control::visible(c) && (query == Query::Changes || !c.closed))
        .filter(|(id, c)| match query {
            Query::Open => true,
            Query::Changes => c.update.is_some(),
            Query::Alerts => c.alert,
            Query::Tickets => !c.alert,
            Query::Observing => c.observation.since > 0,
            Query::Waiting => c.followup().is_some(),
            Query::ReplyTasks => **id == c.id && reply_task(c, t),
            Query::Attention => Bucket::of(c) == Bucket::Now,
            Query::Review => c
                .prompt
                .as_ref()
                .is_some_and(|p| p.kind == crate::attention::Kind::Review),
        })
        .map(|(_, c)| c)
        .collect();
    if matches!(
        query,
        Query::Open | Query::Attention | Query::Waiting | Query::ReplyTasks
    ) {
        cases.sort_by_key(|c| order(c));
    } else if query == Query::Changes {
        cases.sort_by_key(|c| {
            (
                Reverse(c.update.as_ref().unwrap().seq),
                Reverse(c.severity),
                !blocked(c),
                c.opened,
                &c.id,
            )
        });
    } else {
        cases.sort_by_key(|c| (Reverse(c.severity), !blocked(c), c.opened, &c.id));
    }
    let total = cases.len();
    let pages = total.div_ceil(PAGE).max(1);
    let changed = target.is_some()
        && last(b).is_some_and(|m| {
            let (_, prev) = m.page.unwrap();
            m.page_prefix != Some(prefix(&cases, prev))
                || m.through.is_some_and(|seq| seq != b.model.update_seq)
        });
    let page = if changed {
        0
    } else {
        target.unwrap_or(0).min(pages - 1)
    };
    let mut lines = Vec::new();
    if changed {
        lines.push("清單已變動，從第一頁重新列出。".into());
    }
    // Only the opening request has a fresh local midnight. On later pages
    // report live work without relabelling yesterday's activity as today's.
    let opening = start.filter(|_| target.is_none());
    let daily_activity = if let Some(start) = opening {
        let tracked = cases
            .iter()
            .filter(|c| b.model.follows.get(&c.id).is_some_and(|f| f.until > t))
            .count();
        let (summary, activity) = daily::summary(b, start, t);
        lines.push(format!("{summary} · 定時追蹤 {tracked} 件"));
        activity
    } else {
        Vec::new()
    };
    let uncertain = b.model.company
        && !matches!(query, Query::Alerts | Query::Observing)
        && !super::company::assigned::fresh(b, t);
    if uncertain {
        lines.push(super::company::assigned::summary(b, t).into());
        if total > 0 {
            lines.push(format!(
                "{}已載入 {total} 件 · 第 {}/{} 頁",
                query.label(),
                page + 1,
                pages
            ));
        }
    } else {
        lines.push(format!(
            "{}共 {total} 件 · 第 {}/{} 頁",
            query.label(),
            page + 1,
            pages
        ));
    }
    if query == Query::Open && !uncertain {
        lines.push(counts(&cases));
    } else if query == Query::Waiting && !uncertain {
        let due = cases.iter().filter(|c| c.followup() == Some(0)).count();
        lines.push(format!(
            "等待更新 {} 件 · 已到期 {due} 件（已列入待處理）",
            total - due
        ));
    }
    let gap = uncertain || crate::review::source_gap(b, t);
    if gap {
        lines.push("部分來源狀態未知，僅統計目前工作區已知資料。".into());
    }
    let mut page_state = (query != Query::Changes).then_some(PageState {
        total,
        gap,
        restarted: changed,
        opening: opening.is_some(),
        rows: Vec::new(),
    });
    let page_prefix = prefix(&cases, page);
    let mut ids = vec![];
    let mut page_owners = vec![];
    for (i, c) in cases.into_iter().skip(page * PAGE).take(PAGE).enumerate() {
        let state = match c.prompt.as_ref().map(|p| p.kind) {
            Some(crate::attention::Kind::Start) if !c.closed => "待查證",
            _ => control::status(c),
        };
        let category = if query == Query::Open {
            format!("{} · ", Bucket::of(c).label())
        } else {
            String::new()
        };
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
        } else if let Some(p) = c.prompt.as_ref().filter(|p| p.until > t) {
            let minutes = (p.until - t).div_ceil(60);
            format!(" · {minutes} 分鐘後提醒")
        } else {
            String::new()
        };
        let owner = crate::unified::root(c);
        let owner =
            (owner != c.id && b.cases.get(owner).is_some_and(control::visible)).then_some(owner);
        if let Some(snapshot) = &mut page_state {
            snapshot.rows.push(PageRow::capture(c, owner));
        }
        let link = if let Some(owner) = owner {
            if !page_owners.iter().any(|id| id == owner) {
                page_owners.push(owner.to_owned());
            }
            format!(" · 關聯 {owner}")
        } else {
            String::new()
        };
        lines.push(format!(
            "{}. {} · {category}{delta}{}{later} · {}{}{reason}",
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
    let title = if start.is_some() {
        "每日總結"
    } else if query == Query::Changes {
        "異動摘要"
    } else if query == Query::ReplyTasks {
        query.label()
    } else {
        "工作總覽"
    };
    b.agent.say(t, q, title, lines.join("\n"), ids);
    let daily_answers = opening
        .map(|start| daily::answers(b, start, t))
        .unwrap_or_default();
    let m = b.agent.messages.last_mut().unwrap();
    m.through = (query == Query::Changes).then_some(b.model.update_seq);
    m.page = Some((query, page));
    m.pages = Some(pages);
    m.page_state = page_state;
    m.page_owners = page_owners;
    m.page_prefix = Some(page_prefix);
    m.daily_start = start;
    m.daily_activity = daily_activity;
    m.daily_answers = daily_answers;
}
fn last(b: &Board) -> Option<&crate::agent::Message> {
    let after = b.model.reset_at.max(b.agent.removed_page.unwrap_or(0));
    b.agent
        .messages
        .iter()
        .rev()
        .find(|m| m.number > after && m.page.is_some())
}

// Check the latest message as a whole, just like the chat view. A hidden
// page must not expose its remaining rows or reactivate another page.
fn numbered_page(b: &Board) -> Result<&crate::agent::Message, String> {
    let m = last(b).ok_or("請先開啟工作總覽，再指定本頁編號。")?;
    let visible = m
        .topics
        .iter()
        .chain(&m.page_owners)
        .chain(m.sent.iter().flat_map(|sent| &sent.cases))
        .all(|id| {
            b.cases
                .get(id)
                .is_some_and(|c| c.id == *id && control::visible(c))
        });
    if !visible
        || m.topics.len() > PAGE
        || m.page_state
            .as_ref()
            .is_some_and(|s| !s.rows.iter().map(|r| &r.id).eq(&m.topics))
    {
        return Err("清單已變更，請重新列出或輸入完整單號。".into());
    }
    Ok(m)
}

// A model reply can open another list after the operator begins typing.
// Compare the draft's page sequence under the same lock as dispatch.
pub(crate) fn check_draft(b: &Board, id: &str) -> Result<(), String> {
    if let Some(number) = id.strip_prefix("page:") {
        let page = numbered_page(b)?;
        if number.parse::<u64>().ok() != Some(page.number) {
            return Err("輸入期間清單已換頁，請核對本頁編號或輸入完整單號。".into());
        }
    }
    Ok(())
}
// Buttons are bound to one message. A stale click cannot page another list.
pub(crate) fn navigate(b: &mut Board, id: &str, cmd: &str, t: u64) -> Result<(), String> {
    let m = last(b)
        .filter(|m| Some(m.number) == id.parse::<u64>().ok())
        .ok_or("清單已更新，請使用最新一頁")?;
    let (_, index) = m.page.unwrap();
    if !matches!(cmd, "上一頁" | "下一頁")
        || (cmd == "上一頁" && index == 0)
        || (cmd == "下一頁" && index.saturating_add(1) >= m.pages.unwrap_or(1))
    {
        return Err("沒有這一頁".into());
    }
    turn(b, cmd, t)
}
fn turn(b: &mut Board, cmd: &str, t: u64) -> Result<(), String> {
    let m = last(b).ok_or("請先開啟工作總覽")?;
    let (query, n) = m.page.unwrap();
    if m.daily_start
        .is_some_and(|start| start > t || t - start > 25 * 3600)
    {
        return Err("統計日期已變更，請重新開啟每日總結".into());
    }
    let page = if cmd == "下一頁" {
        n.saturating_add(1)
    } else {
        n.saturating_sub(1)
    };
    display(b, cmd, query, m.daily_start, Some(page), t);
    Ok(())
}
// Keep scoped questions and requests to perform a follow-up out of this list.
fn reply_tasks_request(cmd: &str) -> bool {
    static QUERY: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
        regex::Regex::new(
            r"(?x)^(?:查看|列出)?\s*(?:
            回覆後待辦
          | (?:目前|現在)?(?:有?哪些已回覆的工?單|已回覆的工?單(?:還|仍)?有?哪些)
            (?:還|仍)?(?:需要?|要)跟進
        )$",
        )
        .unwrap()
    });
    QUERY.is_match(control::query_body(
        cmd.strip_prefix("請問").unwrap_or(cmd).trim_start(),
    ))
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
        _ if reply_tasks_request(cmd) => Query::ReplyTasks,
        "下一頁" | "上一頁" => {
            turn(b, cmd, t)?;
            return Ok(true);
        }
        _ => return Ok(false),
    };
    show(b, cmd, query, t);
    Ok(true)
}
pub(super) const ORDINAL: &str = r"第\s*(?:[0-9]+|[一二兩三四五六七八九十]+)\s*[張件筆]";
static INDEX: std::sync::LazyLock<regex::Regex> =
    std::sync::LazyLock::new(|| regex::Regex::new(ORDINAL).unwrap());

pub(crate) fn has_row_reference(q: &str) -> bool {
    INDEX.is_match(q)
}

fn row<'a>(b: &'a Board, token: &str) -> Result<&'a Case, String> {
    let m = numbered_page(b)?;
    let n = match token
        .trim_start_matches('第')
        .trim_end_matches(['張', '件', '筆'])
        .trim()
    {
        "兩" => 2,
        s => s.parse::<usize>().unwrap_or_else(|_| {
            " 一二三四五六七八九十"
                .chars()
                .position(|c| s.chars().eq([c]))
                .unwrap_or(0)
        }),
    };
    let id = n
        .checked_sub(1)
        .and_then(|i| m.topics.get(i))
        .ok_or("請先開啟清單並指定本頁的有效編號")?;
    Ok(&b.cases[id])
}

pub(super) fn lookup_row(b: &Board, target: &str) -> Result<String, String> {
    let single = "請一次指定本頁的一個編號或一個完整單號。";
    let token = INDEX
        .find(target)
        .filter(|m| m.start() == 0)
        .ok_or(single)?;
    let kind = target[token.end()..].trim();
    if !matches!(kind, "" | "單" | "工單" | "告警") {
        return Err(single.into());
    }
    let item = row(b, token.as_str())?;
    if !kind.is_empty() && (kind == "告警") != item.alert {
        return Err("本頁該編號的案件類型不符，請核對編號或輸入完整單號。".into());
    }
    Ok(item.id.clone())
}

pub(super) fn resolve(b: &Board, q: &str) -> Result<String, String> {
    let Some(token) = INDEX.find(q) else {
        return Ok(q.into());
    };
    let c = row(b, token.as_str())?;
    let id = &c.id;
    if c.closed && !last(b).is_some_and(|m| matches!(m.page, Some((Query::Changes, _)))) {
        return Err(format!("{id} 已結束，請更新工作總覽"));
    }
    let tail = resolve(b, &q[token.end()..])?;
    Ok(format!("{} {id} {}", &q[..token.start()], tail)
        .trim()
        .to_owned())
}
#[cfg(test)]
mod tests {
    use super::*;
    fn work(count: u64) -> Board {
        let mut b = Board::default();
        b.model.enabled = true;
        for n in 1..=count {
            let id = format!("JOB-{n}");
            b.cases.insert(
                id.clone(),
                Case {
                    service: id.clone(),
                    id,
                    assignee: "demo".into(),
                    opened: n,
                    ..Default::default()
                },
            );
        }
        crate::review::reconcile(&mut b, 100);
        b
    }

    fn registration(at: u64) -> crate::review::Contact {
        crate::review::Contact {
            at,
            next: None,
            stopped_follow: false,
        }
    }

    #[test]
    fn reply_tasks_combine_cross_day_edits_and_due_work_without_duplicate_notices() {
        let mut b = work(17);
        let now = 180_000;
        for c in b.cases.values_mut() {
            c.contact = Some(registration(now - 90_000));
        }
        let owner = b.cases.get_mut("JOB-17").unwrap();
        owner.alert = true;
        owner.closed = true;
        for (id, next) in [
            ("JOB-1", Some(now)),
            ("JOB-2", Some(now + 300)),
            ("JOB-3", None),
        ] {
            let c = b.cases.get_mut(id).unwrap();
            c.signal = Some(crate::unified::Signal {
                origin: "Jira".into(),
                symptom: "payment".into(),
                owner: "JOB-17".into(),
            });
            c.contact.as_mut().unwrap().next = next;
        }
        let edited = b.cases.get_mut("JOB-4").unwrap();
        edited.changed = true;
        edited.contact.as_mut().unwrap().next = Some(now + 300);
        b.cases.get_mut("JOB-5").unwrap().unlisted = true;
        b.cases.get_mut("JOB-6").unwrap().closed = true;
        b.cases.get_mut("JOB-7").unwrap().assignee = "other".into();
        let running = b.cases.get_mut("JOB-8").unwrap();
        running.unlisted = true;
        running.sessions.entry("standard".into()).or_default().state = "running".into();
        b.cases.get_mut("JOB-9").unwrap().source_check = Some(recovery::Check::Running);
        b.cases.get_mut("JOB-10").unwrap().source_check = Some(recovery::Check::Tracked);
        b.cases.get_mut("JOB-11").unwrap().contact = None;
        b.cases.get_mut("JOB-12").unwrap().alert = true;
        b.cases.get_mut("JOB-13").unwrap().contact = Some(registration(0));
        b.cases.get_mut("JOB-14").unwrap().contact = Some(registration(now + 100));
        b.cases.get_mut("JOB-15").unwrap().contact = Some(registration(now));
        crate::review::reconcile(&mut b, now - 1);
        crate::attention::remind(&mut b, "JOB-16", Some(5), now - 1).unwrap();
        control::local_command(&mut b, "回覆後待辦", now).unwrap();
        let m = last(&b).unwrap();
        assert_eq!(m.topics, ["JOB-4", "JOB-1", "JOB-3", "JOB-5", "JOB-15"]);
        assert_eq!(m.page_owners, ["JOB-17"]);
        assert_eq!(b.cases["JOB-4"].followup(), None);
        assert_eq!(b.notifications, ["提醒到期 · JOB-1"]);
        let before = b.clone();
        control::local_command(&mut b, "等待更新", now).unwrap();
        assert_eq!(last(&b).unwrap().topics, ["JOB-1", "JOB-2"]);
        control::local_command(&mut b, "回覆後待辦", now).unwrap();
        assert_eq!(last(&b).unwrap().topics, last(&before).unwrap().topics);
        assert!(b.cases == before.cases && b.model == before.model);
        b.jira_error = "gap".into();
        control::local_command(&mut b, "回覆後待辦", now + 1).unwrap();
        let m = last(&b).unwrap();
        assert_eq!(m.topics, ["JOB-4", "JOB-1", "JOB-5"]);
        assert!(m.page_state.as_ref().unwrap().gap);
        assert_eq!(b.notifications, before.notifications);
        assert!(b.pending.is_empty() && b.model.question.is_empty());
    }

    #[test]
    fn reply_tasks_keep_numbered_pages_and_refresh_after_reassignment() {
        let mut b = work(12);
        for c in b.cases.values_mut() {
            c.contact = Some(registration(100));
        }
        b.cases.insert("wrong-key".into(), b.cases["JOB-3"].clone());
        control::local_command(&mut b, "回覆後待辦", 200_000).unwrap();
        let first = last(&b).unwrap();
        assert_eq!(first.topics.len(), PAGE);
        assert_eq!(first.page_state.as_ref().unwrap().total, 12);
        assert_eq!(json!(first.page), json!(["reply_tasks", 0]));
        let mut b: Board = serde_json::from_value(json!(b)).unwrap();
        control::local_command(&mut b, "下一頁", 300_000).unwrap();
        let m = last(&b).unwrap();
        assert_eq!(m.page, Some((Query::ReplyTasks, 1)));
        assert_eq!(m.topics, ["JOB-11", "JOB-12"]);
        assert_eq!(resolve(&b, "第二張").unwrap(), "JOB-12");
        let page = m.number.to_string();
        b.cases.get_mut("JOB-11").unwrap().assignee = "other".into();
        assert!(resolve(&b, "第二張").is_err());
        navigate(&mut b, &page, "上一頁", 300_001).unwrap();
        let page = last(&b).unwrap().page_state.as_ref().unwrap();
        assert!(page.restarted && page.total == 11);
        assert!(b.notifications.is_empty() && next(&b, 300_001).is_none());
    }

    #[test]
    fn reply_tasks_are_local_only_for_complete_unscoped_requests() {
        for cloud in [true, false] {
            let mut b = work(1);
            b.config.onboarded = true;
            b.model.cloud_chat = cloud;
            for q in [
                "回覆後待辦",
                "請幫我查看回覆後待辦。",
                "請 幫我 列出回覆後待辦",
                "已回覆的工單還有哪些要跟進？",
                "哪些已回覆的工單要跟進？",
                "請問目前有哪些已回覆的單還需要跟進?",
            ] {
                dispatch::submit(&mut b, q, 101).unwrap();
                let m = last(&b).unwrap();
                assert_eq!(m.title, "回覆後待辦");
                assert!(m.topics.is_empty() && m.sent.is_none());
                assert!(next(&b, 101).is_none());
            }
            dispatch::submit_case(&mut b, "JOB-1", "回覆後待辦", 102).unwrap();
            assert_eq!(b.model.question, "JOB-1 回覆後待辦");
            let busy = b.model.clone();
            dispatch::submit(&mut b, "哪些已回覆的工單要跟進？", 103).unwrap();
            control::local_command(&mut b, "回覆後待辦", 104).unwrap();
            assert!(b.model == busy && b.pending.is_empty());
            let before = b.clone();
            for q in [
                "哪些工單還要跟進？",
                "昨天已回覆的工單還有哪些要跟進？",
                "回覆後待辦的規則是什麼",
                "JOB-1 回覆後待辦",
                "幫我跟進已回覆的工單",
                "請幫我查看回覆後待辦，並直接送出",
            ] {
                assert!(!control::dispatch(&mut b, q, 105).unwrap(), "{q}");
                assert!(control::local_command(&mut b, q, 105).is_err());
            }
            assert!(b == before);
        }
    }

    #[test]
    fn reply_tasks_requested_by_model_use_live_work_without_dispatch() {
        let mut b = work(2);
        b.config.onboarded = true;
        ask_subscription(&mut b, "請列出之前已回覆還需要我處理的案件", 100).unwrap();
        let j = next(&b, 100).unwrap();
        b.cases.get_mut("JOB-2").unwrap().contact = Some(registration(101));
        let reply = serde_json::from_value(
            json!({"query":"reply_tasks","answer":"JOB-1","draft":"","evidence":[]}),
        )
        .unwrap();
        finish(&mut b, &j, Some(reply), 102);
        assert_eq!(last(&b).unwrap().topics, ["JOB-2"]);
        assert!(next(&b, 102).is_none() && b.pending.is_empty());
    }

    #[test]
    fn numbered_lookups_keep_the_visible_page_original_question_and_current_job() {
        for cloud in [false, true] {
            let mut b = work(12);
            b.config.onboarded = true;
            b.model.cloud_chat = cloud;
            follow::daily(&mut b, 90, 100).unwrap();
            dispatch::submit(&mut b, "下一頁", 101).unwrap();
            let page = last(&b).unwrap().clone();
            assert_eq!(page.topics, ["JOB-11", "JOB-12"]);
            // The first row on a freshly sorted board would now be different.
            b.cases.get_mut("JOB-12").unwrap().severity = 3;
            let before = b.clone();
            for (q, id, transfer) in [
                ("第二張可以轉回嗎？", "JOB-12", true),
                ("請幫我查狀態 第 １ 張。", "JOB-11", false),
                ("第二件查狀態", "JOB-12", false),
                ("請問第一張工單還缺哪一步才能轉回？", "JOB-11", true),
                ("查看轉回狀態 第兩筆", "JOB-12", true),
            ] {
                dispatch::submit(&mut b, q, 102).unwrap();
                let m = b.agent.messages.last().unwrap();
                assert_eq!(m.topics, [id], "{q}");
                assert_eq!(m.question, q);
                assert_eq!(m.return_status, transfer);
                assert_eq!(m.case_status, !transfer);
                assert!(m.sent.is_none() && m.page.is_none() && m.evidence.is_empty());
            }
            assert!(b.cases == before.cases && b.model == before.model);
            assert!(b.agent.recent == before.agent.recent && last(&b) == Some(&page));
            assert!(b.pending.is_empty() && next(&b, 102).is_none());

            dispatch::submit(&mut b, "JOB-5 的建置為何停住？", 103).unwrap();
            let job = next(&b, 103).unwrap();
            assert_eq!(claim(&mut b, &job).unwrap(), cloud);
            let busy = b.model.clone();
            control::local_command(&mut b, "第 1 張查狀態", 104).unwrap();
            dispatch::submit(&mut b, "第二張的轉回狀態", 105).unwrap();
            assert!(b.agent.messages.last().unwrap().return_status);
            assert!(b.model == busy && b.pending.is_empty());
            assert_eq!(next(&b, 105).unwrap().input, job.input);
        }
    }

    #[test]
    fn numbered_lookups_reject_ambiguous_missing_and_hidden_targets_without_dispatch() {
        let mut b = work(3);
        b.config.onboarded = true;
        b.cases.get_mut("JOB-1").unwrap().alert = true;
        dispatch::submit(&mut b, "未結工單", 100).unwrap();
        dispatch::submit(&mut b, "工作總覽", 101).unwrap();
        let before = b.clone();
        for q in [
            "第0張查狀態",
            "第十一張可以轉回嗎？",
            "第 4 張查狀態",
            "第一張可以轉回嗎",
            "第一張和第二張查狀態",
            "查轉回狀態 第2張 第3張",
            "JOB-3 和第2張可以轉回嗎",
            "第二張和 JOB-2 可以轉回嗎",
            "第 2 張告警查狀態",
        ] {
            assert!(dispatch::submit(&mut b, q, 102).is_err(), "{q}");
        }
        assert!(dispatch::submit_case(&mut b, "JOB-2", "第三張查狀態", 102).is_err());
        assert!(dispatch::submit_case(&mut b, "JOB-2", "第二張可以轉回嗎", 102).is_err());
        assert!(b == before);
        dispatch::submit(&mut b, "第一張查狀態", 103).unwrap();
        assert_eq!(b.agent.messages.last().unwrap().topics, ["JOB-1"]);
        for kind in ["row", "owner", "origin", "mismatch", "reset", "forgotten"] {
            let mut invalid = b.clone();
            let m = invalid.agent.messages.get_mut(1).unwrap();
            match kind {
                "row" => invalid.cases.get_mut("JOB-3").unwrap().assignee = "other".into(),
                "owner" => m.page_owners.push("GONE-1".into()),
                "origin" => {
                    m.sent = Some(Sent {
                        automatic: false,
                        time: 100,
                        after_message: 0,
                        cases: vec!["GONE-1".into()],
                    })
                }
                "mismatch" => m.topics.swap(0, 1),
                "reset" => invalid.model.reset_at = m.number,
                "forgotten" => invalid.agent.forget("JOB-1"),
                _ => unreachable!(),
            }
            let saved = invalid.clone();
            assert!(
                dispatch::submit(&mut invalid, "第二張可以轉回嗎", 104).is_err(),
                "{kind}"
            );
            assert!(
                control::local_command(&mut invalid, "查狀態 第2張", 104).is_err(),
                "{kind}"
            );
            assert!(invalid == saved);
        }
    }

    #[test]
    fn numbered_lookups_bind_the_draft_and_survive_legacy_pages_and_removal() {
        let mut b = work(12);
        assert!(check_draft(&b, "page:0").is_err());
        dispatch::submit(&mut b, "工作總覽", 101).unwrap();
        let first = format!("page:{}", last(&b).unwrap().number);
        check_draft(&b, &first).unwrap();
        dispatch::submit(&mut b, "下一頁", 102).unwrap();
        assert!(check_draft(&b, &first).is_err());
        assert!(check_draft(&b, "page:0").is_err());
        b.agent.messages.last_mut().unwrap().page_state = None;
        let page = format!("page:{}", last(&b).unwrap().number);
        b.cases.get_mut("JOB-11").unwrap().closed = true;
        check_draft(&b, &page).unwrap();
        dispatch::submit(&mut b, "查狀態 第一張", 103).unwrap();
        assert_eq!(b.agent.messages.last().unwrap().topics, ["JOB-11"]);
        b.agent.forget("JOB-11");
        b.agent = serde_json::from_value(json!(b.agent)).unwrap();
        assert!(last(&b).is_none());
        assert!(check_draft(&b, &first).is_err() && check_draft(&b, &page).is_err());
        assert!(dispatch::submit(&mut b, "查狀態 第一張", 104).is_err());
        dispatch::submit(&mut b, "工作總覽", 105).unwrap();
        dispatch::submit(&mut b, "第十張查狀態", 106).unwrap();
        assert_eq!(b.agent.messages.last().unwrap().topics, ["JOB-10"]);
    }

    #[test]
    fn numbered_lookups_do_not_intercept_technical_questions_or_execute_commands() {
        for q in [
            "第二張查狀態異常的原因",
            "第二張的資料庫可以轉回嗎？",
            "第2張重查",
            "第2張取消調查",
        ] {
            let mut b = work(2);
            dispatch::submit(&mut b, "工作總覽", 100).unwrap();
            let expected = resolve(&b, q).unwrap();
            let before = b.clone();
            assert!(control::local_command(&mut b, q, 101).is_err());
            assert!(b == before);
            dispatch::submit(&mut b, q, 102).unwrap();
            assert_eq!(b.model.question, expected);
            assert!(b.cases == before.cases && b.agent == before.agent);
        }
    }
    fn complete(b: &mut Board, id: &str, session: &str, time: u64, sop: bool) {
        let case = b.cases.get_mut(id).unwrap();
        case.sessions
            .entry(session.into())
            .or_default()
            .turns
            .push(Turn {
                provenance: Vec::new(),
                automatic: false,
                chat_message: None,
                after_message: Some(b.agent.serial),
                advice: None,
                sop,
                time,
                question: "調查內容".into(),
                answer: "調查回覆".into(),
                evidence: if session == "personal" {
                    vec![]
                } else {
                    vec!["來源內容".into()]
                },
            });
    }
    fn answer(b: &mut Board, time: u64) -> &mut crate::agent::Message {
        b.agent.say(
            time,
            "JOB-1 有新資料嗎？",
            "平台",
            "查證回覆".into(),
            vec!["JOB-1".into()],
        );
        let m = b.agent.messages.last_mut().unwrap();
        m.evidence.push("Jira JOB-1 · 原始依據".into());
        m
    }

    #[test]
    fn page_state_preserves_only_the_visible_numbered_rows_across_changes_and_restart() {
        let mut b = work(13);
        b.cases.get_mut("JOB-12").unwrap().assignee = "other".into();
        b.cases.get_mut("JOB-13").unwrap().closed = true;
        dispatch::submit(&mut b, "工作總覽", 100).unwrap();
        let first = last(&b).unwrap().clone();
        let snapshot = first.page_state.as_ref().unwrap();
        assert_eq!(snapshot.total, 11);
        assert!(!snapshot.gap && !snapshot.restarted && !snapshot.opening);
        assert_eq!(snapshot.rows.len(), PAGE);
        assert!(snapshot.rows.iter().map(|r| &r.id).eq(&first.topics));
        assert!(snapshot.rows.iter().all(|r| r.state.is_empty()));
        dispatch::submit(&mut b, "下一頁", 101).unwrap();
        let second = last(&b).unwrap().page_state.as_ref().unwrap();
        assert_eq!(second.rows.len(), 1);
        assert_eq!(second.rows[0].id, "JOB-11");
        assert_eq!(second.total, 11);
        assert!(!second.restarted);
        b.cases.get_mut("JOB-2").unwrap().severity = 3;
        dispatch::submit(&mut b, "上一頁", 102).unwrap();
        let latest = last(&b).unwrap().page_state.as_ref().unwrap();
        assert!(latest.restarted);
        assert_eq!(latest.rows[0].id, "JOB-2");
        assert_eq!(latest.rows[0].severity, 3);
        assert!(b.agent.messages[0] == first);
        assert!(next(&b, 102).is_none() && b.pending.is_empty());

        let mut saved = json!(b.agent);
        let loaded: crate::agent::Agent = serde_json::from_value(saved.clone()).unwrap();
        assert!(loaded == b.agent);
        // Earlier clients stored the text, topics and page without a comparison state.
        saved["messages"][0]
            .as_object_mut()
            .unwrap()
            .remove("page_state");
        let legacy: crate::agent::Agent = serde_json::from_value(saved.clone()).unwrap();
        assert!(legacy.messages[0].page_state.is_none());
        assert_eq!(json!(legacy), saved);
    }

    #[test]
    fn page_state_excludes_free_text_and_leaves_the_digest_and_model_unchanged() {
        let mut b = work(1);
        complete(&mut b, "JOB-1", "standard", 81, false);
        let c = b.cases.get_mut("JOB-1").unwrap();
        c.title = "工單標題".into();
        c.description = "工單明細".into();
        c.updated = 80;
        c.sessions.get_mut("standard").unwrap().state = "done".into();
        c.review = crate::review::Review {
            at: 90,
            revision: 4,
            note: "覆核說明".into(),
            draft: "草稿原文".into(),
            ..Default::default()
        };
        c.reply_base = Some("原本的工單版本".into());
        crate::review::reconcile(&mut b, 98);
        let until = crate::attention::remind(&mut b, "JOB-1", Some(15), 99).unwrap();
        let model = b.model.clone();
        dispatch::submit(&mut b, "未結工單", 100).unwrap();
        let m = last(&b).unwrap();
        assert_eq!(
            json!(m)["page_state"]["rows"],
            json!([{
                "id": "JOB-1", "kind":"draft", "until": until, "updated":80,
                "revision":4, "state":"done", "severity":0, "observing":false,
                "own":true, "changed":false, "unlisted":false,
            }])
        );
        assert!(m.text.contains("工單標題"));
        dispatch::submit(&mut b, "異動摘要", 101).unwrap();
        assert!(json!(last(&b).unwrap()).get("page_state").is_none());
        assert!(b.model == model && b.pending.is_empty());
        dispatch::submit(&mut b, "JOB-1 有新資料嗎？", 102).unwrap();
        let job = next(&b, 102).unwrap();
        assert_eq!(job.topics, ["JOB-1"]);
        b.agent.messages[0].page_state = None;
        assert_eq!(job.input, next(&b, 102).unwrap().input);
    }

    #[test]
    fn daily_opening_is_explicit_even_without_activity_or_answers() {
        let mut b = work(11);
        follow::daily(&mut b, 90, 100).unwrap();
        let first = last(&b).unwrap();
        assert!(first.daily_activity.is_empty() && first.daily_answers.is_empty());
        assert!(first.page_state.as_ref().unwrap().opening);
        let mut old = json!(first);
        old["page_state"].as_object_mut().unwrap().remove("opening");
        let old: crate::agent::Message = serde_json::from_value(old).unwrap();
        assert!(!old.page_state.unwrap().opening);
        for direction in ["下一頁", "上一頁"] {
            command(&mut b, direction, 101).unwrap();
            let m = last(&b).unwrap();
            assert_eq!(m.daily_start, Some(90));
            assert!(!m.page_state.as_ref().unwrap().opening);
        }
        assert_eq!(last(&b).unwrap().page, Some((Query::Open, 0)));
    }

    #[test]
    fn daily_answers_use_completion_order_and_stay_separate_from_cases_and_pages() {
        let mut b = work(12);
        b.cases.get_mut("JOB-1").unwrap().closed = true;
        answer(&mut b, 79);
        answer(&mut b, 80).sent = Some(Sent {
            automatic: false,
            time: 79,
            after_message: 1,
            cases: vec!["JOB-1".into()],
        });
        let cross = answer(&mut b, 100);
        cross.topics.push("JOB-2".into());
        cross.evidence.push("Jira JOB-2 · 其他依據".into());
        answer(&mut b, 90);
        answer(&mut b, 100);
        answer(&mut b, 101);
        follow::daily(&mut b, 80, 100).unwrap();
        let m = last(&b).unwrap();
        let saved = serde_json::to_value(m).unwrap();
        assert_eq!(saved["daily_answers"], json!([5, 3, 4, 2]));
        assert!(!saved.to_string().contains("原始依據"));
        assert!(!saved.to_string().contains("有新資料嗎"));
        assert!(m.daily_activity.is_empty());
        assert!(m.text.contains("完成調查 0 輪"));
        assert_eq!(resolve(&b, "第一張").unwrap(), "JOB-2");
        answer(&mut b, 100);
        command(&mut b, "下一頁", 101).unwrap();
        assert!(last(&b).unwrap().daily_answers.is_empty());
        command(&mut b, "上一頁", 102).unwrap();
        assert!(last(&b).unwrap().daily_answers.is_empty());
        assert_eq!(serde_json::to_value(&b.agent.messages[6]).unwrap(), saved);
        follow::daily(&mut b, 80, 102).unwrap();
        assert_eq!(last(&b).unwrap().daily_answers, [6, 8, 5, 3, 4, 2]);
        assert!(b.model.question.is_empty() && b.model.queued.is_empty() && b.pending.is_empty());
    }
    #[test]
    fn daily_answers_exclude_reset_incomplete_hidden_and_non_chat_messages() {
        let mut b = work(2);
        answer(&mut b, 90);
        b.model.reset_at = b.agent.serial;
        b.cases.get_mut("JOB-2").unwrap().assignee = "other".into();
        answer(&mut b, 90).topics.push("JOB-2".into());
        answer(&mut b, 90).topics.push("MISSING".into());
        answer(&mut b, 90).sent = Some(Sent {
            automatic: false,
            time: 85,
            after_message: 1,
            cases: vec!["JOB-1".into(), "JOB-2".into()],
        });
        answer(&mut b, 90).retry = Some(crate::agent::Retry {
            scope: None,
            prefixed: false,
            volatile: false,
            company: false,
        });
        answer(&mut b, 90).sop = true;
        answer(&mut b, 90).page = Some((Query::Open, 0));
        answer(&mut b, 90).through = Some(1);
        answer(&mut b, 90).daily_start = Some(80);
        answer(&mut b, 90).topics.clear();
        answer(&mut b, 90).evidence = vec![" ".into()];
        answer(&mut b, 90).text.clear();
        answer(&mut b, 90).question.clear();
        follow::daily(&mut b, 80, 100).unwrap();
        let m = last(&b).unwrap();
        let legacy = serde_json::to_value(m).unwrap();
        assert!(legacy.get("daily_answers").is_none());
        let restored: crate::agent::Message = serde_json::from_value(legacy).unwrap();
        assert!(restored.daily_answers.is_empty());
    }
    #[test]
    fn daily_answers_only_reference_replies_that_survive_summary_creation() {
        let mut b = work(1);
        for _ in 0..32 {
            answer(&mut b, 100);
        }
        follow::daily(&mut b, 80, 100).unwrap();
        assert_eq!(b.agent.messages.len(), 32);
        assert_eq!(b.agent.messages[0].number, 2);
        assert_eq!(
            last(&b).unwrap().daily_answers,
            (2..=32).rev().collect::<Vec<_>>()
        );
        follow::daily(&mut b, 80, 100).unwrap();
        assert_eq!(
            last(&b).unwrap().daily_answers,
            (3..=32).rev().collect::<Vec<_>>()
        );
    }
    #[test]
    fn daily_records_only_completed_visible_activity_without_changing_the_open_list() {
        let mut b = work(6);
        b.agent.say(90, "聊天", "主助手", "文字回覆".into(), vec![]);
        b.cases.get_mut("JOB-1").unwrap().closed = true;
        b.cases.get_mut("JOB-2").unwrap().assignee = "other".into();
        for (id, updated) in [("JOB-3", 80), ("JOB-4", 100), ("JOB-6", 95)] {
            let c = b.cases.get_mut(id).unwrap();
            c.alert = true;
            c.closed = true;
            c.updated = updated;
        }
        for (time, sop) in [
            (79, false),
            (80, false),
            (95, true),
            (100, false),
            (101, false),
        ] {
            complete(&mut b, "JOB-1", "standard", time, sop);
        }
        complete(&mut b, "JOB-1", "personal", 92, false);
        complete(&mut b, "JOB-2", "standard", 92, false);
        complete(&mut b, "JOB-3", "standard", 89, false);
        complete(&mut b, "JOB-6", "standard", 83, false);
        follow::daily(&mut b, 80, 100).unwrap();
        let m = last(&b).unwrap();
        assert_eq!(m.topics, ["JOB-5"]);
        assert_eq!(resolve(&b, "第一張").unwrap(), "JOB-5");
        assert_eq!(
            m.text.lines().next().unwrap(),
            "今日新開工單 0 件 · 新告警 0 件 · 完成調查 5 輪 · 解除告警 3 件 · 定時追蹤 0 件"
        );
        assert_eq!(
            serde_json::to_value(m).unwrap()["daily_activity"],
            json!([
                {"id":"JOB-1", "rounds":[
                    {"session":"standard","index":3,"time":100},
                    {"session":"personal","index":0,"time":92},
                    {"session":"standard","index":1,"time":80}
                ]},
                {"id":"JOB-4","rounds":[],"recovered_at":100},
                {"id":"JOB-6","rounds":[{"session":"standard","index":0,"time":83}],"recovered_at":95},
                {"id":"JOB-3","rounds":[{"session":"standard","index":0,"time":89}],"recovered_at":80}
            ])
        );
        assert!(b.pending.is_empty() && b.model.question.is_empty() && b.model.queued.is_empty());
    }
    #[test]
    fn daily_ignores_invalid_recoveries_and_reads_legacy_messages() {
        let mut b = work(6);
        for (id, opened, updated, alert, closed) in [
            ("JOB-1", 1, 79, true, true),
            ("JOB-2", 1, 101, true, true),
            ("JOB-3", 99, 98, true, true),
            ("JOB-4", 80, 90, false, true),
            ("JOB-5", 1, 100, true, false),
            ("JOB-6", 0, 0, true, true),
        ] {
            let c = b.cases.get_mut(id).unwrap();
            c.opened = opened;
            c.updated = updated;
            c.alert = alert;
            c.closed = closed;
        }
        follow::daily(&mut b, 80, 100).unwrap();
        let m = last(&b).unwrap();
        assert!(m
            .text
            .contains("今日新開工單 1 件 · 新告警 1 件 · 完成調查 0 輪 · 解除告警 0 件"));
        let legacy = serde_json::to_value(m).unwrap();
        assert!(legacy.get("daily_activity").is_none());
        let restored: crate::agent::Message = serde_json::from_value(legacy).unwrap();
        assert!(restored == *m);
        follow::daily(&mut b, 0, 0).unwrap();
        assert!(last(&b).unwrap().daily_activity.is_empty());
    }
    #[test]
    fn daily_snapshot_stays_fixed_until_reopened_and_forget_prunes_only_one_case() {
        let mut b = work(2);
        for id in ["JOB-1", "JOB-2"] {
            b.cases.get_mut(id).unwrap().closed = true;
            complete(&mut b, id, "standard", 100, false);
        }
        follow::daily(&mut b, 80, 100).unwrap();
        complete(&mut b, "JOB-1", "standard", 100, false);
        let original = serde_json::to_value(last(&b).unwrap()).unwrap();
        assert_eq!(
            original["daily_activity"][0]["rounds"],
            json!([{"session":"standard","index":0,"time":100}])
        );
        follow::daily(&mut b, 80, 100).unwrap();
        let updated = serde_json::to_value(last(&b).unwrap()).unwrap();
        assert_eq!(updated["daily_activity"][0]["rounds"][0]["index"], 1);
        assert!(last(&b).unwrap().text.contains("完成調查 3 輪"));
        b.cases.get_mut("JOB-2").unwrap().assignee = "other".into();
        follow::daily(&mut b, 80, 100).unwrap();
        let m = last(&b).unwrap();
        assert!(m.text.contains("完成調查 2 輪"));
        assert_eq!(m.daily_activity.len(), 1);
        assert_eq!(m.daily_activity[0].id, "JOB-1");
        b.acknowledged.push("JOB-1".into());
        b.clear_closed("JOB-1").unwrap();
        assert_eq!(b.agent.messages.len(), 3);
        assert!(!serde_json::to_string(&b.agent).unwrap().contains("JOB-1"));
        assert_eq!(b.agent.messages[0].daily_activity[0].id, "JOB-2");
        assert!(last(&b).unwrap().daily_activity.is_empty());
    }
    #[test]
    fn daily_only_links_to_visible_owners() {
        let mut b = work(11);
        for id in ["JOB-1", "JOB-2"] {
            b.cases.get_mut(id).unwrap().signal = Some(crate::unified::Signal {
                owner: "JOB-11".into(),
                origin: "monitor".into(),
                symptom: "latency".into(),
            });
        }
        follow::daily(&mut b, 80, 100).unwrap();
        let m = last(&b).unwrap();
        assert_eq!(m.text.matches("關聯 JOB-11").count(), 2);
        assert_eq!(m.page_owners, ["JOB-11"]);
        let rows = &m.page_state.as_ref().unwrap().rows;
        assert!(rows[..2]
            .iter()
            .all(|row| row.owner.as_deref() == Some("JOB-11")));
        assert!(rows[2..].iter().all(|row| row.owner.is_none()));
        assert_eq!(m.topics.len(), PAGE);
        assert_eq!(resolve(&b, "第十張").unwrap(), "JOB-10");
        let first_page = m.topics.clone();
        command(&mut b, "下一頁", 101).unwrap();
        let m = last(&b).unwrap();
        assert_eq!(m.topics, ["JOB-11"]);
        assert!(serde_json::to_value(m)
            .unwrap()
            .get("page_owners")
            .is_none());
        b.cases.get_mut("JOB-11").unwrap().assignee = "other".into();
        follow::daily(&mut b, 80, 102).unwrap();
        let m = last(&b).unwrap();
        assert_eq!(m.topics, first_page);
        assert!(!m.text.contains("JOB-11"), "{}", m.text);
        assert!(m.page_owners.is_empty());
        assert!(!json!(m)["page_state"].to_string().contains("JOB-11"));
        b.cases.remove("JOB-11");
        follow::daily(&mut b, 80, 103).unwrap();
        let m = last(&b).unwrap();
        assert!(!m.text.contains("JOB-11"));
        assert!(m.page_owners.is_empty());
        b.agent.forget("JOB-11");
        assert_eq!(b.agent.messages.len(), 2);
        assert!(!serde_json::to_string(&b.agent).unwrap().contains("JOB-11"));
    }
    #[test]
    fn summary_partitions_visible_work_in_reminder_order() {
        let mut b = work(9);
        b.sample = 90;
        b.next_monitor = 200;
        for id in ["JOB-2", "JOB-3", "JOB-4", "JOB-5"] {
            let c = b.cases.get_mut(id).unwrap();
            let s = c.sessions.entry("standard".into()).or_default();
            s.state = "done".into();
            s.turns.push(Turn {
                provenance: Vec::new(),
                automatic: false,
                chat_message: None,
                after_message: None,
                time: 90,
                question: "q".into(),
                answer: "a".into(),
                evidence: vec!["proof".into()],
                advice: None,
                sop: false,
            });
        }
        for (id, deadline) in [("JOB-2", 101), ("JOB-3", 300)] {
            b.cases.get_mut(id).unwrap().contact = Some(crate::review::Contact {
                at: 95,
                stopped_follow: false,
                next: Some(deadline),
            });
        }
        let c = b.cases.get_mut("JOB-4").unwrap();
        c.alert = true;
        c.updated = 85;
        c.severity = 3;
        b.cases.get_mut("JOB-5").unwrap().severity = 2;
        b.cases
            .get_mut("JOB-6")
            .unwrap()
            .sessions
            .entry("standard".into())
            .or_default()
            .state = "running".into();
        b.cases.get_mut("JOB-7").unwrap().closed = true;
        b.cases.get_mut("JOB-8").unwrap().assignee = "other".into();
        b.cases.get_mut("JOB-9").unwrap().changed = true;
        crate::review::reconcile(&mut b, 100);
        crate::observation::refresh_clock(&mut b, 100);
        let version = b.cases["JOB-4"].observation.version.to_string();
        crate::observation::select(&mut b, "JOB-4", &version, true, 100).unwrap();
        let shown = serde_json::to_string(&b.cases["JOB-1"].prompt).unwrap();
        crate::attention::defer(&mut b, "JOB-1", &shown, true, 100).unwrap();
        follow::daily(&mut b, 80, 101).unwrap();
        let m = last(&b).unwrap();
        assert!(
            m.text.contains(
                "待處理 3 件 · 稍後提醒 1 件 · 等待更新 1 件 · 觀察中 1 件 · 其他未結 1 件"
            ),
            "{}",
            m.text
        );
        assert_eq!(
            m.topics,
            ["JOB-5", "JOB-9", "JOB-2", "JOB-3", "JOB-1", "JOB-4", "JOB-6"]
        );
        let rows = &m.page_state.as_ref().unwrap().rows;
        assert!(rows.iter().map(|r| &r.id).eq(&m.topics));
        assert!(rows[1].changed);
        assert_eq!(rows[2].until, 0);
        assert_eq!(rows[3].until, 300);
        assert_eq!(rows[5].updated, 0);
        assert!(rows[5].observing);
        assert!(rows[6].kind.is_none());
        let daily = m.topics.clone();
        command(&mut b, "值班有什麼", 101).unwrap();
        assert_eq!(last(&b).unwrap().topics, daily);
        command(&mut b, "優先處理", 101).unwrap();
        assert_eq!(last(&b).unwrap().topics, daily[..3]);
        command(&mut b, "等待更新", 101).unwrap();
        let m = last(&b).unwrap();
        assert_eq!(m.topics, ["JOB-2", "JOB-3"]);
        assert!(m.text.contains("等待更新 1 件 · 已到期 1 件"));
        b.kuma = Some(Default::default());
        b.sample = 0;
        follow::daily(&mut b, 80, 102).unwrap();
        let m = last(&b).unwrap();
        assert!(m.text.contains("部分來源狀態未知") && !m.text.contains("觀察中 1 件"));
        assert!(m.page_state.as_ref().unwrap().gap);
        assert_eq!(m.topics[0], "JOB-4");
        assert_eq!(b.cases["JOB-4"].observation.since, 0);
        assert!(b.pending.is_empty() && b.model.question.is_empty());
    }
    #[test]
    fn page_buttons_cannot_replay_redirect_or_acknowledge() {
        let mut b = work(23);
        follow::daily(&mut b, 90, 100).unwrap();
        let id = last(&b).unwrap().number.to_string();
        assert!(navigate(&mut b, &id, "上一頁", 101).is_err());
        assert!(navigate(&mut b, &id, "重新查證 JOB-1", 101).is_err());
        assert!(changes::acknowledge(&mut b, &id).is_err());
        navigate(&mut b, &id, "下一頁", 101).unwrap();
        assert!(navigate(&mut b, &id, "下一頁", 101).is_err());
        let page = last(&b).unwrap().number.to_string();
        assert!(navigate(&mut b, &page, "下一頁", 90 + 25 * 3600 + 1).is_err());
        // Changing only the order on page one still invalidates page two.
        b.cases.get_mut("JOB-8").unwrap().severity = 2;
        navigate(&mut b, &page, "下一頁", 102).unwrap();
        let m = last(&b).unwrap();
        assert!(m.text.contains("清單已變動") && m.topics[0] == "JOB-8");
        let old = m.number.to_string();
        command(&mut b, "工作總覽", 103).unwrap();
        assert!(navigate(&mut b, &old, "下一頁", 104).is_err());
        b.model.reset_at = last(&b).unwrap().number;
        let current = b.model.reset_at.to_string();
        assert!(navigate(&mut b, &current, "下一頁", 105).is_err());
        assert!(resolve(&b, "第一張").is_err());
    }
    #[test]
    fn priority_honours_deferred_deadline_and_returns_once_due() {
        let mut b = work(2);
        let shown = serde_json::to_string(&b.cases["JOB-1"].prompt).unwrap();
        crate::attention::defer(&mut b, "JOB-1", &shown, true, 100).unwrap();
        ask_subscription(&mut b, "優先處理", 699).unwrap();
        assert_eq!(last(&b).unwrap().topics, ["JOB-2"]);
        ask_subscription(&mut b, "優先處理", 700).unwrap();
        assert_eq!(last(&b).unwrap().topics, ["JOB-1", "JOB-2"]);
        assert!(!b.model.subscription && b.model.question.is_empty());
    }
    #[test]
    fn daily_owns_its_pages_and_references_while_busy() {
        let mut b = work(21);
        complete(&mut b, "JOB-21", "personal", 99, false);
        b.model.question = "調查中".into();
        b.model.subscription = true;
        ask_subscription(&mut b, "未結告警", 100).unwrap();
        assert!(last(&b).unwrap().daily_activity.is_empty());
        follow::daily(&mut b, 95, 100).unwrap();
        assert_eq!(last(&b).unwrap().daily_activity[0].id, "JOB-21");
        assert_eq!(resolve(&b, "第一張").unwrap(), "JOB-1");
        ask_subscription(&mut b, "下一頁", 101).unwrap();
        assert!(last(&b).unwrap().daily_activity.is_empty());
        assert_eq!(resolve(&b, "第十張").unwrap(), "JOB-20");
        ask_subscription(&mut b, "下一頁", 102).unwrap();
        let page = last(&b).unwrap();
        assert_eq!(page.title, "每日總結");
        assert_eq!(page.topics, ["JOB-21"]);
        assert!(page.through.is_none() && page.text.contains("第 3/3 頁"));
        ask_subscription(&mut b, "上一頁", 103).unwrap();
        assert_eq!(resolve(&b, "第二張").unwrap(), "JOB-12");
        ask_subscription(&mut b, "上一頁", 104).unwrap();
        assert!(last(&b).unwrap().daily_activity.is_empty());
        assert!(!last(&b).unwrap().text.contains("解除告警"));
        ask_subscription(&mut b, "工作總覽", 105).unwrap();
        assert!(last(&b).unwrap().daily_activity.is_empty());
        assert!(last(&b).unwrap().daily_start.is_none());
        assert_eq!(b.model.question, "調查中");
        assert!(b.model.subscription && b.model.queued.is_empty() && b.pending.is_empty());
    }
    #[test]
    fn priority_does_not_skip_the_next_item_after_completion() {
        let mut b = work(12);
        command(&mut b, "優先處理", 100).unwrap();
        b.cases.get_mut("JOB-1").unwrap().closed = true;
        command(&mut b, "下一頁", 101).unwrap();
        let m = last(&b).unwrap();
        assert!(m.text.contains("清單已變動") && m.topics.contains(&"JOB-11".into()));
    }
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
                    provenance: Vec::new(),
                    automatic: false,
                    chat_message: None,
                    after_message: None,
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
        assert_eq!(last(&b).unwrap().page, Some((Query::Open, 0)));
        assert!(last(&b).unwrap().text.contains("清單已變動"));
        assert_eq!(resolve(&b, "第一張").unwrap(), "ITEM-0");
        command(&mut b, "下一頁", 3).unwrap();
        assert_eq!(last(&b).unwrap().page, Some((Query::Open, 1)));
        assert!(resolve(&b, "第11張").is_err());
    }
}
