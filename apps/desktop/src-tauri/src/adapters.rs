use crate::domain::{Board, Case, Turn};
pub const STAGE_SOP: &str = "SOP-STAGE-7 現行版 · 核對延遲與樣本時間";
pub struct Demo;
pub trait Jira {
    fn page(
        &self,
        mode: &str,
        page: u32,
        now: u64,
    ) -> Result<(Vec<Case>, bool), (&'static str, u64)>;
}
impl Jira for Demo {
    fn page(
        &self,
        mode: &str,
        page: u32,
        now: u64,
    ) -> Result<(Vec<Case>, bool), (&'static str, u64)> {
        if mode == "preview" {
            return Ok((crate::preview::tickets(now), true));
        }
        if mode == "limited" {
            return Err(("Jira 限流，120 秒後重試", 120));
        }
        if page == 1 && mode == "offline" {
            return Err(("第二頁失敗，保留上次完整結果", 0));
        }
        let ticket = |id: &str, title: &str, service: &str| Case {
            id: id.into(),
            assignee: if id == "PRACTICE-1" {
                String::new()
            } else {
                "demo".into()
            },
            title: title.into(),
            description: match id {
                "DEMO-101" => "付款操作等待超過 30 秒，請確認影響範圍。",
                "DEMO-102" => "查詢 API 間歇逾時，請與其他報案交叉查證。",
                _ => "在設定中選擇資料過期，確認未知狀態，再追問缺少哪些證據。",
            }
            .into(),
            service: service.into(),
            team: if service == "api" { "平台" } else { "交付" }.into(),
            env: "stage".into(),
            opened: now.saturating_sub(120),
            updated: if mode == "updated" { 2 } else { 1 },
            ..Default::default()
        };
        if page == 0 {
            return Ok((
                vec![ticket(
                    "DEMO-101",
                    if mode == "updated" {
                        "付款 API 逾時 · 已補資料"
                    } else {
                        "付款 API 逾時"
                    },
                    "api",
                )],
                false,
            ));
        }
        Ok((
            vec![
                ticket("DEMO-102", "查詢請求逾時", "api"),
                ticket("PRACTICE-1", "練習單 · 釐清資料中斷", "pipeline"),
            ],
            true,
        ))
    }
}
pub trait Monitor {
    fn environment(&self) -> &str {
        "stage"
    }
    fn sampled_at(&self, now: u64) -> u64 {
        now
    }
    fn snapshot(&self, name: &str, mode: &str, now: u64) -> Result<Vec<(String, u8)>, ()>;
}
impl Monitor for Demo {
    fn snapshot(&self, name: &str, mode: &str, _: u64) -> Result<Vec<(String, u8)>, ()> {
        match mode {
            "partial" if name == "Grafana" => Err(()),
            "recover" | "partial" | "metric" => Ok(vec![]),
            "stale" | "missing" | "offline" | "denied" => Err(()),
            "burst" => Ok((0..20).map(|i| (format!("RULE-{i}"), 2)).collect()),
            _ => Ok(vec![(
                "API-LATENCY".into(),
                if mode == "critical" { 3 } else { 2 },
            )]),
        }
    }
}
pub use crate::privacy::check_text;
pub fn allowed(tool: &str, logs: bool) -> bool {
    matches!(tool, "sop.read" | "jira.search" | "monitor.read")
        || matches!(tool, "logs.read" | "config.read") && logs
}
// Deliberately excludes other rounds, drafts, history of this case and service answers.
pub struct Request {
    pub id: String,
    pub title: String,
    pub service: String,
    pub alert: bool,
    pub opened: u64,
    pub closed: bool,
    pub recovered_at: u64,
    pub round: String,
    pub skill: String,
    pub tries: u8,
    pub deadline: u64,
    pub question: String,
    pub sample: u64,
}
pub enum Failure {
    Limited(u64),
    Blocked,
}
pub trait Investigator: Sync {
    fn ask(&self, r: &Request, now: u64, logs: bool) -> Result<Turn, Failure>;
}
impl Investigator for Demo {
    fn ask(&self, r: &Request, now: u64, logs: bool) -> Result<Turn, Failure> {
        if r.id
            .strip_prefix("RULE-")
            .and_then(|v| v.split('-').next()?.parse::<u8>().ok())
            .is_some_and(|v| v < 5)
            && r.tries == 0
        {
            return Err(Failure::Limited(3));
        }
        let mut evidence = vec![];
        let mut tools = vec!["sop.read", "jira.search", "monitor.read", "logs.read"];
        if r.alert || r.round == "personal" {
            tools.rotate_left(2)
        }
        if r.skill == "training-2" {
            tools.push("config.read");
        }
        for tool in tools {
            if !allowed(tool, logs) {
                evidence.push(format!("{tool} · 權限不足，未完成"));
                continue;
            }
            let detail = match tool {
                "config.read" => "stage · 設定 v2".into(),
                "sop.read" => STAGE_SOP.to_string(),
                "jira.search" => "OLD-42 · 版本不同且無解決證據，採現行 SOP".into(),
                "monitor.read" if r.sample == 0 || now.saturating_sub(r.sample) > 900 => {
                    "樣本過期或缺失，無法確認".into()
                }
                "monitor.read" => format!("{} · stage · 最新有效樣本 {}", r.service, r.sample),
                _ => format!(
                    "192.0.2.7 · 日誌 {}–{}",
                    r.opened.saturating_sub(900),
                    if r.closed && r.alert {
                        r.recovered_at
                    } else {
                        now.min(r.opened + 900)
                    }
                ),
            };
            evidence.push(format!("{tool} · {detail} · 查詢 {now}"));
        }
        if r.round == "standard" {
            let missing = evidence.iter().any(|e| e.contains("無法確認"));
            let answer = if r.id.starts_with("GAP-") || missing {
                "監控缺少有效樣本，無法判斷服務是否中斷。先確認取樣來源與權限，再核對最近一次成功的時間。"
            } else if r.id.starts_with("API-DOWN") {
                if r.closed {
                    "健康檢查告警已解除，仍需確認實際付款流程與失敗時段的影響。"
                } else {
                    evidence.push(format!(
                        "monitor.read · stage /health · HTTP 503 · 取樣 {}",
                        r.sample
                    ));
                    "健康檢查回傳 HTTP 503。尚未確認影響範圍，請先核對服務實例與最近部署，再比對外部請求的錯誤率。"
                }
            } else if r.question.contains("回覆") && !r.alert {
                "先確認收到回報，再請對方提供發生時間與遮蔽後的請求識別碼。不承諾修復時間，也不把推測寫成根因。"
            } else if r.question.contains("證據") || r.question.contains("缺") {
                "還缺同時段的請求追蹤與服務端耗時。歷史單的版本不同，無法直接套用結論。"
            } else if r.id == "PAY-4827" {
                evidence.push(
                    "logs.read · POST /payments · gateway timeout 30s · trace 8c2f-6a91".into(),
                );
                "付款閘道在 30 秒後逾時。這筆請求沒有回傳交易結果，不能判斷是否已扣款。先查支付端的交易狀態，再對照訂單回呼。"
            } else if r.id == "OPS-3142" {
                evidence.push("monitor.read · GET /orders · 3 / 20 次 HTTP 504".into());
                "失敗集中在跨月查詢，單日查詢正常。建議保留一筆失敗請求的追蹤編號，核對資料庫查詢耗時。"
            } else if r.id.starts_with("API-LATENCY") && r.skill == "stage-api-v3" {
                evidence.push(
                    "monitor.read · stage · POST /payments · p95 3.8 s · threshold 2 s · 5 min"
                        .into(),
                );
                "過去 5 分鐘付款請求的 p95 為 3.8 秒，超過 2 秒門檻。健康檢查仍有回應，建議比對閘道與支付端的耗時。"
            } else if r.id == "DEMO-101" {
                "回報提到付款等待超過 30 秒。歷史單 OLD-42 的版本不同，還不能判定是同一個問題。建議先比對請求追蹤。"
            } else if r.id == "DEMO-102" {
                "這次是間歇性查詢逾時。只有相同服務與時段，還不足以和付款逾時合併。需要一筆失敗請求做比對。"
            } else if r.id.starts_with("DEMO-") || r.id.starts_with("PAY-") {
                "目前只確認訂單畫面沒有更新，尚無交易紀錄可以判定扣款結果。請先核對付款回呼與訂單狀態。"
            } else {
                ""
            };
            if !answer.is_empty() {
                let mut text = answer.to_string();
                if !logs {
                    text.push_str(" 日誌權限不足，這部分尚未查證。");
                }
                return Ok(Turn {
                    provenance: Vec::new(),
                    automatic: false,
                    chat_message: None,
                    after_message: None,
                    advice: None,
                    sop: false,
                    question: r.question.clone(),
                    time: now,
                    evidence,
                    answer: text,
                });
            }
        }
        let recommendation = if r.round == "personal" {
            "先核對取樣鏈路，再比對直接證據"
        } else if r.skill == "training-2" {
            "先核對環境與版本，再比較延遲分布"
        } else {
            "先核對同時段延遲分布與取樣時間"
        };
        Ok(Turn{provenance:Vec::new(),automatic:false,chat_message:None,after_message:None,advice:None,sop:false,question:r.question.clone(),time:now,evidence,answer:format!("{}{}。假設為上游延遲或取樣中斷，缺少請求追蹤，無法排除其他原因。{}，以同期追蹤驗證。風險是把過期資料當成故障。",r.title,if r.closed{"（已恢復）"}else{""},recommendation)})
    }
}
impl Board {
    pub fn run_jobs(&mut self, ai: &impl Investigator, now: u64) {
        let mut work = vec![];
        let mut buffered = vec![];
        for c in self.cases.values() {
            for (round, s) in &c.sessions {
                if s.state == "running" && s.due <= now {
                    let req = Request {
                        id: c.id.clone(),
                        title: c.title.clone(),
                        service: c.service.clone(),
                        opened: c.opened,
                        closed: c.closed,
                        recovered_at: c.updated,
                        alert: c.alert,
                        round: round.clone(),
                        skill: s.skill.clone(),
                        tries: s.tries,
                        deadline: s.started + s.budget,
                        question: s.question.clone(),
                        sample: self.sample,
                    };
                    if let Some(t) = &s.stream {
                        buffered.push((req, Ok(t.clone())))
                    } else {
                        work.push(req)
                    }
                }
            }
        }
        let logs = self.config.logs;
        let enabled = self.config.ai;
        let results = std::thread::scope(|scope| {
            let jobs: Vec<_> = work
                .iter()
                .map(|req| {
                    scope.spawn(move || {
                        if enabled && now < req.deadline {
                            ai.ask(req, now, logs)
                        } else {
                            Err(Failure::Blocked)
                        }
                    })
                })
                .collect();
            jobs.into_iter()
                .map(|j| j.join().unwrap_or(Err(Failure::Blocked)))
                .collect::<Vec<_>>()
        });
        let mut completed = 0;
        for (req, mut result) in work.into_iter().zip(results).chain(buffered) {
            let c = self.cases.get_mut(&req.id).unwrap();
            let s = c.sessions.get_mut(&req.round).unwrap();
            if s.stream.take().is_none() {
                s.tries += 1
            }
            if !enabled {
                result = Err(Failure::Blocked)
            }
            let mut payload = None;
            let mut accessed = Vec::new();
            if now >= req.deadline {
                s.state = "timeout".into()
            } else {
                match result {
                    Ok(mut turn)
                        if check_text(&turn.answer).is_ok()
                            && check_text(&turn.question).is_ok()
                            && turn.evidence.iter().all(|v| {
                                check_text(v).is_ok()
                                    && allowed(v.split_whitespace().next().unwrap_or(""), true)
                            }) =>
                    {
                        if let Some(next) = turn.evidence.get_mut(s.events.len()) {
                            let name = next.split_whitespace().next().unwrap_or("");
                            if !allowed(name, logs) {
                                *next = format!("{name} · 權限不足，未完成")
                            }
                            s.events.push(next.clone());
                            s.stream = Some(turn);
                            continue;
                        }
                        if c.closed && c.alert && !turn.answer.contains("已恢復") {
                            turn.answer.push_str("（調查中已恢復）")
                        }
                        let n = s.partial.chars().count();
                        s.partial.extend(turn.answer.chars().skip(n).take(16));
                        if s.partial != turn.answer {
                            s.stream = Some(turn);
                            continue;
                        }
                        s.partial.clear();
                        s.events.clear();
                        turn.time = now;
                        s.state = "done".into();
                        for row in &turn.evidence {
                            let name = row.split_whitespace().next().unwrap_or("");
                            if allowed(name, true) {
                                accessed.push(format!(
                                    "{}={}",
                                    name,
                                    if row.contains("權限不足") || row.contains("無法確認")
                                    {
                                        "missing"
                                    } else {
                                        "ok"
                                    }
                                ))
                            }
                        }
                        payload = Some(
                            serde_json::json!({"turn":{"time":turn.time,"answer":turn.answer,"evidence":turn.evidence},"round":req.round,"skill":s.skill,"model":"template-1","runtime":"mock@1","session":s.id,"elapsed":now-s.started,"title":c.title,"service":c.service,"description":c.description,"env":c.env,"opened":c.opened,"sources":c.sources,"closed":c.closed,"first":s.turns.is_empty()}),
                        );
                        if s.turns.is_empty()
                            && req.round == "standard"
                            && !c.closed
                            && (c.alert || c.assignee == "demo")
                        {
                            completed += 1;
                        }
                        s.turns.push(turn);
                    }
                    Ok(_) | Err(Failure::Blocked) => s.state = "blocked".into(),
                    Err(Failure::Limited(wait)) => s.due = (now + wait).min(req.deadline),
                }
            }
            let attempts = s.tries;
            let state = s.state.clone();
            self.audit.push(format!(
                "{now} demo {} {} mock@1 {} {state} {}",
                req.id,
                req.round,
                s.skill,
                accessed.join(",")
            ));
            if let Some(data) = payload {
                self.queue(&req.id, "analysis", now, data);
            } else if state != "running" {
                self.notice(format!("{} 調查受阻，請手動重試", req.id));
                self.queue(&req.id, "failure", now, serde_json::json!({"state":state,"round":req.round,"skill":req.skill,"runtime":"mock@1","model":"template-1","attempts":attempts}))
            }
        }
        if completed > 0 {
            self.notice(format!("查證完成 {completed} 件，請查看值班對話"))
        }
    }
}

impl Board {
    pub fn ready_to_compare(c: &Case) -> bool {
        c.comparison.is_empty()
            && ["standard", "personal"]
                .iter()
                .all(|k| c.sessions.get(*k).is_some_and(|s| !s.turns.is_empty()))
    }
    pub fn compare_saved(&mut self, now: u64) {
        let ids: Vec<_> = self
            .cases
            .values()
            .filter(|c| Self::ready_to_compare(c))
            .map(|c| c.id.clone())
            .collect();
        for id in ids {
            self.compare(&id, now);
        }
    }
    fn compare(&mut self, id: &str, now: u64) {
        let c = self.cases.get_mut(id).unwrap();
        if !c.comparison.is_empty() {
            return;
        }
        let Some(first) = c.sessions.get("standard").and_then(|s| s.turns.first()) else {
            return;
        };
        let Some(second) = c.sessions.get("personal").and_then(|s| s.turns.first()) else {
            return;
        };
        // Both original turns have been recorded. A separate read never mutates either answer.
        let review = if first.answer == second.answer {
            "兩輪結論一致，實際成效待確認".to_string()
        } else {
            let evidence = match Demo.snapshot("Grafana", &self.config.scenario, now) {
                Ok(items) => format!("Grafana 正式告警 {} 筆", items.len()),
                Err(_) => "Grafana 無法確認".into(),
            };
            format!("查證順序不同。補查 {now} · {evidence}。僅憑告警不足以認定根因，待確認。")
        };
        c.comparison = review.clone();
        let data =
            serde_json::json!({"review":review,"standard":first.time,"personal":second.time});
        self.queue(id, "comparison", now, data)
    }
}
