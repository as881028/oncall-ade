// Preserve every source record. Only the first member of an incident owns auto-dispatch.
use crate::domain::{Board, Case};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

#[derive(Clone, PartialEq, Serialize, Deserialize)]
pub struct Signal {
    pub origin: String,
    pub symptom: String,
    pub owner: String,
}

pub fn root(c: &Case) -> &str {
    c.signal.as_ref().map_or(&c.id, |s| s.owner.as_str())
}

pub fn members<'a>(b: &'a Board, c: &Case) -> Vec<&'a Case> {
    let key = root(c);
    b.cases.values().filter(|v| root(v) == key).collect()
}

fn register(b: &mut Board, mut c: Case, origin: &str, symptom: &str, t: u64) {
    if let Some(old) = b.cases.get_mut(&c.id) {
        // Replayed IDs never move an existing incident to a different investigation.
        if old
            .signal
            .as_ref()
            .is_some_and(|s| s.origin == origin && s.symptom == symptom)
            && old.service == c.service
            && old.env == c.env
            && (old.unlisted
                || old.description != c.description
                || old.title != c.title
                || old.source_version != c.source_version)
        {
            old.unlisted = false;
            old.reply_base = None;
            old.reply_comment = c.reply_comment;
            old.source_version = c.source_version;
            old.description = c.description;
            old.title = c.title;
            old.updated = t;
            old.changed = true;
        }
        return;
    }
    let mut candidates = BTreeSet::new();
    if ![&c.service, &c.env, symptom, origin]
        .iter()
        .any(|v| v.trim().is_empty())
    {
        for prior in b.cases.values() {
            let Some(sig) = &prior.signal else { continue };
            if !prior.closed
                && !prior.unlisted
                && prior.id == sig.owner
                && sig.origin != origin
                && prior.env == c.env
                && prior.service == c.service
                && sig.symptom == symptom
                && prior.opened.abs_diff(c.opened) <= 900
                && !members(b, prior)
                    .iter()
                    .any(|m| m.signal.as_ref().is_some_and(|s| s.origin == origin))
            {
                candidates.insert(prior.id.clone());
            }
        }
    }
    let owner = if candidates.len() == 1 {
        candidates.pop_first().unwrap()
    } else {
        c.id.clone()
    };
    if owner != c.id {
        b.agent.say(
            t,
            "",
            "跨來源關聯",
            format!(
                "{} 與 {} 的服務、環境和異常類型相符，沿用 {} 的調查。根因仍待確認。",
                c.id, owner, owner
            ),
            vec![owner.clone(), c.id.clone()],
        );
    }
    c.signal = Some(Signal {
        origin: origin.into(),
        symptom: symptom.into(),
        owner,
    });
    c.sources = vec![origin.into()];
    b.cases.insert(c.id.clone(), c);
}

pub fn monitor(b: &mut Board, c: Case, name: &str, t: u64) {
    register(
        b,
        Case {
            env: "lab".into(),
            service: name.into(),
            ..c
        },
        "Uptime Kuma",
        "availability",
        t,
    );
}

#[derive(Default)]
pub enum Activity {
    #[default]
    Absent,
    OwnComment {
        from: String,
    },
    OtherPublic {
        from: String,
        at: u64,
        end: u64,
    },
    Other,
}

// A reason for this revision only. Never retain the author, text or event list.
#[derive(Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ReplyComment {
    pub(crate) from: String,
    pub(crate) through: String,
    registered: u64,
    pub(crate) at: u64,
}
impl ReplyComment {
    pub(crate) fn current(&self, c: &Case, t: u64) -> bool {
        c.changed
            && !c.closed
            && !c.alert
            && !c.unlisted
            && crate::model::control::visible(c)
            && c.signal.as_ref().is_some_and(|s| s.origin == "Jira")
            && c.contact
                .as_ref()
                .is_some_and(|r| r.at == self.registered && r.next.is_none())
            && self.registered > 0
            && self.registered < self.at
            && self.at <= t
            && !self.from.is_empty()
            && self.from != self.through
            && self.through == c.source_version
    }
}

#[derive(Deserialize)]
pub struct Ticket {
    pub id: String,
    pub title: String,
    pub service: String,
    pub env: String,
    pub symptom: String,
    #[serde(default)]
    pub updated: String,
    // Created only by the verified Jira adapter, never by a generic observation.
    #[serde(skip)]
    pub activity: Activity,
}

impl Activity {
    // Compare against the cursor before register advances it. A poll can cover
    // changes on both sides of registration, and contact.at has second precision.
    pub(crate) fn reply_comment(
        &self,
        old: &Case,
        title: &str,
        updated: &str,
        t: u64,
    ) -> Option<ReplyComment> {
        let Activity::OtherPublic { from, at, end } = self else {
            return None;
        };
        let contact = old.contact.as_ref()?;
        if contact.next.is_none()
            || contact.at == 0
            || contact.at >= *at
            || *end > t
            || *from != old.source_version
            || old.unlisted
            || old.alert
            || old.closed
            || old.changed
            || old.title != title
            || !crate::model::control::visible(old)
        {
            return None;
        }
        Some(ReplyComment {
            from: from.clone(),
            through: updated.to_owned(),
            registered: contact.at,
            at: *at,
        })
    }

    // Only called after key, service, environment and symptom validation.
    pub(crate) fn apply_activity(
        &self,
        old: &mut Case,
        title: &str,
        updated: &str,
        t: u64,
    ) -> bool {
        // A later poll can correct an earlier activity report without advancing
        // the timestamp. An ordinary snapshot with no activity is not a correction.
        if let Some(reason) = &old.reply_comment {
            let replay = matches!(self, Activity::OtherPublic {from, at, ..}
                if *from == reason.from && *at == reason.at);
            if !matches!(self, Activity::Absent) && !replay {
                old.reply_comment = None;
            }
        }
        if old.reply_base.is_some()
            && old.source_version == updated
            && old.title == title
            && matches!(self, Activity::Other | Activity::OtherPublic { .. })
        {
            old.reply_base = None;
            old.changed = true;
            old.updated = t;
            return true;
        }
        let Activity::OwnComment { from } = self else {
            return false;
        };
        if *from != old.source_version
            || old.source_version.is_empty()
            || old.source_version == updated
            || old.closed
            || old.alert
            || old.unlisted
            || old.changed
            || old.title != title
            || !crate::model::control::visible(old)
            || (old.followup().is_none() && (old.review.at == 0 || old.review.draft.is_empty()))
        {
            return false;
        }
        // Advance the poll cursor, but keep the evidence, local deadline and
        // review revision stable even for back-to-back operator comments.
        let prior = std::mem::replace(&mut old.source_version, updated.to_owned());
        old.reply_base.get_or_insert(prior);
        true
    }
}
#[derive(Deserialize)]
pub struct Observation {
    pub origin: String,
    pub evidence: String,
    #[serde(flatten)]
    pub ticket: Ticket,
}
pub struct Sample {
    pub observations: Option<Vec<Observation>>,
    pub queue: Option<u32>,
    pub tickets: Result<Vec<Ticket>, &'static str>,
}
pub fn update(b: &mut Board, sample: Sample, t: u64) {
    let active = b
        .cases
        .values()
        .find(|c| !c.closed && c.signal.as_ref().is_some_and(|s| s.origin == "Grafana"))
        .map(|c| c.id.clone());
    match sample.queue {
        Some(n) => {
            b.source_times.insert("Grafana".into(), t);

            b.source_checks
                .insert("Grafana".into(), format!("Prometheus · lab 池排隊 {n} 件"));
            if n > 20 && active.is_none() {
                let id = format!("QUEUE-{t}-{}", b.cases.len());
                let alert = Case {
                    id,
                    service: "runner".into(),
                    env: "lab".into(),
                    alert: true,
                    severity: 2,
                    title: "Runner Queue 超標".into(),
                    description: format!("lab 池排隊 {n} 件，超過門檻 20 件"),
                    team: "平台".into(),
                    opened: t,
                    updated: t,
                    ..Default::default()
                };
                register(b, alert, "Grafana", "backlog", t);
            } else if n <= 20 {
                if let Some(key) = active {
                    let c = b.cases.get_mut(&key).unwrap();
                    c.closed = true;
                    c.updated = t;
                    c.closed_after_message = b.agent.serial;
                    b.model.follows.remove(&key);
                    for s in c.sessions.values_mut().filter(|s| s.state == "running") {
                        s.state = "cancelled".into();
                    }
                    b.notice(format!("{key} 已恢復"));
                }
            }
        }
        None => {
            b.source_checks
                .insert("Grafana".into(), "無有效樣本，保留事件".into());
            b.unknown = true;
        }
    }
    if sample.observations.is_none() {
        b.unknown = true;
        b.source_checks.insert(
            "observations".into(),
            "GitLab 與 Harbor 暫時無法查詢，保留上次觀測".into(),
        );
    } else {
        b.source_checks.remove("observations");
    }
    if let Some(rows) = sample.observations {
        for row in rows {
            let v = row.ticket;
            b.source_times.insert(row.origin.clone(), t);
            let c = Case {
                id: v.id,
                title: v.title,
                description: row.evidence,
                service: v.service,
                env: v.env,
                assignee: "demo".into(),
                opened: t,
                updated: t,
                team: "平台".into(),
                ..Default::default()
            };
            register(b, c, &row.origin, &v.symptom, t);
        }
    }
    // Do not silently keep a previous incident link when a key changes scope.
    let tickets = sample.tickets.and_then(|rows| {
        if rows.iter().any(|row| {
            b.cases.get(&row.id).is_some_and(|c| {
                c.service != row.service
                    || c.env != row.env
                    || !c
                        .signal
                        .as_ref()
                        .is_some_and(|s| s.origin == "Jira" && s.symptom == row.symptom)
            })
        }) {
            Err("Jira 工單關聯資料變更，請確認來源")
        } else {
            Ok(rows)
        }
    });
    match tickets {
        Ok(rows) => {
            b.jira_error.clear();
            b.jira_at = t;
            b.source_times.insert("Jira".into(), t);
            // A complete assigned-to-me search is not proof of closure or transfer.
            let listed: BTreeSet<_> = rows.iter().map(|r| r.id.as_str()).collect();
            for c in b.cases.values_mut().filter(|c| {
                !c.closed
                    && !c.alert
                    && !c.unlisted
                    && c.signal.as_ref().is_some_and(|s| s.origin == "Jira")
                    && !listed.contains(c.id.as_str())
            }) {
                c.unlisted = true;
                c.reply_base = None;
                c.reply_comment = None;
                c.changed = true;
                c.updated = t;
                b.model.follows.remove(&c.id);
                for session in c.sessions.values_mut().filter(|s| s.state == "running") {
                    session.state = "cancelled".into();
                }
            }
            for row in rows {
                if b.cases
                    .get_mut(&row.id)
                    .is_some_and(|c| row.activity.apply_activity(c, &row.title, &row.updated, t))
                {
                    continue;
                }
                if !b.cases.contains_key(&row.id) {
                    b.notice(format!("本輪 1 件新派單 · {}", row.id));
                }
                let ticket = Case {
                    reply_comment: b.cases.get(&row.id).and_then(|old| {
                        row.activity.reply_comment(old, &row.title, &row.updated, t)
                    }),
                    id: row.id,
                    source_version: row.updated,
                    title: row.title,
                    service: row.service,
                    env: row.env,
                    assignee: "demo".into(),
                    opened: t,
                    updated: t,
                    team: "平台".into(),
                    ..Default::default()
                };
                register(b, ticket, "Jira", &row.symptom, t);
            }
        }
        Err(reason) => b.jira_error = reason.into(),
    }
    if b.config.auto {
        let pending: Vec<_> = b
            .cases
            .values()
            .filter(|c| {
                !c.closed
                    && !c.unlisted
                    && root(c) == c.id
                    && c.sessions
                        .get("standard")
                        .is_none_or(|s| s.state == "interrupted")
                    && (c.kuma_id == 0 || b.kuma.as_ref().is_some_and(|k| k.down(c.kuma_id)))
            })
            .map(|c| c.id.clone())
            .collect();
        for id in pending {
            crate::model::schedule_event(b, &id, t);
        }
    }
}

pub fn evidence(b: &Board, c: &Case) -> (String, String) {
    let origin = c
        .signal
        .as_ref()
        .map_or("Uptime Kuma", |s| s.origin.as_str());
    let value = match origin {
        "Uptime Kuma" => b.kuma.as_ref().unwrap().evidence(c),
        "Grafana" => b.source_checks.get(origin).cloned().unwrap_or_default(),
        "Jira" if c.unlisted => "最近一次完整清單未列出此工單，無法確認目前指派或結案狀態。".into(),
        "Jira" if !b.jira_error.is_empty() => {
            format!("{}。上次回報：{}，目前狀態待確認。", b.jira_error, c.title)
        }
        "Jira" if b.model.company => {
            format!("來源更新時間 {} · {} · {}", c.updated, c.service, c.title)
        }
        "Jira" => format!(
            "{}，已指派，尚未確認結案。{}",
            c.title,
            if c.source_version.is_empty() {
                String::new()
            } else {
                format!(
                    " 來源更新時間 {}",
                    c.reply_base.as_ref().unwrap_or(&c.source_version)
                )
            }
        ),
        _ if b.source_checks.contains_key("observations") => {
            format!("上次觀測：{}，目前狀態待確認。", c.description)
        }
        _ => c.description.clone(),
    };
    (
        format!("{origin} {}", c.id),
        value.chars().take(320).collect(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    fn item(id: &str, at: u64) -> Case {
        Case {
            id: id.into(),
            opened: at,
            updated: at,
            service: "catalog".into(),
            env: "stage".into(),
            assignee: "demo".into(),
            ..Default::default()
        }
    }
    fn poll(b: &mut Board, at: u64) {
        // Replay the same assignment on every successful complete poll.
        let rows = b
            .cases
            .values()
            .filter_map(|c| {
                let sig = c.signal.as_ref()?;
                (sig.origin == "Jira" && !c.closed).then(|| Ticket {
                    id: c.id.clone(),
                    title: c.title.clone(),
                    service: c.service.clone(),
                    env: c.env.clone(),
                    symptom: sig.symptom.clone(),
                    updated: c.source_version.clone(),
                    activity: Activity::Absent,
                })
            })
            .collect();
        update(
            b,
            Sample {
                tickets: Ok(rows),
                queue: Some(1),
                observations: Some(vec![]),
            },
            at,
        );
    }
    #[test]
    fn reversed_delivery_duplicate_and_reload() {
        let mut b = Board::default();
        b.model.enabled = true;
        b.unified = true;
        register(&mut b, item("SUP-72", 100), "Jira", "availability", 100);
        poll(&mut b, 100);
        let mut alert = item("ALERT-92", 180);
        alert.alert = true;
        register(&mut b, alert.clone(), "Uptime Kuma", "availability", 180);
        poll(&mut b, 180);
        assert_eq!(root(&b.cases["ALERT-92"]), "SUP-72");
        assert_eq!(b.model.generation, 1);
        b.cases
            .get_mut("SUP-72")
            .unwrap()
            .sessions
            .get_mut("standard")
            .unwrap()
            .state = "done".into();
        let dir = std::env::temp_dir().join(format!(
            "ade-shared-{}-{}",
            std::process::id(),
            crate::now()
        ));
        std::fs::create_dir(&dir).unwrap();
        let file = dir.join("shared.sqlite");
        crate::storage::load(&file).unwrap();
        crate::storage::save(&file, &mut b, None).unwrap();
        let mut b = crate::storage::load(&file).unwrap();
        std::fs::remove_dir_all(dir).unwrap();
        register(&mut b, alert, "Uptime Kuma", "availability", 500);
        poll(&mut b, 500);
        assert_eq!(b.model.generation, 1);
        assert_eq!(members(&b, &b.cases["SUP-72"]).len(), 2);
        assert_eq!(b.agent.messages.len(), 1);
    }
    #[test]
    fn ambiguity_and_incomplete_evidence_do_not_suppress_dispatch() {
        for variant in [
            "other environment",
            "old",
            "incomplete",
            "different symptom",
            "another service",
            "ambiguous",
            "closed",
        ] {
            let mut b = Board::default();
            b.model.enabled = true;
            let mut a = item("T-1", 1);
            a.closed = variant == "closed";
            register(&mut b, a, "Jira", "availability", 1);
            let mut x = item("X-1", 2);
            let mut kind = "availability";
            match variant {
                "other environment" => x.env = "prod".into(),
                "old" => x.opened = 902,
                "incomplete" => x.service.clear(),
                "different symptom" => kind = "latency",
                "another service" => x.service = "api".into(),
                "ambiguous" => register(&mut b, item("T-2", 1), "Jira", kind, 1),
                _ => {}
            }
            register(&mut b, x, "Uptime Kuma", kind, 2);
            poll(&mut b, 3);
            assert_eq!(root(&b.cases["X-1"]), "X-1", "{variant}");
            assert!(
                b.cases["X-1"].sessions.contains_key("standard"),
                "{variant}"
            );
        }
    }
    #[test]
    fn queue_gap_recovery_and_recurrence() {
        let mut b = Board::default();
        b.model.enabled = true;
        let read = |queue| Sample {
            tickets: Err("限流"),
            queue,
            observations: None,
        };
        update(&mut b, read(Some(32)), 1);
        register(&mut b, item("SUP-5", 2), "Jira", "availability", 2);
        update(&mut b, read(None), 3);
        assert!(!b.cases.values().any(|c| c.closed));
        update(&mut b, read(Some(5)), 4);
        update(&mut b, read(Some(35)), 5);
        assert_eq!(b.cases.values().filter(|c| c.alert && !c.closed).count(), 1);
        assert_eq!(b.cases.values().filter(|c| c.alert && c.closed).count(), 1);
        assert!(!b.cases["SUP-5"].closed);
        assert_eq!(b.model.generation, 3);
    }
    #[test]
    fn acknowledged_review_does_not_reopen_on_an_unchanged_source_gap() {
        let mut b = Board::default();
        b.model.enabled = true;
        b.unified = true;
        let mut alert = item("ALERT-42", 1);
        alert.alert = true;
        register(&mut b, alert, "Grafana", "backlog", 1);
        register(&mut b, item("CI-42", 2), "GitLab", "backlog", 2);
        let previous = b.clone();
        b.cases.get_mut("ALERT-42").unwrap().closed = true;
        crate::reconcile_board(&previous, &mut b, 3, false);
        assert!(b.cases["CI-42"]
            .prompt
            .as_ref()
            .is_some_and(|p| p.kind == crate::attention::Kind::Review));
        crate::model::ask(&mut b, "異動摘要", 3).unwrap();
        let n = b.agent.messages.last().unwrap().number.to_string();
        crate::model::changes::acknowledge(&mut b, &n).unwrap();
        let baseline = b.model.update_seq;
        for (t, limited) in [(4, true), (5, true), (6, false)] {
            let previous = b.clone();
            b.jira_error = if limited { "429".into() } else { String::new() };
            let brief = crate::reconcile_board(&previous, &mut b, t, false).text();
            assert_eq!(b.cases["CI-42"].prompt.is_none(), limited);
            assert!(!brief.contains("待覆核"), "{brief}");
            assert!(b.cases["CI-42"].update.is_none());
            assert_eq!(b.model.update_seq, baseline);
        }
    }
    #[test]
    fn recovery_during_source_gap_never_invites_review() {
        let mut b = Board::default();
        b.model.enabled = true;
        b.unified = true;
        b.kuma = Some(Default::default());
        b.config.auto = false;
        let sample = |up| Some(crate::kuma::Rows::from([(7, ("orders".into(), Some(up)))]));
        crate::kuma::apply(&mut b, sample(false), 10);
        let mut ticket = item("SUP-7", 11);
        ticket.env = "lab".into();
        ticket.service = "orders".into();
        register(&mut b, ticket, "Jira", "availability", 11);
        crate::review::reconcile(&mut b, 11);
        assert_eq!(root(&b.cases["SUP-7"]), "KUMA-1");
        let prior = b.clone();
        // A successful monitor and a failed Jira poll commit together.
        crate::kuma::apply(&mut b, sample(true), 12);
        b.jira_error = "暫時無法查詢".into();
        let summary = crate::reconcile_board(&prior, &mut b, 12, false).text();
        assert!(summary.contains("恢復") && !summary.contains("待覆核"));
        assert!(b.cases["SUP-7"].prompt.is_none());
        assert!(b.cases["SUP-7"].review.reason.contains("不完整"));
        assert_eq!(
            b.agent.messages.len(),
            prior.agent.messages.len(),
            "A blocked recovery must not post a separate review invitation"
        );
        let prior = b.clone();
        b.jira_error.clear();
        let ready = crate::reconcile_board(&prior, &mut b, 13, false).text();
        assert_eq!(ready, "待覆核 1 件");
        let prior = b.clone();
        assert!(crate::reconcile_board(&prior, &mut b, 14, false)
            .text()
            .is_empty());
        assert_eq!(b.model.generation, 0);
        assert!(b.pending.is_empty());
    }
    #[test]
    fn recurring_alert_withdraws_all_live_return_advice() {
        let mut b = Board::default();
        b.model.enabled = true;
        b.unknown = false;
        let mut alert = item("A-9", 1);
        alert.alert = true;
        register(&mut b, alert, "monitor", "availability", 1);
        register(&mut b, item("SUP-9", 2), "tickets", "availability", 2);
        b.cases.get_mut("A-9").unwrap().closed = true;
        crate::review::reconcile(&mut b, 3);
        let revision = b.cases["SUP-9"].review.revision;
        let input = serde_json::json!({"revision":revision, "note":"實際操作成功"}).to_string();
        crate::review::confirm(&mut b, "SUP-9", &input, 4).unwrap();
        crate::review::reconcile(&mut b, 4);
        assert!(!b.cases["SUP-9"].review.draft.is_empty());
        let mut recurrence = item("A-10", 5);
        recurrence.alert = true;
        register(&mut b, recurrence, "monitor", "availability", 5);
        crate::review::reconcile(&mut b, 5);
        assert!(b.cases["SUP-9"].review.draft.is_empty());
        assert!(b.cases["SUP-9"].prompt.is_none());
        assert!(crate::review::confirm(&mut b, "SUP-9", &input, 6).is_err());
        assert!(!b.agent.messages.iter().any(|m| m.text.contains("可以轉回")));
        assert!(b.pending.is_empty() && !b.cases["SUP-9"].closed);
    }
    #[test]
    fn only_last_recovery_opens_review_for_visible_members() {
        let mut b = Board::default();
        b.model.enabled = true;
        b.unified = true;
        b.unknown = false;
        for (id, source) in [("ALERT-10", "monitor"), ("ALERT-11", "metrics")] {
            let mut alert = item(id, 1);
            alert.alert = true;
            register(&mut b, alert, source, "latency", 1);
        }
        for id in ["SUP-10", "SUP-11", "SUP-12"] {
            register(&mut b, item(id, 2), id, "latency", 2);
            assert_eq!(root(&b.cases[id]), "ALERT-10");
        }
        b.cases.get_mut("SUP-11").unwrap().assignee = "other".into();
        b.cases.get_mut("SUP-12").unwrap().closed = true;
        crate::review::reconcile(&mut b, 2);
        let before = b.clone();
        b.cases.get_mut("ALERT-10").unwrap().closed = true;
        let summary = crate::reconcile_board(&before, &mut b, 3, false).text();
        assert!(!summary.contains("待覆核"));
        assert!(b.cases["SUP-10"].review.reason.contains("未解除"));
        let before = b.clone();
        b.cases.get_mut("ALERT-11").unwrap().closed = true;
        let summary = crate::reconcile_board(&before, &mut b, 4, false).text();
        assert!(summary.contains("待覆核 1 件"));
        assert!(b.cases["SUP-10"].prompt.is_some());
        assert!(b.cases["SUP-11"].prompt.is_none() && b.cases["SUP-12"].prompt.is_none());
        assert!(b.model.generation == 0 && b.pending.is_empty());
    }
}
