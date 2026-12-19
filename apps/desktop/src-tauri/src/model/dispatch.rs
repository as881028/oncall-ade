// The coordinator owns routing. Workers never receive the Board or the chat transcript.
use super::*;

pub fn select_model(b: &mut Board, value: &str) -> Result<(), String> {
    if !b.model.question.is_empty() || !b.model.queued.is_empty() {
        return Err("請等目前問題與佇列完成後再切換對話模式".into());
    }
    b.model.cloud_chat = match value {
        "platform" => false,
        "company" if b.model.company => true,
        "subscription" if !b.model.company => true,
        _ => return Err("未知的對話模式".into()),
    };
    Ok(())
}

pub fn submit(b: &mut Board, q: &str, t: u64) -> Result<(), String> {
    if b.model.cloud_chat {
        ask_subscription(b, q, t)
    } else {
        ask(b, q, t)
    }
}

pub(super) fn mentions(q: &str, id: &str) -> bool {
    q.split(|c: char| !c.is_ascii_alphanumeric() && c != '-' && c != '_')
        .any(|s| s.eq_ignore_ascii_case(id))
}

pub(super) fn check_scope(b: &Board, q: &str) -> Result<(), String> {
    let mut ids = std::collections::BTreeSet::new();
    for token in q.split(|c: char| !c.is_ascii_alphanumeric() && c != '-' && c != '_') {
        let key = token.to_ascii_uppercase();
        if let Some(c) = b.cases.get(&key) {
            if !control::visible(c) {
                return Err("找不到可見的案件".into());
            }
            ids.insert(key);
        } else if let Some((prefix, suffix)) = key.rsplit_once('-') {
            if !suffix.is_empty()
                && suffix.bytes().all(|v| v.is_ascii_digit())
                && b.cases
                    .keys()
                    .any(|id| id.rsplit_once('-').is_some_and(|(p, _)| p == prefix))
            {
                return Err("找不到指定單號，請核對後再提問".into());
            }
        }
    }
    if ids.len() > 3 {
        return Err("一次最多比較三件，請縮小範圍".into());
    }
    Ok(())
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
        return Some(job);
    }
    let worker = match job.target {
        Target::Runner(_) => "monitor",
        Target::Chat(_) if b.unified && job.topics.len() > 1 => "correlation",
        _ if b.kuma.is_some() && !b.unified => "monitor",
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
mod tests {
    use super::*;
    fn setup() -> Board {
        let mut b = Board::default();
        b.config.onboarded = true;
        prepare(&mut b, now());
        b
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
        assert!(b
            .agent
            .messages
            .last()
            .unwrap()
            .text
            .contains("共用 KUMA-1"));
        submit(&mut b, "LAB-804 調查現況", t + 2).unwrap();
        let j = next(&b, t + 2).unwrap();
        assert_eq!(j.input["worker"], "correlation");
        assert_eq!(j.input["sources"].as_object().unwrap().len(), 2);
        assert!(j.input["sources"].get("Uptime Kuma KUMA-1").is_some());
        assert!(j.input["sources"].get("Jira LAB-804").is_some());
        assert!(!j.input.to_string().contains("another"));
        assert_eq!(b.model.generation, 2);
    }
}
