use super::*;

fn run(b: &mut Board, t: u64) {
    while let Some(j) = next(b, t) {
        let r = platform::local(&j).expect("scoped evidence");
        finish(b, &j, Some(r), t);
    }
}

#[test]
fn oncall_version_investigations() {
    let mut b = Board::default();
    b.config.onboarded = true;
    let t = now();
    prepare(&mut b, t);
    run(&mut b, t);
    let ci = b.cases["CI-3142"].sessions["standard"].draft.clone();
    let draft = b.cases["REL-4827"].sessions["standard"].draft.clone();
    ask(&mut b, "CI-3142 等了很久，要重跑嗎？", t + 1).unwrap();
    run(&mut b, t + 1);
    let retry = b.agent.messages.last().unwrap().text.clone();
    ask(&mut b, "REL-4827 卡在哪裡？幫我寫一段回覆。", t + 2).unwrap();
    run(&mut b, t + 2);
    let reply = b.agent.messages.last().unwrap().text.clone();
    ask(&mut b, "GitLab 排隊也是 Harbor 害的嗎？", t + 3).unwrap();
    run(&mut b, t + 3);
    let comparison = b.agent.messages.last().unwrap().text.clone();
    recheck(&mut b, t + 4).unwrap();
    run(&mut b, t + 4);
    ask(&mut b, "REL-4827 現在可以通知發布成功了嗎？", t + 5).unwrap();
    run(&mut b, t + 5);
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
    assert!(retry.contains("GitLab") && !retry.contains("Harbor"));
    assert!(reply.contains("Harbor") && !reply.contains("GitLab"));
    assert!(comparison.contains("GitLab") && comparison.contains("Harbor"));
    assert!(latest.contains("200") && !latest.contains("403"));
    // Cargo writes the test name without a trailing newline.
    println!();
    for id in ["OC-01", "OC-02", "OC-03", "OC-05"] {
        println!("{id} PASS");
    }
}
