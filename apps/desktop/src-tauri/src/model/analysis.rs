//! The host chooses one OpenCode session per analysis. Only a
//! single, explicitly bound Ticket can continue a previous session.
use super::*;
use crate::native;

pub(super) enum Request {
    Ticket {
        id: String,
        chat_id: u64,
        follow: bool,
    },
    Separate,
}

impl Request {
    pub(super) fn from_job(b: &mut Board, j: &Job, t: u64) -> Self {
        if let Target::Chat(chat_id) = j.target {
            progress::delegated(b, j, None, t);
            if let Some(link) = &b.model.ticket {
                return Self::Ticket {
                    id: link.id.clone(),
                    chat_id,
                    follow: link.follow,
                };
            }
        }
        Self::Separate
    }
}

// Both the permission to run and the selected evidence must still be current
// at the point of dispatch, during polling, and when accepting the result.
fn active(b: &Board, j: &Job, t: u64) -> bool {
    if !b.model.enabled || !ticket::native_mode(b) || dispatch::source_gap(b, &j.topics, t) || super::local_question::for_job(b,j).is_err() || super::local_comparison::for_job(b,j).is_err() || super::monitor_source::for_job(b,j,t).is_err() {
        return false;
    }
    match &j.target {
        Target::Chat(id) => {
            b.model.chat_id == *id
                && b.model.claimed
                && !dispatch::lost_scope(b)
                && j.input["question"] == b.model.question
                && b.model.progress.as_ref().is_some_and(|p| !p.stale)
                && ticket::current(b, t)
        }
        Target::Case(id, round, generation) => {
            !b.unknown
                && b.monitor_error.is_empty()
                && b.kuma.as_ref().is_some_and(|k| k.fresh(b.sample, t))
                && b.cases.get(id).is_some_and(|c| {
                    c.alert
                        && !c.closed
                        && c.sessions
                            .get(round)
                            .is_some_and(|s| s.generation == *generation && s.state == "running")
                        && {
                            let (key, value) = crate::unified::evidence(b, c);
                            j.input["sources"][key] == short(&value, 320)
                        }
                })
        }
        Target::Runner(_) => false,
    }
}

fn within(b: &Board, j: &Job, text: &str, t: u64) -> bool {
    super::local_comparison::for_job(b,j).is_ok_and(|v|v.is_none_or(|v|v.within(text)))
        && dispatch::check_scope(b, text, t).is_ok_and(|ids| ids.iter().all(|id| j.topics.contains(id)))
}

// A Jira summary by itself never proves an investigation. The adapter
// verifies quotes against this round's actual tool outputs or supplied
// readings. A general answer does not need, or establish, a Ticket citation.
fn reply(j: &Job, analysis: &native::Analysis) -> Option<Reply> {
    let mut evidence: Vec<_> = j.input["sources"]
        .as_object()?
        .iter()
        .map(|(key, value)| Some(format!("{} · {}", key, value.as_str()?)))
        .collect::<Option<_>>()?;
    if !j.topics.is_empty() && (evidence.is_empty() || analysis.evidence.is_empty()) {
        return None;
    }
    let monitor_reply = analysis.source_reply.as_ref().is_some_and(|q| q.monitor_for(
        &j.input, [&analysis.answer, &analysis.gap, &analysis.next], &analysis.evidence));
    let readings = evidence.len();
    for quote in &analysis.evidence {
        if j.input["investigate"] != true
            && evidence[..readings]
                .iter()
                .any(|s| native::source_contains(s, quote))
        {
            continue;
        }
        let line = format!("MCP OpenCode · {quote}");
        let typed=j.input["investigate"]==true && j.topics.len()==1
            && analysis.proofs.iter().any(|p|p.covers(&j.topics[0],quote));
        if !typed {check_text(&line).ok()?;}
        evidence.push(line);
    }
    // OpenCode can return three complete fields even for a general question
    // or runbook. Check each one before adding display labels, just as for an
    // unverified investigation. Advice is reserved for a grounded result.
    for field in [&analysis.answer, &analysis.gap, &analysis.next] {
        // Only the same private current-source capability already accepted by
        // protocol may cross this local delivery check. Generic responses,
        // references and durable historical records cannot create it.
        let bound = j.input["investigate"] == true && j.topics.len() == 1
            && native::VerifiedQuote::supports_narrative(&analysis.proofs, &j.topics[0], field);
        if !bound && !monitor_reply { check_text(field).ok()?; }
    }
    let advice = (!j.topics.is_empty()
        && !evidence.is_empty()
        && !analysis.next.is_empty()
        && j.manual.is_none())
    .then(|| Advice {
        gap: analysis.gap.clone(),
        next: analysis.next.clone(),
    });
    let mut answer = analysis.answer.clone();
    if advice.is_none() {
        for (label, text) in [
            ("待確認事項", &analysis.gap),
            ("建議下一步", &analysis.next),
        ] {
            if !text.trim().is_empty() {
                answer.push_str(&format!("\n\n{label}\n{text}"));
            }
        }
    }
    Some(Reply {
        answer,
        advice,
        evidence,
        query: None,
        draft: String::new(),
    })
}

fn failure_fields(reason: &str) -> (&'static str, &'static str, &'static str) {
    // Legacy reason codes remain compatible; delivery is classified by receipt facts.
    match reason {
        "查案逾時，已停止本輪。請核對來源後再查。"
        | "ADE 等待回覆逾時，已停止等待；尚未確認 OpenCode 是否停止。"
        | "讀取 MCP 狀態逾時" => (
            "模型／來源等待",
            "TIMEOUT",
            "確認模型與唯讀來源可用後，手動重新查案",
        ),
        "OpenCode 查案失敗，請核對授權、模型及工具狀態" => (
            "模型回覆接收",
            "UNAVAILABLE",
            "確認 OpenCode 登入與模型可用後，手動重新查案",
        ),
        "回覆含疑似憑證、個資或受限內容，已停止顯示"
        | "回覆含受限欄位的內容，已停止顯示"
        | "OpenCode 回覆含受限資料，已停止匯入"
        | "OpenCode 回覆含受限資料或超出可顯示範圍，已停止匯入" => (
            "輸出驗證",
            "PRIVACY_REJECTED",
            "請在核准環境移除敏感內容後，手動重新查案",
        ),
        "查案結果超出已核對範圍，已捨棄結果"
        | "無法區分本案與其他 Ticket 的工具結果，已停止本輪。若為歷史搜尋或 SOP，請核對本機參考工具設定" => (
            "輸出範圍驗證",
            "SCOPE_REJECTED",
            "限縮至本案並核對來源設定後，手動重新查案",
        ),
        "OpenCode 未回傳分析結論" | "OpenCode 沒有回傳可核對的結論" => (
            "回覆解析",
            "FORMAT_UNSUPPORTED",
            "確認模型有回傳完整文字後，手動重新查案",
        ),
        _ => (
            "查案結果接收",
            "REJECTED",
            "查看本輪接收階段與 OpenCode、來源可用狀態",
        ),
    }
}
fn failure(reason: &str) -> InvestigationIssue {
    let (stage, code, action) = failure_fields(reason);
    let summary = format!("調查未完成｜{code}");
    InvestigationIssue {
        received: false,
        summary: summary.clone(),
        text: format!("{summary}\n階段：{stage}\n本次沒有通過既有核對的結果；未送出或寫回。\n下一步：{action}。"),
        chat_message: None,
    }
}

fn received_unadopted(reason: &str) -> InvestigationIssue {
    let (_, code, _) = failure_fields(reason);
    let summary = format!("回覆已收到｜{code}");
    InvestigationIssue {received:true,summary:summary.clone(),text:format!("{summary}\n階段：證據與輸出採用\n本輪 OpenCode 最終文字已收到，原文另列、未經查證；這項採用判定不會隱藏原文。\n下一步：可直接查看原文，本次不需為了顯示回答而重查。未送出或寫回。"),chat_message:None}
}

// Only an already scoped, privacy-checked result
// can be shown as provisional. It never enters the verified Reply path.
fn unverified(j: &Job, info: &native::Analysis) -> InvestigationIssue {
    if info.answer.trim().is_empty() {
        return failure("OpenCode 未回傳分析結論");
    }
    if j.input["sources"].as_object().is_none_or(|s| s.is_empty()) {
        return failure("本輪缺少可核對的查案來源，請更新資料");
    }
    let rejected = "OpenCode 回覆含受限資料或超出可顯示範圍，已停止匯入";
    // Missing memory-only conversion must never fall back to durable text.
    let reference_reply = info.source_reply.as_ref().is_some_and(|q| q.is_reference());
    if !info.evidence.is_empty()
        || reference_reply || ([&info.answer, &info.gap, &info.next]
            .iter()
            .any(|field| check_text(field).is_err()))
    {
        return failure(rejected);
    }
    let summary = "AI 初版回覆｜尚未驗證";
    let mut text = format!("{summary}\n{}", info.answer);
    if !info.gap.is_empty() {
        text.push_str(&format!("\n待確認事項　{}", info.gap));
    }
    if !info.next.is_empty() {
        text.push_str(&format!("\n建議下一步　{}", info.next));
    }
    InvestigationIssue {
        received: true,
        summary: summary.into(),
        text,
        chat_message: None,
    }
}

fn finish_response(
    b: &mut Board,
    j: &Job,
    response: Result<&native::Analysis, &str>,
    received: bool,
    t: u64,
) -> Option<String> {
    let mut issue = match response {
        Ok(info) => {
            if let Some(narrative) = &info.transient_reply {
                if super::local_reply::deliver(b, j, narrative, t) {
                    return None;
                }
                failure("暫存分析綁定已失效")
            } else if let Some(result) = reply(j, info) {
                if !j.topics.is_empty() && !result.evidence.is_empty() {
                    finish(b, j, Some(result), t);
                    return None;
                }
                // A standalone answer has no bound case, even if it quotes a tool.
                InvestigationIssue {
                    received: true,
                    summary: "回覆已收到｜分析尚未驗證".into(),
                    text: result.answer,
                    chat_message: None,
                }
            } else {
                unverified(j, info)
            }
        }
        Err(reason) if received && ticket::executing(b).is_some() => {
            finish_with_issue(b, j, None, Some(received_unadopted(reason)), t);
            return None;
        }
        Err(reason) => failure(reason),
    };
    // Never serialize provisional fields, even a single unlabeled value copied
    // from a reference. Bind the optional ADE detail to the volatile final only.
    let detail = issue
        .received
        .then(|| std::mem::replace(&mut issue.text, local_reply::RECEIPT.into()));
    let issue = if received && !issue.received {
        super::final_text::issue()
    } else {
        InvestigationIssue { received, ..issue }
    };
    finish_with_issue(b, j, None, Some(issue), t);
    detail.filter(|_| received)
}

enum Output {
    Ticket(native::Outcome),
    Separate(native::Analysis),
}

impl Output {
    fn analysis(&self) -> &native::Analysis {
        match self {
            Self::Ticket(outcome) => outcome,
            Self::Separate(analysis) => analysis,
        }
    }
}

pub(super) fn execute(app: &Arc<App>, hub: &native::Hub, j: &Job, request: Request) {
    use crate::diagnostics::{Reason, Run, Stage};
    let _receipt = crate::final_receipt::begin(
        app,
        match &request {
            Request::Ticket { id, .. } => Some(id.as_str()),
            _ => None,
        },
    );
    let mut trace = Run::new();
    let _context = trace.context();
    trace.begin(Stage::Runtime);
    let final_text = std::cell::OnceCell::new();
    let result = match &request {
        Request::Ticket {
            id,
            chat_id,
            follow,
        } => native::investigate(
            hub,
            app,
            id,
            j.input["question"].as_str().unwrap_or_default(),
            *chat_id,
            *follow,
        )
        .map(Output::Ticket),
        Request::Separate => {
            let input=app.board.lock().map_err(|_| "無法確認分析狀態".to_owned())
                .and_then(|b|super::local_question::for_job(&b,j));
            let comparison=app.board.lock().map_err(|_| "無法確認比較狀態".to_owned()).and_then(|b|super::local_comparison::for_job(&b,j));
            let snapshot=app.board.lock().map_err(|_| "無法確認監控狀態".to_owned()).and_then(|b|super::monitor_source::for_job(&b,j,now()));
            match (input,comparison,snapshot) {
                (Ok(local), Ok(comparison), Ok(snapshot))
                    if [local.is_some(), comparison.is_some(), snapshot.is_some()]
                        .into_iter().filter(|present| *present).count() <= 1 =>
                {
                    native::analyze(
                        hub, &j.input, local.as_ref(), comparison.as_ref(), snapshot.as_ref(),
                        &final_text,
                        &|| app.board.lock().is_ok_and(|b| active(&b, j, now())),
                        &|s| app.board.lock().is_ok_and(|b| within(&b, j, s, now())),
                    ).map(Output::Separate)
                }
                (Err(error),_,_)|(_,Err(error),_)|(_,_,Err(error))=>Err(error.into()),
                _=>Err("分析綁定衝突，未送出".into()),
            }
        },
    };
    if result.is_err() && !trace.has_failure() {
        trace.fail(Reason::Rejected);
    }
    if result.is_err() {
        crate::final_receipt::unconfirmed();
    }
    crate::final_receipt::phase(crate::final_receipt::progress::Phase::Delivery);
    trace.begin(Stage::Delivery);
    // Retry only the SQLite commit. A retried commit cannot resend the prompt.
    let commit = |b: &mut Board| {
        let t = now();
        let current = active(b, j, t);
        let case = match (&request, &j.target) {
            (Request::Ticket { id, .. }, _) => Some(id),
            (_, Target::Case(id, _, _)) => Some(id),
            _ => None,
        };
        if !current {
            finish(b, j, None, t);
            return Ok(());
        }
        let response = result
            .as_ref()
            .map(Output::analysis)
            .map_err(|f| f.reason.as_str());
        let received = final_text.get().filter(|v| v.current());
        let ticket_received = ticket::executing(b)
            .is_some_and(|(id, generation)| crate::final_receipt::received(&id, generation));
        let detail = finish_response(b, j, response, ticket_received || received.is_some(), t);
        if let Some(text) = received {
            super::final_text::attach(b, j, text, detail, t);
        } else if ticket_received {
            crate::final_receipt::attach_detail(detail);
        }
        let session = case
            .and_then(|id| b.cases.get_mut(id))
            .and_then(|c| c.sessions.get_mut("standard"));
        match &result {
            Ok(out) => {
                if let Some(s) = session.filter(|s| s.state == "done") {
                    let info = out.analysis();
                    s.runtime = format!("OpenCode · {}", info.agent);
                    s.model.clone_from(&info.model);
                    s.events.clone_from(&info.tools);
                    b.model.initial_paused = false;
                    if let Output::Ticket(outcome) = out {
                        outcome.attach_provenance(b);
                        outcome.adopt(b);
                    }
                }
            }
            Err(failure) => {
                b.model.initial_paused |= failure.pause && received.is_none() && !ticket_received;
            }
        }
        Ok(())
    };
    while app.change(commit).is_err() {
        crate::final_receipt::fail(crate::final_receipt::progress::Reason::DeliveryUnavailable);
        trace.fail(Reason::Unavailable);
        std::thread::sleep(Duration::from_secs(1));
    }
    trace.success(Stage::Delivery);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn personal(t: u64) -> Board {
        let mut b = Board::default();
        b.config.onboarded = true;
        b.config.auto = false;
        prepare(&mut b, t);
        b.model.analysis_engine = "opencode".into();
        dispatch::select_model(&mut b, "opencode").unwrap();
        b
    }

    #[test]
    fn unscoped_chat_and_sop_do_not_acquire_preview_sources() {
        let t = now();
        for (question, worker) in [
            ("GitLab 排隊怎麼看？", "investigation"),
            ("查 SOP", "manual"),
        ] {
            let mut b = personal(t);
            b.agent.recent = vec!["CI-3142".into()];
            dispatch::submit(&mut b, question, t).unwrap();
            let j = next(&b, t).unwrap();
            assert_eq!(j.input["worker"], worker);
            assert_eq!(j.input["sources"], json!({}));
            assert!(j.topics.is_empty());
            assert!(claim(&mut b, &j).unwrap());
            assert!(matches!(
                Request::from_job(&mut b, &j, t),
                Request::Separate
            ));
            assert!(active(&b, &j, t));
        }
    }

    #[test]
    fn general_chat_and_sop_keep_the_unverified_next_step() {
        let t = now();
        for (question, evidence) in [
            ("如何判斷服務延遲的影響範圍？", vec![]),
            ("服務更新有哪些檢查項目？", vec!["先核對服務版本".into()]),
            ("查 SOP", vec![]),
        ] {
            let mut b = personal(t);
            dispatch::submit(&mut b, question, t).unwrap();
            let j = next(&b, t).unwrap();
            assert!(claim(&mut b, &j).unwrap());
            Request::from_job(&mut b, &j, t);
            let analysis = native::Analysis {
                source_reply: None,
                transient_reply: None,
                proofs: Vec::new(),
                answer: "先確認受影響的服務與時間區間".into(),
                next: "1. 核對資料\n2. 確認 **影響範圍**".into(),
                evidence,
                gap: "缺少監控資料".into(),
                tools: vec!["skill".into()],
                model: "fixture/analyst".into(),
                agent: "watcher".into(),
            };
            let detail = finish_response(&mut b, &j, Ok(&analysis), true, t);
            let raw = crate::final_receipt::FinalText::fixture("  原文\r\nDEMOZ726VALUETEST  ");
            final_text::attach(&mut b, &j, &raw, detail, t);
            let saved = serde_json::to_string(&b).unwrap();
            for field in [&analysis.answer, &analysis.gap, &analysis.next] {
                assert!(!saved.contains(field.lines().next().unwrap()));
            }
            assert!(!saved.contains("DEMOZ726VALUETEST"));
            assert_eq!(b.agent.messages.last().unwrap().text, local_reply::RECEIPT);
            let view = progress::with_question_links(b.clone(), None);
            let m = view.agent.messages.last().unwrap();
            assert_eq!(
                m.text,
                format!(
                    "{}\n\n待確認事項\n{}\n\n建議下一步\n{}",
                    analysis.answer, analysis.gap, analysis.next
                )
            );
            assert_eq!(m.sop, question == "查 SOP");
            assert!(m.advice.is_none());
            assert!(m.evidence.is_empty() && m.topics.is_empty() && m.retry.is_none());
        }
    }

    #[test]
    fn direct_answers_keep_safe_fields_separate_from_limits_and_reject_unsafe_ones() {
        let t = now();
        let mut b = personal(t);
        dispatch::submit(&mut b, "查 SOP", t).unwrap();
        let j = next(&b, t).unwrap();
        let mut analysis = native::Analysis { source_reply: None, transient_reply: None,
                proofs: Vec::new(),
            answer: "處理建議".repeat(340),
            gap: "尚待查證".into(),
            next: "請核對最新紀錄".into(),
            evidence: vec![],
            tools: vec!["skill".into()],
            model: "fixture/analyst".into(),
            agent: "watcher".into(),
        };
        let text = reply(&j, &analysis).unwrap().answer;
        assert!(text.starts_with(&analysis.answer) && text.ends_with(&analysis.next));
        analysis.answer = "手冊".into();
        analysis.gap.clear();
        analysis.next.clear();
        assert_eq!(reply(&j, &analysis).unwrap().answer, "手冊");
        analysis.next = "操作".repeat(700);
        assert!(reply(&j, &analysis).is_none());
        analysis.next = "token=private_fixture".into();
        assert!(reply(&j, &analysis).is_none());
        analysis.gap = std::mem::take(&mut analysis.next);
        assert!(reply(&j, &analysis).is_none());
    }

    #[test]
    fn personal_button_and_chat_require_the_same_ticket_and_real_tool_evidence() {
        let t = now();
        for button in [false, true] {
            let mut b = personal(t);
            if button {
                ticket::investigate(&mut b, "CI-3142", "", t).unwrap();
            } else {
                dispatch::submit(&mut b, "請協助分析 CI-3142 的影響", t).unwrap();
            }
            let j = next(&b, t).unwrap();
            assert_eq!(j.input["investigate"], true);
            assert_eq!(
                j.input["sources"],
                json!({"範例案件 CI-3142":b.cases["CI-3142"].title})
            );
            assert!(claim(&mut b, &j).unwrap());
            assert!(
                matches!(Request::from_job(&mut b, &j, t), Request::Ticket {id,..} if id == "CI-3142")
            );
            assert!(active(&b, &j, t));
            let mut analysis = native::Analysis { source_reply: None, transient_reply: None,
                proofs: Vec::new(),
                answer: "等待排程".into(),
                next: "查看可用節點".into(),
                evidence: vec![],
                gap: String::new(),
                tools: vec![],
                model: "fixture/analyst".into(),
                agent: "watcher".into(),
            };
            assert!(reply(&j, &analysis).is_none());
            analysis.evidence.push("等待時間 20 分鐘".into());
            let response = reply(&j, &analysis).unwrap();
            assert_eq!(
                response.evidence.last().unwrap(),
                "MCP OpenCode · 等待時間 20 分鐘"
            );
            b.cases.get_mut("CI-3142").unwrap().title.push_str("已更新");
            assert!(!active(&b, &j, t));
        }
    }

    #[test]
    fn tool_answer_with_unmatched_quotes_stays_visible_but_unverified() {
        let t = now();
        let mut b = personal(t);
        let id = "CI-3142";
        ticket::investigate(&mut b, id, "", t).unwrap();
        let j = next(&b, t).unwrap();
        assert!(claim(&mut b, &j).unwrap());
        Request::from_job(&mut b, &j, t);
        assert!(active(&b, &j, t));
        let analysis = native::Analysis {
            source_reply: None,
            transient_reply: None,
            proofs: Vec::new(),
            answer: "等待排程".into(),
            next: "查看可用節點".into(),
            evidence: vec![],
            gap: "提出 6 段引用，核對成功 0 段".into(),
            tools: vec!["desk_monitor".into()],
            model: "fixture/analyst".into(),
            agent: "watcher".into(),
        };
        let app = Arc::new(App {
            board: std::sync::Mutex::new(b.clone()),
            path: Default::default(),
        });
        let _receipt = crate::final_receipt::begin(&app, Some(id));
        crate::final_receipt::capture(Some(id), vec!["原文".into()]);
        let detail = finish_response(&mut b, &j, Ok(&analysis), true, t);
        crate::final_receipt::attach_detail(detail);
        let saved = serde_json::to_string(&b).unwrap();
        for field in [&analysis.answer, &analysis.gap, &analysis.next] {
            assert!(!saved.contains(field));
        }
        assert_eq!(
            b.cases[id].sessions["standard"]
                .issue
                .as_ref()
                .unwrap()
                .text,
            local_reply::RECEIPT
        );
        let view = progress::with_question_links(b.clone(), None);
        let message = view.agent.messages.last().unwrap();
        assert!(message.text.contains(&analysis.answer), "{}", message.text);
        assert!(message.text.contains("AI 初版回覆｜尚未驗證"));
        assert!(message.text.contains(&analysis.gap));
        assert!(message.evidence.is_empty());
        let session = &view.cases[id].sessions["standard"];
        assert_eq!(session.state, "blocked");
        assert!(session.turns.is_empty());
        let issue = session.issue.as_ref().unwrap();
        assert_eq!(issue.text, message.text);
        assert_eq!(issue.chat_message, Some(message.number));
        assert_eq!(message.sent.as_ref().unwrap().cases, [id]);
        assert!(message.retry.is_none());
        let mut evicted = b.clone();
        evicted.agent.messages.clear();
        evicted.model.chat_replies.clear();
        let view = progress::with_question_links(evicted, None);
        assert!(view.agent.messages.is_empty());
        assert_eq!(
            view.cases[id].sessions["standard"]
                .issue
                .as_ref()
                .unwrap()
                .text,
            message.text
        );
        let mut changed = b.clone();
        changed.cases.get_mut(id).unwrap().updated += 1;
        let stale = progress::with_question_links(changed, None);
        assert_eq!(
            stale.agent.messages.last().unwrap().text,
            local_reply::RECEIPT
        );
        assert!(b.notices[0].contains("AI 初版回覆｜尚未驗證"));
        assert!(!b.notices[0].contains(&analysis.answer));
        let confirmation = json!({"revision":b.cases[id].review.revision, "note":"已確認"});
        assert!(crate::review::confirm(&mut b, id, &confirmation.to_string(), t).is_err());
        assert!(b.cases[id].review.draft.is_empty());
        assert!(next(&b, t).is_none());
        ticket::investigate(&mut b, id, "", t + 1).unwrap();
        assert!(b.cases[id].sessions["standard"].issue.is_none());
        finish_response(&mut b, &j, Ok(&analysis), false, t + 1);
        assert_eq!(b.cases[id].sessions["standard"].state, "running");
    }

    #[test]
    fn unverified_alert_detail_expires_with_the_reading() {
        let t = now();
        let mut b = personal(t);
        b.kuma = Some(Default::default());
        crate::kuma::apply(
            &mut b,
            Some([(1, ("checkout".into(), Some(false)))].into()),
            t,
        );
        let id = "KUMA-1";
        request_alert(&mut b, id, "請核對影響", t).unwrap();
        let j = next(&b, t).unwrap();
        assert!(claim(&mut b, &j).unwrap());
        let info = native::Analysis {
            source_reply: None,
            transient_reply: None,
            proofs: vec![],
            answer: "青禾甲八".into(),
            gap: "青禾乙九".into(),
            next: "青禾丙十".into(),
            evidence: vec![],
            tools: vec![],
            model: "fixture/analyst".into(),
            agent: "watcher".into(),
        };
        let detail = finish_response(&mut b, &j, Ok(&info), true, t);
        let raw = crate::final_receipt::FinalText::fixture("  青禾原文  ");
        final_text::attach(&mut b, &j, &raw, detail, t);
        let saved = serde_json::to_string(&b).unwrap();
        assert!(!saved.contains("青禾"));
        let view = progress::with_question_links(b.clone(), None);
        let session = &view.cases[id].sessions["standard"];
        assert!(session.turns.is_empty());
        for field in [&info.answer, &info.gap, &info.next] {
            assert!(session.issue.as_ref().unwrap().text.contains(field));
        }
        b.cases.get_mut(id).unwrap().closed = true;
        let stale = progress::with_question_links(b, None);
        assert!(stale.model.final_keys.is_empty());
        assert_eq!(
            stale.cases[id].sessions["standard"]
                .issue
                .as_ref()
                .unwrap()
                .text,
            local_reply::RECEIPT
        );
    }

    #[test]
    fn failed_chat_and_alert_retain_only_safe_reasons_on_reopen() {
        let t = now();
        let mut b = personal(t);
        dispatch::submit(&mut b, "請查 CI-3142", t).unwrap();
        let j = next(&b, t).unwrap();
        assert!(claim(&mut b, &j).unwrap());
        Request::from_job(&mut b, &j, t);
        let reason = "OpenCode 回覆含受限資料，已停止匯入";
        finish_response(&mut b, &j, Err(reason), false, t);
        assert_eq!(b.agent.messages.last().unwrap().text, failure(reason).text);
        assert!(b.notices[0].contains(&failure(reason).summary));
        b.agent.messages.clear();
        b.kuma = Some(Default::default());
        crate::kuma::apply(
            &mut b,
            Some([(1, ("checkout".into(), Some(false)))].into()),
            t,
        );
        request_alert(&mut b, "KUMA-1", "請核對影響", t).unwrap();
        let alert = next(&b, t).unwrap();
        assert!(claim(&mut b, &alert).unwrap());
        assert!(active(&b, &alert, t));
        let timeout = "讀取 MCP 狀態逾時";
        finish_response(&mut b, &alert, Err(timeout), false, t);
        assert!(b.notices[0].contains(&failure(timeout).summary));
        assert!(next(&b, t).is_none());

        let dir = std::env::temp_dir().join(format!("ade-issue-{}-{t}", std::process::id()));
        std::fs::create_dir(&dir).unwrap();
        let path = dir.join("case.sqlite");
        crate::storage::load(&path).unwrap();
        crate::storage::save(&path, &mut b, None).unwrap();
        let reopened = crate::storage::load(&path).unwrap();
        std::fs::remove_dir_all(dir).unwrap();
        for (id, expected) in [("CI-3142", reason), ("KUMA-1", timeout)] {
            let session = &reopened.cases[id].sessions["standard"];
            assert_eq!(session.state, "blocked");
            assert!(session.turns.is_empty());
            assert_eq!(
                session.issue.as_ref().unwrap().summary,
                failure(expected).summary
            );
        }
        assert!(!failure("token=private_fixture")
            .text
            .contains("private_fixture"));
    }

    #[test]
    fn delivery_requires_live_same_case_proof_for_a_literal_maintenance_body() {
        let id = "OPS-401";
        let body = "Password reset completed; 請核對登入恢復時間。";
        let quote = format!("{id} {body}");
        let proof = native::VerifiedQuote::fixture_quote(id, &quote).unwrap();
        let mut j = Job { manual: None, target: Target::Case(id.into(), "standard".into(), 1),
            topics: vec![id.into()], input: json!({"investigate":true,"sources":{"Jira OPS-401":"服務延遲"}}) };
        let mut info = native::Analysis { source_reply: None, transient_reply: None, proofs: vec![proof.clone()], answer: format!("{id} 初步分析；{body}"),
            next: "核對服務狀態".into(), evidence: vec![quote], gap: String::new(), tools: vec!["fixture".into()],
            model: "fixture/analyst".into(), agent: "watcher".into() };
        assert!(check_text(&info.answer).is_err()); // No general/egress policy change.
        assert!(reply(&j, &info).is_some());
        let original = info.answer.clone();
        for tail in [" token 機密短語", " token=a", " user@example.invalid", " OTHER-999 狀態"] {
            info.answer = original.clone()+tail;
            assert!(reply(&j, &info).is_none());
        }
        info.answer = original;
        info.proofs.clear();
        assert!(reply(&j, &info).is_none());
        info.proofs.push(proof);
        j.input["investigate"] = json!(false);
        assert!(reply(&j, &info).is_none());
    }

    #[test]
    fn a_normalized_monitor_reading_is_not_an_extra_mcp_lookup() {
        let j = Job {
            manual: None,
            target: Target::Case("KUMA-1".into(), "standard".into(), 1),
            topics: vec!["KUMA-1".into()],
            input: json!({"sources":{"Uptime Kuma":"延遲　２３１ms"}}),
        };
        let info = native::Analysis { source_reply: None, transient_reply: None,
                proofs: Vec::new(),
            answer: "觀察延遲".into(),
            next: String::new(),
            evidence: vec!["延遲 231ms".into()],
            gap: String::new(),
            tools: vec![],
            model: "fixture/analyst".into(),
            agent: "watcher".into(),
        };
        assert_eq!(
            reply(&j, &info).unwrap().evidence,
            ["Uptime Kuma · 延遲　２３１ms"]
        );
    }

    #[test]
    fn safe_draft_without_lookup_remains_unverified() {
        let t = now();
        let mut b = personal(t);
        ticket::investigate(&mut b, "CI-3142", "", t).unwrap();
        let j = next(&b, t).unwrap();
        let mut info = native::Analysis { source_reply: None, transient_reply: None,
                proofs: Vec::new(),
            answer: "等待排程".into(),
            next: String::new(),
            evidence: vec![],
            gap: String::new(),
            tools: vec!["skill".into()],
            model: "fixture/analyst".into(),
            agent: "watcher".into(),
        };
        let issue = unverified(&j, &info);
        assert!(issue.text.contains("AI 初版回覆｜尚未驗證"));
        assert!(issue.text.contains(&info.answer));
        info.tools.push("desk_monitor".into());
        info.next = "token=private_fixture".into();
        let issue = unverified(&j, &info);
        assert!(issue.text.contains("PRIVACY_REJECTED"));
        assert!(!issue.text.contains("private_fixture"));
    }

    #[test]
    fn platform_and_local_commands_never_authorize_opencode() {
        let t = now();
        let mut b = personal(t);
        dispatch::submit(&mut b, "工作總覽", t).unwrap();
        assert!(b.model.question.is_empty());
        dispatch::select_model(&mut b, "platform").unwrap();
        dispatch::submit(&mut b, "GitLab 異常", t).unwrap();
        let j = next(&b, t).unwrap();
        assert!(!claim(&mut b, &j).unwrap());
        assert!(!active(&b, &j, t));
    }
    include!("analysis_boundary_probes.rs");
}

#[cfg(test)]
mod delivery_classification_tests {
    use super::*;
    #[test]
    fn foreign_source_keeps_its_scope_reason_for_received_and_missing_text() {
        let reason = "無法區分本案與其他 Ticket 的工具結果，已停止本輪。若為歷史搜尋或 SOP，請核對本機參考工具設定";
        assert_eq!(failure(reason).summary, "調查未完成｜SCOPE_REJECTED");
        assert_eq!(received_unadopted(reason).summary, "回覆已收到｜SCOPE_REJECTED");
        assert!(!received_unadopted(reason).text.contains(reason));
    }

    #[test]
    fn received_text_is_not_a_whole_run_failure_or_a_request_to_repeat() {
        for reason in [
            "回覆含疑似憑證、個資或受限內容，已停止顯示",
            "查案結果超出已核對範圍，已捨棄結果",
            "SYNTHETIC_UNKNOWN_REASON",
        ] {
            let received = received_unadopted(reason);
            assert!(received.summary.starts_with("回覆已收到｜"));
            assert!(
                !received.text.contains("調查未完成")
                    && !received.text.contains("開啟安全診斷")
                    && !received.text.contains("SYNTHETIC_UNKNOWN_REASON")
            );
            assert!(failure(reason).summary.starts_with("調查未完成｜"));
        }
    }

}
