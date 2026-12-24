// Human input is a reply to a live OpenCode tool call. Never infer a
// question from prose or submit a second user message to the session.
use super::*;
use crate::requests::Card;

#[derive(Clone, PartialEq)]
pub(in crate::native) struct Question {
    pub card: Card,
    pub lease: reply_lifetime::Lease,
    pub active_elapsed: Duration,
}

fn changed() -> Failure {
    Stop("無法確認原案的待答問題，未自動重送".into())
}

fn match_question(
    rows: &Value,
    binding: &Binding,
    poll: &Poll,
    id: &str,
    within: &dyn Fn(&str) -> bool,
) -> Result<Option<Card>> {
    let rows = rows
        .as_array()
        .filter(|rows| rows.len() <= 64)
        .ok_or_else(changed)?;
    let mut owned = rows.iter().filter(|q| q["sessionID"] == binding.session);
    let Some(q) = owned.next() else {
        return Ok(None);
    };
    if owned.next().is_some()
        || rows.iter().filter(|v| v["id"] == q["id"]).count() != 1
        || !q["id"].as_str().is_some_and(|id| id.starts_with("que_"))
    {
        return Err(changed());
    }
    let [part] = poll.questions.as_slice() else {
        return Err(changed());
    };
    if !part["callID"].as_str().is_some_and(|v| !v.is_empty())
        || q["tool"]["messageID"] != part["messageID"]
        || q["tool"]["callID"] != part["callID"]
        || q["questions"].to_string().len() > 32768
    {
        return Err(changed());
    }
    // Check each value independently. Never use a human reply as an MCP observation.
    for item in q["questions"].as_array().ok_or_else(changed)? {
        if !within(item["question"].as_str().ok_or_else(changed)?)
            || item
                .get("header")
                .is_some_and(|h| !h.as_str().is_some_and(within))
        {
            return Err(changed());
        }
        for option in item["options"].as_array().ok_or_else(changed)? {
            for key in ["label", "description"] {
                if !within(option[key].as_str().ok_or_else(changed)?) {
                    return Err(changed());
                }
            }
        }
    }
    Card::new("question", id.into(), vec!["OpenCode".into()], q.clone())
        .map(Some)
        .map_err(|_| changed())
}

impl Request<'_> {
    pub(super) fn check_permission(
        &self,
        binding: &Binding,
        rt: &Runtime,
        strict: bool,
    ) -> Result<()> {
        let permissions = rt.get("/permission").ok();
        let rows = permissions.as_ref().and_then(Value::as_array);
        if rows.is_none() && strict {
            return Err(changed());
        }
        if rows.is_some_and(|items| items.iter().any(|v| v["sessionID"] == binding.session)) {
            receipt::fail(ReceiptReason::PermissionRequired);
            return Err(Unavailable(
                "OpenCode 要求額外權限，已停止本輪。請先核對工具權限。".into(),
            ));
        }
        Ok(())
    }

    pub(super) fn current_question(
        &self,
        binding: &Binding,
        rt: &Runtime,
        poll: &Poll,
    ) -> Result<Option<Card>> {
        self.check_permission(binding, rt, true)?;
        let rows = rt.get("/question").map_err(|_| changed())?;
        match_question(
            &rows,
            binding,
            poll,
            self.ticket.ok_or_else(changed)?,
            self.scope.source,
        )
    }

    pub(super) fn reply_question(
        &self,
        binding: &Binding,
        rt: &Runtime,
        env: &Environment,
        reply: &super::super::ticket::Answer,
    ) -> Result<()> {
        let original = &reply.pending.question;
        let messages = binding.messages(rt)?;
        let poll = Poll::bind(&messages, binding, env)?;
        if !binding.interactive
            || wait_expired(original.active_elapsed)
            || poll.upstream_error
            || poll.parts.is_some()
            || self.current_question(binding, rt, &poll)?.as_ref() != Some(&original.card)
            || !original.lease.current()
            || reply
                .decision
                .answers
                .iter()
                .flatten()
                .any(|value| !(self.scope.source)(value))
        {
            return Err(changed());
        }
        let (path, body) = original
            .card
            .payload(&reply.decision)
            .map_err(|_| changed())?;
        self.current()?;
        if rt.post(&path, &body).ok() != Some(json!(true)) {
            return Err(Stop("補充送出結果未確認，不會自動重送".into()));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn human_request_needs_the_original_tool_and_complete_scope() {
        let binding = Binding {
            session: "ses_1".into(),
            ..Default::default()
        };
        let part = json!({"callID":"call_1","messageID":"msg_2"});
        let poll = Poll {
            questions: vec![&part],
            ..Default::default()
        };
        let q = json!({"sessionID":"ses_1","id":"que_1","tool":part,
            "questions":[{"header":"版本","question":"請核對版本？","options":[{"label":"正式","description":"線上"}]}]});
        let check = |rows: Value| {
            match_question(&rows, &binding, &poll, "OPS-401", &|v| {
                !v.contains("OPS-402")
            })
        };
        let card = check(json!([q])).unwrap().unwrap();
        assert_eq!(
            serde_json::to_value(card.for_display()).unwrap()["data"],
            json!({"questions":q["questions"]})
        );
        let mut other = q.clone();
        other["sessionID"] = json!("ses_2");
        assert!(check(json!([other])).unwrap().is_none());
        assert!(check(json!([other, q])).is_err());
        assert!(check(json!([q, q])).is_err());
        for (key, wrong) in [
            ("/tool/callID", "call_2"),
            ("/tool/messageID", "msg_1"),
            ("/id", "que_1/other"),
            ("/questions/0/header", "OPS-402"),
            ("/questions/0/question", "OPS-402"),
            ("/questions/0/options/0/label", "OPS-402"),
            ("/questions/0/options/0/description", "OPS-402"),
        ] {
            let mut changed = q.clone();
            *changed.pointer_mut(key).unwrap() = json!(wrong);
            assert!(check(json!([changed])).is_err(), "{key}");
        }
        let mut changed = q.clone();
        changed["questions"][0]["question"] = json!("更新問題");
        assert_ne!(check(json!([changed])).unwrap().unwrap().key, card.key);
    }

    #[test]
    fn human_input_cannot_supply_missing_tool_evidence() {
        let mut rows = reference_tests::receipt(
            "question",
            json!({"id":"OPS-401"}),
            json!({"key":"OPS-401","status":"人工補充"}),
            false,
            json!({"conclusion":"請確認版本","evidence":["人工補充"],"next":"請核對"}),
        );
        rows[1]["parts"].as_array_mut().unwrap().remove(1);
        let result = reference_tests::check(&rows, Some("OPS-401"));
        assert!(result.is_err() || result.unwrap().evidence.is_empty());
    }

    #[test]
    fn ticket_question_does_not_grant_other_tools() {
        let mut binding = Binding::default();
        assert_eq!(binding.permissions(), deny_rules());
        binding.interactive = true;
        let rules = binding.permissions();
        let rules = rules.as_array().unwrap();
        assert_eq!(deny_rules().as_array().unwrap().len(), rules.len() + 1);
        assert!(deny_rules()
            .as_array()
            .unwrap()
            .iter()
            .all(|rule| rule["permission"] == "question" || rules.contains(rule)));
    }
}
