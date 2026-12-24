// Explicit, local delegation of an already investigated alert. This reuses the poller.
use crate::{
    domain::{Board, Case},
    model::control,
    unified,
};
use serde::{Deserialize, Serialize};

#[derive(Default, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Observation {
    pub since: u64,
    pub available: bool,
    pub version: u64,
    pub reason: String,
}

pub fn stale(b: &Board, t: u64) -> bool {
    b.sample == 0
        || b.sample > t
        || b.kuma.as_ref().map_or(
            b.next_monitor == 0 || t > b.next_monitor.saturating_add(5),
            |k| !k.fresh(b.sample, t),
        )
}

fn unavailable(b: &Board, c: &Case, t: u64) -> Option<&'static str> {
    if c.closed || !c.alert || c.severity == 0 {
        return Some("事件已結束或沒有有效告警");
    }
    if b.unknown || !b.monitor_error.is_empty() || !b.jira_error.is_empty() || stale(b, t) {
        return Some("來源資料中斷或過期，請確認巡檢");
    }
    if b.kuma
        .as_ref()
        .is_some_and(|k| c.kuma_id > 0 && !k.down(c.kuma_id))
    {
        return Some("無法確認目前告警狀態");
    }
    let owner = if c.sessions.contains_key("standard") {
        Some(c)
    } else {
        b.cases.get(unified::root(c))
    };
    if c.changed
        || !owner.is_some_and(|v| {
            !v.closed
                && !v.changed
                && control::visible(v)
                && v.sessions.get("standard").is_some_and(|s| {
                    s.state == "done"
                        && s.turns
                            .iter()
                            .rev()
                            .find(|t| !t.sop)
                            .is_some_and(|t| !t.evidence.is_empty())
                })
        })
    {
        return Some("查證狀態已變更，請核對最新結果");
    }
    None
}

fn difference(old: &Board, new: &Board, c: &Case) -> Option<&'static str> {
    let prev = old.cases.get(&c.id)?;
    if c.severity != prev.severity {
        return Some("告警嚴重度已變更");
    }
    let group = |b: &Board| {
        if !b.unified {
            return vec![c.id.clone()];
        }
        unified::members(b, c)
            .into_iter()
            .filter(|v| control::visible(v))
            .map(|v| v.id.clone())
            .collect::<Vec<_>>()
    };
    let ids = group(new);
    if ids != group(old) {
        return Some("關聯案件已變更");
    }
    for id in ids {
        let a = &old.cases[&id];
        let b = &new.cases[&id];
        if a.closed != b.closed
            || a.title != b.title
            || a.description != b.description
            || a.severity != b.severity
            || a.changed != b.changed
            || a.sources != b.sources
            || a.service != b.service
            || a.env != b.env
            || (old.kuma.is_some()
                && new.kuma.is_some()
                && unified::evidence(old, a) != unified::evidence(new, b))
        {
            return Some("監控或關聯資料已變更");
        }
    }
    None
}

pub fn reconcile(before: &Board, b: &mut Board, t: u64, restart: bool) {
    refresh(Some(before), b, t, restart);
}

// Lists can be opened between timer ticks. Recheck availability without
// treating the act of reading the board as a new source snapshot.
pub(crate) fn refresh_clock(b: &mut Board, t: u64) {
    refresh(None, b, t, false);
}

fn refresh(before: Option<&Board>, b: &mut Board, t: u64, restart: bool) {
    if !b.model.enabled {
        return;
    }
    let mut changes = Vec::new();
    for c in b
        .cases
        .values()
        .filter(|c| c.alert && (!c.closed || c.observation.available || c.observation.since != 0))
    {
        let mut state = c.observation.clone();
        let unavailable = unavailable(b, c, t);
        let available = unavailable.is_none() && c.prompt.as_ref().is_some_and(|p| p.until == 0);
        let change = if state.available && available {
            before.and_then(|old| difference(old, b, c))
        } else {
            None
        };
        if state.available != available || change.is_some() {
            state.version += 1;
        }
        state.available = available;
        let mut notify = false;
        if state.since > 0 {
            let end = if restart {
                Some("程式已重啟，請重新確認巡檢")
            } else {
                unavailable.or(change)
            };
            if let Some(why) = end {
                state.since = 0;
                if !c.closed {
                    state.reason = why.into();
                    notify = true;
                }
            }
        }
        if state != c.observation {
            changes.push((c.id.clone(), state, notify));
        }
    }
    for (id, state, notify) in changes {
        if notify {
            b.notice(format!("觀察有變 · {id} · {}", state.reason));
        }
        b.cases.get_mut(&id).unwrap().observation = state;
    }
}

pub fn select(b: &mut Board, id: &str, version: &str, start: bool, t: u64) -> Result<(), String> {
    let c = b
        .cases
        .get(id)
        .filter(|c| c.alert && !c.closed)
        .ok_or("找不到進行中的告警")?;
    if version.parse::<u64>().ok() != Some(c.observation.version)
        || start != (c.observation.since == 0)
    {
        return Err("告警狀態已更新，請確認後再操作".into());
    }
    if start {
        if let Some(why) = unavailable(b, c, t) {
            return Err(why.into());
        }
        if !c.observation.available || !c.prompt.as_ref().is_some_and(|p| p.until == 0) {
            return Err("這件告警目前無法交由助手觀察".into());
        }
    }
    let state = &mut b.cases.get_mut(id).unwrap().observation;
    state.since = if start { t } else { 0 };
    state.reason.clear();
    state.version += 1;
    Ok(())
}

// Model replies never enter this path. Only explicit single-ID commands are accepted.
pub fn command(b: &mut Board, q: &str, t: u64) -> Result<bool, String> {
    let (start, token) = if let Some(id) = q.strip_prefix("幫我盯 ") {
        (true, id)
    } else if let Some(id) = q.strip_prefix("停止觀察 ") {
        (false, id)
    } else {
        return Ok(false);
    };
    if !crate::model::control::command_targets(token.trim()) {
        return Ok(false);
    }
    let id = crate::model::control::case_id(b, token.trim())?;
    let c = b
        .cases
        .get(&id)
        .filter(|v| v.alert && !v.closed)
        .ok_or("請指定一件未解除的告警")?;
    let version = c.observation.version.to_string();
    select(b, &id, &version, start, t)?;
    let note = if start {
        format!("{id} 已交由助手觀察。升級、資料異動、失聯或恢復時回報，不會額外派工。")
    } else {
        format!("{id} 已回到待處理，原有巡檢繼續執行。")
    };
    b.agent.say(t, q, "告警觀察", note, vec![id]);
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{domain::Turn, model, notify};
    const ID: &str = "CASE-42";
    fn tick(old: &Board, b: &mut Board, t: u64, restart: bool) -> String {
        let brief = crate::reconcile_board(old, b, t, restart);
        notify::take(b, brief)
    }
    fn setup() -> Board {
        let mut b = Board::default();
        b.sample = 100;
        b.next_monitor = 400;
        b.model.enabled = true;
        b.cases.insert(
            ID.into(),
            Case {
                id: ID.into(),
                alert: true,
                severity: 2,
                title: "Private content".into(),
                ..Default::default()
            },
        );
        let s = b
            .cases
            .get_mut(ID)
            .unwrap()
            .sessions
            .entry("standard".into())
            .or_default();
        s.state = "running".into();
        assert_eq!(tick(&Board::default(), &mut b, 100, false), "新告警 1 件");
        assert!(select(&mut b, ID, "0", true, 100).is_err());
        let before = b.clone();
        let s = b
            .cases
            .get_mut(ID)
            .unwrap()
            .sessions
            .get_mut("standard")
            .unwrap();
        s.state = "done".into();
        s.turns.push(Turn {
            provenance: Vec::new(),
            automatic: false,
            chat_message: None,
            after_message: None,
            advice: None,
            sop: false,
            time: 101,
            question: "q".into(),
            answer: "a".into(),
            evidence: vec!["private".into()],
        });
        b.notice(format!("查證完成 1 件 · {ID}"));
        assert_eq!(tick(&before, &mut b, 101, false), "");
        let mut all = b.clone();
        all.config.notify_completed = true;
        assert_eq!(tick(&before, &mut all, 101, false), "查證完成 1 件");
        assert!(command(&mut b, "幫我盯 CASE-42", 102).unwrap());
        b
    }
    #[test]
    fn heartbeat_no_repeated_dispatch_and_escalation_once() {
        let mut b = setup();
        let generation = b.model.generation;
        let version = b.cases[ID].observation.version.to_string();
        for n in 103..123 {
            let old = b.clone();
            b.sample = n;
            b.cases.get_mut(ID).unwrap().updated = n;
            assert_eq!(tick(&old, &mut b, n, false), "");
            assert_eq!(b.cases[ID].observation.since, 102);
        }
        model::ask(&mut b, "優先處理", 123).unwrap();
        assert!(b.agent.messages.last().unwrap().topics.is_empty());
        model::ask(&mut b, "觀察中", 123).unwrap();
        assert_eq!(b.agent.messages.last().unwrap().topics, [ID]);
        let old = b.clone();
        b.cases.get_mut(ID).unwrap().severity = 3;
        assert_eq!(tick(&old, &mut b, 124, false), "升級 1 件");
        assert_eq!(b.cases[ID].observation.since, 0);
        assert!(select(&mut b, ID, &version, true, 125).is_err());
        assert_eq!(tick(&b.clone(), &mut b, 125, false), "");
        model::ask(&mut b, "優先處理", 126).unwrap();
        assert_eq!(b.agent.messages.last().unwrap().topics, [ID]);
        assert_eq!(b.model.generation, generation);
        assert!(b.pending.is_empty() && b.model.question.is_empty());
    }
    #[test]
    fn recovery_stale_restart_and_take_back() {
        let before = setup();
        let mut recovered = before.clone();
        recovered.cases.get_mut(ID).unwrap().closed = true;
        assert_eq!(tick(&before, &mut recovered, 110, false), "恢復 1 件");
        assert!(recovered.cases[ID].prompt.is_none());
        for (restart, t) in [(true, 112), (false, 406)] {
            let mut b = before.clone();
            assert_eq!(tick(&before, &mut b, t, restart), "觀察有變 1 件");
            assert_eq!(b.cases[ID].observation.since, 0);
            assert_eq!(tick(&b.clone(), &mut b, t + 1, false), "");
        }
        let mut b = before.clone();
        command(&mut b, "停止觀察 CASE-42", 115).unwrap();
        assert_eq!(tick(&before, &mut b, 115, false), "");
        assert_eq!(b.cases[ID].observation.since, 0);
    }
    #[test]
    fn partial_outage_even_with_a_new_sample() {
        let before = setup();
        let mut b = before.clone();
        b.sample = 110;
        b.monitor_error = "一個來源缺資料".into();
        let result = tick(&before, &mut b, 110, false);
        assert!(result.contains("來源異常"));
        assert_eq!(b.cases[ID].observation.since, 0);
        assert_eq!(tick(&b.clone(), &mut b, 111, false), "");
    }
}
