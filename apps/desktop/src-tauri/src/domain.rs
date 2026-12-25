use crate::adapters::*;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Default, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Case {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_check: Option<crate::model::recovery::Check>,
    // Only a new event in this preview session can request an initial dispatch.
    #[serde(skip)]
    pub(crate) preview_assignment: bool,
    pub observation: crate::observation::Observation,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub update: Option<crate::model::changes::Update>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub prompt: Option<crate::attention::Prompt>,
    pub review: crate::review::Review,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub contact: Option<crate::review::Contact>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub follow_result: Option<crate::model::follow::Outcome>,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub source_version: String,
    // The last substantive revision before the operator's public replies.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reply_base: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reply_comment: Option<crate::unified::ReplyComment>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) assignment_comment: Option<crate::model::company::assigned::AssignmentComment>,
    // Identifies one uninterrupted opportunity to read the public comment.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub comment_epoch: Option<u64>,
    pub unlisted: bool,
    pub signal: Option<crate::unified::Signal>,
    pub kuma_id: u64,
    pub id: String,
    pub title: String,
    pub assignee: String,
    pub service: String,
    pub env: String,
    pub team: String,
    pub opened: u64,
    pub updated: u64,
    pub closed: bool,
    // Relative ordering when the coordinator and monitor both report in one second.
    pub closed_after_message: u64,
    pub alert: bool,
    pub severity: u8,
    pub description: String,
    pub sources: Vec<String>,
    pub previous: String,
    pub related: String,
    // Preserve existing SQLite snapshots without creating new notes.
    #[serde(rename = "draft", skip_serializing_if = "String::is_empty")]
    pub legacy_draft: String,
    pub sessions: BTreeMap<String, Session>,
    pub changed: bool,
    pub comparison: String,
}
// A receipt or failed attempt is visible after restart but cannot serve as a Turn.
#[derive(Clone, PartialEq, Serialize, Deserialize)]
pub struct InvestigationIssue {
    // A delivered answer can still lack verified evidence. Do not offer
    // recovery or a failed-request status just because adoption failed.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub received: bool,
    pub summary: String,
    pub text: String,
    pub chat_message: Option<u64>,
}
#[derive(Default, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Session {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub issue: Option<InvestigationIssue>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub agent_dispatch: bool,
    pub draft: String,
    pub generation: u64,
    #[serde(skip)]
    pub new_alert: bool,
    #[serde(skip)]
    pub requested_alert: bool,
    #[serde(skip)]
    pub automatic_alert: bool,
    pub partial: String,
    pub events: Vec<String>,
    pub budget: u64,
    #[serde(skip)]
    pub stream: Option<Turn>,
    pub actor: String,
    pub model: String,
    pub runtime: String,
    pub id: String,
    pub skill: String,
    pub state: String,
    pub started: u64,
    pub due: u64,
    pub tries: u8,
    pub turns: Vec<Turn>,
    pub question: String,
}
#[derive(Clone, PartialEq, Serialize, Deserialize)]
pub struct Turn {
    #[serde(
        default,
        skip_serializing_if = "Vec::is_empty",
        deserialize_with = "crate::native::historical_records"
    )]
    pub(crate) provenance: Vec<crate::native::HistoricalEvidence>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub(crate) automatic: bool,
    // Link the durable case result to its one visible chat answer, even in the same second.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub chat_message: Option<u64>,
    // Chat serial at completion resolves equal timestamps. Old turns have no ordering hint.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub after_message: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub advice: Option<crate::model::Advice>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub sop: bool,
    pub time: u64,
    pub question: String,
    pub answer: String,
    pub evidence: Vec<String>,
}
#[derive(Default, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Board {
    // Committed separately from every workspace snapshot, event and IPC export.
    #[serde(skip)]
    pub(crate) saved_replies: BTreeMap<String, std::sync::Arc<crate::model::final_text::Saved>>,
    // The local OpenCode binding never goes to the WebView, model or feedback endpoint.
    #[serde(skip)]
    pub(crate) investigations: crate::native::Book,
    #[serde(skip)]
    pub(crate) unconfirmed: crate::model::company::assigned::Cache,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub assignments: Option<crate::model::company::assigned::Status>,
    // Derived only for the WebView. The configured host never leaves the profile.
    #[serde(skip_deserializing, skip_serializing_if = "std::ops::Not::not")]
    pub(crate) can_open_jira: bool,
    pub unified: bool,
    // Revoke outstanding local previews even if the source recovers in flight.
    #[serde(skip)]
    pub comment_epoch: u64,
    pub kuma: Option<crate::kuma::State>,
    pub model: crate::model::State,
    pub agent: crate::agent::Agent,
    pub watch: crate::watch::Watch,
    pub demo_outage: bool,
    pub demo_assignment: u64,
    pub occurrence: BTreeMap<String, String>,
    pub cases: BTreeMap<String, Case>,
    pub config: Config,
    pub jira_at: u64,
    pub failures: u32,
    pub sample: u64,
    pub jira_error: String,
    pub monitor_error: String,
    pub next_jira: u64,
    pub next_monitor: u64,
    pub last_check: u64,
    pub source_checks: BTreeMap<String, String>,
    pub source_times: BTreeMap<String, u64>,
    pub unknown: bool,
    #[serde(skip)]
    pub notifications: Vec<String>,
    pub notices: Vec<String>,
    pub notice_times: Vec<u64>,
    pub sequence: u64,
    pub report: serde_json::Value,
    pub pending: Vec<serde_json::Value>,
    pub cursor: i64,
    pub acknowledged: Vec<String>,
    pub history: Vec<serde_json::Value>,
    pub feedback_error: String,
    pub audit: Vec<String>,
    pub cleared: Vec<String>,
    pub first_poll: u64,
    pub journal: Vec<String>,
}
#[derive(Clone, PartialEq, Serialize, Deserialize)]
pub struct Config {
    #[serde(default)]
    pub native: bool,
    #[serde(default)]
    pub notify_completed: bool,
    #[serde(default)]
    pub advanced_ui: bool,
    #[serde(default)]
    pub short_budget: bool,
    pub ai: bool,
    pub logs: bool,
    pub auto: bool,
    pub scenario: String,
    pub jira: String,
    pub skill: String,
    pub onboarded: bool,
    pub team: String,
    pub feedback: bool,
}
impl Default for Config {
    fn default() -> Self {
        Self {
            native: false,
            notify_completed: false,
            advanced_ui: false,
            short_budget: false,
            ai: true,
            logs: true,
            auto: true,
            scenario: "alert".into(),
            jira: "ok".into(),
            skill: "training-1".into(),
            onboarded: false,
            team: "平台".into(),
            feedback: false,
        }
    }
}
impl Board {
    pub fn notice(&mut self, msg: String) {
        self.notifications.push(msg.clone());
        self.notice_times.insert(0, crate::now());
        self.notice_times.truncate(12);
        self.notices.insert(0, msg);
        self.notices.truncate(12)
    }
    pub fn queue(&mut self, id: &str, kind: &str, time: u64, data: serde_json::Value) {
        self.sequence += 1;
        self.pending.push(serde_json::json!({"key":format!("{}-{}",time,self.sequence),"id":id,"kind":kind,"time":time,"data":data}));
    }
    pub fn sync(&mut self, source: &impl Jira, now: u64) {
        if self.model.enabled {
            self.jira_at = now;
            self.next_jira = now + 60;
            return;
        }
        let mut all = vec![];
        for page in 0..100 {
            match source.page(&self.config.jira, page, now) {
                Ok((rows, last)) => {
                    all.extend(rows);
                    if !last {
                        continue;
                    }
                    for row in all {
                        if self.cleared.contains(&row.id) {
                            continue;
                        }
                        if let Some(old) = self.cases.get_mut(&row.id) {
                            old.assignee = row.assignee.clone();
                            if row.updated > old.updated {
                                old.updated = row.updated;
                                old.title = row.title;
                                old.changed = true;
                            }
                        } else {
                            self.cases.insert(row.id.clone(), row);
                        }
                    }
                    self.failures = 0;
                    self.jira_at = now;
                    self.next_jira = now + 60;
                    self.jira_error.clear();
                    return;
                }
                Err((reason, after)) => {
                    self.jira_error = reason.into();
                    self.next_jira = now
                        + if after > 0 {
                            after
                        } else {
                            self.failures = (self.failures + 1).min(6);
                            5 * (1 << self.failures)
                        };
                    return;
                }
            }
        }
        self.jira_error = "缺頁，保留前次清單".into();
        self.next_jira = now + 60;
    }
    pub fn monitor(&mut self, source: &impl Monitor, now: u64) {
        self.next_monitor = now + 300;
        if self.first_poll == 0 {
            self.first_poll = now
        }
        let mut new = 0;
        let mut updates = vec![];
        let mut recovered = vec![];
        let mut valid = 0;
        let env = source.environment();
        let sampled = source.sampled_at(now);
        // Keep existing stage case IDs and stored source keys compatible.
        let scoped = |key: &str| {
            if env == "stage" {
                key.to_owned()
            } else {
                format!("{env}:{key}")
            }
        };
        for name in ["Grafana", "Prometheus"] {
            let key = scoped(name);
            let stale = self
                .source_times
                .get(&key)
                .is_some_and(|last| sampled < *last);
            let result = if stale {
                Err(())
            } else {
                source.snapshot(name, &self.config.scenario, now)
            };
            let rows = match result {
                Ok(mut rows) => {
                    if self.model.enabled {
                        rows = if self.demo_outage {
                            vec![("HARBOR-DOWN".into(), 3)]
                        } else if self.model.restored {
                            vec![]
                        } else {
                            vec![("HARBOR-403".into(), 2)]
                        };
                    } else if self.demo_outage {
                        rows.push(("API-DOWN".into(), 3));
                    }
                    self.source_checks.insert(
                        key.clone(),
                        format!(
                            "{env} · api / pipeline · 完整 · {} 筆正式告警 · {now}",
                            rows.len()
                        ),
                    );
                    rows
                }
                Err(()) => {
                    let reason = match if stale {
                        "stale"
                    } else {
                        self.config.scenario.as_str()
                    } {
                        "stale" => "過期",
                        "denied" => "權限不足",
                        "missing" => "缺頁",
                        _ => "來源失聯",
                    };
                    self.source_checks.insert(
                        key.clone(),
                        format!("{env} · api / pipeline · {reason} · {now}"),
                    );
                    continue;
                }
            };
            valid += 1;
            self.source_times.insert(key, sampled);
            let rows: Vec<_> = rows
                .into_iter()
                .map(|(rule, level)| {
                    let rule = scoped(&rule);
                    let prev = self.occurrence.get(&rule).cloned().unwrap_or_default();
                    let id = if prev.is_empty() {
                        rule.clone()
                    } else if self.cases.get(&prev).is_some_and(|c| c.closed) {
                        format!("{rule}-{now}-{}", self.cases.len())
                    } else {
                        prev.clone()
                    };
                    self.occurrence.insert(rule, id.clone());
                    (id, level, prev)
                })
                .collect();
            for case in self.cases.values_mut().filter(|c| {
                c.env == env
                    && c.alert
                    && matches!(c.service.as_str(), "api" | "Harbor")
                    && !c.closed
            }) {
                if !rows.iter().any(|(id, _, _)| *id == case.id) {
                    case.sources.retain(|v| v != name)
                }
            }
            let preview = self.config.jira == "preview";
            for (rule, level, previous) in rows {
                // The two fixture sources explicitly map the same occurrence to the same key.
                let c = self.cases.entry(rule.clone()).or_insert_with(|| {
                    new += 1;
                    Case {
                        id: rule.clone(),
                        previous,
                        title: if rule.starts_with("HARBOR-DOWN") {
                            "Harbor 健康檢查失敗"
                        } else if rule.starts_with("HARBOR-403") {
                            "Harbor 拒絕讀取 release-42"
                        } else if rule.ends_with("API-DOWN") || rule.starts_with("API-DOWN-") {
                            "付款 API 健康檢查失敗"
                        } else if preview {
                            "付款 API 延遲超過門檻"
                        } else {
                            "API 延遲超過正式告警門檻"
                        }
                        .into(),
                        description: "請查看這次告警的監控結果。".into(),
                        alert: true,
                        service: if self.model.enabled { "Harbor" } else { "api" }.into(),
                        env: env.into(),
                        team: "平台".into(),
                        opened: sampled,
                        severity: level,
                        ..Default::default()
                    }
                });
                if !c.sources.iter().any(|s| s == name) {
                    c.sources.push(name.into())
                }
                if level > c.severity {
                    updates.push(format!("{} 嚴重度升級", c.id));
                    c.severity = level
                }
                c.updated = now;
            }
        }
        self.monitor_error = match valid {
            2 => "",
            1 => "部分來源失聯，保留未確認事件",
            _ => "查詢失敗或資料過期，無法確認恢復",
        }
        .into();
        if valid > 0 {
            self.sample = now;
            self.unknown = false
        } else {
            self.unknown = now.saturating_sub(if self.sample > 0 {
                self.sample
            } else {
                self.first_poll
            }) > 900
        }
        if self.unknown {
            for svc in ["api", "pipeline"] {
                if self.cases.values().any(|c| {
                    c.env == env && c.id.starts_with("GAP-") && !c.closed && c.service == svc
                }) {
                    continue;
                }
                let key = format!("GAP-{svc}-{now}-{}", self.cases.len());
                if !self.cases.contains_key(&key) {
                    new += 1;
                    self.cases.insert(
                        key.clone(),
                        Case {
                            id: key,
                            title: "資料中斷，服務狀態未知".into(),
                            alert: true,
                            service: svc.into(),
                            team: if svc == "api" { "平台" } else { "交付" }.into(),
                            env: env.into(),
                            opened: now,
                            updated: now,
                            sources: vec!["資料中斷".into()],
                            ..Default::default()
                        },
                    );
                }
            }
        }
        for c in self
            .cases
            .values_mut()
            .filter(|c| c.env == env && c.alert && !c.closed)
        {
            if c.id.starts_with("GAP-") && valid > 0 {
                c.sources.clear()
            }
            if c.sources.is_empty() {
                c.closed = true;
                c.closed_after_message = self.agent.serial;
                c.updated = now;
                updates.push(format!("{} 已恢復", c.id));
                recovered.push(c.id.clone())
            }
        }
        // Recovery in a local investigation workspace is not a feedback submission.
        if !self.model.enabled {
            for id in recovered {
                self.queue(&id, "closed", now, serde_json::json!(true))
            }
        }
        if new > 0 {
            self.notice(format!("本輪 {new} 件新事件，請查看調查進度"))
        }
        for msg in updates {
            self.notice(msg)
        }
    }
    pub fn schedule(&mut self, id: &str, round: &str, q: &str, now: u64) -> Result<(), String> {
        if round == "standard" && crate::model::ticket::reserved(self, id) {
            return Err("主 Agent 正在處理這張 Ticket，請先查看進度".into());
        }
        self.start_session(id, round, q, now)
    }

    pub(crate) fn start_agent_session(&mut self, id: &str, now: u64) -> Result<(), String> {
        self.start_session(id, "standard", "重新查證", now)
    }

    fn start_session(&mut self, id: &str, round: &str, q: &str, now: u64) -> Result<(), String> {
        if !matches!(round, "standard" | "personal") {
            return Err("未知輪次".into());
        }
        check_text(q)?;
        if self.model.company
            && (!self.model.enabled
                || self
                    .cases
                    .get(id)
                    .is_some_and(|c| !crate::model::dispatch::source_current(self, c, now)))
        {
            return Err(crate::model::dispatch::ASSIGNMENT_GAP.into());
        }
        let case = self.cases.get_mut(id).ok_or("找不到案件")?;
        if case.unlisted {
            return Err("最近一次 Jira 未結清單未列出此工單，請先到來源核對".into());
        }
        if case.closed {
            return Err("案件已結束".into());
        }
        let session = case
            .sessions
            .entry(round.to_string())
            .or_insert_with(|| Session {
                id: if self.model.company || self.config.jira == "preview" {
                    format!("{id} · {round}")
                } else {
                    format!("demo:{id}:{round}")
                },
                actor: "demo".into(),
                model: "template-1".into(),
                runtime: "mock@1".into(),
                skill: if round == "personal" {
                    "personal-1".into()
                } else {
                    self.config.skill.clone()
                },
                ..Default::default()
            });
        if session.state == "running" {
            return Err("查證中".into());
        }
        let manual = if self.model.enabled {
            self.model.generation += 1;
            crate::model::configure(session, self.model.generation, q)
        } else {
            false
        };
        case.review = crate::review::Review {
            revision: case.review.revision + 1,
            ..Default::default()
        };
        session.new_alert = false;
        session.requested_alert = false;
        session.automatic_alert = false;
        session.agent_dispatch = false;
        session.issue = None;
        session.partial.clear();
        session.events.clear();
        session.stream = None;
        session.budget = if self.config.short_budget { 2 } else { 60 };
        session.started = now;
        session.due = now + 1;
        session.question = q.into();
        session.tries = 0;
        session.state = "running".into();
        if !manual {
            case.changed = false;
        }
        Ok(())
    }
    pub fn interrupt(&mut self) {
        for c in self.cases.values_mut() {
            for s in c.sessions.values_mut() {
                if s.state == "running" {
                    s.stream = None;
                    s.state = "interrupted".into()
                }
            }
        }
        self.next_jira = 0;
        self.next_monitor = 0;
        self.last_check = 0;
    }
    pub fn tick(&mut self, now: u64) {
        if self.kuma.is_some() || self.model.company {
            return;
        }
        if !self.config.onboarded {
            return;
        }
        self.watch_tick(now);
        if self.next_jira <= now {
            self.sync(&Demo, now)
        }
        if self.next_monitor <= now {
            self.monitor(&Demo, now)
        }
        if self.last_check == 0 || now >= self.last_check + 14400 {
            self.last_check = now;
            if self.config.skill == "training-1" {
                self.notice("有新版 Skill，可至設定檢查".into())
            }
        }
        if self.config.auto {
            let ids: Vec<_> = self
                .cases
                .values()
                .filter(|c| {
                    !c.closed
                        && !c.sessions.contains_key("standard")
                        && c.id != "PRACTICE-1"
                        && (if c.alert {
                            c.sources
                                .iter()
                                .any(|s| self.source_times.get(s) == Some(&now))
                                || c.id.starts_with("GAP-")
                        } else {
                            !c.preview_assignment
                                && c.assignee == "demo"
                                && self.jira_error.is_empty()
                        })
                })
                .map(|c| c.id.clone())
                .collect();
            for id in ids {
                let _ = self.schedule(&id, "standard", "首次唯讀查證", now);
            }
        }
        if !self.model.enabled {
            self.run_jobs(&Demo, now);
        } else {
            crate::model::follow::tick(self, now);
        }
    }
}
