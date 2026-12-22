// One read-only loopback poller per dedicated workspace. Never persist raw labels or auth.
use crate::{
    domain::{Board, Case},
    now, App,
};
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    sync::{Arc, LazyLock},
    time::Duration,
};

pub struct Config {
    pub port: u16,
    interval: u64,
    auth: String,
    pub workspace: Option<crate::sources::Workspace>,
}
impl Config {
    pub fn read() -> Result<Option<Self>, String> {
        let Some(port) = std::env::var_os("ADE_KUMA_PORT").or_else(crate::profile::kuma_port)
        else {
            return Ok(None);
        };
        if !crate::model::enabled() {
            return Err("Kuma 需要值班平台工作區".into());
        }
        let port = port
            .to_str()
            .and_then(|v| v.parse::<u16>().ok())
            .filter(|n| *n != 0)
            .ok_or("Kuma 連接埠無效")?;
        let interval = std::env::var("ADE_KUMA_INTERVAL")
            .unwrap_or_else(|_| crate::profile::interval())
            .parse::<u64>()
            .map_err(|_| "Kuma 間隔無效")?;
        if !(30..=60).contains(&interval) && !(crate::testing() && interval == 1) {
            return Err("巡檢間隔應為 30 到 60 秒".into());
        }
        Ok(Some(Self {
            port,
            interval,
            workspace: std::env::var("ADE_WORKSPACE_SOURCES")
                .ok()
                .map(|v| serde_json::from_str(&v))
                .transpose()
                .map_err(|_| "共用來源設定無效")?,
            auth: std::env::var("ADE_KUMA_AUTH").unwrap_or_default(),
        }))
    }
    pub fn prepare(&self, b: &mut Board) {
        b.model.awaiting_poll = true;
        b.unified = self.workspace.is_some();
        let state = b.kuma.get_or_insert_with(Default::default);
        state.interval = self.interval;
        for m in state.monitors.values_mut() {
            m.up = None;
        }
        b.unknown = true;
        b.monitor_error = "正在確認 Uptime Kuma 狀態".into();
    }
}
#[derive(Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct State {
    interval: u64,
    monitors: BTreeMap<u64, Monitor>,
    sequence: u64,
}
#[derive(Clone, Default, PartialEq, Serialize, Deserialize)]
struct Monitor {
    name: String,
    up: Option<bool>,
    active: Option<String>,
}
pub(super) type Rows = BTreeMap<u64, (String, Option<bool>)>;

fn valid_monitor_name(value: &str) -> bool {
    use unicode_normalization::UnicodeNormalization;
    !value.is_empty()
        && value.chars().count() <= 80
        && !value.chars().any(char::is_control)
        && !value
            .nfkc()
            .collect::<String>()
            .split(|c: char| !c.is_ascii_alphanumeric() && c != '-' && c != '_')
            .any(|v| crate::model::company::assigned::valid_id(&v.to_ascii_uppercase()))
}

fn parse(text: &str) -> Option<Rows> {
    // Consume whole labels so a URL or an escaped quote cannot forge a monitor ID.
    static LABEL: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r#"^([a-zA-Z_][a-zA-Z_0-9]*)="((?:[^"\\]|\\.)*)"(,|$)"#).unwrap()
    });
    let mut rows = Rows::new();
    for line in text.lines().filter(|l| l.starts_with("monitor_status{")) {
        let (mut labels, value) = line.strip_prefix("monitor_status{")?.rsplit_once('}')?;
        let mut id = None;
        let mut name = None;
        while !labels.is_empty() {
            let caps = LABEL.captures(labels)?;
            match &caps[1] {
                "monitor_id" if id.is_none() => id = Some(caps[2].parse::<u64>().ok()?),
                "monitor_name" if name.is_none() => name = Some(caps[2].to_owned()),
                "monitor_id" | "monitor_name" => return None,
                _ => {}
            }
            labels = &labels[caps[0].len()..];
        }
        let id = id?;
        let name = name
            .filter(|v| valid_monitor_name(v))
            .unwrap_or_else(|| format!("監控 {id}"));
        let up = match value.trim() {
            "1" => Some(true),
            "0" => Some(false),
            _ => None,
        };
        if rows.insert(id, (name, up)).is_some() {
            return None;
        }
    }
    (!rows.is_empty()).then_some(rows)
}

impl State {
    pub(crate) fn validated_name(&self, c: &Case) -> Option<String> {
        let m = self.monitors.get(&c.kuma_id)?;
        if m.active.as_deref() != Some(c.id.as_str()) || m.up != Some(false) {
            return None;
        }
        if !valid_monitor_name(&m.name) {
            return None;
        }
        Some(m.name.clone())
    }
    pub(crate) fn fresh(&self, sample: u64, t: u64) -> bool {
        sample > 0 && t.saturating_sub(sample) <= self.interval * 2 + 5
    }
    pub fn down(&self, id: u64) -> bool {
        self.monitors.get(&id).is_some_and(|m| m.up == Some(false))
    }
    pub fn summary(&self) -> String {
        let up = self
            .monitors
            .values()
            .filter(|m| m.up == Some(true))
            .count();
        let down = self
            .monitors
            .values()
            .filter(|m| m.up == Some(false))
            .count();
        format!(
            "已知監控 {} 項，正常 {up} 項，異常 {down} 項，未知 {} 項。",
            self.monitors.len(),
            self.monitors.len() - up - down
        )
    }
    pub fn evidence(&self, c: &Case) -> String {
        let Some(m) = self.monitors.get(&c.kuma_id) else {
            return "狀態未知".into();
        };
        let status = match m.up {
            Some(true) => "正常 (1)",
            Some(false) => "異常 (0)",
            None => "未知",
        };
        format!(
            "監控 #{} {} 目前狀態{}。僅有監控狀態，無根因或 HTTP 回應碼資料。",
            c.kuma_id, m.name, status
        )
    }
}
pub(super) fn apply(b: &mut Board, rows: Option<Rows>, t: u64) {
    b.model.awaiting_poll = false;
    let mut state = b.kuma.take().unwrap();
    let mut rows = rows.unwrap_or_default();
    let mut schedule = Vec::new();
    let mut gap = rows.is_empty();
    if !gap {
        b.sample = t;
    }
    for id in state.monitors.keys() {
        rows.entry(*id)
            .or_insert_with(|| (state.monitors[id].name.clone(), None));
    }
    for (id, (name, up)) in rows {
        let m = state.monitors.entry(id).or_default();
        m.name = name.clone();
        m.up = up;
        match up {
            None => gap = true,
            Some(true) => {
                if let Some(key) = m.active.take() {
                    if let Some(c) = b.cases.get_mut(&key) {
                        c.closed = true;
                        c.updated = t;
                        c.closed_after_message = b.agent.serial;
                        for s in c.sessions.values_mut().filter(|s| s.state == "running") {
                            s.state = "cancelled".into();
                            b.model.status = "監控恢復，已停止本輪調查".into();
                        }
                        b.model.follows.remove(&key);
                        b.notice(format!("{key} 已恢復"));
                    }
                }
            }
            Some(false) => {
                if m.active.is_none() {
                    state.sequence += 1;
                    let key = format!("KUMA-{}", state.sequence);
                    let c = Case {
                        id: key.clone(),
                        kuma_id: id,
                        title: format!("{name} · 探測異常"),
                        alert: true,
                        severity: 3,
                        env: "Kuma".into(),
                        team: "平台".into(),
                        service: "Uptime Kuma".into(),
                        sources: vec!["Uptime Kuma".into()],
                        opened: t,
                        updated: t,
                        description: format!("監控 #{id} 回報異常，請依監控證據查證。"),
                        ..Default::default()
                    };
                    if b.unified {
                        crate::unified::monitor(b, c, &name, t);
                    } else {
                        b.cases.insert(key.clone(), c);
                    }
                    b.notice(format!("本輪 1 件新事件 · {key}"));
                    m.active = Some(key);
                }
                let key = m.active.as_ref().unwrap();
                let paused = b.model.analysis_engine == "opencode"
                    && b.model.cloud_chat
                    && b.model.initial_paused;
                if !b.unified
                    && !paused
                    && b.config.auto
                    && b.cases.get(key).is_some_and(|c| {
                        c.sessions
                            .get("standard")
                            .is_none_or(|s| s.state == "interrupted")
                    })
                {
                    schedule.push(key.clone());
                }
            }
        }
    }
    let msg = "Uptime Kuma 監控資料不完整，保留未結事件。";
    if gap && b.monitor_error != msg {
        b.agent.say(t, "", "監控狀態未知", msg.into(), vec![]);
    }
    if !gap && b.monitor_error == msg {
        b.agent.say(
            t,
            "",
            "巡檢資料已更新",
            "已重新取得監控資料，依各項探測判定是否恢復。".into(),
            vec![],
        );
    }
    b.unknown = gap;
    b.monitor_error = if gap { msg.into() } else { String::new() };
    b.kuma = Some(state);
    // Company dispatch validates the monitor source when reserving work.
    // Publish the current snapshot before reserving the newly observed alerts.
    if gap && b.model.analysis_engine == "opencode" && b.model.cloud_chat {
        return;
    }
    for key in schedule {
        crate::model::schedule_event(b, &key, t);
    }
}
pub(super) fn client() -> ureq::Agent {
    ureq::Agent::config_builder()
        .http_status_as_error(false)
        .proxy(None)
        .max_redirects(0)
        .timeout_global(Some(Duration::from_secs(5)))
        .build()
        .into()
}
pub fn start(app: Arc<App>, cfg: Config) {
    std::thread::spawn(move || {
        let http = client();
        let mut resume = std::time::Instant::now();
        loop {
            let rows = crate::sources::metrics(&http, cfg.port, &cfg.auth).and_then(|v| parse(&v));
            let extra = cfg
                .workspace
                .as_ref()
                .map(|cfg| cfg.poll(&http, &mut resume));
            if app
                .change(|b| {
                    let t = now();
                    if rows.is_some() {
                        b.source_times.insert("Uptime Kuma".into(), t);
                    }
                    apply(b, rows, t);
                    if let Some(sample) = extra {
                        crate::unified::update(b, sample, t);
                    }
                    crate::model::follow::tick(b, now());
                    Ok(())
                })
                .is_err()
            {
                eprintln!("Kuma 巡檢狀態寫入失敗");
            }
            std::thread::sleep(Duration::from_secs(cfg.interval));
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    fn board() -> Board {
        let mut b = Board::default();
        b.kuma = Some(State::default());
        b.config.onboarded = true;
        crate::model::prepare(&mut b, now());
        assert!(b.cases.is_empty());
        b
    }
    fn sample(v: &str) -> Option<Rows> {
        parse(&format!(
            r#"monitor_status{{monitor_name="測試 服務",monitor_id="7",monitor_url="http://localhost/private"}} {v}"#
        ))
    }
    #[test]
    fn operational_labels_preserve_source_text_but_exclude_foreign_cases() {
        for name in [
            "OAuth access token 自動更新失敗",
            "database password 輪替作業需要核對",
            "Authorization header 設定需要檢查",
            "Kubernetes Secret 掛載更新未生效",
            "API key 到期通知未觸發",
            "service credentials 定期換發流程尚待驗證",
            "API keys 批次撤銷作業已完成",
            "access tokens 手動重設後需要確認",
            "Secret 注入設定仍未套用",
        ] {
            let metric = format!(r#"monitor_status{{monitor_id="7",monitor_name="{name}"}} 0"#);
            assert_eq!(parse(&metric).unwrap()[&7], (name.into(), Some(false)));
        }
        for name in [
            "credential=synthetic",
            "password abc",
            "token 機密短語",
            "password 輪替作業需要核對=synthetic",
            "token 更新作業，值=synthetic",
            "Secret 注入設定 synthetic",
            "token 自動更新失敗; glpat-syntheticValue",
            "https://example.invalid/status",
        ] {
            let metric = format!(r#"monitor_status{{monitor_id="7",monitor_name="{name}"}} 0"#);
            assert_eq!(
                parse(&metric).unwrap()[&7],
                (name.into(), Some(false)),
                "{name}"
            );
        }
        for name in ["OPS-499 自動更新失敗", "", "foo\tbar", &"a".repeat(81)] {
            let metric = format!(r#"monitor_status{{monitor_id="7",monitor_name="{name}"}} 0"#);
            assert_eq!(
                parse(&metric).unwrap()[&7],
                ("監控 7".into(), Some(false)),
                "{name}"
            );
        }
    }
    #[test]
    fn parse_exact_status_labels_and_reject_ambiguity() {
        let one = r#"monitor_status{tag="foo,monitor_id=\"90\"",monitor_id="5",monitor_name="health check"} 0"#;
        assert_eq!(
            parse(one).unwrap()[&5],
            ("health check".into(), Some(false))
        );
        assert!(parse(&format!("{one}\n{one}")).is_none());
        assert!(parse("monitor_status{monitor_name=\"x\"} 1").is_none());
        assert!(parse("monitor_status{monitor_id=\"7\",monitor_id=\"9\"} 1").is_none());
        assert_eq!(sample("2").unwrap()[&7].1, None);
    }
    #[test]
    fn company_first_kuma_alert_is_scheduled_exactly_once() {
        let mut b = board();
        b.model.company = true;
        b.model.cloud_chat = true;
        b.model.analysis_engine = "opencode".into();
        apply(&mut b, sample("0"), 7);
        assert!(
            b.cases["KUMA-1"]
                .sessions
                .get("standard")
                .is_some_and(|s| s.new_alert),
            "company alert was received but has no first AI investigation"
        );
        apply(&mut b, sample("0"), 8);
        assert_eq!(b.model.generation, 1);
    }

    #[test]
    fn paused_kuma_analysis_keeps_the_alert_and_resumes_once() {
        let mut b = board();
        b.model.company = true;
        b.model.cloud_chat = true;
        b.model.analysis_engine = "opencode".into();
        b.model.initial_paused = true;
        apply(&mut b, sample("0"), 6);
        assert!(b.cases["KUMA-1"].sessions.is_empty());
        b.model.initial_paused = false;
        apply(&mut b, sample("0"), 7);
        assert!(b.cases["KUMA-1"].sessions["standard"].new_alert);
        apply(&mut b, sample("0"), 8);
        assert_eq!(b.model.generation, 1);
    }

    #[test]
    fn outage_gap_recovery_and_new_incident() {
        let mut b = board();
        apply(&mut b, sample("1"), 1);
        assert!(b.cases.is_empty());
        apply(&mut b, sample("0"), 2);
        apply(&mut b, sample("0"), 3);
        assert_eq!(b.model.generation, 1);
        apply(&mut b, None, 4);
        apply(&mut b, sample("3"), 5);
        assert!(b.unknown && !b.cases["KUMA-1"].closed);
        assert_eq!(b.agent.messages.len(), 1);
        apply(&mut b, sample("1"), 6);
        apply(&mut b, sample("1"), 7);
        assert_eq!(b.cases["KUMA-1"].sessions["standard"].state, "cancelled");
        assert_eq!(b.notices.iter().filter(|n| n.contains("已恢復")).count(), 1);
        apply(&mut b, sample("0"), 8);
        assert!(b.cases["KUMA-1"].closed && !b.cases["KUMA-2"].closed);
        assert_eq!(b.model.generation, 2);
        assert!(!serde_json::to_string(&b).unwrap().contains("private"));
    }
    #[test]
    fn restart_waits_for_new_sample() {
        let mut b = board();
        apply(&mut b, sample("0"), 1);
        let dir = std::env::temp_dir().join(format!("ade-kuma-{}-{}", std::process::id(), now()));
        std::fs::create_dir(&dir).unwrap();
        let file = dir.join("test.sqlite");
        crate::storage::load(&file).unwrap();
        crate::storage::save(&file, &mut b, None).unwrap();
        let mut b = crate::storage::load(&file).unwrap();
        std::fs::remove_dir_all(dir).unwrap();
        let cfg = Config {
            port: 3001,
            auth: String::new(),
            workspace: None,
            interval: 30,
        };
        cfg.prepare(&mut b);
        crate::model::prepare(&mut b, now());
        apply(&mut b, None, 2);
        assert_eq!(b.cases["KUMA-1"].sessions["standard"].state, "interrupted");
        apply(&mut b, sample("0"), 3);
        assert_eq!(b.cases.len(), 1);
        assert_eq!(b.model.generation, 2);
        b.cases
            .get_mut("KUMA-1")
            .unwrap()
            .sessions
            .get_mut("standard")
            .unwrap()
            .state = "done".into();
        b.interrupt();
        cfg.prepare(&mut b);
        apply(&mut b, sample("0"), 4);
        assert_eq!(b.model.generation, 2);
    }
    #[test]
    fn missing_monitor_and_auto_disabled() {
        let mut b = board();
        b.config.auto = false;
        apply(&mut b, sample("0"), 1);
        let other = parse(r#"monitor_status{monitor_id="8",monitor_name="other"} 1"#);
        apply(&mut b, other, 2);
        assert!(b.unknown && !b.cases["KUMA-1"].closed);
        assert_eq!(b.model.generation, 0);
        crate::model::dispatch::select_model(&mut b, "subscription").unwrap();
        assert!(b.model.cloud_chat && !b.config.auto);
    }
}
