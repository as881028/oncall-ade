// In-memory signals from the worker. The coordinator never
// supplies source values, ticket IDs, or progress text.
use super::*;
use std::collections::BTreeMap;

#[derive(Clone, PartialEq, Serialize)]
pub(crate) struct Progress {
    pub role: &'static str,
    pub readings: BTreeMap<String, String>,
    pub stale: bool,
    #[serde(skip)]
    topics: Vec<String>,
    #[serde(skip)]
    delegated: bool,
}
pub(super) fn hidden(p: &Option<Progress>) -> bool {
    !p.as_ref().is_some_and(|p| p.delegated)
}
fn owns(b: &Board, j: &Job) -> bool {
    b.model.subscription
        && b.model.claimed
        && !b.model.question.is_empty()
        && j.target == Target::Chat(b.model.chat_id)
        && j.input["question"] == b.model.question
}
pub(super) fn begin(b: &mut Board, j: &Job) {
    if !owns(b, j) {
        return;
    }
    // dispatch::next already dropped unselected sources and capped each value.
    let Ok(readings) = serde_json::from_value(j.input["sources"].clone()) else {
        return;
    };
    b.model.progress = Some(Progress {
        role: j.role(),
        topics: j.topics.clone(),
        readings,
        stale: false,
        delegated: false,
    });
}
// This callback is invoked by the actual worker adapter, never by an elapsed timer.
pub(super) fn delegated(b: &mut Board, j: &Job, tool: Option<(&str, &str)>, t: u64) {
    if !owns(b, j) {
        return;
    }
    let company = b.model.company;
    let Some(p) = b.model.progress.as_mut().filter(|p| !p.delegated) else {
        return;
    };
    if let Some((name, text)) = tool {
        if !company
            || p.readings.len() >= 8
            || check_text(name).is_err()
            || check_text(text).is_err()
        {
            return;
        }
        if !p.stale {
            p.readings.insert(format!("MCP {name}"), short(text, 320));
        }
    }
    if !p.stale
        && (p.readings.is_empty()
            || p.readings
                .iter()
                .any(|(k, v)| check_text(k).is_err() || check_text(v).is_err()))
    {
        return;
    }
    p.delegated = true;
    refresh(b, t);
}
impl Progress {
    fn valid(&self, b: &Board, t: u64) -> bool {
        if self.topics.iter().any(|id| {
            b.cases
                .get(id)
                .is_none_or(|c| !control::visible(c) || c.unlisted)
        }) {
            return false;
        }
        if let Some(state) = &b.kuma {
            // Compare only selected sources. Independent feeds may fail or
            // recover during a lookup without changing its evidence.
            if !state.fresh(b.sample, t)
                || (self.readings.contains_key("Uptime Kuma") && !b.monitor_error.is_empty())
            {
                return false;
            }
            let (_, mut selected) = incident_sources(b, self.topics.clone());
            if self.topics.is_empty() {
                selected.insert("Uptime Kuma".into(), json!(state.summary()));
            }
            return selected.len()
                == self
                    .readings
                    .keys()
                    .filter(|k| !k.starts_with("MCP "))
                    .count()
                && selected.iter().all(|(key, value)| {
                    self.readings
                        .get(key)
                        .is_some_and(|v| value.as_str().is_some_and(|s| short(s, 320) == *v))
                });
        }
        if b.model.company {
            return true;
        }
        let latest = sources(b);
        self.readings.iter().all(|(key, value)| {
            latest[key]
                .as_str()
                .is_some_and(|s| short(s, 320) == *value)
        })
    }
}
// Called inside the committed claim, after the host rechecked the target and inputs.
pub(super) fn accepted(b: &mut Board, j: &Job) {
    b.model.executing = match &j.target {
        Target::Case(id, round, generation) if round == "standard" => {
            Some((id.clone(), *generation))
        }
        _ => None,
    };
}

// Latch changes, including an outage that recovers before the final answer.
pub(crate) fn refresh(b: &mut Board, t: u64) {
    if let Some((id, generation)) = &b.model.executing {
        let same = b.cases.get(id).is_some_and(|c| {
            control::visible(c)
                && !c.unlisted
                && !c.closed
                && c.sessions
                    .get("standard")
                    .is_some_and(|s| s.state == "running" && s.generation == *generation)
        });
        if !same {
            b.model.executing = None;
        }
    }
    if !b.model.subscription || !b.model.claimed || b.model.question.is_empty() {
        b.model.progress = None;
    } else if b
        .model
        .progress
        .as_ref()
        .is_some_and(|p| !p.stale && !p.valid(b, t))
    {
        let p = b.model.progress.as_mut().unwrap();
        p.stale = true;
        p.readings.clear();
    }
}
pub(super) fn finish(b: &mut Board, j: &Job, t: u64) -> bool {
    if !owns(b, j) {
        return false;
    }
    refresh(b, t);
    b.model
        .progress
        .take()
        .is_some_and(|p| p.delegated && p.stale)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn executing_is_live_only_and_bound_to_an_accepted_standard_generation() {
        let t = now();
        let mut b = Board::default();
        b.config.onboarded = true;
        b.config.auto = false;
        prepare(&mut b, t);
        b.schedule("CI-3142", "standard", "重新查證", t).unwrap();
        let job = next(&b, t).unwrap();
        let generation = b.cases["CI-3142"].sessions["standard"].generation;
        assert!(b.model.executing.is_none());
        assert!(!claim(&mut b, &job).unwrap());
        accepted(&mut b, &job);
        refresh(&mut b, t);
        let marker = json!(["CI-3142", generation]);
        assert_eq!(json!(b.model)["executing"], marker);

        // A concurrent question doesn't mean the case worker released its job.
        dispatch::submit(&mut b, "CI-3142 目前進度", t).unwrap();
        refresh(&mut b, t);
        assert_eq!(json!(b.model)["executing"], marker);
        let dir = std::env::temp_dir().join(format!("ade-worker-{}-{t}", std::process::id()));
        std::fs::create_dir(&dir).unwrap();
        let file = dir.join("session.sqlite");
        crate::storage::load(&file).unwrap();
        crate::storage::save(&file, &mut b, None).unwrap();
        assert_eq!(json!(b.model)["executing"], marker);
        let raw: String = rusqlite::Connection::open(&file)
            .unwrap()
            .query_row("SELECT data FROM workspace WHERE id=1", [], |r| r.get(0))
            .unwrap();
        assert!(serde_json::from_str::<Value>(&raw).unwrap()["model"]
            .get("executing")
            .is_none());
        assert!(serde_json::from_value::<State>(json!(b.model))
            .unwrap()
            .executing
            .is_none());
        std::fs::remove_dir_all(dir).unwrap();

        for action in [
            "complete", "blocked", "cancel", "reassign", "retry", "unlist",
        ] {
            let mut trial = b.clone();
            let c = trial.cases.get_mut("CI-3142").unwrap();
            let session = c.sessions.get_mut("standard").unwrap();
            match action {
                "complete" => super::super::finish(&mut trial, &job, platform::local(&job), t),
                "blocked" => super::super::finish(&mut trial, &job, None, t),
                "cancel" => session.state = "cancelled".into(),
                "reassign" => c.assignee = "other".into(),
                "retry" => session.generation += 1,
                _ => c.unlisted = true,
            }
            refresh(&mut trial, t);
            assert!(trial.model.executing.is_none(), "{action}");
        }
        let chat = next(&b, t).unwrap();
        assert!(matches!(chat.target, Target::Chat(_)));
        accepted(&mut b, &chat);
        assert!(b.model.executing.is_none());
    }

    fn setup() -> (Board, Job) {
        let t = now();
        let mut b = Board::default();
        b.config.onboarded = true;
        prepare(&mut b, t);
        dispatch::select_model(&mut b, "subscription").unwrap();
        dispatch::submit(&mut b, "CI-3142 請查看排隊狀態", t).unwrap();
        let j = next(&b, t).unwrap();
        assert!(claim(&mut b, &j).unwrap());
        (b, j)
    }

    #[test]
    fn advice_persists_with_the_correct_answer_only() {
        let (mut b, j) = setup();
        let t = now();
        delegated(&mut b, &j, None, t);
        let mut r = platform::local(&j).unwrap();
        r.answer = "需要確認".into();
        r.advice = Some(Advice {
            gap: "缺少工作紀錄".into(),
            next: "核對先前的工作狀態".into(),
        });
        let evidence = r.evidence.clone();
        super::super::finish(&mut b, &j, Some(r), t + 1);
        b.agent
            .say(t + 2, "您好", "主 Agent", "你好".into(), vec![]);
        let dir = std::env::temp_dir().join(format!("ade-advice-{}-{t}", std::process::id()));
        std::fs::create_dir(&dir).unwrap();
        let file = dir.join("session.sqlite");
        crate::storage::load(&file).unwrap();
        crate::storage::save(&file, &mut b, None).unwrap();
        let mut saved = crate::storage::load(&file).unwrap();
        std::fs::remove_dir_all(dir).unwrap();
        let messages = &saved.agent.messages;
        let report = &messages[messages.len() - 2];
        assert_eq!(report.text, "需要確認");
        assert!(report.title.ends_with("案件查證"));
        assert_eq!(report.evidence, evidence);
        assert_eq!(report.advice.as_ref().unwrap().gap, "缺少工作紀錄");
        assert_eq!(report.advice.as_ref().unwrap().next, "核對先前的工作狀態");
        assert!(messages.last().unwrap().advice.is_none());
        assert!(json!(messages.last()).get("advice").is_none());
        assert!(saved.pending.is_empty());
        saved
            .agent
            .messages
            .iter_mut()
            .find_map(|m| m.advice.as_mut())
            .unwrap()
            .next = "查閱 PREV-123".into();
        saved.agent.forget("PREV-123");
        assert!(saved.agent.messages.iter().all(|m| m.advice.is_none()));
    }

    #[test]
    fn only_activated_child_shows_scoped_transient_data() {
        let (mut b, j) = setup();
        assert!(json!(&b.model).get("progress").is_none());
        let t = now();
        let count = b.agent.messages.len();
        let generation = b.model.generation;
        delegated(&mut b, &j, None, t);
        let view = json!(&b.model);
        let p = &view["progress"];
        assert_eq!(p["role"], "案件查證");
        assert_eq!(p["stale"], false);
        assert_eq!(p["readings"], j.input["sources"]);
        assert_eq!(p["readings"].as_object().unwrap().len(), 1);
        assert!(p["readings"]["GitLab"].as_str().unwrap().contains("42"));
        assert!(!p.to_string().contains("Harbor"));
        assert_eq!(b.agent.messages.len(), count);
        assert_eq!(b.model.generation, generation);
        let dir = std::env::temp_dir().join(format!("ade-progress-{}-{t}", std::process::id()));
        std::fs::create_dir(&dir).unwrap();
        let file = dir.join("temp.sqlite");
        crate::storage::load(&file).unwrap();
        crate::storage::save(&file, &mut b, None).unwrap();
        {
            let db = rusqlite::Connection::open(&file).unwrap();
            let data: String = db
                .query_row("SELECT data FROM workspace", [], |r| r.get(0))
                .unwrap();
            assert!(serde_json::from_str::<Value>(&data).unwrap()["model"]
                .get("progress")
                .is_none());
        }
        assert!(crate::storage::load(&file)
            .unwrap()
            .model
            .progress
            .is_none());
        std::fs::remove_dir_all(dir).unwrap();
        assert_eq!(json!(&b.model)["progress"], *p);
        dispatch::submit(&mut b, "優先處理", t).unwrap();
        assert_eq!(json!(&b.model)["progress"], *p);
        assert!(dispatch::submit(&mut b, "再問一次", t).is_err());
        super::super::finish(&mut b, &j, platform::local(&j), t + 5);
        assert!(b.model.progress.is_none() && b.model.question.is_empty());
        delegated(&mut b, &j, None, t + 6);
        assert!(b.model.progress.is_none());
    }
    #[test]
    fn stale_worker_cannot_publish_after_recovery() {
        let t = now();
        let mut b = Board::default();
        b.kuma = Some(Default::default());
        prepare(&mut b, t);
        let rows = |up| {
            Some(crate::kuma::Rows::from([(
                19,
                ("tickets".into(), Some(up)),
            )]))
        };
        crate::kuma::apply(&mut b, rows(false), t);
        dispatch::select_model(&mut b, "subscription").unwrap();
        dispatch::submit(&mut b, "KUMA-1 現況", t).unwrap();
        let j = next(&b, t).unwrap();
        assert!(claim(&mut b, &j).unwrap());
        delegated(&mut b, &j, None, t);
        assert_eq!(json!(&b.model)["progress"]["role"], "監控查證");
        assert!(!b.model.progress.as_ref().unwrap().stale);
        crate::kuma::apply(&mut b, rows(true), t + 1);
        refresh(&mut b, t + 1);
        let p = b.model.progress.as_ref().unwrap();
        assert!(p.stale && p.readings.is_empty());
        crate::kuma::apply(&mut b, rows(false), t + 2);
        let mut old = platform::local(&j).unwrap();
        old.advice = Some(Advice {
            gap: String::new(),
            next: "失效的建議".into(),
        });
        super::super::finish(&mut b, &j, Some(old), t + 3);
        let m = b.agent.messages.last().unwrap();
        assert!(m.advice.is_none());
        assert!(m.text.contains("已撤下") && m.evidence.is_empty() && m.topics.is_empty());
        assert!(b.model.progress.is_none());
    }
    #[test]
    fn one_gap_withdraws_a_worker_without_losing_unrelated_work() {
        let (mut b, j) = setup();
        let t = now();
        delegated(&mut b, &j, None, t);
        b.jira_error = "Jira 限流".into();
        b.demo_outage = true;
        refresh(&mut b, t);
        assert!(!b.model.progress.as_ref().unwrap().stale);
        b.cases.get_mut("CI-3142").unwrap().assignee = "other".into();
        refresh(&mut b, t);
        assert!(b.model.progress.as_ref().unwrap().stale);
        assert!(b.model.progress.as_ref().unwrap().readings.is_empty());
    }
    #[test]
    fn monitoring_readings_expire_without_a_new_poll() {
        let mut b = Board::default();
        let t = now();
        b.kuma = Some(Default::default());
        prepare(&mut b, t);
        crate::kuma::apply(
            &mut b,
            Some(crate::kuma::Rows::from([(
                7,
                ("build".into(), Some(false)),
            )])),
            t,
        );
        dispatch::select_model(&mut b, "subscription").unwrap();
        dispatch::submit(&mut b, "KUMA-1 現況", t).unwrap();
        let j = next(&b, t).unwrap();
        assert!(claim(&mut b, &j).unwrap());
        delegated(&mut b, &j, None, t);
        let expiry = t + 3600;
        refresh(&mut b, expiry);
        assert!(b.model.progress.as_ref().unwrap().stale);
        assert!(b.model.progress.as_ref().unwrap().readings.is_empty());
    }
    #[test]
    fn failed_and_read_only_requests_clear_progress() {
        for delegated_first in [true, false] {
            let (mut b, j) = setup();
            let result = if delegated_first {
                delegated(&mut b, &j, None, now());
                None
            } else {
                Some(Reply {
                    advice: None,
                    answer: "工作總覽".into(),
                    query: Some(ReadQuery::List(workspace::Query::Open)),
                    draft: String::new(),
                    evidence: vec![],
                })
            };
            super::super::finish(&mut b, &j, result, now());
            assert!(b.model.progress.is_none() && b.model.question.is_empty());
            assert!(b.agent.messages.last().unwrap().evidence.is_empty());
        }
    }
}
