use super::*;
use regex::Regex;
use std::sync::LazyLock;

#[derive(Clone, PartialEq, Serialize, Deserialize)]
pub struct Follow {
    pub interval: u64,
    pub next: u64,
    pub until: u64,
}

pub(super) fn command(b: &mut Board, q: &str, t: u64) -> Result<bool, String> {
    static TRACK: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(
        r"(?i)^(?:請)?(?:幫我)?(追蹤|停止追蹤|取消追蹤)\s*([a-z][a-z0-9_-]*)(?:\s*每\s*([0-9]{1,4})\s*分鐘\s*(?:共|持續)\s*([0-9]{1,4})\s*分鐘)?$"
    ).unwrap()
    });
    let syntax = "請輸入「追蹤 單號 每 10 分鐘 共 60 分鐘」或「停止追蹤 單號」";
    let Some(cap) = TRACK.captures(q) else {
        let verb = q.trim_start_matches("請").trim_start_matches("幫我");
        return if ["追蹤", "停止追蹤", "取消追蹤"]
            .iter()
            .any(|v| verb.starts_with(v))
        {
            Err(syntax.into())
        } else {
            Ok(false)
        };
    };
    let id = cap[2].to_ascii_uppercase();
    let message = if &cap[1] == "追蹤" {
        let c = b
            .cases
            .get(&id)
            .filter(|c| !c.closed && control::visible(c))
            .ok_or("找不到可追蹤的案件")?;
        if b.model.follows.contains_key(&c.id) {
            return Err("已在追蹤，請先停止舊排程".into());
        }
        let minutes = |i: usize| {
            cap.get(i)
                .and_then(|m| m.as_str().parse::<u64>().ok())
                .ok_or(syntax)
        };
        let (step, total) = (minutes(3)?, minutes(4)?);
        if step < 1 || total <= step || total > 1440 || (total - 1) / step > 24 {
            return Err("間隔至少 1 分鐘，期限須大於間隔且不超過 1440 分鐘，最多 24 次重查".into());
        }
        b.model.follows.insert(
            id.clone(),
            Follow {
                interval: step * 60,
                next: t + step * 60,
                until: t + total * 60,
            },
        );
        format!("{id} 每 {step} 分鐘重查，{total} 分鐘後停止。忙碌時略過，僅程式執行期間有效。")
    } else {
        if cap.get(3).is_some() {
            return Err(syntax.into());
        }
        b.model.follows.remove(&id).ok_or("沒有這筆追蹤")?;
        format!("{id} 已停止後續追蹤，不影響本輪調查。")
    };
    b.agent.say(t, q, "追蹤排程", message, vec![id]);
    Ok(true)
}

pub fn due(b: &Board, t: u64) -> bool {
    b.model.enabled
        && b.model
            .follows
            .values()
            .any(|w| w.next <= t || w.until <= t)
}

pub fn tick(b: &mut Board, t: u64) {
    let ids: Vec<_> = b.model.follows.keys().cloned().collect();
    for id in ids {
        let w = &b.model.follows[&id];
        if t >= w.until
            || !b
                .cases
                .get(&id)
                .is_some_and(|c| !c.closed && control::visible(c))
        {
            b.model.follows.remove(&id);
            b.notice(format!("{id} 追蹤已結束"));
            continue;
        }
        if t < w.next {
            continue;
        }
        // Advance past missed slots without replaying a burst after sleep.
        let w = b.model.follows.get_mut(&id).unwrap();
        w.next += ((t - w.next) / w.interval + 1) * w.interval;
        if b.cases[&id]
            .sessions
            .get("standard")
            .is_some_and(|s| s.state == "running")
        {
            continue;
        }
        if b.schedule(&id, "standard", "重新查證", t).is_err() {
            b.model.follows.remove(&id);
            b.notice(format!("{id} 排程失敗，已停止追蹤"));
        }
    }
}

// The webview computes local midnight (including DST). Limit the request to today.
pub fn daily(b: &mut Board, start: u64, t: u64) -> Result<(), String> {
    if start > t || t - start > 25 * 3600 {
        return Err("本機日期異常，請重新整理".into());
    }
    let today = |time: u64| (start..=t).contains(&time);
    let cases: Vec<_> = b.cases.values().filter(|c| control::visible(c)).collect();
    let opened = cases.iter().filter(|c| !c.alert && today(c.opened)).count();
    let alerts = cases.iter().filter(|c| c.alert && today(c.opened)).count();
    let turns = cases
        .iter()
        .flat_map(|c| c.sessions.values())
        .flat_map(|s| &s.turns)
        .filter(|turn| !turn.sop && today(turn.time))
        .count();
    let mut open: Vec<_> = cases.iter().filter(|c| !c.closed).collect();
    open.sort_by_key(|c| {
        (
            !c.changed
                && !c
                    .sessions
                    .get("standard")
                    .is_some_and(|s| matches!(s.state.as_str(), "blocked" | "interrupted")),
            c.opened,
        )
    });
    let mut lines = vec![
        format!("今日新開工單 {opened} 件 · 新告警 {alerts} 件 · 完成調查 {turns} 輪"),
        format!(
            "目前未結束 {} 件（含過往案件與告警） · 定時追蹤 {} 件",
            open.len(),
            b.model.follows.len()
        ),
    ];
    lines.extend(open.iter().take(20).map(|c| {
        format!(
            "{} · {} · {}",
            c.id,
            control::status(c),
            short(&c.title, 36)
        )
    }));
    if open.len() > 20 {
        lines.push("其餘請查看值班首頁。".into())
    }
    b.agent.say(
        t,
        "每日總結",
        "每日總結",
        lines.join("\n"),
        open.iter().take(20).map(|c| c.id.clone()).collect(),
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    const ID: &str = "CI-3142";
    fn setup(t: u64) -> Board {
        let mut b = Board::default();
        b.config.onboarded = true;
        prepare(&mut b, t);
        b
    }
    #[test]
    fn no_overlap_no_backfill_and_expiry() {
        let t = now();
        let mut b = setup(t);
        ask(&mut b, "追蹤 CI-3142 每 1 分鐘 共 10 分鐘", t).unwrap();
        assert!(!due(&b, t + 59));
        assert!(due(&b, t + 60));
        let g = b.model.generation;
        tick(&mut b, t + 60);
        assert_eq!(b.model.generation, g);
        b.apply("cancel", ID, "standard", t + 70).unwrap();
        let saved = serde_json::to_string(&b).unwrap();
        let mut b: Board = serde_json::from_str(&saved).unwrap();
        tick(&mut b, t + 490);
        assert_eq!(b.model.generation, g + 1);
        assert_eq!(b.model.follows[ID].next, t + 540);
        tick(&mut b, t + 600);
        assert!(b.model.follows.is_empty());
        assert_eq!(b.model.generation, g + 1);
    }
    #[test]
    fn stop_close_and_bounds() {
        let t = now();
        let mut b = setup(t);
        for q in [
            "追蹤 CI-3142 每 0 分鐘 共 5 分鐘",
            "追蹤 CI-3142 每 1 分鐘 共 60 分鐘",
            "追蹤 CI-3142 每 10 分鐘 共 5 分鐘",
            "追蹤 ABC-0 每 10 分鐘 共 60 分鐘",
        ] {
            assert!(ask(&mut b, q, t).is_err())
        }
        let q = "幫我追蹤 CI-3142 每 10 分鐘 共 60 分鐘";
        ask(&mut b, q, t).unwrap();
        assert!(ask(&mut b, q, t).is_err());
        ask(&mut b, "停止追蹤 CI-3142", t).unwrap();
        assert!(!due(&b, t + 700));
        ask(&mut b, q, t).unwrap();
        b.cases.get_mut(ID).unwrap().closed = true;
        tick(&mut b, t + 1);
        assert!(b.model.follows.is_empty())
    }
    #[test]
    fn daily_counts_only_in_range_and_keeps_open_backlog() {
        let t = now();
        let mut b = setup(t);
        let c = b.cases.get_mut(ID).unwrap();
        c.opened = t - 901;
        for (time, sop) in [
            (t - 901, false),
            (t - 900, false),
            (t, true),
            (t + 1, false),
        ] {
            c.sessions.get_mut("standard").unwrap().turns.push(Turn {
                time,
                sop,
                answer: "x".into(),
                question: "x".into(),
                evidence: vec![],
            });
        }
        daily(&mut b, t - 900, t).unwrap();
        let m = b.agent.messages.last().unwrap();
        assert!(
            m.text
                .contains("今日新開工單 1 件 · 新告警 1 件 · 完成調查 1 輪"),
            "{}",
            m.text
        );
        assert!(m.topics.contains(&ID.to_string()));
        assert!(daily(&mut b, t + 1, t).is_err());
    }
}
