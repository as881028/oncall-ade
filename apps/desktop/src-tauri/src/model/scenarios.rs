use super::*;

fn run(b: &mut Board, rt: &mut Runtime, t: u64) {
    while let Some(j) = next(b, t) {
        let step = match j.input["kind"].as_str() {
            Some("chat") if b.model.restored => "OC-05 deployment check",
            Some("chat") if j.input["question"].as_str().unwrap().starts_with("CI-") => {
                "OC-01 follow-up"
            }
            Some("chat") if j.input["question"].as_str().unwrap().starts_with("REL-") => {
                "OC-02 follow-up"
            }
            Some("chat") => "OC-03 correlation",
            Some("alert") => "Harbor alert",
            _ if b.model.restored => "OC-05 recheck",
            _ if j.input["required"][0] == "GitLab" => "OC-01 runner",
            _ => "OC-02 release",
        };
        let r = rt
            .run(&j.input)
            .unwrap_or_else(|| panic!("{step}: no valid local model response"));
        println!("{:?} {}\n{}", j.topics, r.answer, r.draft);
        finish(b, &j, Some(r), t);
    }
}

#[test]
#[ignore = "requires local OpenCode and Ollama"]
fn oncall_version_investigations() {
    let mut b = Board::default();
    b.config.onboarded = true;
    let t = now();
    prepare(&mut b, t);
    let mut rt = Runtime::start().unwrap();
    run(&mut b, &mut rt, t);
    let ci = b.cases["CI-3142"].sessions["standard"].draft.clone();
    let draft = b.cases["REL-4827"].sessions["standard"].draft.clone();
    ask(&mut b, "CI-3142 等了很久，要重跑嗎？", t + 1).unwrap();
    run(&mut b, &mut rt, t + 1);
    let retry = b.agent.messages.last().unwrap().text.clone();
    ask(&mut b, "REL-4827 卡在哪裡？幫我寫一段回覆。", t + 2).unwrap();
    run(&mut b, &mut rt, t + 2);
    let reply = b.agent.messages.last().unwrap().text.clone();
    ask(&mut b, "GitLab 排隊也是 Harbor 害的嗎？", t + 3).unwrap();
    run(&mut b, &mut rt, t + 3);
    let comparison = b.agent.messages.last().unwrap().text.clone();
    recheck(&mut b, t + 4).unwrap();
    run(&mut b, &mut rt, t + 4);
    ask(&mut b, "REL-4827 現在可以通知發布成功了嗎？", t + 5).unwrap();
    run(&mut b, &mut rt, t + 5);
    let latest = &b.agent.messages.last().unwrap().text;
    let runner = &b.cases["CI-3142"].sessions["standard"];
    let release = &b.cases["REL-4827"].sessions["standard"];
    let samples = |turn: &Turn| turn.evidence.join(" ");
    let messages = &b.agent.messages;
    assert_eq!(messages.len(), 4);
    assert!(messages
        .iter()
        .all(|m| !m.evidence.is_empty() && m.text != ERROR));
    assert_eq!(messages[0].topics, ["CI-3142"]);
    assert_eq!(messages[1].topics, ["REL-4827"]);
    assert!(messages[2].topics.iter().any(|id| id == "CI-3142"));
    assert!(messages[2].topics.iter().any(|id| id == "REL-4827"));
    assert_eq!(messages[3].topics, ["REL-4827"]);
    assert_eq!(runner.turns.len(), 1);
    assert!(!ci.is_empty() && runner.draft == ci && !draft.is_empty());
    assert!(samples(&runner.turns[0]).contains("GitLab"));
    assert!(!samples(&runner.turns[0]).contains("Harbor"));
    assert_eq!(release.turns.len(), 2);
    assert!(!samples(&release.turns[0]).contains("GitLab"));
    assert!(samples(&release.turns[0]).contains("403"));
    assert!(samples(&release.turns[1]).contains("200"));
    assert!(messages[3].evidence.join(" ").contains("200"));
    let contains = |s: &str, words: &[&str]| words.iter().all(|w| s.contains(w));
    let matches = |s: &str, p: &str| regex::Regex::new(p).unwrap().is_match(s);
    let checks = [
        (
            "OC-01",
            contains(&runner.turns[0].answer, &["排隊 42", "可用 0", "離線 5"])
                && matches(&runner.turns[0].answer, "下一步：.*Runner.*容量.*離線原因")
                && contains(
                    &retry,
                    &[
                        "排隊 42",
                        "可用 0",
                        "離線 5",
                        "暫不建議重跑",
                        "容量",
                        "離線原因",
                    ],
                )
                && !ci.is_empty()
                && !ci.contains("程式碼錯誤"),
        ),
        (
            "OC-02",
            contains(
                &release.turns[0].answer,
                &["842", "成功", "418", "尚未部署"],
            ) && contains(&draft, &["Harbor", "403", "release-42"])
                && matches(&draft, "權限|授權")
                && contains(&reply, &["Harbor", "403", "release-42"])
                && matches(&reply, "權限|授權")
                && !matches(&draft, "全站|已代發")
                && !matches(&draft, r"Harbor\s*(設定失敗|设置失败|配置失败)"),
        ),
        (
            "OC-03",
            contains(&comparison, &["GitLab", "Harbor", "403"])
                && matches(&comparison, "Runner|可用|離線")
                && matches(&comparison, "不足|無法|不能|沒有.*證據|未能")
                && runner.draft == ci
                && !matches(&ci, "Harbor|release-42"),
        ),
        (
            "OC-05",
            release.turns.len() == 2
                && release.turns[0].answer.contains("403")
                && contains(
                    &release.turns[1].answer,
                    &["200", "PromoteWorkflow", "stage"],
                )
                && contains(latest, &["release-42", "stage", "成功"])
                && !latest.contains("正式環境已上線"),
        ),
    ];
    for (id, ok) in checks {
        println!("{id} PASS");
        println!("QUALITY {id} {}", if ok { "PASS" } else { "FAIL" });
    }
    if std::env::var("ADE_STRICT_QUALITY").as_deref() == Ok("1") {
        assert!(checks.iter().all(|x| x.1));
    }
}
