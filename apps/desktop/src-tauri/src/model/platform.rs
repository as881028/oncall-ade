// Only scoped jobs reach these adapters. No Board, credentials or write tools.
use super::*;

pub(super) trait SourceReader {
    fn read(&self, name: &str) -> Option<String>;
}

impl SourceReader for Value {
    fn read(&self, name: &str) -> Option<String> {
        self.get(name)?.as_str().map(str::to_owned)
    }
}

pub(super) trait Skill {
    fn lookup(&self, job: &Job) -> Option<Reply>;
}

pub(super) trait Worker {
    fn run(&self, input: &Value) -> Option<Reply>;
}

pub(super) struct Platform;
// The isolated desktop can pause a worker after the host accepts its job.
// This only controls timing. The worker still produces its normal result.
fn hold_for_test(flag: &str, file: &str) {
    if crate::testing() && std::env::var_os(flag).is_some() {
        if let Some(root) = std::env::var_os("ADE_TEST_HOME") {
            let release = std::path::PathBuf::from(root).join(file);
            let start = std::time::Instant::now();
            while !release.exists() && start.elapsed() < std::time::Duration::from_secs(30) {
                std::thread::sleep(std::time::Duration::from_millis(50));
            }
        }
    }
}
impl Skill for Platform {
    fn lookup(&self, job: &Job) -> Option<Reply> {
        job.sop_reply()
    }
}
impl Worker for Platform {
    fn run(&self, input: &Value) -> Option<Reply> {
        if input["kind"] == "ticket" || input["kind"] == "alert" {
            hold_for_test("ADE_TEST_HOLD_CASE", "release-case");
        } else if input["kind"] == "chat" {
            hold_for_test("ADE_TEST_HOLD_LOCAL_CHAT", "release-chat");
        }
        let evidence: Vec<_> = input["required"]
            .as_array()?
            .iter()
            .map(|key| {
                let name = key.as_str()?;
                let value = input["sources"].get(name)?.as_str()?.trim();
                if value.is_empty() {
                    return None;
                }
                Some(format!("{name} · {value}"))
            })
            .collect::<Option<_>>()?;
        // Keep the overview below the storage policy's 4096-byte text limit.
        // The complete scoped samples are still available in the evidence list.
        let mut facts = evidence.join("\n");
        if facts.len() > 3800 {
            let mut end = 3800;
            while !facts.is_char_boundary(end) {
                end -= 1;
            }
            facts.truncate(end);
            facts.push_str("…（完整資料請展開來源）");
        }
        let answer = if facts.is_empty() {
            if input["kind"] != "chat" {
                return None;
            }
            "沒有可用的來源資料。請指定單號或來源，或輸入「工作總覽」。".to_owned()
        } else {
            format!("來源摘要（未使用模型）\n{facts}\n原因與後續處置請由值班人員確認。")
        };
        let draft = if input["kind"] == "ticket" {
            format!("查證紀錄（待覆核）\n{facts}")
        } else {
            String::new()
        };
        Some(Reply {
            advice: None,
            query: None,
            answer,
            draft,
            evidence,
        })
    }
}

pub(super) struct Subscription<'a>(pub &'a dyn Fn());
impl Worker for Subscription<'_> {
    fn run(&self, input: &Value) -> Option<Reply> {
        // The hidden desktop can exercise commands after a claim without a
        // provider. Keep the ordinary test denial below, even on timeout.
        if input["kind"] == "chat" {
            hold_for_test("ADE_TEST_HOLD_CHAT", "release-chat");
        }
        if cfg!(test)
            || crate::testing()
            || crate::profile::current().company.is_some()
            || input["single"] != true
            || !(input["kind"] == "chat"
                || (input["kind"] == "alert" && input["worker"] == "monitor"))
        {
            return None;
        }
        Runtime::launch()?.run(input, self.0)
    }
}

pub(super) fn execute(
    job: &Job,
    sources: &dyn SourceReader,
    skill: &dyn Skill,
    worker: &dyn Worker,
) -> Option<Reply> {
    validate(&job.input).ok()?;
    let reply = if job.manual.is_some() {
        skill.lookup(job)?
    } else {
        let mut input = job.input.clone();
        let mut scoped = serde_json::Map::new();
        let keys = input["required"].as_array()?;
        if keys.len() > 8 {
            return None;
        }
        for key in keys {
            let name = key.as_str()?;
            let text = sources.read(name)?;
            check_text(&text).ok()?;
            scoped.insert(name.to_owned(), json!(short(&text, 320)));
        }
        input["sources"] = Value::Object(scoped);
        worker.run(&input)?
    };
    check_text(&reply.answer).ok()?;
    if let Some(advice) = &reply.advice {
        // Direct answers, manual pages and workspace queries cannot claim a check.
        if job.manual.is_some()
            || reply.query.is_some()
            || reply.evidence.is_empty()
            || advice.next.trim().is_empty()
        {
            return None;
        }
        check_text(&advice.gap).ok()?;
        check_text(&advice.next).ok()?;
    }
    check_text(&reply.draft).ok()?;
    for line in &reply.evidence {
        check_text(line).ok()?;
    }
    if reply.answer.trim().is_empty() {
        return None;
    }
    Some(reply)
}

pub(super) fn local(job: &Job) -> Option<Reply> {
    execute(job, &job.input["sources"], &Platform, &Platform)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn task() -> Job {
        Job {
            target: Target::Chat(1),
            topics: vec![],
            manual: None,
            input: json!({"kind":"chat","worker":"monitor","required":["sensor"],"sources":{"sensor":"sample-891","other":"private"}}),
        }
    }
    #[test]
    fn facts_are_scoped_and_missing_values_fail_closed() {
        let mut j = task();
        let r = local(&j).unwrap();
        assert_eq!(r.evidence, ["sensor · sample-891"]);
        assert!(!r.answer.contains("private"));
        assert!(r.draft.is_empty());
        j.input["sources"]["sensor"] = json!("x".repeat(400));
        assert!(local(&j).is_none());
        j.input["sources"]["sensor"] = json!("valid");
        j.input["required"] = json!(["missing"]);
        assert!(local(&j).is_none());
        j.input["required"] = json!([]);
        assert!(local(&j).unwrap().evidence.is_empty());
    }
    #[test]
    fn long_samples_keep_all_scoped_evidence() {
        let mut j = task();
        let keys: Vec<_> = (0..8).map(|n| format!("source-{n}")).collect();
        j.input["required"] = json!(keys);
        for k in &keys {
            j.input["sources"][k] = json!("測".repeat(320));
        }
        let reply = local(&j).unwrap();
        assert_eq!(reply.evidence.len(), 8);
        assert!(reply.answer.len() <= 4096 && reply.answer.contains("完整資料"));
        assert!(reply.evidence[7].ends_with(&"測".repeat(320)));
        j.input["required"]
            .as_array_mut()
            .unwrap()
            .push(json!("sensor"));
        assert!(local(&j).is_none());
    }
    struct Connector;
    impl SourceReader for Connector {
        fn read(&self, name: &str) -> Option<String> {
            assert_eq!(name, "sensor");
            Some("xxx ".repeat(100))
        }
    }
    impl Worker for Connector {
        fn run(&self, input: &Value) -> Option<Reply> {
            assert_eq!(input["worker"], "monitor");
            assert_eq!(input["sources"].as_object()?.len(), 1);
            let sample = input["sources"]["sensor"].as_str()?;
            assert_eq!(sample.chars().count(), 320);
            assert!(sample.ends_with('…'));
            Platform.run(input)
        }
    }
    impl Skill for Connector {
        fn lookup(&self, _: &Job) -> Option<Reply> {
            Some(Reply {
                advice: None,
                query: None,
                answer: "handbook".into(),
                draft: String::new(),
                evidence: vec![],
            })
        }
    }
    #[test]
    fn replace_adapters_without_a_model_or_network() {
        let mut j = task();
        assert!(execute(&j, &Connector, &Connector, &Connector)
            .unwrap()
            .answer
            .contains("xxx"));
        j.manual = Some(Manual::Lookup);
        assert_eq!(
            execute(&j, &Connector, &Connector, &Connector)
                .unwrap()
                .answer,
            "handbook"
        );
        assert!(Subscription(&|| {})
            .run(&json!({"kind":"ticket","single":true}))
            .is_none());
    }

    #[test]
    fn advice_requires_scoped_evidence_and_safe_text() {
        struct AdviceWorker(&'static str, &'static str);
        impl Worker for AdviceWorker {
            fn run(&self, input: &Value) -> Option<Reply> {
                let mut r = Platform.run(input)?;
                r.advice = Some(Advice {
                    gap: self.0.into(),
                    next: self.1.into(),
                });
                Some(r)
            }
        }
        let mut j = task();
        let safe = AdviceWorker("", "檢查");
        assert!(execute(&j, &j.input["sources"], &Platform, &safe).is_some());
        for bad in [
            AdviceWorker("", "   "),
            AdviceWorker("a\u{0001}", "檢查"),
            AdviceWorker("", "a\u{0001}"),
        ] {
            assert!(execute(&j, &j.input["sources"], &Platform, &bad).is_none());
        }
        j.input["required"] = json!([]);
        assert!(execute(&j, &j.input["sources"], &Platform, &safe).is_none());
    }
}
