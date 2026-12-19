// The preview uses a dedicated database. Never activate it for a connected bridge.
use crate::{
    adapters::Demo,
    domain::{Board, Case},
};
pub fn enabled() -> bool {
    !crate::sources::source_lab()
        && std::env::var_os("ADE_EMPTY_WORKSPACE").is_none()
        && std::env::var_os("ADE_OC_ROOTS").is_none()
        && (!crate::testing() || std::env::var("ADE_PREVIEW_TEST").as_deref() == Ok("1"))
}
pub fn tickets(now: u64) -> Vec<Case> {
    const ORDERS: &str =
        "客服後台依日期篩選訂單，最近 20 次查詢有 3 次回傳 504。縮短查詢區間後可以取得結果。";
    const PAYMENT: &str =
        "QA 在 stage 用信用卡結帳，送出後等待 30 秒出現逾時。重新整理後狀態仍為處理中，尚未重試。";
    [
        ("OPS-3142", "訂單查詢請求間歇逾時", ORDERS, 780),
        ("PAY-4827", "付款 API 逾時，結帳頁停在處理中", PAYMENT, 150),
    ]
    .into_iter()
    .map(|(id, title, description, age)| Case {
        id: id.into(),
        title: title.into(),
        description: description.into(),
        assignee: "demo".into(),
        service: "api".into(),
        team: "平台".into(),
        env: "stage".into(),
        opened: now.saturating_sub(age),
        // Keep the source revision stable across polling cycles.
        updated: 1,
        ..Default::default()
    })
    .collect()
}
pub fn prepare(b: &mut Board, now: u64) -> Result<(), String> {
    b.config.jira = "preview".into();
    b.config.feedback = false;
    b.config.skill = "stage-api-v3".into();
    if b.cases.is_empty() {
        b.sync(&Demo, now);
        b.monitor(&Demo, now - 330);
        // Prepare completed turns with staggered arrival times through the normal investigator.
        for (id, age) in [("OPS-3142", 750), ("API-LATENCY", 325), ("PAY-4827", 130)] {
            let at = now - age;
            b.sample = at;
            b.schedule(id, "standard", "首次唯讀查證", at)?;
            for second in 1..=24 {
                b.run_jobs(&Demo, at + second)
            }
        }
        b.notifications.clear();
    }
    b.tick(now);
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn timeline_and_followup() {
        let mut b = Board::default();
        b.config.onboarded = true;
        let t = 1800000000;
        prepare(&mut b, t).unwrap();
        assert_eq!(b.cases.len(), 3);
        let times = ["OPS-3142", "API-LATENCY", "PAY-4827"]
            .map(|id| b.cases[id].sessions["standard"].turns[0].time);
        assert!(times[0] < times[1] && times[1] < times[2] && times[2] < t);
        prepare(&mut b, t + 600).unwrap();
        assert_eq!(b.cases.len(), 3);
        assert!(b
            .cases
            .values()
            .all(|c| c.sessions["standard"].turns.len() == 1));
        b.ask_agent("", "PAY-4827 還缺哪些證據？", t + 601).unwrap();
        assert_eq!(b.agent.recent[0], "PAY-4827");
        b.apply("demo_assign", "", "", t + 602).unwrap();
        assert!(b.cases.contains_key("PAY-4828"));
        b.apply("demo_outage", "", "", t + 603).unwrap();
        assert!(!b.cases["API-DOWN"].closed);
        b.apply("demo_outage", "", "", t + 604).unwrap();
        assert!(b.cases["API-DOWN"].closed);
        b.start_watch("30", "10", t + 605).unwrap();
        assert!(b.watch.next > 0);
        assert!(!b.config.feedback);
    }
}
