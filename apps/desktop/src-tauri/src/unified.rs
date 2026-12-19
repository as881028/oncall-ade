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
            && (old.description != c.description || old.title != c.title)
        {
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

pub fn recover(b: &mut Board, key: &str, t: u64) {
    let Some(c) = b.cases.get(key) else { return };
    let tickets: Vec<_> = members(b, c)
        .into_iter()
        .filter(|m| !m.alert && !m.closed)
        .map(|m| m.id.clone())
        .collect();
    if !tickets.is_empty() {
        b.agent.say(
            t,
            "",
            "關聯工單待覆核",
            format!(
                "{key} 已恢復，請核對 {} 的影響是否解除。尚未結案或轉回。",
                tickets.join("、")
            ),
            tickets,
        );
    }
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

#[derive(Deserialize)]
pub struct Ticket {
    pub id: String,
    pub title: String,
    pub service: String,
    pub env: String,
    pub symptom: String,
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
                    recover(b, &key, t);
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
    match sample.tickets {
        Ok(rows) => {
            b.jira_error.clear();
            b.jira_at = t;
            b.source_times.insert("Jira".into(), t);
            for row in rows {
                if !b.cases.contains_key(&row.id) {
                    b.notice(format!("本輪 1 件新派單 · {}", row.id));
                }
                let ticket = Case {
                    id: row.id,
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
                    && root(c) == c.id
                    && c.sessions
                        .get("standard")
                        .is_none_or(|s| s.state == "interrupted")
                    && (c.kuma_id == 0 || b.kuma.as_ref().is_some_and(|k| k.down(c.kuma_id)))
            })
            .map(|c| c.id.clone())
            .collect();
        for id in pending {
            let _ = b.schedule(&id, "standard", "首次唯讀查證", t);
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
        "Jira" if !b.jira_error.is_empty() => {
            format!("{}。上次回報：{}，目前狀態待確認。", b.jira_error, c.title)
        }
        "Jira" => format!("{}，已指派，尚未確認結案。", c.title),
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
        update(
            b,
            Sample {
                tickets: Ok(vec![]),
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
}
