// Isolated source lab only. No company endpoints, redirects, database writes or outbox.
use crate::{agent::Agent, App};
use serde::Deserialize;
use serde_json::Value;
use std::{
    sync::Arc,
    time::{Duration, Instant},
};
pub mod comments;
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
    if source_lab()
        || (crate::testing()
            && (crate::profile::company().is_some()
                || std::env::var_os("ADE_KUMA_PORT").is_some()
                || std::env::var_os("ADE_TEST_HOLD_CHAT").is_some()))
    {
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
// Normalized metadata from the local read-only adapter. Never infer the
// author from timing, or trust a last-comment view as a complete change set.
const LAB_PRINCIPAL: &str = "lab-user";
// The index is meaningful only in this exact response. The persisted
// second-resolution timestamp cannot select between simultaneous comments.
fn public_comments(
    metadata: &Value,
    updated: &str,
) -> Option<(crate::unified::Activity, Option<usize>)> {
    use crate::unified::Activity as Finding;
    use time::{format_description::well_known::Rfc3339, OffsetDateTime};
    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Activity<'a> {
        from: &'a str,
        through: &'a str,
        complete: bool,
        #[serde(borrow)]
        events: Vec<Change<'a>>,
    }
    #[derive(Deserialize)]
    #[serde(untagged, deny_unknown_fields)]
    enum Change<'a> {
        Timed {
            kind: &'a str,
            actor: &'a str,
            public: bool,
            #[serde(rename = "verifiedActor")]
            verified: bool,
            created: &'a str,
        },
        Legacy {
            kind: &'a str,
            actor: &'a str,
            public: bool,
        },
    }
    let activity = Activity::deserialize(metadata).ok()?;
    if !activity.complete || activity.through != updated || activity.events.is_empty() {
        return None;
    }
    // Jira also emits compact offsets (+0800). Compare instants, retaining
    // the exact original revision strings when checking interval coverage.
    fn instant(stamp: &str) -> Option<OffsetDateTime> {
        let offset = stamp.get(stamp.len().checked_sub(5)?..)?;
        if offset.starts_with(['+', '-']) && offset.as_bytes()[1..].iter().all(u8::is_ascii_digit) {
            let mut normalized = stamp.to_owned();
            normalized.insert(stamp.len() - 2, ':');
            OffsetDateTime::parse(&normalized, &Rfc3339).ok()
        } else {
            OffsetDateTime::parse(stamp, &Rfc3339).ok()
        }
    }
    let start = instant(activity.from)?;
    let end = instant(updated)?;
    if start >= end {
        return None;
    }
    let single = activity.events.len() == 1;
    let from = activity.from.to_owned();
    // The original adapter can attest only to one comment by the operator.
    if matches!(
        activity.events.as_slice(),
        [Change::Legacy {
            kind: "comment_added",
            actor: LAB_PRINCIPAL,
            public: true
        }]
    ) {
        return Some((Finding::OwnComment { from }, None));
    }
    let mut latest = None;
    let mut index = None;
    for (i, event) in activity.events.into_iter().enumerate() {
        let Change::Timed {
            kind: "comment_added",
            public: true,
            verified: true,
            actor,
            created,
        } = event
        else {
            return None;
        };
        if actor.is_empty() || actor.chars().any(|v| v.is_control() || v.is_whitespace()) {
            return None;
        }
        let created = instant(created)?;
        if created <= start || created > end {
            return None;
        }
        if actor != LAB_PRINCIPAL {
            match latest {
                Some(previous) if previous > created => (),
                Some(previous) if previous == created => index = None,
                _ => {
                    latest = Some(created);
                    index = Some(i);
                }
            }
        }
    }
    match latest {
        Some(when) => Some((
            Finding::OtherPublic {
                from,
                at: when.unix_timestamp().try_into().ok()?,
                end: end.unix_timestamp().try_into().ok()?,
            },
            index,
        )),
        None if single => Some((Finding::OwnComment { from }, None)),
        None => None,
    }
}
fn issues(text: &str) -> Option<Vec<crate::unified::Ticket>> {
    let page: Value = serde_json::from_str(text).ok()?;
    Some(
        issue_page(&page)?
            .into_iter()
            .map(|(ticket, _)| ticket)
            .collect(),
    )
}
fn issue_page(page: &Value) -> Option<Vec<(crate::unified::Ticket, Option<usize>)>> {
    if page["isLast"] != true || !page["nextPageToken"].is_null() {
        return None;
    }
    let mut out = vec![];
    let mut keys = std::collections::BTreeSet::new();
    for v in page["issues"].as_array()? {
        let f = &v["fields"];
        if f["assignee"]["accountId"] != LAB_PRINCIPAL || f["status"]["name"] != "Open" {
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
        let (activity, index) = match v.get("oncallActivity") {
            None => (crate::unified::Activity::Absent, None),
            Some(metadata) => public_comments(metadata, &updated)
                .unwrap_or((crate::unified::Activity::Other, None)),
        };
        out.push((
            crate::unified::Ticket {
                id: key.into(),
                activity,
                updated,
                title: field("summary")?,
                service: field("service")?,
                env: field("environment")?,
                symptom: field("symptom")?,
            },
            index,
        ));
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
                &format!("{JQL},service,environment,symptom,updated&expand=oncallActivity"),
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

    use crate::{
        domain::{Board, Case},
        review, unified,
    };
    use serde_json::json;
    const ID: &str = "LAB-17";
    const START: &str = "2026-12-19T11:00:00Z";
    const AFTER: &str = "2026-12-19T11:01:00Z";
    fn page(updated: &str) -> Value {
        json!({"isLast":true,"issues":[{"key":ID,"fields":{
            "assignee":{"accountId":"lab-user"},"status":{"name":"Open"},
            "summary":"下載失敗","service":"download","environment":"lab",
            "symptom":"availability","updated":updated}}]})
    }
    fn own() -> Value {
        let mut p = page(AFTER);
        p["issues"][0]["oncallActivity"] = json!({
            "from":START,"through":AFTER,"complete":true,
            "events":[{"kind":"comment_added","actor":"lab-user","public":true}]
        });
        p
    }
    fn ingest(b: &mut Board, p: &Value, t: u64) -> String {
        let before = b.clone();
        let tickets = issues(&p.to_string()).ok_or("Jira 資料不完整");
        unified::update(
            b,
            unified::Sample {
                tickets,
                queue: Some(1),
                observations: Some(vec![]),
            },
            t,
        );
        let brief = crate::reconcile_board(&before, b, t, false);
        crate::notify::take(b, brief)
    }
    fn draft() -> Board {
        let mut b = Board::default();
        b.unified = true;
        b.model.enabled = true;
        b.config.auto = false;
        b.unknown = false;
        unified::monitor(
            &mut b,
            Case {
                id: "KUMA-17".into(),
                alert: true,
                opened: 10,
                ..Default::default()
            },
            "download",
            10,
        );
        ingest(&mut b, &page(START), 11);
        b.cases.get_mut("KUMA-17").unwrap().closed = true;
        review::reconcile(&mut b, 12);
        let confirm = json!({"revision":b.cases[ID].review.revision,"note":"已確認下載正常"});
        review::confirm(&mut b, ID, &confirm.to_string(), 13).unwrap();
        review::reconcile(&mut b, 13);
        b
    }
    fn record(b: &mut Board) {
        let input = json!({"revision":b.cases[ID].review.revision,"action":"record","minutes":15});
        review::track_reply(b, ID, &input.to_string(), 14).unwrap();
        review::reconcile(b, 14);
    }
    #[test]
    fn operator_comment_preserves_deadline() {
        let mut b = draft();
        record(&mut b);
        assert!(ingest(&mut b, &page(START), 15).is_empty());
        assert_eq!(b.cases[ID].followup(), Some(914));
        let notification = ingest(&mut b, &own(), 16);
        let c = &b.cases[ID];
        assert_eq!(
            c.followup(),
            Some(914),
            "changed={} notification={notification}",
            c.changed
        );
        assert!(!c.changed && notification.is_empty());
    }
    #[test]
    fn operator_comment_does_not_create_unread() {
        let mut b = draft();
        record(&mut b);
        let seq = b.model.update_seq;
        ingest(&mut b, &own(), 16);
        assert_eq!(b.model.update_seq, seq);
    }
    #[test]
    fn gap_and_unchanged_page_keep_wait() {
        let mut b = draft();
        record(&mut b);
        let seq = b.model.update_seq;
        ingest(&mut b, &json!({"isLast":false,"issues":[]}), 15);
        assert!(!b.jira_error.is_empty());
        assert!(ingest(&mut b, &page(START), 16).is_empty());
        assert_eq!(b.cases[ID].followup(), Some(914));
        assert_eq!(b.model.update_seq, seq);
    }
    fn assert_reopened_once(b: &mut Board, p: &Value) {
        let seq = b.model.update_seq;
        let notice = ingest(b, p, 21);
        let c = &b.cases[ID];
        assert!(
            c.changed
                && c.followup().is_none()
                && c.review.draft.is_empty()
                && c.reply_base.is_none(),
            "{p}"
        );
        assert_eq!(
            c.prompt.as_ref().unwrap().kind,
            crate::attention::Kind::Retry
        );
        assert!(notice.contains("內容更新") && b.model.update_seq > seq);
        let seq = b.model.update_seq;
        assert!(ingest(b, p, 22).is_empty());
        assert_eq!(b.model.update_seq, seq);
    }
    #[test]
    fn incomplete_or_mixed_activity_never_hides_updates() {
        let me = json!({"kind":"comment_added","actor":"lab-user","public":true});
        let other = json!({"kind":"comment_added","actor":"lab-reporter","public":true});
        let mut cases = vec![page(AFTER)];
        for (key, value) in [
            ("complete", json!(false)),
            ("complete", json!("true")),
            ("unknown", json!(true)),
            ("through", json!(START)),
            ("from", json!("2026-12-19T10:00:00Z")),
            ("events", json!([])),
            ("events", json!([other])),
            ("events", json!([me, other])),
            ("events", json!([other, me])),
            ("events", json!([me, me])),
            (
                "events",
                json!([{"kind":"comment_added","actor":"lab-user","public":false}]),
            ),
            (
                "events",
                json!([{"kind":"edit","actor":"lab-user","public":true}]),
            ),
            (
                "events",
                json!([{"kind":"comment_added","actor":"lab-user","public":true,"field":"priority"}]),
            ),
        ] {
            let mut p = own();
            p["issues"][0]["oncallActivity"][key] = value;
            cases.push(p);
        }
        let mut backwards = own();
        let before = "2026-12-19T18:59:59+0800";
        backwards["issues"][0]["fields"]["updated"] = json!(before);
        backwards["issues"][0]["oncallActivity"]["through"] = json!(before);
        cases.push(backwards);
        let mut title = own();
        title["issues"][0]["fields"]["summary"] = json!("下載失敗範圍擴大");
        cases.push(title);
        for p in cases {
            let mut b = draft();
            record(&mut b);
            assert_reopened_once(&mut b, &p);
        }
    }
    #[test]
    fn correction_to_already_seen_revision_revokes_suppression() {
        let mut b = draft();
        record(&mut b);
        assert!(ingest(&mut b, &own(), 16).is_empty());
        assert!(ingest(&mut b, &page(AFTER), 17).is_empty());
        let mut mixed = own();
        mixed["issues"][0]["oncallActivity"]["events"]
            .as_array_mut()
            .unwrap()
            .insert(
                0,
                json!({"kind":"comment_added","actor":"lab-reporter","public":true}),
            );
        assert_reopened_once(&mut b, &mixed);
    }
    #[test]
    fn own_comment_at_deadline_still_reminds_once() {
        let mut b = draft();
        record(&mut b);
        assert_eq!(ingest(&mut b, &own(), 914), "待辦提醒 1 件");
        assert_eq!(b.cases[ID].followup(), Some(0));
        assert!(ingest(&mut b, &own(), 915).is_empty());
        assert!(b.pending.is_empty() && b.model.generation == 0);
    }
    #[test]
    fn resumed_poll_requires_full_coverage() {
        for full in [true, false] {
            let mut b = draft();
            record(&mut b);
            ingest(&mut b, &json!({"isLast":false,"issues":[]}), 15);
            assert!(b.cases[ID].review.draft.is_empty());
            if full {
                assert!(ingest(&mut b, &own(), 16).is_empty());
                assert_eq!(b.cases[ID].followup(), Some(914));
                assert!(b.cases[ID].review.draft.is_empty());
            } else {
                assert_reopened_once(&mut b, &page(AFTER));
            }
        }
    }
    #[test]
    fn consecutive_own_comments_before_and_after_record_survive_restart() {
        let mut b = draft();
        let revision = b.cases[ID].review.revision;
        let seq = b.model.update_seq;
        let evidence = unified::evidence(&b, &b.cases[ID]);
        assert!(evidence.1.ends_with(&format!(" 來源更新時間 {START}")));
        assert!(ingest(&mut b, &own(), 13).is_empty());
        assert_eq!(b.cases[ID].review.revision, revision);
        assert!(b.cases[ID].contact.is_none() && !b.cases[ID].review.draft.is_empty());
        record(&mut b);
        let dir = std::env::temp_dir().join(format!(
            "ade-comment-{}-{}",
            std::process::id(),
            crate::now()
        ));
        std::fs::create_dir(&dir).unwrap();
        let file = dir.join("case.sqlite");
        crate::storage::load(&file).unwrap();
        crate::storage::save(&file, &mut b, None).unwrap();
        let mut b = crate::storage::load(&file).unwrap();
        std::fs::remove_dir_all(dir).unwrap();
        let mut p = own();
        let third = "2026-12-19T19:02:00.000+0800";
        p["issues"][0]["fields"]["updated"] = json!(third);
        p["issues"][0]["oncallActivity"]["from"] = json!(AFTER);
        p["issues"][0]["oncallActivity"]["through"] = json!(third);
        assert!(ingest(&mut b, &p, 16).is_empty());
        assert_eq!(b.model.update_seq, seq);
        let c = &b.cases[ID];
        assert_eq!(c.source_version, third);
        assert_eq!(c.reply_base.as_deref(), Some(START));
        assert_eq!(c.followup(), Some(914));
        assert_eq!(unified::evidence(&b, c), evidence);
    }
    #[test]
    fn own_comment_outside_draft_or_wait_is_material() {
        let mut b = draft();
        b.cases.get_mut(ID).unwrap().review = Default::default();
        assert_reopened_once(&mut b, &own());
    }

    const FROM: &str = "1970-01-01T00:00:11Z";
    const THROUGH: &str = "1970-01-01T00:00:20Z";
    fn waiting() -> Board {
        let mut b = draft();
        b.cases.get_mut(ID).unwrap().source_version = FROM.into();
        record(&mut b);
        b
    }
    fn comments() -> Value {
        let mut p = page(THROUGH);
        p["issues"][0]["oncallActivity"] = json!({
            "from":FROM,"through":THROUGH,"complete":true,
            "events":[
                {"kind":"comment_added","actor":"account-47","verifiedActor":true,
                 "public":true,"created":"1970-01-01T08:00:17+0800"},
                {"kind":"comment_added","actor":"lab-user","verifiedActor":true,
                 "public":true,"created":THROUGH}
            ]
        });
        p
    }
    fn comment(b: &Board) -> Value {
        serde_json::to_value(&b.cases[ID]).unwrap()["reply_comment"].clone()
    }
    #[test]
    fn reply_comment_explains_a_single_update_even_if_operator_is_last() {
        let mut b = waiting();
        let p = comments();
        assert_reopened_once(&mut b, &p);
        assert_eq!(
            comment(&b),
            json!({"from":FROM,"through":THROUGH,"registered":14,"at":17})
        );
        assert!(!serde_json::to_string(&b.cases[ID])
            .unwrap()
            .contains("account-47"));
        let seq = b.model.update_seq;
        let mut saved: Board = serde_json::from_value(serde_json::to_value(&b).unwrap()).unwrap();
        for snapshot in [page(THROUGH), p.clone()] {
            assert!(ingest(&mut saved, &snapshot, 23).is_empty());
            assert_eq!(comment(&saved), comment(&b));
            assert_eq!(saved.model.update_seq, seq);
        }
        let mut correction = p.clone();
        correction["issues"][0]["oncallActivity"]["events"][0]["public"] = json!(false);
        assert!(ingest(&mut saved, &correction, 24).is_empty());
        assert!(comment(&saved).is_null());
        assert!(ingest(&mut saved, &p, 25).is_empty());
        assert!(comment(&saved).is_null());
        assert_eq!(saved.model.update_seq, seq);
        assert!(saved.cases[ID].changed);
        assert_eq!(saved.model.generation, 0);
        assert!(saved.pending.is_empty());
    }
    #[test]
    fn reply_comment_needs_verified_public_activity_strictly_after_registration() {
        for (key, value) in [
            ("verifiedActor", json!(false)),
            ("verifiedActor", json!(null)),
            ("actor", json!("")),
            ("actor", json!(" account-47")),
            ("actor", json!("lab-user")),
            ("public", json!(false)),
            ("kind", json!("comment_edited")),
            ("body", json!("ignored")),
            ("created", json!("1970-01-01T00:00:13Z")),
            ("created", json!("1970-01-01T00:00:14.900Z")),
            ("created", json!("1970-01-01T00:00:21Z")),
            ("created", json!("invalid")),
        ] {
            let mut p = comments();
            p["issues"][0]["oncallActivity"]["events"][0][key] = value;
            let mut b = waiting();
            assert_reopened_once(&mut b, &p);
            assert!(comment(&b).is_null(), "{p}");
        }
        for (key, value) in [
            ("from", json!("1970-01-01T00:00:12Z")),
            ("through", json!(FROM)),
            ("complete", json!(false)),
            ("extra", json!(true)),
        ] {
            let mut p = comments();
            p["issues"][0]["oncallActivity"][key] = value;
            let mut b = waiting();
            assert_reopened_once(&mut b, &p);
            assert!(comment(&b).is_null(), "{p}");
        }
    }

    #[test]
    fn reply_comment_is_limited_to_the_active_registration_and_current_revision() {
        let mut p = comments();
        p["issues"][0]["oncallActivity"]["events"]
            .as_array_mut()
            .unwrap()
            .pop();
        let mut b = waiting();
        b.cases.get_mut(ID).unwrap().contact.as_mut().unwrap().next = Some(0);
        assert_reopened_once(&mut b, &p);
        assert_eq!(comment(&b)["at"], 17);
        let mut replacement = b.clone();
        ingest(&mut replacement, &page("1970-01-01T00:00:23Z"), 24);
        assert!(comment(&replacement).is_null());
        let mut missing = b.clone();
        ingest(&mut missing, &json!({"isLast":true,"issues":[]}), 24);
        assert!(comment(&missing).is_null());
        ingest(&mut missing, &p, 25);
        assert!(comment(&missing).is_null());
        for change in [
            "closed",
            "reassigned",
            "removed",
            "different",
            "investigating",
        ] {
            let mut changed = b.clone();
            let c = changed.cases.get_mut(ID).unwrap();
            match change {
                "closed" => c.closed = true,
                "reassigned" => c.assignee = "other".into(),
                "removed" => c.contact = None,
                "different" => c.contact.as_mut().unwrap().at += 1,
                _ => changed.schedule(ID, "standard", "重新查證", 24).unwrap(),
            }
            crate::reconcile_board(&b, &mut changed, 24, false);
            assert!(comment(&changed).is_null(), "{change}");
        }
        for mut old in [draft(), waiting()] {
            let c = old.cases.get_mut(ID).unwrap();
            c.source_version = FROM.into();
            if let Some(contact) = &mut c.contact {
                contact.next = None;
            }
            // An outstanding draft without an active follow-up is invalidated.
            // That notification takes precedence over the ordinary edit.
            let seq = old.model.update_seq;
            assert_eq!(ingest(&mut old, &p, 21), "請重新確認 1 件");
            let c = &old.cases[ID];
            assert!(c.changed && c.review.draft.is_empty() && c.reply_base.is_none());
            assert_eq!(
                c.prompt.as_ref().unwrap().kind,
                crate::attention::Kind::Retry
            );
            assert_eq!(old.model.update_seq, seq + 1);
            assert!(ingest(&mut old, &p, 22).is_empty());
            assert_eq!(old.model.update_seq, seq + 1);
            assert!(comment(&old).is_null());
        }
    }

    #[test]
    fn reply_comment_does_not_guess_when_an_interval_is_corrected_or_in_the_future() {
        let mut b = waiting();
        let mut own = comments();
        own["issues"][0]["oncallActivity"]["events"]
            .as_array_mut()
            .unwrap()
            .remove(0);
        assert!(ingest(&mut b, &own, 20).is_empty());
        assert_eq!(b.cases[ID].followup(), Some(914));
        assert_reopened_once(&mut b, &comments());
        assert!(comment(&b).is_null());
        let mut b = waiting();
        assert!(ingest(&mut b, &comments(), 18).contains("內容更新"));
        assert!(comment(&b).is_null());
        assert!(ingest(&mut b, &comments(), 21).is_empty());
        assert!(comment(&b).is_null());
    }
}
