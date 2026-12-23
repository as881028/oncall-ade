// OpenCode 1.3.0. Keep prompts and answers out of Board, SQLite and feedback.
use crate::privacy::{check_text, validate};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashSet},
    sync::{Arc, Mutex},
    time::Duration,
};
type Result<T> = std::result::Result<T, &'static str>;
const OFF: &str = "無法核對 OpenCode，請檢查連線、認證與版本";
const INVALID: &str = "請求已失效或格式不符，請重新確認";
const BAD: &str = "請確認選項與回答內容";
type Roots = BTreeMap<String, String>;
struct Server {
    port: u16,
    auth: String,
    roots: Roots,
    http: ureq::Agent,
}
fn valid(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 100
        && s.bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-'))
}
fn field<'a>(v: &'a Value, k: &str) -> Result<&'a str> {
    v[k].as_str().filter(|s| valid(s)).ok_or(INVALID)
}
impl Server {
    fn config() -> Result<Option<Self>> {
        if crate::testing() || std::env::var_os("ADE_OC_ROOTS").is_none() {
            return Ok(None);
        }
        let env = |k| std::env::var(k).map_err(|_| OFF);
        let roots: Roots = serde_json::from_str(&env("ADE_OC_ROOTS")?).map_err(|_| OFF)?;
        let auth = env("ADE_OC_BASIC")?;
        if roots.is_empty()
            || roots.len() > 32
            || roots
                .iter()
                .any(|(k, v)| !valid(k) || !k.starts_with("ses_") || !valid(v))
            || auth.is_empty()
            || !auth
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"+/=".contains(&b))
        {
            return Err(OFF);
        }
        let port = env("ADE_OC_PORT")?.parse().map_err(|_| OFF)?;
        Ok(Some(Self {
            port,
            auth,
            roots,
            http: ureq::Agent::config_builder()
                .proxy(None)
                .max_redirects(0)
                .timeout_global(Some(Duration::from_secs(2)))
                .build()
                .into(),
        }))
    }
    fn call(&self, path: &str, body: Option<Value>) -> Result<Value> {
        let url = format!("http://127.0.0.1:{}/{path}", self.port);
        let auth = format!("Basic {}", self.auth);
        let mut r = match body {
            None => self.http.get(url).header("Authorization", auth).call(),
            Some(v) => self
                .http
                .post(url)
                .header("Authorization", auth)
                .send_json(v),
        }
        .map_err(|_| OFF)?;
        if r.status() != 200 {
            return Err(OFF);
        }
        r.body_mut()
            .with_config()
            .limit(1024 * 1024)
            .read_json()
            .map_err(|_| OFF)
    }
    fn list(&self) -> Result<(Vec<Card>, usize)> {
        let started = std::time::Instant::now();
        let mut skipped = 0;
        if self.call("global/health", None)?["version"] != "1.3.0" {
            return Err(OFF);
        }
        let mut cache = BTreeMap::new();
        let mut cards = vec![];
        for kind in ["question", "permission"] {
            let rows = self.call(kind, None)?;
            let rows = rows.as_array().filter(|a| a.len() <= 64).ok_or(INVALID)?;
            check_unique(rows)?;
            for row in rows {
                let route = trace(field(row, "sessionID")?, &self.roots, |id| {
                    if started.elapsed() > Duration::from_secs(5) {
                        return Err(OFF);
                    }
                    if !cache.contains_key(id) {
                        let session = self.call(&format!("session/{id}"), None)?;
                        if session["id"] != id || !session["time"]["archived"].is_null() {
                            return Err(INVALID);
                        }
                        let parent = match &session["parentID"] {
                            Value::Null => None,
                            _ => Some(field(&session, "parentID")?.to_owned()),
                        };
                        cache.insert(id.to_string(), parent);
                    }
                    Ok(cache[id].clone())
                });
                match route {
                    Ok(Some((case, path))) => match Card::new(kind, case, path, row.clone()) {
                        Ok(card) => cards.push(card),
                        Err(_) => skipped += 1,
                    },
                    Ok(None) => (),
                    Err(INVALID) => skipped += 1,
                    Err(err) => return Err(err),
                }
            }
        }
        Ok((cards, skipped))
    }
}
fn check_unique(rows: &[Value]) -> Result<()> {
    let mut seen = HashSet::new();
    for row in rows {
        if !seen.insert(field(row, "id")?) {
            return Err(INVALID);
        }
    }
    Ok(())
}
fn trace(
    id: &str,
    roots: &Roots,
    mut parent: impl FnMut(&str) -> Result<Option<String>>,
) -> Result<Option<(String, Vec<String>)>> {
    let mut path = vec![];
    let mut current = id.to_string();
    loop {
        if path.len() > 12 || !valid(&current) || path.contains(&current) {
            return Err(INVALID);
        }
        path.push(current.clone());
        match parent(&current)? {
            Some(p) => current = p,
            None => break,
        }
    }
    path.reverse();
    if path.iter().skip(1).any(|s| roots.contains_key(s)) {
        return Err(INVALID);
    }
    let id = path.first().unwrap();
    Ok(roots.get(id).cloned().map(|case| (case, path)))
}
#[derive(Clone, Serialize, PartialEq)]
pub struct Card {
    pub(crate) key: String,
    kind: String,
    case: String,
    path: Vec<String>,
    data: Value,
    once: bool,
}
impl Card {
    pub(crate) fn new(kind: &str, case: String, path: Vec<String>, raw: Value) -> Result<Self> {
        use sha2::{Digest, Sha256};
        let key = format!(
            "{:x}",
            Sha256::digest(json!([kind, case, path, raw]).to_string())
        );
        let mut once = false;
        let id = field(&raw, "id")?;
        let data = if kind == "question" {
            for q in raw["questions"]
                .as_array()
                .filter(|qs| !qs.is_empty() && qs.len() <= 16)
                .ok_or(INVALID)?
            {
                let mut labels = HashSet::new();
                if !q["question"].is_string()
                    || ["multiple", "custom"]
                        .iter()
                        .any(|k| q.get(k).is_some_and(|v| !v.is_boolean()))
                {
                    return Err(INVALID);
                }
                for o in q["options"].as_array().ok_or(INVALID)? {
                    if !labels.insert(
                        o["label"]
                            .as_str()
                            .filter(|v| !v.trim().is_empty())
                            .ok_or(INVALID)?,
                    ) || !o["description"].is_string()
                    {
                        return Err(INVALID);
                    }
                }
            }
            json!({"id":id,"questions":raw["questions"]})
        } else {
            let patterns = raw["patterns"]
                .as_array()
                .filter(|a| !a.is_empty() && a.iter().all(Value::is_string))
                .ok_or(INVALID)?;
            let pattern = patterns[0].as_str().unwrap();
            once = raw["permission"] == "read"
                && patterns.len() == 1
                && pattern.starts_with('/')
                && !pattern.contains("..")
                && pattern
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"/._-".contains(&b));
            json!({"id":id,"permission":field(&raw,"permission")?,"patterns":patterns})
        };
        validate(&data).map_err(|_| INVALID)?;
        Ok(Self {
            key,
            kind: kind.into(),
            case,
            path,
            data,
            once,
        })
    }
    pub(crate) fn for_display(&self) -> Self {
        let mut card = self.clone();
        if let Some(data) = card.data.as_object_mut() {
            data.remove("id");
        }
        card
    }
    pub(crate) fn payload(&self, d: &Decision) -> Result<(String, Value)> {
        let id = field(&self.data, "id")?;
        if self.kind == "permission" {
            if d.action != "reject" && !(self.once && d.action == "once") {
                return Err(BAD);
            }
            return Ok((format!("permission/{id}/reply"), json!({"reply":d.action})));
        }
        if d.action == "reject" {
            return Ok((format!("question/{id}/reject"), json!({})));
        }
        let qs = self.data["questions"].as_array().ok_or(INVALID)?;
        if d.action != "answer" || qs.len() != d.answers.len() {
            return Err(BAD);
        }
        for (q, a) in qs.iter().zip(&d.answers) {
            if a.is_empty()
                || a.len() > 32
                || (q["multiple"] != true && a.len() != 1)
                || a.iter().collect::<HashSet<_>>().len() != a.len()
            {
                return Err(BAD);
            }
            for v in a {
                if v.trim().is_empty()
                    || check_text(v).is_err()
                    || (q["custom"] == false
                        && !q["options"]
                            .as_array()
                            .unwrap()
                            .iter()
                            .any(|o| o["label"] == *v))
                {
                    return Err(BAD);
                }
            }
        }
        Ok((format!("question/{id}/reply"), json!({"answers":d.answers})))
    }
}
#[derive(Deserialize, PartialEq)]
pub struct Decision {
    pub(crate) key: String,
    pub(crate) action: String,
    #[serde(default)]
    pub(crate) answers: Vec<Vec<String>>,
}
#[derive(Default, Serialize, Clone)]
pub struct View {
    live: bool,
    cards: Vec<Card>,
    error: String,
    receipt: String,
}
pub struct Bridge {
    server: Result<Option<Server>>,
    view: View,
    round: u64,
}
impl Bridge {
    fn refresh(&mut self) -> Result<()> {
        if let Some(s) = &self.server.as_ref().map_err(|e| *e)? {
            let (cards, skipped) = s.list()?;
            self.view.cards = cards;
            self.view.error = if skipped == 0 {
                String::new()
            } else {
                format!("OpenCode · {skipped} 件來源或內容無法安全顯示，請到原服務確認")
            };
        }
        Ok(())
    }
    fn decide(&mut self, d: Decision) -> Result<()> {
        if let Err(e) = self.refresh() {
            self.view.cards.clear();
            self.view.error = e.into();
            return Err(e);
        }
        if !self.view.live && d.action == "demo" && self.view.cards.is_empty() {
            self.round += 1;
            let q = json!({"question":"要比對哪些環境？","multiple":true,"custom":false,"options":[{"label":"Stage","description":"測試環境"},{"label":"Production","description":"正式環境"}]});
            let root = vec!["發布調查".into()];
            let child = vec!["發布調查".into(), "紀錄比對".into()];
            let leaf = vec!["發布調查".into(), "紀錄比對".into(), "追蹤分析".into()];
            let ticket = if crate::model::enabled() {
                "REL-4827"
            } else if crate::preview::enabled() {
                "PAY-4827"
            } else {
                "DEMO-101"
            };
            self.view.cards = vec![
                Card::new(
                    "question",
                    ticket.into(),
                    root,
                    json!({"id":format!("q{}",self.round),"questions":[q]}),
                )?,
                Card::new(
                    "permission",
                    ticket.into(),
                    child,
                    json!({"id":format!("p{}",self.round),"permission":"read","patterns":["/var/log/release/gateway.log"]}),
                )?,
                Card::new(
                    "question",
                    ticket.into(),
                    leaf,
                    json!({"id":format!("t{}",self.round),"questions":[{"question":"要回查多久？","options":[{"label":"15 分鐘","description":"告警前後"},{"label":"1 小時","description":"涵蓋部署"}]}]}),
                )?,
            ];
            self.view.receipt.clear();
            return Ok(());
        }
        let card = self
            .view
            .cards
            .iter()
            .find(|c| c.key == d.key)
            .ok_or(INVALID)?;
        let (path, body) = card.payload(&d)?;
        let source = format!("{} · {}", card.case, card.path.last().unwrap());
        self.view.receipt = if let Some(server) = self.server.as_ref().map_err(|e| *e)? {
            if server.call(&path, Some(body)).ok() != Some(json!(true)) {
                return Err("送出結果未確認，請先核對 OpenCode，未自動重送");
            }
            format!("{source} 已回覆 OpenCode")
        } else {
            let result = match d.action.as_str() {
                "once" => "已選擇允許一次，沒有讀取檔案".into(),
                "reject" => "已拒絕，該步驟停止".into(),
                _ => format!("已接續查證 · {}", d.answers.concat().join("、")),
            };
            format!("{source} · {result}")
        };
        self.view.cards.retain(|c| c.key != d.key);
        Ok(())
    }
}
type Shared = Arc<Mutex<Bridge>>;
pub fn start(app: Arc<crate::App>) -> Shared {
    let server = Server::config();
    let live = !matches!(server, Ok(None));
    let state = Arc::new(Mutex::new(Bridge {
        server,
        view: View {
            live,
            ..Default::default()
        },
        round: 0,
    }));
    if live {
        let shared = state.clone();
        std::thread::spawn(move || {
            let mut known = HashSet::new();
            loop {
                if let Ok(mut b) = shared.lock() {
                    match b.refresh() {
                        Ok(()) => {
                            let keys: HashSet<_> =
                                b.view.cards.iter().map(|c| c.key.clone()).collect();
                            let fresh = keys.difference(&known).count();
                            known = keys;
                            if fresh > 0 && app.board.lock().is_ok_and(|s| s.config.native) {
                                crate::notify::deliver(&vec!["待回覆".into(); fresh])
                            }
                        }
                        Err(e) => {
                            b.view.error = e.into();
                            b.view.cards.clear()
                        }
                    }
                }
                std::thread::sleep(Duration::from_secs(3))
            }
        });
    }
    state
}
#[tauri::command]
pub async fn inbox(state: tauri::State<'_, Shared>, decision: Option<Decision>) -> Result<View> {
    let shared = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut b = shared.lock().map_err(|_| OFF)?;
        if let Some(d) = decision {
            if d.action == "demo" && !crate::fixtures() && !crate::preview::enabled() {
                return Err(INVALID);
            }
            b.decide(d)?
        }
        Ok(b.view.clone())
    })
    .await
    .map_err(|_| OFF)?
}

#[cfg(test)]
mod tests {
    use super::*;
    fn demo() -> Bridge {
        let mut b = Bridge {
            server: Ok(None),
            view: View::default(),
            round: 0,
        };
        b.decide(decision("", "demo", &[])).unwrap();
        b
    }
    fn decision(key: &str, action: &str, a: &[&str]) -> Decision {
        Decision {
            key: key.into(),
            action: action.into(),
            answers: vec![a.iter().map(|s| s.to_string()).collect()],
        }
    }
    #[test]
    fn ancestry_is_not_inferred_from_titles() {
        let mut roots = Roots::from([("root".into(), "OPS-1".into())]);
        let tree = |id: &str| {
            Ok(match id {
                "leaf" => Some("child".into()),
                "child" => Some("root".into()),
                _ => None,
            })
        };
        let (case, path) = trace("leaf", &roots, tree).unwrap().unwrap();
        assert_eq!(case, "OPS-1");
        assert_eq!(path, ["root", "child", "leaf"]);
        assert!(trace("other", &roots, tree).unwrap().is_none());
        assert!(trace("leaf", &roots, |id| Ok(Some(id.into()))).is_err());
        assert!(trace("leaf", &roots, |id| Ok(Some(format!("{id}x")))).is_err());
        roots.insert("child".into(), "OPS-2".into());
        assert!(trace("leaf", &roots, tree).is_err());
    }
    #[test]
    fn replies_are_scoped_and_never_replayed() {
        let mut b = demo();
        let keys = b
            .view
            .cards
            .iter()
            .map(|c| c.key.clone())
            .collect::<Vec<_>>();
        for action in ["answer", "always", "yes"] {
            assert!(b.decide(decision(&keys[1], action, &["once"])).is_err())
        }
        b.decide(decision(&keys[1], "reject", &[])).unwrap();
        assert!(b.decide(decision(&keys[1], "once", &[])).is_err());
        assert_eq!(b.view.cards.len(), 2);
        assert!(b.decide(decision(&keys[0], "answer", &["wrong"])).is_err());
        assert!(b
            .decide(decision(&keys[0], "answer", &["Stage", "Stage"]))
            .is_err());
        b.decide(decision(&keys[0], "answer", &["Stage", "Production"]))
            .unwrap();
        assert!(b
            .decide(decision(&keys[2], "answer", &["bad\0field"]))
            .is_err());
        b.decide(decision(&keys[2], "answer", &["password=abc"]))
            .unwrap();
        assert!(b.view.cards.is_empty());
        b.decide(decision("", "demo", &[])).unwrap();
        assert!(b.decide(decision(&keys[1], "once", &[])).is_err());
    }
    #[test]
    fn scope_change_invalidates_grant() {
        let mut b = demo();
        let c = b.view.cards.remove(1);
        assert!(c.payload(&decision(&c.key, "once", &[])).is_ok());
        for p in ["/tmp/*", "/tmp/../etc", "/tmp/a\n"] {
            let row = json!({"id":"p1","permission":"read","patterns":[p]});
            let new = Card::new("permission", c.case.clone(), c.path.clone(), row).unwrap();
            assert_ne!(new.key, c.key);
            assert!(new.payload(&decision(&new.key, "once", &[])).is_err())
        }
    }
    #[test]
    fn ambiguous_request_ids_are_rejected() {
        assert!(check_unique(&[
            json!({"id":"r","sessionID":"A"}),
            json!({"id":"r","sessionID":"B"})
        ])
        .is_err());
        assert!(check_unique(&[json!({"id":"../reply"})]).is_err());
    }
    #[test]
    fn long_path_segments_are_not_sensitive_words() {
        let row = json!({"id":"p2","permission":"read","patterns":[format!("/tmp/{}/test.log","a".repeat(50))]});
        assert!(Card::new("permission", "OPS-2".into(), vec!["root".into()], row).is_ok());
    }
    #[test]
    fn multi_form_requires_all_answers() {
        let q = json!({"question":"時間","options":[]});
        let c = Card::new(
            "question",
            "OPS-1".into(),
            vec!["root".into()],
            json!({"id":"q1","questions":[q,q]}),
        )
        .unwrap();
        let mut d = decision(&c.key, "answer", &["今天"]);
        assert!(c.payload(&d).is_err());
        d.answers.push(vec!["明天".into()]);
        assert_eq!(
            c.payload(&d).unwrap(),
            (
                "question/q1/reply".into(),
                json!({"answers":[["今天"],["明天"]]})
            )
        );
    }
}

#[cfg(test)]
#[ignore = "run with tests/opencode-smoke.cjs in a disposable OpenCode server"]
#[test]
fn isolated_contract() {
    assert_eq!(std::env::var("ADE_OC_FIXTURE").as_deref(), Ok("sandbox"));
    let mut b = Bridge {
        server: Server::config(),
        view: View {
            live: true,
            ..Default::default()
        },
        round: 0,
    };
    b.refresh().unwrap();
    assert_eq!(b.view.cards.len(), 2);
    let q = b.view.cards[0].clone();
    let p = b.view.cards[1].clone();
    assert_eq!(q.path.len(), 3);
    assert_eq!(p.path.len(), 2);
    assert_eq!(q.path[..2], p.path);
    assert_eq!(q.data["questions"][0]["question"], "Choose environment");
    assert_eq!(p.data["permission"], "read");
    assert_eq!(q.case, "FIXTURE");
    let send = |c: &Card, act: &str| Decision {
        key: c.key.clone(),
        action: act.into(),
        answers: vec![vec!["Stage".into()]],
    };
    b.decide(send(&p, "reject")).unwrap();
    b.refresh().unwrap();
    assert_eq!(b.view.cards.len(), 1);
    assert!(b.decide(send(&p, "once")).is_err());
    b.decide(send(&q, "answer")).unwrap();
    b.refresh().unwrap();
    assert!(b.view.cards.is_empty());
}
