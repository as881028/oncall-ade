// Isolated source lab only. No company endpoints, redirects, database writes or outbox.
use crate::{agent::Agent, App};
use serde::Deserialize;
use serde_json::Value;
use std::{
    sync::Arc,
    time::{Duration, Instant},
};
#[derive(Deserialize)]
struct Endpoints {
    service: u16,
    kuma: u16,
    grafana: u16,
    jira_auth: String,
    kuma_auth: String,
    grafana_auth: String,
}
#[derive(Clone, Copy, PartialEq, Debug)]
enum Ticket {
    Absent,
    Assigned,
    Limited,
    Unknown,
}
#[derive(Clone, Copy, PartialEq, Debug)]
struct Sample {
    up: Option<bool>,
    queue: Option<u32>,
    ticket: Ticket,
}
#[derive(Default)]
struct Feed {
    previous: Option<Sample>,
    outage: bool,
    backlog: bool,
    assigned: bool,
}
fn queue(v: &Value, now: u64) -> Option<u32> {
    if v["status"] != "success" || v["data"]["resultType"] != "matrix" {
        return None;
    }
    let rows = v["data"]["result"].as_array()?;
    if rows.len() != 1 || rows[0]["metric"]["pool"] != "lab" || rows[0]["metric"]["job"] != "ade" {
        return None;
    }
    let last = rows[0]["values"].as_array()?.last()?;
    let at = last[0].as_f64()?;
    if !(0.0..=5.0).contains(&(now as f64 + 1.0 - at)) {
        return None;
    }
    last[1].as_str()?.parse().ok()
}
fn health(text: &str, port: u16) -> Option<bool> {
    let url = format!("monitor_url=\"http://127.0.0.1:{port}/health\"");
    let mut rows = text.lines().filter(|s| {
        s.starts_with("monitor_status{")
            && s.contains("monitor_name=\"ade-payment\"")
            && s.contains(&url)
    });
    let status = rows.next()?.split_whitespace().nth(1)?;
    if rows.next().is_some() {
        return None;
    }
    match status {
        "1" => Some(true),
        "0" => Some(false),
        _ => None,
    }
}
fn ticket(v: &Value) -> Ticket {
    if v["isLast"] != true {
        return Ticket::Unknown;
    }
    match v["issues"].as_array() {
        Some(rows) if rows.is_empty() => Ticket::Absent,
        Some(rows)
            if rows.len() == 1
                && rows[0]["key"] == "LAB-101"
                && rows[0]["fields"]["assignee"]["accountId"] == "lab-user"
                && rows[0]["fields"]["status"]["name"] == "Open" =>
        {
            Ticket::Assigned
        }
        _ => Ticket::Unknown,
    }
}
enum Failure {
    Limited(Duration),
    Unavailable,
}
pub fn metrics(http: &ureq::Agent, port: u16, auth: &str) -> Option<String> {
    fetch(http, port, "metrics", auth).ok()
}
fn fetch(http: &ureq::Agent, port: u16, path: &str, auth: &str) -> Result<String, Failure> {
    let req = http.get(format!("http://127.0.0.1:{port}/{path}"));
    let req = if auth.is_empty() {
        req
    } else {
        req.header("Authorization", auth)
    };
    let mut r = req.call().map_err(|_| Failure::Unavailable)?;
    if r.status() == 429 {
        let seconds = r
            .headers()
            .get("Retry-After")
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.parse::<u32>().ok())
            .unwrap_or(3)
            .max(1);
        return Err(Failure::Limited(Duration::from_secs(seconds.into())));
    }
    if r.status() != 200 {
        return Err(Failure::Unavailable);
    }
    r.body_mut()
        .with_config()
        .limit(1024 * 1024)
        .read_to_string()
        .map_err(|_| Failure::Unavailable)
}
const QUEUE_PATH:&str="api/datasources/proxy/uid/ade/api/v1/query?query=ade_runner_queue%7Bjob%3D%22ade%22%2Cpool%3D%22lab%22%7D%5B6s%5D";
const JQL:&str="rest/api/3/search/jql?jql=project%20%3D%20LAB%20AND%20assignee%20%3D%20currentUser%28%29%20AND%20resolution%20%3D%20Unresolved&fields=summary,status,assignee";
impl Endpoints {
    fn read(&self, http: &ureq::Agent, resume: &mut Instant) -> Sample {
        let up = fetch(http, self.kuma, "metrics", &self.kuma_auth)
            .ok()
            .and_then(|v| health(&v, self.service));

        let queue = fetch(http, self.grafana, QUEUE_PATH, &self.grafana_auth)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .and_then(|v| queue(&v, crate::now()));

        let ticket = if Instant::now() < *resume {
            Ticket::Limited
        } else {
            match fetch(http, self.service, JQL, &self.jira_auth) {
                Ok(s) => serde_json::from_str(&s)
                    .ok()
                    .map(|v| ticket(&v))
                    .unwrap_or(Ticket::Unknown),
                Err(Failure::Limited(wait)) => {
                    *resume = Instant::now() + wait;
                    Ticket::Limited
                }
                Err(_) => Ticket::Unknown,
            }
        };
        Sample { up, queue, ticket }
    }
}
impl Feed {
    fn record(&mut self, agent: &mut Agent, s: Sample, now: u64) {
        let prev = self.previous.replace(s);
        if prev == Some(s) {
            return;
        }
        let mut say = |title: &str, text: &str| agent.say(now, "", title, text.into(), vec![]);
        if prev.is_none_or(|p| p.up != s.up) {
            match s.up {
                Some(false) => {
                    self.outage = true;
                    say(
                        "付款 API · 服務中斷",
                        "Uptime Kuma 的 HTTP 探測失敗。先確認影響範圍，尚無證據判定根因。",
                    )
                }
                Some(true) => {
                    say(
                        if self.outage {
                            "付款 API · 已恢復"
                        } else {
                            "付款 API · 正常"
                        },
                        "Uptime Kuma 的 HTTP 探測成功。",
                    );
                    self.outage = false
                }
                None => say(
                    "付款 API · 狀態未知",
                    "未取得有效的 Uptime Kuma 狀態，保留原告警。",
                ),
            }
        }
        if prev.is_none_or(|p| p.queue != s.queue) {
            match s.queue {
                Some(n) => {
                    let high = n > 20;
                    if high != self.backlog || prev.is_none_or(|p| p.queue.is_none()) {
                        let title = if high {
                            "Runner Queue · 超標"
                        } else if self.backlog {
                            "Runner Queue · 已回落"
                        } else {
                            "Runner Queue · 正常"
                        };
                        say(title,&format!("Grafana 查詢 Prometheus，lab 池目前有 {n} 件排隊，測試門檻 20 件。"))
                    }
                    self.backlog = high
                }
                None => say(
                    "Runner Queue · 資料未知",
                    "Grafana 未提供唯一且新鮮的樣本，不能判定回落。",
                ),
            }
        }
        if prev.is_none_or(|p| p.ticket != s.ticket) {
            match s.ticket {
                Ticket::Assigned if !self.assigned => {
                    let detail = match s.up {
                        Some(false) => "付款 API 探測失敗，正在確認影響範圍。",
                        Some(true) => "付款 API 目前探測正常，仍需核對發生時間。",
                        None => "付款 API 狀態待確認。",
                    };
                    say(
                        "Jira · LAB-101 已派給你",
                        &format!("建議回覆：已收到回報。{detail}請提供遮蔽後的請求編號。未送出。"),
                    );
                    self.assigned = true
                }
                Ticket::Limited => say(
                    "Jira · 查詢限流",
                    "收到 HTTP 429，暫停查詢。既有案件狀態不變。",
                ),
                Ticket::Unknown => say("Jira · 資料未知", "查詢未完整成功，保留先前狀態。"),
                other => {
                    self.assigned = other == Ticket::Assigned;
                    if prev.is_some_and(|p| matches!(p.ticket, Ticket::Limited | Ticket::Unknown)) {
                        say("Jira · 查詢恢復", "重新取得完整清單，未重複通知既有案件。")
                    }
                }
            }
        }
    }
}
#[tauri::command]
pub fn source_lab() -> bool {
    crate::testing() && std::env::var_os("ADE_SOURCE_LAB").is_some()
}
#[tauri::command]
pub fn rendered(step: u8) {
    if source_lab() || (crate::testing() && std::env::var_os("ADE_KUMA_PORT").is_some()) {
        println!("ADE rendered {step}")
    }
}
pub fn start(app: Arc<App>) {
    let cfg: Endpoints = serde_json::from_str(&std::env::var("ADE_SOURCE_LAB").unwrap_or_default())
        .expect("invalid source lab config");
    std::thread::spawn(move || {
        let http = ureq::Agent::config_builder()
            .proxy(None)
            .http_status_as_error(false)
            .max_redirects(0)
            .timeout_global(Some(Duration::from_secs(2)))
            .build()
            .into();
        let mut feed = Feed::default();
        let mut resume = Instant::now();
        loop {
            let s = cfg.read(&http, &mut resume);
            if let Ok(mut b) = app.board.lock() {
                let now = crate::now();
                if s.up.is_some() {
                    b.sample = now
                }
                if matches!(s.ticket, Ticket::Absent | Ticket::Assigned) {
                    b.jira_at = now;
                }
                b.jira_error = match s.ticket {
                    Ticket::Limited => "查詢限流",
                    Ticket::Unknown => "查詢失敗",
                    _ => "",
                }
                .into();
                b.monitor_error = if s.up.is_none() || s.queue.is_none() {
                    "部分資料無法取得"
                } else {
                    ""
                }
                .into();
                feed.record(&mut b.agent, s, now);
            }
            std::thread::sleep(Duration::from_millis(1400))
        }
    });
}
#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn missing_stale_or_ambiguous_is_not_zero() {
        let mut v = json!({"status":"success","data":{"resultType":"matrix","result":[{"metric":{"pool":"lab","job":"ade"},"values":[[100,"0"]]}]}});
        assert_eq!(queue(&v, 100), Some(0));
        assert_eq!(queue(&v, 110), None);
        assert_eq!(queue(&v, 90), None);
        let row = v["data"]["result"][0].clone();
        v["data"]["result"] = json!([row, row]);
        assert_eq!(queue(&v, 100), None);
        v["data"]["result"] = json!([]);
        assert_eq!(queue(&v, 100), None);
        assert_eq!(health("monitor_status{monitor_name=\"ade-payment\",monitor_url=\"http://127.0.0.1:8/health\"} 2",8),None);
        assert_eq!(ticket(&json!({"issues":[]})), Ticket::Unknown);
    }
    #[test]
    fn gaps_and_duplicates_preserve_incidents() {
        let mut a = Agent::default();
        let mut f = Feed::default();
        let bad = Sample {
            up: Some(false),
            queue: Some(43),
            ticket: Ticket::Assigned,
        };
        f.record(&mut a, bad, 1);
        f.record(&mut a, bad, 2);
        assert_eq!(a.messages.len(), 3);
        f.record(
            &mut a,
            Sample {
                up: None,
                queue: None,
                ticket: Ticket::Limited,
            },
            3,
        );
        assert!(f.outage && f.backlog && f.assigned);
        f.record(
            &mut a,
            Sample {
                up: Some(true),
                queue: Some(3),
                ticket: Ticket::Assigned,
            },
            4,
        );
        assert_eq!(
            a.messages
                .iter()
                .filter(|m| m.title.contains("已派給你"))
                .count(),
            1
        );
        assert!(a.messages.iter().any(|m| m.title.ends_with("已回落")));
        assert!(a.messages.iter().any(|m| m.title.ends_with("已恢復")));
    }
}

// Same loopback Grafana and Jira adapters, without the presentation-only lab feed.
#[derive(Deserialize)]
pub struct Workspace {
    service: u16,
    grafana: u16,
    jira_auth: String,
    grafana_auth: String,
}
fn issues(text: &str) -> Option<Vec<crate::unified::Ticket>> {
    let page: Value = serde_json::from_str(text).ok()?;
    if page["isLast"] != true || !page["nextPageToken"].is_null() {
        return None;
    }
    let mut out = vec![];
    let mut keys = std::collections::BTreeSet::new();
    for v in page["issues"].as_array()? {
        let f = &v["fields"];
        if f["assignee"]["accountId"] != "lab-user" || f["status"]["name"] != "Open" {
            return None;
        }
        let key = v["key"].as_str()?;
        if !keys.insert(key) || !key.starts_with("LAB-") || key[4..].parse::<u64>().is_err() {
            return None;
        }
        let field = |name: &str| -> Option<String> {
            let value = f[name].as_str()?.trim();
            if name == "summary" && value.is_empty() {
                return None;
            }
            crate::privacy::check_text(value).ok()?;
            (value.chars().count() <= 160).then(|| value.to_owned())
        };
        let updated = match f.get("updated") {
            None => String::new(),
            Some(raw) => {
                let s = raw.as_str()?;
                static STAMP: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
                    regex::Regex::new(r"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,9})?(?:Z|[+-][0-9]{2}:?[0-9]{2})$").unwrap()
                });
                if !STAMP.is_match(s) {
                    return None;
                }
                s.to_owned()
            }
        };
        out.push(crate::unified::Ticket {
            id: key.into(),
            updated,
            title: field("summary")?,
            service: field("service")?,
            env: field("environment")?,
            symptom: field("symptom")?,
        });
    }
    Some(out)
}
impl Workspace {
    pub fn poll(&self, http: &ureq::Agent, resume: &mut Instant) -> crate::unified::Sample {
        let queue = fetch(http, self.grafana, QUEUE_PATH, &self.grafana_auth)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .and_then(|v| queue(&v, crate::now()));
        let tickets = if Instant::now() < *resume {
            Err("Jira 查詢限流")
        } else {
            match fetch(
                http,
                self.service,
                &format!("{JQL},service,environment,symptom,updated"),
                &self.jira_auth,
            ) {
                Ok(s) => issues(&s).ok_or("Jira 資料不完整"),
                Err(Failure::Limited(wait)) => {
                    *resume = Instant::now() + wait;
                    Err("Jira 查詢限流")
                }
                Err(_) => Err("Jira 暫時無法查詢"),
            }
        };
        let observations = fetch(http, self.service, "observations", "")
            .ok()
            .and_then(|s| {
                let value: Value = serde_json::from_str(&s).ok()?;
                crate::privacy::validate(&value).ok()?;
                let rows: Vec<crate::unified::Observation> = serde_json::from_value(value).ok()?;
                rows.iter()
                    .all(|r| {
                        let Some((prefix, n)) = r.ticket.id.split_once('-') else {
                            return false;
                        };
                        matches!(
                            (r.origin.as_str(), prefix),
                            ("GitLab", "CI") | ("Harbor", "REL")
                        ) && n.parse::<u64>().is_ok()
                    })
                    .then_some(rows)
            });
        crate::unified::Sample {
            queue,
            tickets,
            observations,
        }
    }
}

#[cfg(test)]
#[test]
fn shared_client_preserves_retry_after() {
    use std::io::{Read, Write};
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let thread = std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        let mut buf = [0u8; 1024];
        let _ = stream.read(&mut buf).unwrap();
        stream.write_all(b"HTTP/1.1 429 Too Many Requests\r\nRetry-After: 7\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").unwrap();
    });
    let reply = fetch(&crate::kuma::client(), port, "test", "");
    thread.join().unwrap();
    assert!(matches!(reply,Err(Failure::Limited(wait)) if wait.as_secs()==7));
}

#[cfg(test)]
mod ticket_activity {
    use super::*;
    fn poll(b: &mut crate::domain::Board, at: u64, updated: &str) {
        let page = serde_json::json!({
            "isLast":true,
            "issues":[{"key":"LAB-9","fields":{"status":{"name":"Open"},
                "assignee":{"accountId":"lab-user"},"summary":"Report unavailable",
                "service":"reports","environment":"local","symptom":"delay","updated":updated}}]
        });
        let rows = issues(&page.to_string()).unwrap();
        crate::unified::update(
            b,
            crate::unified::Sample {
                tickets: Ok(rows),
                queue: Some(0),
                observations: Some(vec![]),
            },
            at,
        );
    }
    #[test]
    fn empty_page_requires_a_complete_successful_poll() {
        assert!(issues(r#"{"isLast":false,"issues":[]}"#).is_none());
        assert!(issues(r#"{"isLast":true,"issues":[{}]}"#).is_none());
        let mut b = crate::domain::Board::default();
        b.model.enabled = true;
        b.config.auto = false;
        b.unified = true;
        poll(&mut b, 10, "2026-12-19T09:00:00Z");
        let sample = |tickets| crate::unified::Sample {
            tickets,
            queue: Some(0),
            observations: Some(vec![]),
        };
        crate::unified::update(&mut b, sample(Err("limited")), 11);
        assert!(!b.cases["LAB-9"].unlisted);
        let old = b.clone();
        crate::unified::update(
            &mut b,
            sample(Ok(issues(r#"{"isLast":true,"issues":[]}"#).unwrap())),
            12,
        );
        crate::reconcile_board(&old, &mut b, 12, false);
        let c = &b.cases["LAB-9"];
        assert!(c.unlisted && !c.closed && c.update.is_some());
        assert_eq!(
            c.prompt.as_ref().unwrap().kind,
            crate::attention::Kind::Check
        );
        assert!(b.schedule("LAB-9", "standard", "查證", 13).is_err());
        poll(&mut b, 14, "2026-12-19T09:00:00Z");
        assert!(!b.cases["LAB-9"].unlisted && b.cases["LAB-9"].changed);
    }
    #[test]
    fn identical_title_new_revision_is_material() {
        let mut b = crate::domain::Board::default();
        b.config.auto = false;
        b.unified = true;
        b.model.enabled = true;
        poll(&mut b, 100, "2026-12-19T09:00:00Z");
        poll(&mut b, 101, "2026-12-19T09:00:00Z");
        assert!(!b.cases["LAB-9"].changed);
        let before = b.clone();
        poll(&mut b, 102, "2026-12-19T09:01:00Z");
        crate::reconcile_board(&before, &mut b, 102, false);
        let c = &b.cases["LAB-9"];
        assert!(c.changed && c.updated == 102 && c.update.is_some());
        assert!(b.model.generation == 0 && b.pending.is_empty());
    }
}
