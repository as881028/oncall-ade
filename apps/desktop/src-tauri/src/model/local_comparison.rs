//! Explicit read-only comparison: exact authorized set, volatile question.
use super::*;
use unicode_normalization::UnicodeNormalization;
#[derive(Clone, PartialEq)]
pub(crate) struct Input {
    text: local_analysis::Text,
    ids: Vec<String>,
    sources: Vec<String>,
    company: bool,
    reset: u64,
    readings: serde_json::Map<String, Value>,
}
impl Input {
    pub(crate) fn question(&self) -> &str {
        self.text.as_str()
    }
    pub(crate) fn within(&self, text: &str) -> bool {
        text.nfkc()
            .collect::<String>()
            .split(|c: char| !c.is_ascii_alphanumeric() && c != '-' && c != '_')
            .all(|v| {
                !company::assigned::valid_id(&v.to_ascii_uppercase())
                    || self.ids.iter().any(|id| id.eq_ignore_ascii_case(v))
            })
    }
    pub(super) fn current_readings(&self, b: &Board, t: u64) -> Option<Vec<String>> {
        if !visible(b, self, t) || incident_sources(b, self.ids.clone()).1 != self.readings {
            return None;
        }
        self.readings.iter().map(|(name, v)| Some(format!("{name} · {}", v.as_str()?))).collect()
    }
    pub(crate) fn matches(&self, input: &Value) -> bool {
        input["kind"] == "chat"
            && input["worker"] == "correlation"
            && input["sources"].as_object() == Some(&self.readings)
    }
}
fn visible(b: &Board, v: &Input, t: u64) -> bool {
    b.config.onboarded
        && b.model.enabled
        && ticket::native_mode(b)
        && b.model.company == v.company
        && b.model.reset_at == v.reset
        && v.ids.iter().zip(&v.sources).all(|(id, source)| {
            dispatch::available(b, id)
                && !b.cases[id].alert
                && dispatch::source_current(b, &b.cases[id], t)
                && crate::native::source(b, id, t).as_ref() == Some(source)
        })
}
pub(super) fn submit(b: &mut Board, q: &str, t: u64) -> Result<(), String> {
    let invalid = "請明確比較兩張目前已授權的工單，未送出";
    // Intent chooses a read-only action, never the authorized set.
    if !q.trim_start().starts_with("比較 ")
        || !b.model.question.is_empty()
        || !b.model.queued.is_empty()
    {
        return Err(invalid.into());
    }
    let ids: Vec<_> = dispatch::check_scope(b, q, t)?.into_iter().collect();
    if ids.len() != 2 {
        return Err(invalid.into());
    }
    if q.nfkc()
        .collect::<String>()
        .split(|c: char| !c.is_ascii_alphanumeric() && c != '-' && c != '_')
        .any(|v| {
            company::assigned::valid_id(&v.to_ascii_uppercase())
                && !ids.iter().any(|id| id.eq_ignore_ascii_case(v))
        })
    {
        return Err(invalid.into());
    }
    let headings=[format!("比較 {} 和 {}",ids[0],ids[1]),format!("比較 {} 和 {}",ids[1],ids[0])];
    let text=local_analysis::Text::headed(q,&headings)?;
    let sources = ids
        .iter()
        .map(|id| crate::native::source(b, id, t).ok_or(invalid))
        .collect::<Result<Vec<_>, _>>()?;
    let (expanded, readings) = incident_sources(b, ids.clone());
    if expanded != ids {
        return Err(invalid.into());
    }
    // The new input capability does not relax any supplied source value.
    validate(&json!(readings))?;
    let input = Input {
        text,
        ids: ids.clone(),
        sources,
        company: b.model.company,
        reset: b.model.reset_at,
        readings,
    };
    if !visible(b, &input, t) || !input.within(&json!(input.readings).to_string()) {
        return Err(invalid.into());
    }
    let receipt = format!(
        "比較 {} 和 {} 的本機暫存分析問題（原文不保存）",
        ids[0], ids[1]
    );
    let mut next = b.clone();
    accept_chat(&mut next, receipt, None, ids, t)?;
    if next.model.ticket.is_some() || next.model.scope.is_some() {
        return Err(invalid.into());
    }
    next.model
        .local_comparisons
        .insert(next.model.chat_id, input);
    while next.model.local_comparisons.len() > 8 {
        next.model.local_comparisons.pop_first();
    }
    next.model.subscription = true;
    *b = next;
    Ok(())
}
pub(super) fn for_job(b: &Board, j: &Job) -> Result<Option<Input>, String> {
    let Target::Chat(id) = j.target else {
        return Ok(None);
    };
    let Some(v) = b.model.local_comparisons.get(&id) else {
        return Ok(None);
    };
    let (ids, readings) = incident_sources(b, v.ids.clone());
    if !visible(b, v, now())
        || b.model.chat_id != id
        || b.model.ticket.is_some()
        || b.model.scope.is_some()
        || !v.within(&j.input.to_string())
        || j.topics != v.ids
        || ids != v.ids
        || readings != v.readings
        || j.input["question"] != b.model.question
        || j.input["sources"].as_object() != Some(&v.readings)
    {
        return Err("比較來源或案件綁定已失效，未送出".into());
    }
    Ok(Some(v.clone()))
}
pub(super) fn project(b: &mut Board) -> Vec<String> {
    let values: std::collections::BTreeMap<_, _> = b
        .model
        .local_comparisons
        .iter()
        .filter(|(_, v)| visible(b, v, now()))
        .map(|(k, v)| (*k, v.question().to_owned()))
        .collect();
    let mut labels = Vec::new();
    for m in &mut b.agent.messages {
        if let Some(q) = b
            .model
            .chat_replies
            .get(&m.number)
            .and_then(|id| values.get(id))
        {
            m.question = q.clone();
            labels.push(format!("agent-{}-q", m.number));
        }
    }
    if !b.model.question.is_empty() {
        if let Some(q) = values.get(&b.model.chat_id) {
            b.model.question = q.clone();
            labels.push("asking".into());
        }
    }
    labels
}

#[cfg(test)]
mod tests {
    use super::*;
    fn board() -> Board {
        let t = now();
        let mut b = Board::default();
        b.config.onboarded = true;
        b.model.enabled = true;
        b.model.company = true;
        b.model.cloud_chat = true;
        b.model.analysis_engine = "opencode".into();
        b.config.jira = "company".into();
        b.jira_at = t;
        b.assignments =
            Some(serde_json::from_value(json!({"state":"ready","at":t,"count":2})).unwrap());
        for id in ["APP-42", "APP-83"] {
            b.cases.insert(
                id.into(),
                Case {
                    id: id.into(),
                    assignee: "demo".into(),
                    title: "服務延遲".into(),
                    service: "catalog".into(),
                    opened: t,
                    updated: t,
                    source_version: t.to_string(),
                    signal: Some(crate::unified::Signal {
                        origin: "Jira".into(),
                        owner: id.into(),
                        symptom: String::new(),
                    }),
                    ..Default::default()
                },
            );
        }
        b
    }
    #[test]
    fn comparison_retry_is_single_use_same_set_and_transient() {
        for term in ["Azure token 更新失敗","API key 輪替","authorization 設定錯誤","Kubernetes Secret 已過期"] {
            let t=now();let mut b=board();
            dispatch::submit_analysis(&mut b,"比較 APP-42 和 APP-83 的延遲原因",t).unwrap();
            let j=next(&b,t).unwrap();assert!(claim(&mut b,&j).unwrap());finish(&mut b,&j,None,t);
            let n=b.agent.messages.last().unwrap().number.to_string();
            for bad in ["比較 APP-42 和 APP-83：token=a","比較 APP-42 和 APP-83：token 機密短語","比較 APP-42 和 OTHER-999：token 更新失敗","APP-42 token 更新失敗"] {
                let before=b.clone();assert!(dispatch::submit_retry(&mut b,&n,bad,t).is_err());assert!(b==before);
            }
            let q=format!("比較 APP-42 和 APP-83：{term}");
            dispatch::submit_retry(&mut b,&n,&q,t).unwrap();let job=next(&b,t).unwrap();
            assert_eq!(for_job(&b,&job).unwrap().unwrap().question(),q);
            assert!(!serde_json::to_string(&b).unwrap().contains(term));
            assert!(dispatch::submit_retry(&mut b,&n,&q,t).is_err());
        }
    }
    #[test]
    fn comparison_is_exact_scoped_volatile_and_stale_safe() {
        for term in [
            "Azure token 更新失敗",
            "API key 輪替",
            "authorization 設定錯誤",
            "Kubernetes Secret 已過期",
        ] {
            let mut b = board();
            let q = format!("比較 APP-42 和 APP-83 的延遲原因；{term}");
            dispatch::submit_analysis(&mut b, &q, now()).unwrap();
            let j = next(&b, now()).unwrap();
            let v = for_job(&b, &j).unwrap().unwrap();
            assert_eq!(v.question(), q);
            assert!(v.matches(&j.input));
            assert!(v.within("APP-42 APP-83"));
            assert!(!v.within("OTHER-999"));
            assert!(!serde_json::to_string(&b).unwrap().contains(term));
            assert_eq!(
                progress::with_question_links(b.clone(), None)
                    .model
                    .question,
                q
            );
            let loaded: Board = serde_json::from_str(&serde_json::to_string(&b).unwrap()).unwrap();
            assert!(loaded.model.local_comparisons.is_empty());
            for kind in ["source", "assignee", "closed", "reset", "company", "scope"] {
                let mut bad = b.clone();
                match kind {
                    "source" => bad
                        .cases
                        .get_mut("APP-83")
                        .unwrap()
                        .source_version
                        .push('x'),
                    "assignee" => bad.cases.get_mut("APP-83").unwrap().assignee = "other".into(),
                    "closed" => bad.cases.get_mut("APP-83").unwrap().closed = true,
                    "reset" => bad.model.reset_at += 1,
                    "company" => bad.model.company = false,
                    _ => bad.model.scope = Some("APP-42".into()),
                };
                assert!(for_job(&bad, &j).is_err(), "{kind}");
            }
            let mut wrong = next(&b, now()).unwrap();
            wrong.topics.push("APP-99".into());
            assert!(for_job(&b, &wrong).is_err());
            wrong = next(&b, now()).unwrap();
            wrong.input["sources"]["unknown"] = json!("正常");
            assert!(for_job(&b, &wrong).is_err());
        }
    }
    #[test]
    fn comparison_does_not_authorize_values_unknown_ids_or_generic_commands() {
        for q in [
            "APP-42 APP-83 token 更新失敗",
            "比較 APP-42 和 APP-99；token 更新失敗",
            "比較 APP-42 和 APP-83 及 OPS-499；token 更新失敗",
            "比較 APP-42 和 APP-83；token=a",
            "比較 APP-42 和 APP-83；token 機密短語",
            "比較 APP-42 和 APP-83；authorization: Bearer a",
            "比較 APP-42 和 APP-83；user@example.invalid",
            "比較 APP-42 和 APP-83；%74oken=a",
        ] {
            let mut b = board();
            let old = b.clone();
            assert!(submit(&mut b, q, now()).is_err());
            assert!(b == old);
        }
        let mut b = board();
        b.cases.get_mut("APP-83").unwrap().title = "token=a".into();
        let old = b.clone();
        assert!(submit(&mut b, "比較 APP-42 和 APP-83；token 更新失敗", now()).is_err());
        assert!(b == old);
    }
}
