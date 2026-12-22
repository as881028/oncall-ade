// A local coordinator. Cross-topic questions never enter a case session or the outbox.
use crate::domain::{Board, Case};
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::sync::LazyLock;
use unicode_normalization::UnicodeNormalization;

const RUNNER: &str = "Runner Queue";
static KEY: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i-u)\b(?:[a-z][a-z0-9]*-[0-9]+|api-(?:down|latency)|gap-(?:api|pipeline))(?:-[0-9]+)?\b").unwrap()
});

// An explicit ticket can be outside the currently loaded workspace.
pub(crate) fn mentions_ticket(text: &str) -> bool {
    KEY.is_match(&text.nfkc().collect::<String>())
}

#[derive(Default, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Agent {
    // Most recent explicit user topics, never overwritten by scheduler notifications.
    pub recent: Vec<String>,
    pub comparing: bool,
    pub messages: Vec<Message>,
    pub choices: Vec<String>,
    question: String,
    against: Vec<String>,
    needs_pair: bool,
    pub(crate) serial: u64,
    // Removing a list must never make an earlier page's row numbers active again.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) removed_page: Option<u64>,
}
// Chronology of an accepted question. Evidence, links and page numbers keep
// using the reply's own time and number.
#[derive(Clone, PartialEq, Serialize, Deserialize)]
pub(crate) struct Sent {
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub(crate) automatic: bool,
    pub time: u64,
    pub after_message: u64,
    // Even an unanswered question can name a private case. These are
    // visibility checks only, never citations or model input.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub cases: Vec<String>,
}

// Created only by the host on a failed interactive model call. It carries
// no authorization, model output, or duplicate copy of the question.
#[derive(Clone, PartialEq, Serialize, Deserialize)]
pub(crate) struct Retry {
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub volatile: bool,
    pub scope: Option<String>,
    pub prefixed: bool,
    pub company: bool,
}

#[derive(Clone, PartialEq, Serialize, Deserialize)]
pub struct Message {
    // Only a request to show the live schedule, never a snapshot of its cases.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub(crate) schedule_view: bool,
    // Display the live review state. Do not persist a list of eligible cases.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub(crate) return_view: bool,
    // Re-evaluate the highest-priority action on the current visible board.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub(crate) first_task: bool,
    // Only the requesting window knows which reviews and replies are being edited.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub(crate) unfinished_edits: bool,
    // Resolve investigations and shared work against the visible board at display time.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub(crate) investigations: bool,
    // A single live lookup. Only topics[0] identifies the ticket.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub(crate) return_status: bool,
    // Live ticket or alert lookup. Never save its current owner or verdict here.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub(crate) case_status: bool,
    // Deadline from the local command receipt, never a scheduler input.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) reminder_at: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) retry: Option<Retry>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) sent: Option<Sent>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub advice: Option<crate::model::Advice>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub through: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) page: Option<(crate::model::workspace::Query, usize)>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) pages: Option<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) page_state: Option<crate::model::workspace::PageState>,
    // Referenced by the page text but never added to the numbered list.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub(crate) page_owners: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) daily_start: Option<u64>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub(crate) daily_activity: Vec<crate::model::daily::Activity>,
    // Local references only. Missing or hidden answers must never be reconstructed.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub(crate) daily_answers: Vec<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) page_prefix: Option<u64>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub sop: bool,
    #[serde(default)]
    pub evidence: Vec<String>,
    pub number: u64,
    pub time: u64,
    pub question: String,
    pub title: String,
    pub text: String,
    pub topics: Vec<String>,
}
impl Agent {
    pub fn reset(&mut self) {
        self.recent.clear();
        self.comparing = false;
        self.cancel_choice()
    }
    fn cancel_choice(&mut self) {
        self.choices.clear();
        self.against.clear();
        self.needs_pair = false;
        self.question.clear();
    }
    pub fn forget(&mut self, id: &str) {
        self.reset();
        // A withdrawn OPS-1 must not discard the unrelated OPS-10 reply.
        let mentions = |s: &str| {
            s.to_ascii_uppercase()
                .match_indices(&id.to_ascii_uppercase())
                .any(|(i, _)| {
                    !s.as_bytes()
                        .get(i + id.len())
                        .is_some_and(u8::is_ascii_digit)
                })
        };
        self.messages.retain_mut(|m| {
            m.daily_activity.retain(|activity| activity.id != id);
            let keep = !m.topics.iter().any(|key| key == id)
                && !m.page_owners.iter().any(|key| key == id)
                && !m
                    .sent
                    .as_ref()
                    .is_some_and(|s| s.cases.iter().any(|key| key == id))
                && !mentions(&m.question)
                && !mentions(&m.text)
                && !m.evidence.iter().any(|line| mentions(line))
                && !m
                    .advice
                    .as_ref()
                    .is_some_and(|a| mentions(&a.gap) || mentions(&a.next));
            if !keep && m.page.is_some() {
                self.removed_page = Some(self.removed_page.unwrap_or(0).max(m.number));
            }
            keep
        });
    }
    fn remember(&mut self, ids: &[String]) {
        self.comparing = ids.len() > 1;
        for id in ids {
            self.recent.retain(|old| old != id);
            self.recent.insert(0, id.clone());
        }
        self.recent.truncate(2);
    }
    pub(crate) fn say(
        &mut self,
        now: u64,
        q: &str,
        title: &str,
        text: String,
        topics: Vec<String>,
    ) {
        self.serial += 1;
        self.messages.push(Message {
            schedule_view: false,
            return_view: false,
            first_task: false,
            unfinished_edits: false,
            investigations: false,
            return_status: false,
            case_status: false,
            reminder_at: None,
            retry: None,
            sent: None,
            advice: None,
            page: None,
            pages: None,
            page_state: None,
            page_owners: vec![],
            daily_start: None,
            daily_activity: vec![],
            daily_answers: vec![],
            page_prefix: None,
            through: None,
            sop: false,
            evidence: vec![],
            number: self.serial,
            time: now,
            question: q.into(),
            title: title.into(),
            text,
            topics,
        });
        if self.messages.len() > 32 {
            // Automatic results have a durable copy on their Ticket. Prefer
            // evicting one of those over an operator's draft scope or list.
            let oldest = self
                .messages
                .iter()
                .position(|m| {
                    !m.evidence.is_empty() && m.sent.as_ref().is_some_and(|s| s.automatic)
                })
                .unwrap_or(0);
            self.messages.remove(oldest);
        }
    }
    fn clarify(&mut self, now: u64, q: &str, choices: Vec<String>, against: Vec<String>) {
        let mut refs = against.clone();
        refs.extend(choices.clone());
        let text = if choices.is_empty() {
            "目前沒有符合的可用資料。請核對單號或描述。".into()
        } else if !against.is_empty() {
            format!("要把 {} 和哪一件比對？", against.join("、"))
        } else {
            "有幾個可能的對象。你指哪一件？可以直接回編號或單號。".into()
        };
        self.say(now, q, "確認對象", text, refs);
        self.choices = choices;
        self.question = q.into();
        self.against = against;
    }
}
fn visible(c: &Case) -> bool {
    c.alert || c.assignee == "demo"
}
fn any(s: &str, words: &[&str]) -> bool {
    words.iter().any(|w| s.contains(w))
}
fn keys(cs: &[&Case]) -> Vec<String> {
    cs.iter().map(|c| c.id.clone()).collect()
}
fn add(ids: &mut Vec<String>, id: &str) {
    if !ids.iter().any(|x| x == id) {
        ids.push(id.into())
    }
}
fn ordinal(q: &str) -> Option<usize> {
    let v = q
        .trim_start_matches('第')
        .trim_end_matches(['個', '件', '張', '筆', '案', '。', '！']);
    ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十"]
        .iter()
        .position(|x| x == &v)
        .or_else(|| v.parse::<usize>().ok()?.checked_sub(1))
}
impl Board {
    fn runner_summary(&self) -> String {
        let w = &self.watch;
        let Some(last) = w.samples.last().filter(|s| s.valid) else {
            return "尚無有效的 Runner 樣本。請開啟主動巡檢，確認取樣是否正常。".into();
        };
        let state = if w.recovered.is_some() {
            "佇列已回落。"
        } else if w.next == 0 {
            "本輪已停止。"
        } else {
            "仍在觀察。"
        };
        format!(
            "最近取樣排隊 {} 件，可用 {} 台，離線 {} 台，最久等 {} 分鐘。{state}{}",
            last.queue, last.free, last.offline, last.wait, w.finding
        )
    }

    fn compare_topics(&self, ids: &[String], q: &str) -> String {
        let cases: Vec<_> = ids.iter().filter_map(|id| self.cases.get(id)).collect();
        let mut lines = Vec::new();
        let runner = ids.iter().any(|v| v == RUNNER);
        if runner {
            lines.push(format!("Runner Queue · {}", self.runner_summary()));
        }
        for c in &cases {
            let state = if c.closed {
                "已結束"
            } else if c.changed {
                "有更新待查"
            } else if c.alert && c.severity == 0 {
                "狀態未知"
            } else {
                "追蹤中"
            };
            let facts = c
                .sessions
                .get("standard")
                .and_then(|s| s.turns.last())
                .map(|t| {
                    if t.evidence.iter().any(|e| e.contains("HTTP 503")) {
                        "曾取樣到 HTTP 503".into()
                    } else if t
                        .evidence
                        .iter()
                        .any(|e| e.contains("無法確認") || e.contains("權限不足"))
                    {
                        "部分查證缺資料".into()
                    } else {
                        format!("已有 {} 筆查證依據", t.evidence.len())
                    }
                })
                .unwrap_or_else(|| "尚無完整查證".into());
            lines.push(format!(
                "{} · {} / {} · {}（{state}，{facts}）",
                c.id, c.env, c.service, c.title
            ));
        }
        let same = cases
            .windows(2)
            .all(|pair| pair[0].service == pair[1].service && pair[0].env == pair[1].env);
        let times = cases.iter().map(|c| c.opened);
        let seconds = times
            .clone()
            .max()
            .unwrap_or_default()
            .abs_diff(times.min().unwrap_or_default());
        let linked = cases.iter().any(|c| ids.contains(&c.related));
        let result = if runner {
            "缺少 Runner 工作與服務部署之間的對應。巡檢時間軸與案件時間不同，不能據此判定有因果關係。"
        } else if !same {
            "服務或環境不同，尚無共同依賴的證據，先分開追查。"
        } else if linked && cases.len() == 2 {
            "兩者已有人工確認的事件關聯，仍不足以判定根因相同。"
        } else if seconds <= 900 {
            "相同服務與環境，紀錄時間也接近，值得一起查，但還不能判定同一根因。"
        } else {
            "服務與環境相同，但紀錄時間相距超過 15 分鐘，需先確認實際影響時段。"
        };
        if cases.len() > 1 {
            lines.push(format!(
                "最早與最晚的建單或觸發時間相差 {seconds} 秒。建單時間可能晚於實際故障。"
            ));
        }
        if !self.monitor_error.is_empty() || !self.jira_error.is_empty() {
            lines.push("部分來源同步失敗，只能比對快取紀錄。".into())
        }
        if any(q, &["優先", "先處理", "先查哪"]) {
            if let Some(c) = cases
                .iter()
                .filter(|c| !c.closed)
                .max_by_key(|c| c.severity)
            {
                lines.push(if c.severity > 0 {
                    format!("先確認 {} 的服務影響，再核對其餘案件。", c.id)
                } else {
                    "缺少影響範圍與優先級，先確認受影響人數及是否阻斷操作。".into()
                });
            }
        }
        let payment = cases.iter().any(|c| c.title.contains("付款"));
        let down = cases.iter().any(|c| c.id.starts_with("API-DOWN"));
        let next = if runner {
            "先比對 Job、部署版本與服務異常時段，確認是否有同一條 Pipeline。"
        } else if !same {
            "核對服務依賴圖及跨服務追蹤，找出是否經過同一節點。"
        } else {
            if payment && down {
                "比對健康檢查失敗區間與付款回呼紀錄。確認同一筆請求是否打到回傳 503 的實例，並核對訂單狀態。"
            } else if payment {
                "先比對兩邊的請求追蹤，核對付款與查詢是否都卡在同一個下游節點。"
            } else {
                "比對實際失敗時刻、請求追蹤與部署版本，確認是否落在相同的故障節點。"
            }
        };
        format!("{result}\n\n{}\n\n下一步　{next}", lines.join("\n"))
    }
    pub(crate) fn answer_topics(
        &mut self,
        ids: Vec<String>,
        q: &str,
        now: u64,
    ) -> Result<(), String> {
        if ids.is_empty()
            || ids
                .iter()
                .any(|id| id != RUNNER && !self.cases.get(id).is_some_and(visible))
        {
            return Err("找不到可用的案件，請重新確認。".into());
        }
        self.agent.cancel_choice();
        self.agent.remember(&ids);
        if ids.len() > 1 {
            let text = self.compare_topics(&ids, q);
            self.agent.say(now, q, "跨案件分析", text, ids);
        } else if ids[0] == RUNNER {
            self.agent.say(now, q, RUNNER, self.runner_summary(), ids);
        } else {
            let c = &self.cases[&ids[0]];
            let status = if c.closed {
                Some("這件事已結束。可回看原始查證紀錄，若有復發請核對新的事件編號。")
            } else if c
                .sessions
                .get("standard")
                .is_some_and(|s| s.state == "running")
            {
                Some("這件事還在查證中。結果會主動出現在這裡，這次沒有重複啟動調查。")
            } else {
                None
            };
            if let Some(text) = status {
                self.agent.say(now, q, &ids[0], text.into(), ids.clone())
            } else {
                self.schedule(&ids[0], "standard", q, now)?
            }
        }
        Ok(())
    }
    pub fn ask_agent(&mut self, hint: &str, question: &str, now: u64) -> Result<(), String> {
        let q = question.trim();
        if q.is_empty() {
            return Err("請輸入問題".into());
        }
        if !hint.is_empty() && self.agent.choices.is_empty() {
            return Err("已沒有待確認的問題，請重新輸入。".into());
        }
        let text = q.nfkc().collect::<String>().to_lowercase();
        let has = |words: &[&str]| any(&text, words);
        let mut active: Vec<_> = self
            .cases
            .values()
            .filter(|c| visible(c) && !c.closed)
            .collect();
        active.sort_by_key(|c| std::cmp::Reverse(c.opened));
        let mut ids = Vec::new();
        for m in KEY.find_iter(&text) {
            let id = m.as_str().to_uppercase();
            if !self.cases.get(&id).is_some_and(visible) {
                return Err("單號不存在或不在你的值班範圍。請核對後再試。".into());
            }
            add(&mut ids, &id)
        }
        if has(&["runner", "queue", "佇列", "排隊"]) {
            add(&mut ids, RUNNER)
        }
        if !self.agent.choices.is_empty() {
            let choice = if !hint.is_empty() {
                Some(hint)
            } else if let Some(i) = ordinal(&text) {
                Some(
                    self.agent
                        .choices
                        .get(i)
                        .ok_or("請選擇清單內的編號")?
                        .as_str(),
                )
            } else if ids.len() == 1
                && self.agent.choices.contains(&ids[0])
                && text.eq_ignore_ascii_case(&ids[0])
            {
                Some(ids[0].as_str())
            } else {
                None
            };
            if let Some(key) = choice {
                if !self.agent.choices.iter().any(|id| id == key) {
                    return Err("選項已變更，請重新確認".into());
                }
                let mut chosen = self.agent.against.clone();
                add(&mut chosen, key);
                let original = self.agent.question.clone();
                if self.agent.needs_pair && chosen.len() == 1 {
                    let mut rest = self.agent.choices.clone();
                    rest.retain(|k| k != key);
                    if rest.len() == 1 {
                        chosen.push(rest[0].clone());
                    } else {
                        self.agent.clarify(now, &original, rest, chosen);
                        return Ok(());
                    }
                }
                return self.answer_topics(chosen, &original, now);
            }
        }
        self.agent.cancel_choice();
        let comparison = has(&[
            "有關",
            "關聯",
            "相關",
            "關係",
            "比較",
            "比對",
            "一起查",
            "共同",
            "相同",
            "兩個",
            "兩件",
            "兩者",
            "這倆",
            "同一個原因",
            "因果",
            "相依",
            "兩張",
            "這些",
            "同一",
            "差異",
            "哪個先",
            "哪件先",
            "哪張先",
            "同源",
            "一樣的原因",
            "同個問題",
            "一起分析",
            "有沒有關",
            "有沒有連帶",
            "關連",
            "跨案",
            "一起看",
            "連動",
        ]);
        let tickets: Vec<_> = active.iter().copied().filter(|c| !c.alert).collect();
        let alerts: Vec<_> = active.iter().copied().filter(|c| c.alert).collect();
        if ids.is_empty()
            && !comparison
            && has(&[
                "總覽",
                "有哪些待辦",
                "目前的待辦",
                "目前有哪些問題",
                "所有待辦",
                "有哪些問題",
                "有什麼事",
                "有什麼問題",
                "有哪些告警",
                "有哪些異常",
                "有哪些案件",
                "有哪些單",
                "有哪些 jira",
                "全部待辦",
                "多少張",
                "幾張",
                "目前待辦",
                "列出",
                "現在狀況",
                "待辦清單",
                "目前狀況",
                "有什麼異常",
            ])
        {
            let first = alerts
                .iter()
                .max_by_key(|c| c.severity)
                .map(|c| format!("先核對 {} 的{}。", c.id, c.title))
                .unwrap_or_default();
            let summary = format!(
                "目前有 {} 件監控事件、{} 張指派給你的單。{first} {} {}",
                alerts.len(),
                tickets.len(),
                self.monitor_error,
                self.jira_error
            );
            let summary = format!(
                "{summary}\n{}",
                tickets
                    .iter()
                    .take(5)
                    .map(|c| format!("{} · {}", c.id, c.title))
                    .collect::<Vec<_>>()
                    .join("\n")
            );
            self.agent.say(now, q, "值班總覽", summary, keys(&active));
            return Ok(());
        }
        let jira = has(&[
            "jira", "張單", "張票", "派單", "派給", "新單", "工單", "報案", "那張", "這張",
        ]);
        let alert = has(&[
            "告警",
            "警報",
            "監控",
            "掛掉",
            "中斷",
            "503",
            "健康檢查",
            "服務異常",
        ]);
        let mut groups = vec![];
        if ids.len() < 2
            && (ids.is_empty() || comparison || has(&["和", "跟", "與", "以及", "還有"]))
        {
            if has(&["健康檢查", "503", "掛掉", "服務中斷", "宕機", "掛了"]) {
                groups.push(("API-DOWN", true))
            }
            if has(&["延遲", "latency"]) && !has(&["佇列延遲", "queue 延遲", "runner 延遲"])
            {
                groups.push(("API-LATENCY", true))
            } else if alert
                && groups.is_empty()
                && !ids
                    .iter()
                    .any(|id| self.cases.get(id).is_some_and(|c| c.alert))
            {
                groups.push(("", true))
            }
            if has(&["訂單", "扣款", "回呼"]) {
                groups.push(("訂單", false))
            } else if has(&["付款逾時", "付款 api 逾時", "付款api逾時"]) {
                groups.push(("付款 API", false))
            } else if has(&["付款"]) && !alert {
                groups.push(("付款", false))
            }
            if has(&["查詢逾時", "查詢請求", "查詢 api", "查詢那張"]) {
                groups.push(("查詢", false))
            }
            if jira
                && !groups.iter().any(|(_, a)| !*a)
                && !ids
                    .iter()
                    .any(|id| self.cases.get(id).is_some_and(|c| !c.alert))
            {
                groups.push(("", false))
            }
        }
        // A plural noun limits the comparison scope, even when alerts arrived later.
        if ids.is_empty()
            && comparison
            && has(&["兩張", "全部", "所有", "這些"])
            && groups.iter().all(|(topic, _)| topic.is_empty())
        {
            let pool = if jira || has(&["兩張", "案件"]) {
                &tickets
            } else if alert {
                &alerts
            } else {
                &active
            };
            if pool.len() < 2 {
                self.agent.say(
                    now,
                    q,
                    "確認對象",
                    "這個範圍內不足兩件，請提供要比較的案件編號。".into(),
                    keys(pool),
                );
                return Ok(());
            } else {
                if has(&["兩張"]) && pool.len() > 2 {
                    let discussed: Vec<_> = self
                        .agent
                        .recent
                        .iter()
                        .filter(|id| pool.iter().any(|c| c.id == **id))
                        .cloned()
                        .collect();
                    if discussed.len() < 2 {
                        self.agent.clarify(now, q, keys(pool), vec![]);
                        self.agent.needs_pair = true;
                        return Ok(());
                    }
                    ids = discussed
                } else {
                    ids = keys(pool)
                }
                groups.clear()
            }
        }
        let mut ambiguous = Vec::new();
        for (topic, is_alert) in groups {
            let matches: Vec<_> = active
                .iter()
                .copied()
                .filter(|c| {
                    c.alert == is_alert
                        && (topic.is_empty() || c.id.starts_with(topic) || c.title.contains(topic))
                })
                .collect();
            if ids.iter().any(|key| {
                self.cases.get(key).is_some_and(|c| {
                    c.alert == is_alert
                        && (topic.is_empty() || c.id.starts_with(topic) || c.title.contains(topic))
                })
            }) {
                continue;
            }
            let recent = self
                .agent
                .recent
                .iter()
                .find(|key| matches.iter().any(|c| &c.id == *key));
            let newest = matches
                .first()
                .filter(|c| matches.len() == 1 || c.opened > matches[1].opened);
            if matches.len() == 1 {
                add(&mut ids, &matches[0].id)
            } else if matches.is_empty() {
                self.agent.say(
                    now,
                    q,
                    "確認對象",
                    "目前找不到符合的進行中事件。請確認案件編號或服務名稱。".into(),
                    vec![],
                );
                return Ok(());
            } else if let Some(c) = newest.filter(|_| has(&["剛", "最新", "新派", "新單"])) {
                add(&mut ids, &c.id)
            } else if let Some(id) = recent.filter(|_| has(&["那", "這", "剛剛提到"])) {
                add(&mut ids, id)
            } else if let Some(c) = newest.filter(|_| has(&["那張", "這張", "那個", "這個"]))
            {
                add(&mut ids, &c.id)
            } else {
                ambiguous.extend(keys(&matches))
            }
        }
        let recent: Vec<_> = self
            .agent
            .recent
            .iter()
            .filter(|id| id.as_str() == RUNNER || self.cases.get(*id).is_some_and(visible))
            .cloned()
            .collect();

        if !ambiguous.is_empty() {
            ambiguous.retain(|v| !ids.contains(v));
            ambiguous.dedup();
            if !ambiguous.is_empty() {
                self.agent.clarify(now, q, ambiguous, ids);
                self.agent.needs_pair = comparison;
                return Ok(());
            }
        }
        if comparison {
            if ids.is_empty() && recent.len() >= 2 {
                ids = recent.clone()
            } else if ids.is_empty() && recent.is_empty() && active.len() == 2 {
                ids = keys(&active)
            } else if ids.len() == 1 {
                if let Some(other) = recent.iter().find(|v| !ids.contains(v)) {
                    ids.push(other.clone())
                }
            }
            if ids.is_empty() && recent.len() == 1 {
                ids = recent.clone()
            }
            if ids.len() < 2 {
                let choices: Vec<_> = keys(&active)
                    .into_iter()
                    .filter(|v| !ids.contains(v))
                    .collect();
                if choices.len() == 1 && ids.len() == 1 {
                    ids.extend(choices);
                    return self.answer_topics(ids, q, now);
                }
                self.agent.clarify(now, q, choices, ids);
                self.agent.needs_pair = true;
                return Ok(());
            }
        } else if ids.is_empty() {
            if self.agent.comparing && recent.len() > 1 {
                if has(&["驗證", "下一步", "確認", "優先", "怎麼查", "先查", "兩者"])
                {
                    ids = recent.clone()
                } else {
                    self.agent.clarify(now, q, recent, vec![]);
                    return Ok(());
                }
            } else if let Some(id) = recent.first() {
                ids.push(id.clone())
            } else if active.len() == 1 {
                ids = keys(&active)
            } else {
                let mut choices = keys(&active);
                if self.watch.triggered.is_some() {
                    choices.push(RUNNER.to_string())
                }
                self.agent.clarify(now, q, choices, vec![]);
                return Ok(());
            }
        }
        self.answer_topics(ids, q, now)
    }
}
