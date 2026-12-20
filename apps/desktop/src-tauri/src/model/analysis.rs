//! The host chooses one approved OpenCode session per analysis. Only a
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
    if !b.model.enabled
        || !ticket::native_mode(b)
        || !b.model.cloud_chat
        || !b.model.opencode_approved
        || dispatch::source_gap(b, &j.topics, t)
    {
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
    dispatch::check_scope(b, text, t).is_ok_and(|ids| ids.iter().all(|id| j.topics.contains(id)))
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
    let readings = evidence.len();
    for quote in &analysis.evidence {
        if j.input["investigate"] != true && evidence[..readings].iter().any(|s| s.contains(quote))
        {
            continue;
        }
        let line = format!("MCP OpenCode · {quote}");
        check_text(&line).ok()?;
        evidence.push(line);
    }
    let advice =
        (!evidence.is_empty() && !analysis.next.is_empty() && j.manual.is_none()).then(|| Advice {
            gap: analysis.gap.clone(),
            next: analysis.next.clone(),
        });
    let mut answer = analysis.answer.clone();
    if advice.is_none() && !analysis.gap.is_empty() {
        answer.push_str(&format!("\n待確認事項　{}", analysis.gap));
    }
    check_text(&answer).ok()?;
    Some(Reply {
        answer,
        advice,
        evidence,
        query: None,
        draft: String::new(),
    })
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
        Request::Separate => native::analyze(
            hub,
            &j.input,
            &|| app.board.lock().is_ok_and(|b| active(&b, j, now())),
            &|s| app.board.lock().is_ok_and(|b| within(&b, j, s, now())),
        )
        .map(Output::Separate),
    };
    let response = result
        .as_ref()
        .ok()
        .and_then(|out| reply(j, out.analysis()));
    // Retry only the SQLite commit. A retried commit cannot resend the prompt.
    let commit = |b: &mut Board| {
        let t = now();
        let current = active(b, j, t);
        let case = match (&request, &j.target) {
            (Request::Ticket { id, .. }, _) => Some(id),
            (_, Target::Case(id, _, _)) => Some(id),
            _ => None,
        };
        let previous = b.agent.serial;
        finish(b, j, if current { response.clone() } else { None }, t);
        if !current {
            return Ok(());
        }
        let session = case
            .and_then(|id| b.cases.get_mut(id))
            .and_then(|c| c.sessions.get_mut("standard"));
        match &result {
            Ok(out) if response.is_some() => {
                if let Some(s) = session.filter(|s| s.state == "done") {
                    let info = out.analysis();
                    s.runtime = format!("OpenCode · {}", info.agent);
                    s.model.clone_from(&info.model);
                    s.events.clone_from(&info.tools);
                    b.model.initial_paused = false;
                    if let Output::Ticket(outcome) = out {
                        outcome.adopt(b);
                    }
                }
            }
            Err(failure) => {
                b.model.initial_paused |= failure.pause;
                let reason = format!(
                    "{}　{}。未改用其他模型。",
                    case.map_or("OpenCode", String::as_str),
                    failure.reason.trim_end_matches('。')
                );
                if let Some(m) = b
                    .agent
                    .messages
                    .last_mut()
                    .filter(|m| m.number > previous && m.retry.is_some())
                {
                    m.text = reason;
                } else if matches!(j.target, Target::Case(..)) {
                    b.model.status = reason.clone();
                    b.notice(reason);
                }
            }
            _ => {}
        }
        Ok(())
    };
    while app.change(commit).is_err() {
        std::thread::sleep(Duration::from_secs(1));
    }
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
        b.model.opencode_approved = true;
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
            let mut analysis = native::Analysis {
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
}
