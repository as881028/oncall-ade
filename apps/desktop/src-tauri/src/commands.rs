use crate::{
    adapters::{check_text, Demo},
    domain::Board,
    skills,
};
use serde_json::json;
impl Board {
    pub fn apply(&mut self, op: &str, id: &str, value: &str, now: u64) -> Result<(), String> {
        check_text(value)?;
        match op {
            "agent" if self.config.onboarded => self.ask_agent(id, value, now)?,
            "agent_reset" => self.agent.reset(),
            "demo_outage" if self.config.onboarded => {
                self.demo_outage = !self.demo_outage;
                self.next_monitor = 0;
                self.tick(now);
            }
            "demo_assign" if self.config.onboarded && self.jira_error.is_empty() => {
                self.demo_assignment += 1;
                let key = if self.model.enabled {
                    format!("REL-{}", 4827 + self.demo_assignment)
                } else if self.config.jira == "preview" {
                    format!("PAY-{}", 4827 + self.demo_assignment)
                } else {
                    format!("DEMO-{}", 102 + self.demo_assignment)
                };
                self.cases.insert(
                    key.clone(),
                    crate::domain::Case {
                        id: key,
                        preview_assignment: crate::model::ticket::preview_auto(self),
                        assignee: "demo".into(),
                        title: if self.model.enabled {
                            "部署新版後，測試環境仍顯示舊版"
                        } else {
                            "付款後訂單仍顯示處理中"
                        }
                        .into(),
                        description: if self.model.enabled {
                            "使用者回報部署新版後，重新整理測試環境仍看到舊版，請確認部署是否完成。"
                        } else {
                            "使用者回報付款後未看見訂單狀態更新，尚待核對交易紀錄。"
                        }
                        .into(),
                        service: if self.model.enabled {
                            "PromoteWorkflow"
                        } else {
                            "api"
                        }
                        .into(),
                        team: "平台".into(),
                        env: "stage".into(),
                        opened: now,
                        updated: now,
                        ..Default::default()
                    },
                );
                self.tick(now);
            }
            "watch_start" => self.start_watch(id, value, now)?,
            "watch_stop" => self.watch.next = 0,
            "watch_gap" if self.watch.next != 0 => self.watch.gap = !self.watch.gap,
            "watch_check" => self.investigate_watch()?,
            "start" => {
                self.config.onboarded = true;
                self.tick(now)
            }
            "refresh" => {
                if self.config.jira != "limited" {
                    self.next_jira = 0;
                }
                self.next_monitor = 0;
                self.tick(now)
            }
            "scenario"
                if matches!(
                    value,
                    "alert"
                        | "critical"
                        | "partial"
                        | "denied"
                        | "missing"
                        | "offline"
                        | "recover"
                        | "metric"
                        | "burst"
                        | "stale"
                ) =>
            {
                self.config.scenario = value.into();
                if value == "stale" && !self.unknown {
                    self.sample = now.saturating_sub(901)
                }
                self.monitor(&Demo, now);
                self.tick(now);
            }
            "jira" if matches!(value, "ok" | "updated" | "limited" | "offline") => {
                self.config.jira = value.into();
                self.sync(&Demo, now);
            }
            "ai" => self.config.ai = !self.config.ai,
            "logs" => self.config.logs = !self.config.logs,
            "auto" => {
                self.config.auto = !self.config.auto;
                self.model.initial_paused = false;
                if self.config.auto {
                    self.next_monitor = 0;
                    self.tick(now);
                }
            }
            "short_budget" => self.config.short_budget = !self.config.short_budget,
            "native" => self.config.native = !self.config.native,
            "advanced_ui" => {
                self.config.advanced_ui = value.parse().map_err(|_| "顯示設定無效")?;
            }
            "feedback" => self.config.feedback = !self.config.feedback,
            "team" if matches!(value, "平台" | "交付") => self.config.team = value.into(),
            "upgrade" => self.config.skill = skills::update()?,
            "rollback" => self.config.skill = "training-1".into(),
            "standard" | "personal" => self.schedule(id, op, value, now)?,
            "cancel" => {
                let s = self
                    .cases
                    .get_mut(id)
                    .and_then(|c| c.sessions.get_mut(value))
                    .ok_or("無進行中調查")?;
                if s.state == "running" {
                    s.stream = None;
                    s.state = "cancelled".into();
                    self.audit
                        .push(format!("{now} demo {id} {value} {} cancelled", s.skill));
                }
            }
            "related" => {
                let a = self.cases.get(value).ok_or("無事件")?;
                let c = self.cases.get(id).ok_or("無案件")?;
                if !a.alert
                    || c.alert
                    || a.service != c.service
                    || a.env != c.env
                    || a.closed
                    || c.closed
                {
                    return Err("關聯條件不符".into());
                }
                self.cases.get_mut(id).unwrap().related = value.into();
            }
            "close" => {
                let c = self.cases.get_mut(id).ok_or("無案件")?;
                if c.closed || c.alert {
                    return Err("無法在本機標記結案".into());
                }
                c.closed = true;
                self.queue(id, "closed", now, json!(true))
            }
            "clear" => self.clear_closed(id)?,
            "reply" | "proof" | "correction" if self.cases.contains_key(id) => {
                let data = match op {
                    "correction" if matches!(value, "Adopt" | "Modify" | "Reject") => {
                        json!({"rating":value})
                    }
                    "proof" if matches!(value, "effective" | "missingStep" | "unknown") => {
                        json!({"result":value,"reference":"DEMO-TRACE"})
                    }
                    "reply" if !value.is_empty() => self.demo_reply(id, value),
                    _ => return Err("資料不符".into()),
                };
                self.queue(id, op, now, data)
            }
            _ => return Err("未授權操作".into()),
        }
        Ok(())
    }
}
