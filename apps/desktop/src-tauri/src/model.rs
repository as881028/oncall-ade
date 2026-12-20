use crate::{
    adapters::STAGE_SOP,
    agent::Sent,
    domain::{Board, Case, Turn},
    now,
    privacy::{check_text, validate},
    App,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    io::{BufRead, BufReader, Write},
    process::{Child, ChildStdout, Command, Stdio},
    sync::Arc,
    time::Duration,
};
mod analysis;
#[cfg(test)]
mod assignment_tests;
pub(crate) mod changes;
pub(crate) mod company;
pub(crate) mod control;
pub(crate) mod daily;
pub mod dispatch;
#[cfg(test)]
mod live_queries;
mod platform;
pub(crate) mod progress;
pub(crate) mod recovery;
pub(crate) mod ticket;
pub(crate) mod workspace;
use dispatch::next;
pub mod follow;

pub fn enabled() -> bool {
    crate::preview::enabled()
        && (!crate::testing() || std::env::var_os("ADE_PLATFORM_TEST").is_some())
}
#[derive(Clone, Serialize, PartialEq)]
pub(crate) struct QueuedQuestion {
    #[serde(skip)]
    chat_id: u64,
    question: String,
    sent: Sent,
}

#[derive(Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct State {
    // One in-memory reservation for the active model question. Never replay on boot.
    #[serde(skip)]
    ticket: Option<ticket::Binding>,
    // Only populated on the copy returned to the WebView.
    #[serde(skip_deserializing, skip_serializing_if = "Option::is_none")]
    pub(crate) question_links: Option<progress::QuestionLinks>,
    // Current preview targets on the exported copy only. No comment content
    // or access decision becomes part of an earlier investigation.
    #[serde(
        skip_deserializing,
        skip_serializing_if = "std::collections::BTreeMap::is_empty"
    )]
    pub(crate) answer_comments: std::collections::BTreeMap<u64, String>,
    #[serde(skip)]
    chat_serial: u64,
    #[serde(skip)]
    chat_replies: std::collections::BTreeMap<u64, u64>,
    // Sent only on the successful operator action's return value.
    #[serde(skip_deserializing, skip_serializing_if = "Option::is_none")]
    pub(crate) requested: Option<(String, u64)>,
    // The single worker publishes the exact standard session it accepted.
    // "running" alone also includes sessions still waiting in the queue.
    #[serde(skip_deserializing, skip_serializing_if = "Option::is_none")]
    pub(crate) executing: Option<(String, u64)>,
    #[serde(skip_deserializing, skip_serializing_if = "progress::hidden")]
    pub(crate) progress: Option<progress::Progress>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub in_gap: bool,
    #[serde(skip)]
    pub awaiting_poll: bool,
    pub update_seq: u64,
    pub enabled: bool,
    pub question: String,
    // A replacement request can arrive in the same second as a revoked one.
    #[serde(skip)]
    chat_id: u64,
    #[serde(skip)]
    scope: Option<String>,
    #[serde(skip)]
    scope_prefixed: bool,
    // Later management receipts must not change the routing of an accepted question.
    #[serde(skip)]
    follows_sop: bool,
    // A submission or eligible first pass authorizes one model job. Never replay it.
    #[serde(skip_deserializing)]
    pub subscription: bool,
    #[serde(skip_deserializing)]
    pub cloud_chat: bool,
    #[serde(skip_deserializing)]
    pub company: bool,
    #[serde(skip_deserializing)]
    pub(crate) analysis_engine: String,
    #[serde(skip_deserializing)]
    pub(crate) opencode_approved: bool,
    // A failed environment check pauses the rest of the batch across restarts.
    // A successful explicit investigation or the operator's switch resumes it.
    pub(crate) initial_paused: bool,
    #[serde(skip_deserializing, skip_serializing_if = "Vec::is_empty")]
    pub(crate) initial_queue: Vec<String>,
    #[serde(skip)]
    claimed: bool,
    // Like active authorization, pending questions must not resume on reload.
    // This also discards legacy queues containing only strings.
    #[serde(skip_deserializing)]
    pub(crate) queued: std::collections::VecDeque<QueuedQuestion>,
    #[serde(skip_deserializing, skip_serializing_if = "Option::is_none")]
    sent: Option<Sent>,
    pub follows: std::collections::BTreeMap<String, follow::Follow>,
    pub since: u64,
    pub runner: bool,
    pub restored: bool,
    pub status: String,
    pub generation: u64,
    pub reset_at: u64,
}
impl State {
    fn begin_chat(&mut self, q: QueuedQuestion, scope: Option<String>, t: u64, follows_sop: bool) {
        self.chat_id = q.chat_id;
        self.since = t;
        self.question = q.question;
        self.sent = Some(q.sent);
        self.scope = scope;
        self.scope_prefixed = false;
        self.follows_sop = follows_sop;
    }

    fn end_chat(&mut self, t: u64, answered_sop: bool) -> (String, Option<Sent>) {
        self.ticket = None;
        self.claimed = false;
        self.subscription = false;
        self.progress = None;
        self.scope = None;
        self.scope_prefixed = false;
        self.follows_sop = false;
        let q = std::mem::take(&mut self.question);
        let sent = self.sent.take();
        if let Some(next) = self.queued.pop_front() {
            self.begin_chat(next, None, t, answered_sop);
        }
        (q, sent)
    }
}

fn accept_chat(
    b: &mut Board,
    q: String,
    scope: Option<String>,
    cases: Vec<String>,
    t: u64,
) -> Result<(), String> {
    if b.model.cloud_chat && ticket::native_mode(b) && !b.model.opencode_approved {
        return Err("請先核對「設定 → 查案環境」的公司 OpenCode 核准狀態。未送出問題。".into());
    }
    let ticket = ticket::capture(b, &cases, &q, t)?;
    // Assign once at acceptance. Identical questions may enter the queue
    // in the same second and remain distinct as they move to the worker.
    b.model.chat_serial += 1;
    let q = QueuedQuestion {
        chat_id: b.model.chat_serial,
        question: q,
        sent: Sent {
            automatic: false,
            time: t,
            after_message: b.agent.serial,
            cases,
        },
    };
    if !b.model.question.is_empty() {
        b.model.queued.push_back(q);
        return Ok(());
    }
    let following = b
        .agent
        .messages
        .iter()
        .rfind(|m| {
            !m.sent.as_ref().is_some_and(|s| s.automatic)
                && !m.return_status
                && !m.case_status
                && !m.first_task
                && !m.unfinished_edits
                && !m.investigations
                && !m.return_view
        })
        .is_some_and(|m| {
            m.sop
                && m.number > b.model.reset_at
                && scope.as_deref().is_none_or(|id| m.topics == [id])
        });
    b.model.begin_chat(q, scope, t, following);
    b.model.ticket = ticket;
    ticket::route(b, t)
}
pub fn tickets(t: u64) -> Vec<Case> {
    const CI: &str = "建置工作一直顯示 Pending，請協助檢查可用的 Runner。";
    const RELEASE: &str = "Azure DevOps 已完成建置。發布到 stage 時，PromoteWorkflow 讀取 Harbor 的 release-42 失敗。";
    const TITLE: &str = "PromoteWorkflow 發布失敗，無法從 Harbor 拉取映像檔";
    let items = [
        (
            "CI-3142",
            "GitLab Runner 排隊超過 15 分鐘",
            "GitLab",
            CI,
            780,
        ),
        ("REL-4827", TITLE, "PromoteWorkflow", RELEASE, 150),
    ];
    items
        .into_iter()
        .map(|(id, title, service, description, age)| Case {
            id: id.into(),
            title: title.into(),
            service: service.into(),
            description: description.into(),
            assignee: "demo".into(),
            team: "平台".into(),
            env: "stage".into(),
            opened: t - age,
            updated: t - age,
            ..Default::default()
        })
        .collect()
}
pub fn recheck(b: &mut Board, t: u64) -> Result<(), String> {
    b.schedule("REL-4827", "standard", "重新查證", t)?;
    b.model.restored = !b.model.restored;
    b.demo_outage = false;
    b.next_monitor = 0;
    b.tick(t);
    Ok(())
}

pub fn prepare(b: &mut Board, t: u64) {
    b.model.ticket = None;
    b.model.enabled = true;
    b.model.executing = None;
    b.model.sent = None;
    b.model.scope = None;
    b.model.scope_prefixed = false;
    b.model.follows_sop = false;
    b.model.progress = None;
    b.model.subscription = false;
    let active = !cfg!(test) && !crate::testing();
    b.model.company = crate::profile::company().is_some();
    b.model.analysis_engine = crate::profile::company()
        .map(|c| c.analysis_engine.clone())
        .unwrap_or_default();
    b.model.opencode_approved = ticket::native_mode(b)
        && std::env::var("ADE_APPROVED_OPENCODE_FINGERPRINT")
            .is_ok_and(|s| s.len() == 64 && s.bytes().all(|c| c.is_ascii_hexdigit()));
    b.model.initial_paused &= ticket::native_mode(b);
    company::assigned::prepare(b);
    b.model.cloud_chat = (active && (b.model.company || crate::profile::current().chatgpt))
        || (crate::native::native_ui_test() && ticket::native_mode(b));
    b.model.claimed = false;
    b.model.status = "等待調查".into();
    b.config.jira = if b.model.company {
        "company"
    } else {
        "preview"
    }
    .into();
    b.config.feedback = false;
    b.config.skill = "oncall".into();
    if !b.model.company && b.kuma.is_none() && b.cases.is_empty() {
        for c in tickets(t) {
            b.cases.insert(c.id.clone(), c);
        }
    }
    if !b.model.question.is_empty() {
        b.model.question.clear();
        b.model.queued.clear();
        b.notice("上次追問與排隊問題已中斷，請重新提問".into())
    }
    if !b.model.company {
        b.tick(t);
    }
}
pub fn ask_subscription(b: &mut Board, q: &str, t: u64) -> Result<(), String> {
    if !b.model.enabled {
        return Err("外部模型提問不能排隊，請等目前的問題完成。".into());
    }
    if !b.model.question.is_empty() {
        return control::local_command(b, q, t);
    }
    ask(b, q, t)?;
    // Local management commands do not set a pending question.
    b.model.subscription = !b.model.question.is_empty();
    Ok(())
}
pub fn ask(b: &mut Board, q: &str, t: u64) -> Result<(), String> {
    check_text(q)?;
    if q.trim().is_empty() || q.chars().count() > 900 {
        return Err("請輸入 1 到 900 個字".into());
    }
    if control::dispatch(b, q.trim(), t)? {
        return Ok(());
    }
    let resolved = workspace::resolve(b, q)?;
    let q = resolved.as_str();
    check_text(q)?;
    if q.chars().count() > 900 {
        return Err("請縮短問題，含單號最多 900 個字".into());
    }
    let cases = dispatch::check_scope(b, q, t)?;
    if !b.model.question.is_empty() && b.model.queued.len() >= 8 {
        return Err("已有 8 個問題排隊，請稍後再試".into());
    }
    accept_chat(b, q.trim().into(), None, cases.into_iter().collect(), t)
}
fn short(s: &str, n: usize) -> String {
    if n == 0 {
        return String::new();
    }
    if s.chars().nth(n).is_none() {
        return s.to_owned();
    }
    let mut result: String = s.chars().take(n - 1).collect();
    let part = |c: char| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '/');
    if s.chars().nth(n - 1).is_some_and(part) {
        while result.ends_with(part) {
            result.pop();
        }
    }
    result.push('…');
    result
}
fn sources(b: &Board) -> Value {
    let queue = b
        .watch
        .samples
        .last()
        .filter(|s| s.valid)
        .map(|s| {
            format!(
                "目前排隊 {} 件，可用 {} 台，離線 {} 台。",
                s.queue, s.free, s.offline
            )
        })
        .unwrap_or_else(|| "排隊 42 件，最久等待 18 分鐘。可用 0 台，離線 5 台。".into());
    let harbor = if b.demo_outage {
        "健康檢查 HTTP 503，目前無法連線。"
    } else if b.model.restored {
        "release-42 最新讀取結果 HTTP 200，映像檔已下載成功。"
    } else {
        "release-42 讀取失敗，HTTP 403。服務可連線，但拒絕本次讀取。"
    };
    let release = if b.model.restored && !b.demo_outage {
        "重新執行後已成功部署 release-42 到 stage。"
    } else {
        "發布 418 停在下載 release-42，尚未部署。"
    };
    json!({
      "GitLab":queue,
      "Azure DevOps":"建置 842 成功，產物 release-42。",
      "Harbor":harbor,
      "PromoteWorkflow":release,
      "Nexus":"套件查詢回傳 HTTP 200。",
      "DevVM":"開發機 12 的磁碟使用率 91%，剩餘 9 GB。",
      "OSS":"最近一次巡檢沒有資料，無法確認狀態。"
    })
}
fn required(c: &Case) -> Vec<&'static str> {
    if c.service == "GitLab" {
        vec!["GitLab"]
    } else if c.alert {
        vec!["Harbor"]
    } else {
        vec!["PromoteWorkflow", "Harbor", "Azure DevOps"]
    }
}
// Search case records, not the finite chat buffer. Rank exact IDs above service matches.
fn recall(b: &Board, q: &str) -> Vec<String> {
    let lower = q.to_lowercase();
    let tokens = dispatch::tokens(q);
    let history = ["上次", "以前", "之前", "歷史", "過去"]
        .iter()
        .any(|w| q.contains(w));
    let mut matches = Vec::new();
    for c in b.cases.values().filter(|c| control::visible(c)) {
        let direct = tokens.contains(&c.id.to_ascii_uppercase());
        let name = [
            "GitLab",
            "Harbor",
            "PromoteWorkflow",
            "Azure DevOps",
            "Nexus",
            "DevVM",
            "OSS",
            "Runner",
        ]
        .iter()
        .any(|w| {
            lower.contains(&w.to_lowercase())
                && (c.title.contains(w) || c.service == *w || c.description.contains(w))
        });
        let prior = b.agent.recent.contains(&c.id);
        let score = if direct {
            5
        } else if name {
            4
        } else if prior {
            2
        } else {
            1
        };
        let preferred = if b.kuma.is_some() {
            history == c.closed
        } else {
            history && c.closed
        };
        matches.push((score, preferred, c.opened, c.id.clone()))
    }
    matches.sort_unstable_by(|a, b| b.cmp(a));
    let min = match matches.first().map(|x| x.0) {
        Some(5) => 5,
        Some(4) => 4,
        Some(2) if !q.contains("兩件") => 2,
        _ => 1,
    };
    matches
        .into_iter()
        .filter(|x| x.0 >= min)
        .take(3)
        .map(|x| x.3)
        .collect()
}
fn card(c: &Case, t: u64) -> String {
    let evidence = c
        .sessions
        .get("standard")
        .map(|s| {
            s.turns
                .iter()
                .rev()
                .filter(|v| !v.sop)
                .take(2)
                .map(|v| {
                    format!(
                        "{} 分鐘前 {}",
                        t.saturating_sub(v.time) / 60,
                        short(&v.evidence.join("；"), 115)
                    )
                })
                .collect::<Vec<_>>()
                .join("；")
        })
        .unwrap_or_default();
    format!(
        "{} {}，{} 分鐘前建立，{}。當時資料：{}",
        c.id,
        c.title,
        t.saturating_sub(c.opened) / 60,
        if c.closed {
            "已結束"
        } else {
            "尚未結束"
        },
        evidence
    )
}
#[derive(Clone, PartialEq)]
enum Target {
    Chat(u64),
    Case(String, String, u64),
    Runner(u64),
}
struct Job {
    manual: Option<Manual>,
    target: Target,
    topics: Vec<String>,
    input: Value,
}
#[derive(Clone, Copy, PartialEq, Debug)]
enum Manual {
    Lookup,
    More,
    Steps,
    Details,
}

fn manual_intent(question: &str, following: bool) -> Option<Manual> {
    use Manual::*;
    let lower = question.to_ascii_lowercase();
    let q = lower.trim().trim_end_matches(['？', '?', '。']);
    let mentions = |words: &[&str]| words.iter().any(|word| q.contains(word));
    let explicit = mentions(&[
        "sop",
        "標準作業程序",
        "標準作業流程",
        "處理手冊",
        "操作手冊",
        "runbook",
    ]);
    if explicit
        && mentions(&[
            "不用查",
            "別查",
            "不要查",
            "不必查",
            "不需要查",
            "不用看",
            "不要看",
            "先不查",
            "不要再查",
            "不用 sop",
            "不用sop",
            "先不看",
            "部署成功了嗎",
            "目前狀態",
            "現在狀態",
            "現在的狀態",
        ])
    {
        return None;
    }
    if !explicit && !following {
        return None;
    }
    // Only short standalone follow-ups inherit the preceding lookup.
    for (intent, words) in [
        (
            More,
            &[
                "還有嗎",
                "還有其他的嗎",
                "其他呢",
                "還有其他嗎",
                "還有哪些",
                "其他",
                "還有",
            ][..],
        ),
        (
            Steps,
            &[
                "步驟",
                "有哪些步驟",
                "怎麼做",
                "下一步",
                "怎麼查",
                "詳細步驟",
                "怎麼操作",
            ],
        ),
        (
            Details,
            &[
                "詳細內容",
                "全文",
                "給我全文",
                "有連結嗎",
                "連結",
                "給我連結",
                "詳細一點",
                "詳細",
                "內容",
                "完整內容",
            ],
        ),
    ] {
        if words.contains(&q) || (explicit && mentions(words)) {
            return Some(intent);
        }
    }
    explicit.then_some(Lookup)
}

fn sop_job(target: Target, topics: Vec<String>, q: &str, intent: Manual) -> Job {
    Job {
        target,
        topics,
        manual: Some(intent),
        input: json!({"kind":"sop","question":q,"required":["SOP"],"sources":{"SOP":STAGE_SOP}}),
    }
}

impl Job {
    fn sop_reply(&self) -> Option<Reply> {
        let intent = self.manual?;
        let entry = self.input["sources"]["SOP"].as_str()?;
        let lower = self.input["question"].as_str()?.to_ascii_lowercase();
        let specific = !self.topics.is_empty()
            || [
                "gitlab",
                "runner",
                "harbor",
                "promoteworkflow",
                "azure devops",
                "oss",
                "nexus",
                "devvm",
            ]
            .iter()
            .any(|name| lower.contains(name))
            || (lower.contains("sop-") && !lower.contains("sop-stage-7"));
        let answer = match intent {
            Manual::More => "本機範例庫只有這一筆，沒有收錄其他手冊。",
            Manual::Details => "本機只有下方這段摘要，沒有收錄完整操作步驟、文件連結或其他版本。",
            _ if specific => "本機沒有這個案件或服務的專用手冊。下方僅是 stage 延遲範例，無法確認適用於本案。",
            Manual::Steps => "手冊只列出兩個核對項目。建議先確認樣本時間是否涵蓋事件，再比對該時段的延遲值。這是查證建議，手冊未列門檻或修復步驟。",
            Manual::Lookup => "本機只收錄一筆 stage 延遲查證範例。未收錄其他服務的專用 SOP。",
        };
        Some(Reply {
            advice: None,
            query: None,
            answer: format!(
                "回答：{answer}\n依據：{entry}\n範圍：僅查詢本機範例，未連接公司文件庫。"
            ),
            draft: String::new(),
            evidence: vec![format!("sop.read · {entry}")],
        })
    }
}

fn pending_case(b: &Board) -> Option<(&Case, &String, &crate::domain::Session)> {
    b.cases
        .values()
        .flat_map(|c| c.sessions.iter().map(move |(k, s)| (c, k, s)))
        .filter(|(_, _, s)| {
            s.state == "running"
                && !s.agent_dispatch
                && !(s.new_alert && ticket::native_mode(b) && (b.unknown || b.model.initial_paused))
        })
        .min_by_key(|(c, _, s)| (s.started, c.opened))
}
// Use exactly the same incident members for the local comparison and a dispatched job.
fn incident_sources(
    b: &Board,
    mut topics: Vec<String>,
) -> (Vec<String>, serde_json::Map<String, Value>) {
    if b.unified {
        for id in topics.clone() {
            for peer in crate::unified::members(b, &b.cases[&id]) {
                if topics.len() < 3
                    && !peer.unlisted
                    && control::visible(peer)
                    && !topics.contains(&peer.id)
                {
                    topics.push(peer.id.clone());
                }
            }
        }
    }
    let data = topics
        .iter()
        .map(|id| {
            let (key, value) = crate::unified::evidence(b, &b.cases[id]);
            (key, json!(value))
        })
        .collect();
    (topics, data)
}
fn plan(b: &Board, t: u64) -> Option<Job> {
    let q = &b.model.question;
    let scope = b.model.scope.as_deref();
    if dispatch::lost_scope(b) {
        return None;
    }
    let topics_for_chat = || match scope {
        Some(id) => vec![id.to_owned()],
        // Only an explicit binding may attach company data to a question.
        None if b.model.company => b
            .model
            .sent
            .as_ref()
            .map(|sent| sent.cases.clone())
            .unwrap_or_default(),
        None => recall(b, q),
    };
    if b.model.question.is_empty()
        && !b.model.runner
        && !b
            .cases
            .values()
            .any(|c| c.sessions.values().any(|s| s.state == "running"))
    {
        return None;
    }
    if !q.is_empty() && !ticket::explicit(b) {
        let prompt = scope
            .and_then(|id| q.strip_prefix(id))
            .map_or(q.as_str(), str::trim_start);
        if let Some(intent) = manual_intent(prompt, b.model.follows_sop) {
            if b.model.company {
                return Some(Job {
                    target: Target::Chat(b.model.chat_id),
                    topics: topics_for_chat(),
                    manual: Some(intent),
                    input: json!({"kind":"sop","question":q,"required":[],"sources":{}}),
                });
            }
            let topics = match scope {
                Some(id) => vec![id.to_owned()],
                None if b.kuma.is_some() => vec![],
                None => dispatch::check_scope(b, q, t)
                    .unwrap_or_default()
                    .into_iter()
                    .collect(),
            };
            return Some(sop_job(Target::Chat(b.model.chat_id), topics, q, intent));
        }
    }
    if b.kuma.is_some() || b.model.company {
        let (target, topics, question, kind) = if !q.is_empty() {
            let topics = topics_for_chat();
            (Target::Chat(b.model.chat_id), topics, q.as_str(), "chat")
        } else {
            let (c, round, s) = pending_case(b)?;
            (
                Target::Case(c.id.clone(), round.clone(), s.generation),
                vec![c.id.clone()],
                s.question.as_str(),
                if c.alert { "alert" } else { "ticket" },
            )
        };
        // Queued work may outlive the last complete list. Keep its target
        // so finish can close it, without sending expired readings.
        let (topics, mut data) = if dispatch::source_gap(b, &topics, t) {
            (topics, Default::default())
        } else {
            incident_sources(b, topics)
        };
        let context = topics
            .iter()
            .filter(|id| !b.model.company || b.cases[*id].alert)
            .map(|id| short(&card(&b.cases[id], t), 398))
            .collect::<Vec<_>>();
        if topics.is_empty() && !ticket::native_mode(b) {
            if let Some(state) = &b.kuma {
                data.insert("Uptime Kuma".into(), json!(state.summary()));
            }
        }
        let keys = data.keys().collect::<Vec<_>>();
        let links = topics
            .iter()
            .filter_map(|id| {
                let c = &b.cases[id];
                let sig = c.signal.as_ref()?;
                if sig.owner == *id || !topics.contains(&sig.owner) {
                    return None;
                }
                Some(format!(
                    "{} 與 {} 共用調查，服務 {}，環境 {}，異常類型 {}。",
                    id,
                    sig.owner,
                    short(&c.service, 80),
                    short(&c.env, 40),
                    short(&sig.symptom, 40)
                ))
            })
            .collect::<Vec<_>>();
        return Some(Job {
            manual: None,
            target,
            topics,
            input: json!({"kind":kind,"links":links,"single":kind=="chat","context":context.join("\n"),"question":question,"required":keys,"sources":data}),
        });
    }
    let data = sources(b);
    if !q.is_empty() {
        let mut topics = topics_for_chat();
        let mut named: Vec<_> = data
            .as_object()?
            .keys()
            .filter(|key| q.to_lowercase().contains(&key.to_lowercase()))
            .map(String::as_str)
            .collect();
        let tokens = dispatch::tokens(q);
        if scope.is_some()
            || topics
                .iter()
                .any(|id| tokens.contains(&id.to_ascii_uppercase()))
        {
            named.clear();
        } else if !named.is_empty() {
            topics.retain(|id| {
                let c = &b.cases[id];
                named
                    .iter()
                    .any(|k| c.service == *k || c.title.contains(k) || c.description.contains(k))
            });
        }
        let context = topics
            .iter()
            .map(|id| short(&card(&b.cases[id], t), 398))
            .collect::<Vec<_>>();
        let mut keys = named;
        for id in &topics {
            keys.extend(required(&b.cases[id]))
        }
        keys.sort_unstable();
        keys.dedup();
        return Some(Job {
            manual: None,
            target: Target::Chat(b.model.chat_id),
            topics,
            input: json!({"kind":"chat","single":true,"context":short(&context.join("\n"),1200),"question":q,"sources":data,"required":keys}),
        });
    }
    if b.model.runner {
        return Some(Job {
            manual: None,
            target: Target::Runner(b.watch.samples.first()?.at),
            topics: vec![],
            input: json!({"kind":"runner","context":"GitLab Runner 排隊超標","question":"依目前的排隊、可用和離線數量，說明狀態及下一步。","sources":data,"required":["GitLab"]}),
        });
    }
    let (c, round, s) = pending_case(b)?;
    let following = s.turns.last().is_some_and(|v| v.sop);
    if let Some(intent) = manual_intent(&s.question, following) {
        return Some(sop_job(
            Target::Case(c.id.clone(), round.clone(), s.generation),
            vec![c.id.clone()],
            &s.question,
            intent,
        ));
    }
    Some(Job {
        manual: None,
        target: Target::Case(c.id.clone(), round.clone(), s.generation),
        topics: vec![c.id.clone()],
        input: json!({"kind":if c.alert{"alert"}else{"ticket"},"context":format!("{} {} {}",c.id,c.title,c.description),"question":s.question,"required":required(c),"sources":data}),
    })
}
// The finding stays in the original text field. Only a grounded worker can
// add advice. It is display text and never becomes an action or a new prompt.
#[derive(Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Advice {
    pub gap: String,
    pub next: String,
}

// Live views cannot become numbered references.
#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
enum ReadQuery {
    CaseStatus,
    FirstTask,
    UnfinishedEdits,
    Investigations,
    ReturnView,
    #[serde(untagged)]
    List(workspace::Query),
}

#[derive(Clone, Deserialize)]
struct Reply {
    #[serde(default)]
    advice: Option<Advice>,
    #[serde(default)]
    query: Option<ReadQuery>,
    answer: String,
    draft: String,
    evidence: Vec<String>,
}
struct Runtime {
    child: Child,
    reader: BufReader<ChildStdout>,
}
impl Runtime {
    fn launch() -> Option<Self> {
        let root = crate::profile::current().root();
        let mut child = Command::new(root.join("node"))
            .current_dir(root)
            .env_clear()
            .args(["-e", include_str!("model.cjs")])
            .arg("subscription")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .ok()?;
        let reader = BufReader::new(child.stdout.take()?);
        Some(Self { child, reader })
    }
    fn run(&mut self, input: &Value, delegated: &dyn Fn()) -> Option<Reply> {
        validate(input).ok()?;
        writeln!(self.child.stdin.as_mut()?, "{input}").ok()?;
        let mut line = String::new();
        self.reader.read_line(&mut line).ok()?;
        if line.trim_end() == r#"{"event":"delegated"}"# {
            if input["kind"] != "chat" {
                return None;
            }
            delegated();
            line.clear();
            self.reader.read_line(&mut line).ok()?;
        }
        let v: Value = serde_json::from_str(&line).ok()?;
        validate(&v).ok()?;
        let r: Reply = serde_json::from_value(v).ok()?;
        (!r.answer.is_empty() && (input["kind"] != "ticket" || !r.draft.is_empty())).then_some(r)
    }
}
impl Drop for Runtime {
    fn drop(&mut self) {
        drop(self.child.stdin.take());
        let _ = self.child.wait();
    }
}
const ERROR: &str = "無法取得查證結果。請檢查來源資料後重試。";
fn finish(b: &mut Board, j: &Job, result: Option<Reply>, t: u64) {
    if let Target::Chat(id) = j.target {
        if b.model.chat_id != id || b.model.question.is_empty() {
            return;
        }
        if dispatch::expire_scope(b, t) {
            return;
        }
    }
    if let Target::Case(id, round, generation) = &j.target {
        if !b
            .cases
            .get(id)
            .and_then(|c| c.sessions.get(round))
            .is_some_and(|s| s.state == "running" && s.generation == *generation)
        {
            return;
        }
    }
    let dispatched = !progress::hidden(&b.model.progress);
    let stale_preview = progress::finish(b, j, t)
        || (matches!(j.target, Target::Chat(_)) && !ticket::current(b, t));
    // Once a Ticket is reserved, neither an ungrounded answer nor a list query
    // may masquerade as the result of its investigation.
    let result = if matches!(j.target, Target::Chat(_)) && ticket::executing(b).is_some() {
        result.filter(|reply| dispatched && reply.query.is_none() && !reply.evidence.is_empty())
    } else {
        result
    };
    // Read-only query decisions never reuse a stale model snapshot or invoke actions.
    if let Target::Chat(id) = &j.target {
        if b.model.subscription {
            if let Some(query) = result.as_ref().and_then(|v| v.query) {
                let scoped = b.model.scope.is_some();
                let (q, sent) = b.model.end_chat(t, false);
                // A single-ticket lookup can only use the operator's binding.
                // A broader workspace view must never expand that scope.
                let named = sent.as_ref().is_some_and(|s| !s.cases.is_empty())
                    || crate::agent::mentions_ticket(&q);
                match query {
                    ReadQuery::CaseStatus => control::model_case_status(b, &q, sent.as_ref(), t),
                    _ if scoped || named => {
                        b.model.status = "未取得案件查證".into();
                        let text = match query {
                            ReadQuery::FirstTask => "這次提問已指定案件。若要從全部待辦選出一件，請在一般對話輸入「優先建議」。",
                            ReadQuery::UnfinishedEdits => "這次提問已指定案件。若要查看目前視窗的所有編輯，請在一般對話輸入「未完成編輯」。",
                            ReadQuery::Investigations => "這次提問已指定案件。若要查看全部進行中的調查，請在一般對話輸入「調查清單」。",
                            ReadQuery::ReturnView => "這次提問已指定案件。若要查看全部可轉回的工單，請在一般對話輸入「轉回清單」。",
                            _ => "這次提問已指定案件。如需列出全部工作，請在一般對話輸入「工作總覽」。",
                        };
                        b.agent.say(t, &q, "未取得案件查證", text.into(), vec![]);
                    }
                    ReadQuery::FirstTask => {
                        b.model.status = "已更新優先建議".into();
                        control::first_task(b, &q, t);
                    }
                    ReadQuery::UnfinishedEdits => {
                        b.model.status = "已開啟未完成編輯".into();
                        control::unfinished_edits(b, &q, t);
                    }
                    ReadQuery::Investigations => {
                        b.model.status = "已更新進行中調查".into();
                        control::investigations(b, &q, t);
                    }
                    ReadQuery::ReturnView => {
                        b.model.status = "已更新轉回清單".into();
                        control::return_view(b, &q, t);
                    }
                    ReadQuery::List(list) => {
                        b.model.status = "已更新工作清單".into();
                        workspace::show(b, &q, list, t);
                    }
                }
                progress::attach_reply(b, *id, sent);
                return;
            }
        }
    }
    // A recovery or data gap can occur while a worker is running.
    let result = if stale_preview {
        Some(Reply {
            advice: None,
            query: None,
            answer: "查證期間資料已變更或來源不完整，已撤下先前資料。請核對最新狀態後再查證。"
                .into(),
            draft: String::new(),
            evidence: vec![],
        })
    } else if j.manual.is_some() {
        result
    } else if b.kuma.is_some() || b.model.company {
        let stale = dispatch::source_gap(b, &j.topics, t)
            || if j.topics.is_empty() {
                !ticket::native_mode(b)
                    && b.kuma
                        .as_ref()
                        .is_some_and(|state| j.input["sources"]["Uptime Kuma"] != state.summary())
            } else {
                j.topics.iter().any(|id| {
                    b.cases.get(id).is_none_or(|c| {
                        let (key, value) = crate::unified::evidence(b, c);
                        j.input["sources"][key] != value
                    })
                })
            };
        if stale {
            let assignment = b.model.company
                && j.topics
                    .iter()
                    .any(|id| b.cases.get(id).is_none_or(|c| !c.alert));
            if let Target::Case(id, round, _) = &j.target {
                // The generation check above excludes cancelled and recovered sessions.
                if let Some(s) = b.cases.get_mut(id).and_then(|c| c.sessions.get_mut(round)) {
                    s.state = "blocked".into();
                }
                let reason = if assignment {
                    "工單資料已變更或尚待確認"
                } else {
                    "監控資料已變更"
                };
                b.model.status = format!("{reason}，請重新查證");
                b.notice(format!("{id} 調查受阻，{reason}"));
                return;
            }
            Some(Reply {
                advice: None,
                query: None,
                answer: if assignment {
                    "查證期間工單資料已變更或尚待確認，已捨棄先前結果。請更新清單後再查證。"
                } else {
                    "查證期間監控狀態已更新，已捨棄先前結果。請查看主動巡檢的最新資料。"
                }
                .into(),
                draft: String::new(),
                evidence: vec![],
            })
        } else {
            result
        }
    } else {
        result
    };
    // A changed Harbor response invalidates a still-running release investigation.
    if let Target::Case(id, round, generation) = &j.target {
        if let Some(c) = b.cases.get(id) {
            if !c.closed
                && b.kuma.is_none()
                && !b.model.company
                && c.service != "GitLab"
                && c.sessions
                    .get(round)
                    .is_some_and(|s| s.generation == *generation && s.state == "running")
                && j.manual.is_none()
                && j.input["sources"]["Harbor"] != sources(b)["Harbor"]
            {
                return;
            }
        }
    }
    let ok = result.is_some();
    b.model.status = if ok {
        "上次調查成功"
    } else {
        "無法取得回覆"
    }
    .into();
    let r = result.unwrap_or_else(|| Reply {
        advice: None,
        query: None,
        answer: ERROR.into(),
        draft: String::new(),
        evidence: vec![],
    });
    match &j.target {
        Target::Chat(id) => {
            let cloud = b.model.subscription && j.manual.is_none();
            let retry = (cloud && b.model.claimed && !ok).then(|| crate::agent::Retry {
                scope: b.model.scope.clone(),
                prefixed: b.model.scope_prefixed,
                company: b.model.company,
            });
            let binding = b.model.ticket.take();
            let (q, sent) = b.model.end_chat(t, j.manual.is_some());
            // Candidate topics are not citations. A direct answer or failure
            // must not replace the last confirmed investigation.
            let topics = if cloud && r.evidence.is_empty() {
                Vec::new()
            } else {
                if ok && !sent.as_ref().is_some_and(|s| s.automatic) {
                    b.agent.recent = j.topics.clone();
                    b.agent.comparing = j.topics.len() > 1;
                }
                j.topics.clone()
            };
            let native = ticket::native_mode(b) && b.model.cloud_chat;
            let title = if native && binding.is_some() {
                if sent.as_ref().is_some_and(|s| s.automatic) {
                    "OpenCode · 自動初查"
                } else {
                    "OpenCode · Ticket 調查"
                }
            } else if native {
                if j.manual.is_some() {
                    "OpenCode · 公司 Skill"
                } else {
                    "OpenCode · 公司模型"
                }
            } else if j.manual.is_some() {
                if b.model.company {
                    "公司 Skill"
                } else {
                    "本機 SOP"
                }
            } else if cloud {
                if b.model.company {
                    "公司主 Agent"
                } else {
                    "OpenCode · ChatGPT 主 Agent"
                }
            } else {
                "平台"
            };
            let answer = if native && !ok {
                "OpenCode 未取得本輪可核對的工具證據。請確認 Skill、MCP 與授權後再查。".into()
            } else if b.model.company && !ok {
                "公司介面未取得有效結果，請核對設定、授權與連線。未改用其他模型。".into()
            } else if cloud && !ok {
                "訂閱查詢未取得有效回答。請核對 OpenCode 登入、模型權限及格式。已停止，不會自動重送。".into()
            } else {
                r.answer
            };
            let title = if j.manual.is_some() || (cloud && r.advice.is_none()) {
                title.to_owned()
            } else {
                format!("{} · {}", title, j.role())
            };
            b.agent.say(t, &q, &title, answer, topics);
            progress::attach_reply(b, *id, sent);
            if let Some(m) = b.agent.messages.last_mut() {
                m.retry = retry;
                m.sop = j.manual.is_some();
                m.advice = r.advice;
                m.evidence = r.evidence
            }
            ticket::settle(b, binding, t);
        }
        Target::Case(id, round, generation) => {
            let Some(c) = b.cases.get_mut(id) else { return };
            let Some(s) = c.sessions.get_mut(round) else {
                return;
            };
            if s.state != "running" || s.generation != *generation {
                return;
            }
            if c.closed {
                s.state = "cancelled".into();
                return;
            }
            if ok {
                s.state = "done".into();
                if j.manual.is_none() {
                    s.draft = r.draft;
                }
                s.turns.push(Turn {
                    automatic: false,
                    chat_message: None,
                    after_message: Some(b.agent.serial),
                    advice: r.advice,
                    sop: j.manual.is_some(),
                    time: t,
                    question: s.question.clone(),
                    answer: r.answer,
                    evidence: r.evidence,
                });
                b.notice(format!("查證完成 1 件 · {id}"))
            } else {
                s.state = "blocked".into();
                b.notice(format!("{id} 調查受阻，請重試"))
            }
        }
        Target::Runner(start) if b.watch.samples.first().is_some_and(|s| s.at == *start) => {
            b.model.runner = false;
            if b.watch.recovered.is_none() {
                b.watch.blocked = !ok;
                if ok {
                    b.watch.finding = r.answer
                }
            }
        }
        _ => {}
    }
}
// A live first observation can authorize one automatic request. Reopening
// an interrupted session or polling the same incident cannot recreate it.
pub fn schedule_event(b: &mut Board, id: &str, t: u64) {
    if b.model.company && !b.cases.get(id).is_some_and(|c| c.alert) {
        return;
    }
    let first = b.model.cloud_chat
        && b.cases
            .get(id)
            .is_some_and(|c| c.alert && c.severity > 0 && !c.sessions.contains_key("standard"));
    if b.schedule(id, "standard", "首次唯讀查證", t).is_ok() && first {
        if let Some(s) = b
            .cases
            .get_mut(id)
            .and_then(|c| c.sessions.get_mut("standard"))
        {
            s.new_alert = true;
            s.automatic_alert = true;
        }
    }
}
pub(crate) fn request_alert(b: &mut Board, id: &str, question: &str, t: u64) -> Result<(), String> {
    if !ticket::native_mode(b)
        || !b.model.opencode_approved
        || !b.model.cloud_chat
        || !b.cases.get(id).is_some_and(|c| c.alert && !c.closed)
        || b.unknown
        || !b.monitor_error.is_empty()
        || !b.kuma.as_ref().is_some_and(|k| k.fresh(b.sample, t))
        || !dispatch::within_ticket(b, id, question, t)
    {
        return Err("請先確認監控來源、告警範圍與 OpenCode 核准環境".into());
    }
    b.schedule(id, "standard", question, t)?;
    let s = b
        .cases
        .get_mut(id)
        .unwrap()
        .sessions
        .get_mut("standard")
        .unwrap();
    s.requested_alert = true;
    s.runtime = "OpenCode".into();
    Ok(())
}
fn claim(b: &mut Board, job: &Job) -> Result<bool, String> {
    if b.model.company
        && !job.topics.is_empty()
        && job.input["sources"]
            .as_object()
            .is_none_or(|s| s.is_empty())
    {
        return Ok(false);
    }
    let native = ticket::native_mode(b);
    // Consume the in-memory authorization before crossing the process boundary.
    if let Target::Case(id, round, generation) = &job.target {
        if b.model.cloud_chat
            && b.kuma.is_some()
            && round == "standard"
            && job.manual.is_none()
            && job.input["worker"] == "monitor"
        {
            let case = b.cases.get_mut(id).ok_or("事件已移除")?;
            if case.closed || !case.alert || case.severity == 0 {
                return Ok(false);
            }
            let s = case.sessions.get_mut(round).ok_or("調查已移除")?;
            if s.generation != *generation || s.state != "running" {
                return Err("調查已變更".into());
            }
            if (native && s.requested_alert) || (b.config.auto && s.new_alert) {
                s.requested_alert = false;
                s.new_alert = false;
                return Ok(true);
            }
        }
        return Ok(false);
    }
    if !matches!(job.target, Target::Chat(_))
        || !b.model.subscription
        || (job.manual.is_some() && !ticket::native_mode(b))
    {
        return Ok(false);
    }
    if dispatch::lost_scope(b) || job.target != Target::Chat(b.model.chat_id) {
        return Err("提問對象已變更，請重新確認".into());
    }
    if b.model.claimed || job.input["question"] != b.model.question {
        return Err("外部模型提問已處理".into());
    }
    b.model.claimed = true;
    progress::begin(b, job);
    Ok(true)
}
pub fn start(app: Arc<App>, hub: Arc<crate::native::Hub>) {
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_millis(300));
        let (pending, waiting) = {
            let Ok(b) = app.board.lock() else { continue };
            let t = now();
            let pending = next(&b, t);
            let waiting = pending.is_none() && ticket::waiting(&b, t);
            (pending, waiting)
        };
        let Some(mut job) = pending else {
            if waiting {
                let _ = app.change(|b| ticket::initial(b, now()));
            }
            continue;
        };
        let mut native_mode = false;
        let mut native_request = None;
        let mut cloud = false;
        let mut company_mode = false;
        if app
            .change(|b| {
                company_mode = b.model.company;
                cloud = claim(b, &job)?;
                if !next(b, now()).is_some_and(|current| {
                    current.target == job.target
                        && current.input["question"] == job.input["question"]
                        && current.input["sources"] == job.input["sources"]
                }) {
                    return Err("任務已變更".into());
                }
                progress::accepted(b, &job);
                native_mode = ticket::native_mode(b);
                if native_mode && cloud {
                    native_request = Some(analysis::Request::from_job(b, &job, now()));
                }
                b.model.status = if native_request.is_some() {
                    "OpenCode 調查中"
                } else if cloud {
                    if b.model.company {
                        "公司模型查證中"
                    } else {
                        "ChatGPT 查證中"
                    }
                } else {
                    "正在查詢"
                }
                .into();
                Ok(())
            })
            .is_err()
        {
            continue;
        }
        let automatic = cloud && matches!(job.target, Target::Case(..));
        if cloud {
            job.input["single"] = json!(true);
        }
        let delegated = |tool: Option<(&str, &str)>| {
            // The hand-off may create a Ticket session. Commit it before the worker returns.
            let _ = app.change(|board| {
                progress::delegated(board, &job, tool, now());
                Ok(())
            });
        };
        if let Some(request) = native_request {
            analysis::execute(&app, &hub, &job, request);
            continue;
        }
        let mut reply = if native_mode {
            // Source summaries and explicit local commands never call a model.
            platform::local(&job)
        } else if company_mode && (cloud || job.manual.is_some()) {
            // Recheck authorization before each request in a multi-step
            // company lookup. A cancelled coordinator must not start a child.
            let active = || {
                app.board.lock().is_ok_and(|b| {
                    job.target == Target::Chat(b.model.chat_id)
                        && b.model.claimed
                        && !b.model.question.is_empty()
                        && !dispatch::lost_scope(&b)
                        && !dispatch::source_gap(&b, &job.topics, now())
                        && ticket::current(&b, now())
                        && b.model.progress.as_ref().is_some_and(|p| !p.stale)
                })
            };
            company::execute(&job, &delegated, &active)
        } else if cloud {
            platform::execute(
                &job,
                &job.input["sources"],
                &platform::Platform,
                &platform::Subscription(&|| delegated(None)),
            )
        } else {
            platform::local(&job)
        };
        let fallback = automatic && reply.is_none();
        if fallback {
            reply = platform::local(&job);
            if let Some(r) = &mut reply {
                r.answer
                    .insert_str(0, "監控子 Agent 未取得有效回覆，已保留來源資料。\n");
            }
        }
        // A temporary SQLite failure must only retry committing this result.
        // Keep the original chat ID and never send another model request.
        let commit = |b: &mut Board| {
            if automatic && !fallback {
                if let Target::Case(id, round, generation) = &job.target {
                    if let Some(s) = b.cases.get_mut(id).and_then(|c| c.sessions.get_mut(round)) {
                        if s.state == "running" && s.generation == *generation {
                            if let Some(cfg) = &crate::profile::current().company {
                                s.runtime = "公司監控子 Agent".into();
                                s.model = cfg.model.clone();
                            } else {
                                s.runtime = "ChatGPT · 監控子 Agent".into();
                                s.model = "gpt-6.1-sol".into();
                            }
                        }
                    }
                }
            }
            finish(b, &job, reply.clone(), now());
            Ok(())
        };
        while app.change(commit).is_err() {
            std::thread::sleep(Duration::from_secs(1));
        }
    });
}
pub fn configure(s: &mut crate::domain::Session, generation: u64, q: &str) -> bool {
    s.generation = generation;
    s.actor = "值班 Agent".into();
    s.model.clear();
    s.runtime = "平台 · 來源摘要".into();
    let manual = manual_intent(q, s.turns.last().is_some_and(|v| v.sop)).is_some();
    if !manual {
        s.draft.clear();
    }
    manual
}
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
    fn case_turns_record_chat_order_within_one_second() {
        let t = now();
        let mut b = Board::default();
        b.config.onboarded = true;
        b.config.auto = false;
        prepare(&mut b, t);
        for (serial, round) in [(0, "standard"), (1, "standard"), (1, "personal")] {
            b.schedule("CI-3142", round, "重新查證", t).unwrap();
            let job = next(&b, t).unwrap();
            if serial == 1 && round == "standard" {
                ask(&mut b, "CI-3142 現況", t).unwrap();
                let chat = next(&b, t).unwrap();
                finish(&mut b, &chat, platform::local(&chat), t);
                let message = b.agent.messages.last().unwrap();
                assert_eq!((message.time, message.number), (t, serial));
            }
            finish(&mut b, &job, platform::local(&job), t);
            let turn = b.cases["CI-3142"].sessions[round].turns.last().unwrap();
            assert_eq!((turn.time, turn.after_message), (t, Some(serial)));
            let mut saved = json!(turn);
            assert!(serde_json::from_value::<Turn>(saved.clone()).unwrap() == *turn);
            saved.as_object_mut().unwrap().remove("after_message");
            let legacy: Turn = serde_json::from_value(saved.clone()).unwrap();
            assert_eq!(legacy.after_message, None);
            assert_eq!(json!(legacy), saved);
        }
    }
    #[test]
    fn subscription_is_single_use_and_never_queued_or_restored() {
        let t = now();
        let mut b = setup();
        let case = next(&b, t).unwrap();
        ask_subscription(&mut b, "工作總覽", t).unwrap();
        assert!(!b.model.subscription);
        ask_subscription(&mut b, "CI-3142 現況", t).unwrap();
        assert!(!claim(&mut b, &case).unwrap());
        assert!(ask_subscription(&mut b, "another", t).is_err());
        assert!(
            !serde_json::from_value::<State>(json!(b.model))
                .unwrap()
                .subscription
        );
        ask(&mut b, "本機追問", t).unwrap();
        let job = next(&b, t).unwrap();
        assert_eq!(job.input["single"], true);
        assert!(job.input["sources"].get("Harbor").is_none());
        assert!(claim(&mut b, &job).unwrap());
        assert!(claim(&mut b, &job).is_err());
        finish(&mut b, &job, None, t);
        assert!(!b.model.subscription);
        assert_eq!(b.model.question, "本機追問");
        let local = next(&b, t).unwrap();
        assert!(!claim(&mut b, &local).unwrap());
    }
    #[test]
    fn clipped_history_never_changes_build_numbers() {
        let line = format!("{}建置 842 成功", "資".repeat(111));
        assert!(!short(&line, 115).contains("建置 8"));
        assert!(short(&line, 115).ends_with('…'));
        assert_eq!(short("版本 42", 5), "版本 42");
    }
    #[test]
    fn direct_reply_has_no_inferred_case_links() {
        let mut b = setup();
        b.agent.recent = vec!["CI-3142".into()];
        ask_subscription(&mut b, "你好", 10).unwrap();
        let j = next(&b, 10).unwrap();
        assert!(!j.topics.is_empty());
        finish(
            &mut b,
            &j,
            Some(Reply {
                advice: None,
                query: None,
                answer: "你好".into(),
                draft: String::new(),
                evidence: vec![],
            }),
            11,
        );
        assert!(b.agent.messages.last().unwrap().topics.is_empty());
        assert_eq!(b.agent.recent, ["CI-3142"]);
    }
    #[test]
    fn sop_lookup() {
        let mut b = setup();
        let t = now();
        for q in ["幫我查sop", "請查 SOP"] {
            ask(&mut b, q, t).unwrap();
            let j = next(&b, t).unwrap();
            assert_eq!(j.input["required"], json!(["SOP"]));
            assert!(j.input["sources"]["SOP"]
                .as_str()
                .unwrap()
                .contains("SOP-STAGE-7"));
            let reply = j.sop_reply().unwrap();
            assert!(reply.answer.contains(STAGE_SOP));
            finish(&mut b, &j, Some(reply), t);
        }
        ask(&mut b, "還有嗎？", t).unwrap();
        let j = next(&b, t).unwrap();
        let reply = j.sop_reply().unwrap();
        assert!(reply.answer.contains("沒有收錄其他手冊"));
        finish(&mut b, &j, Some(reply), t);
        ask(&mut b, "Harbor 現況", t).unwrap();
        assert_eq!(next(&b, t).unwrap().input["kind"], "chat");
    }
    #[test]
    fn event_overrides_manual() {
        let mut b = setup();
        let t = now();
        ask(&mut b, "不用查 SOP，REL-4827 現在部署成功了嗎？", t).unwrap();
        let j = next(&b, t).unwrap();
        assert_eq!(j.input["kind"], "chat");
        assert_eq!(j.topics, ["REL-4827"]);
    }
    #[test]
    fn case_sop_lookup() {
        let mut b = setup();
        let t = now();
        for c in b.cases.values_mut() {
            c.sessions.clear();
        }
        b.model.runner = false;
        b.schedule("REL-4827", "standard", "重新查證", t).unwrap();
        let j = next(&b, t).unwrap();
        finish(
            &mut b,
            &j,
            Some(Reply {
                advice: None,
                query: None,
                answer: "下載失敗".into(),
                draft: "發布待確認".into(),
                evidence: vec!["Harbor 403".into()],
            }),
            t,
        );
        b.schedule("REL-4827", "standard", "Harbor SOP", t).unwrap();
        let j = next(&b, t).unwrap();
        let reply = j.sop_reply().unwrap();
        assert!(reply.answer.contains("沒有這個案件或服務的專用手冊"));
        finish(&mut b, &j, Some(reply), t);
        let s = &b.cases["REL-4827"].sessions["standard"];
        assert_eq!(s.state, "done");
        assert!(s.turns.last().unwrap().evidence[0].contains(STAGE_SOP));
        assert_eq!(s.draft, "發布待確認");
        b.schedule("REL-4827", "standard", "還有嗎？", t).unwrap();
        let j = next(&b, t).unwrap();
        let reply = j.sop_reply().unwrap();
        assert!(reply.answer.contains("沒有收錄其他手冊"));
        finish(&mut b, &j, Some(reply), t);
        b.schedule("REL-4827", "standard", "重新查證", t).unwrap();
        assert_eq!(next(&b, t).unwrap().input["kind"], "ticket");
    }
    #[test]
    fn bounded_memory_and_stale_jobs() {
        let mut b = setup();
        let t = now();
        let job = next(&b, t).unwrap();
        for i in 0..120 {
            let mut item = b.cases["CI-3142"].clone();
            item.id = format!("CI-{}", 6000 + i);
            item.opened = t;
            b.cases.insert(item.id.clone(), item);
            b.agent.say(t, "old", "old", "unrelated".into(), vec![]);
        }
        ask(&mut b, "CI-3142 上次怎麼了？", t).unwrap();
        let history = next(&b, t).unwrap();
        assert_eq!(history.topics, ["CI-3142"]);
        assert!(!history.input.to_string().contains("unrelated"));
        assert!(history.input["context"].as_str().unwrap().chars().count() <= 1200);
        finish(&mut b, &history, None, t);
        assert!(b.model.question.is_empty());
        assert!(b.agent.messages.last().unwrap().text.contains("無法"));
        let Target::Case(id, round, _) = &job.target else {
            panic!()
        };
        b.apply("cancel", id, round, t).unwrap();
        b.schedule(id, round, "重新查證", t).unwrap();
        finish(&mut b, &job, None, t);
        assert_eq!(b.cases[id].sessions[round].state, "running");
    }
    #[test]
    fn platform_history() {
        let mut b = setup();
        let t = now();
        let mut outputs = vec![];
        for restored in [false, true] {
            b.model.restored = restored;
            let mut j = next(&b, t).unwrap();
            while j.topics != ["REL-4827"] {
                finish(&mut b, &j, None, t);
                j = next(&b, t).unwrap()
            }
            let r = platform::local(&j).expect("platform investigation");
            println!("{} / {} / {:?}", r.answer, r.draft, r.evidence);
            assert!(!r.draft.is_empty());
            assert!(r
                .evidence
                .join(" ")
                .contains(if restored { "200" } else { "403" }));
            outputs.push((r.answer.clone(), r.draft.clone()));
            finish(&mut b, &j, Some(r), t);
            b.schedule("REL-4827", "standard", "重新查證", t).unwrap();
        }
        assert!(format!("{} {}", outputs[0].0, outputs[0].1).contains("403"));
        assert!(format!("{} {}", outputs[1].0, outputs[1].1).contains("成功"));
        assert_ne!(outputs[0].0, outputs[1].0);
        assert_ne!(outputs[0].1, outputs[1].1);
        ask(&mut b, "REL-4827 現在的 HTTP 狀態碼是多少？", t).unwrap();
        let j = next(&b, t).unwrap();
        let r = platform::local(&j).unwrap();
        println!("follow-up {}", r.answer);
        assert!(r.answer.contains("200"));
        finish(&mut b, &j, Some(r), t);
        for _ in 0..45 {
            b.agent.say(
                t,
                "其他案件",
                "GitLab",
                "值班操作".into(),
                vec!["CI-3142".into()],
            );
        }
        b.agent.reset();
        let dir = std::env::temp_dir().join(format!("ade-memory-{}-{}", std::process::id(), now()));
        std::fs::create_dir(&dir).unwrap();
        let path = dir.join("case.sqlite");
        crate::storage::load(&path).unwrap();
        crate::storage::save(&path, &mut b, None).unwrap();
        let mut b = crate::storage::load(&path).unwrap();
        std::fs::remove_dir_all(dir).unwrap();
        ask(
            &mut b,
            "REL-4827 第一次和最近一次讀取映像檔的 HTTP 狀態碼分別是多少？請依時間列出兩個數字。",
            t + 900,
        )
        .unwrap();
        let j = next(&b, t + 900).unwrap();
        let r = platform::local(&j).unwrap();
        println!("recall {}", r.answer);
        let history = j.input["context"].as_str().unwrap();
        assert!(history.contains("403") && history.contains("200"));
        assert!(r.answer.contains("200") && !r.answer.contains("403"));
    }
}

#[cfg(test)]
mod scenarios;
