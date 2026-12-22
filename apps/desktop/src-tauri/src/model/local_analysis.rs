//! Native chat keeps the operator's text in memory under the chat ID.
//! The worker and WebView borrow it only while the original scope is current.
use super::{final_text::Source, *};

#[derive(Clone, PartialEq)]
pub(crate) struct Text(Arc<str>);
impl Text {
    pub(crate) fn as_str(&self) -> &str {
        &self.0
    }
    pub(crate) fn parse(raw: &str) -> Result<Self, String> {
        check_text(raw)?;
        if raw.trim().is_empty() || raw.chars().count() > 900 {
            return Err("請輸入 1 到 900 個字的問題".into());
        }
        Ok(Self(raw.into()))
    }
}

#[derive(Clone, PartialEq)]
pub(super) struct Input {
    text: Text,
    scope: Option<String>,
    sources: Vec<Source>,
    company: bool,
    reset: u64,
}

pub(super) fn receipt(cases: &[String]) -> String {
    match cases {
        [] => "本機暫存一般分析問題（原文不保存）".into(),
        [id] => format!("{id} 本機暫存分析問題（原文不保存）"),
        many => format!(
            "比較 {} 的本機暫存分析問題（原文不保存）",
            many.join(" 和 ")
        ),
    }
}

impl Input {
    pub(super) fn capture(
        b: &Board,
        raw: &str,
        cases: &[String],
        scope: Option<&str>,
        t: u64,
    ) -> Result<Self, String> {
        if !b.config.onboarded
            || !b.model.enabled
            || !b.model.question.is_empty()
            || !b.model.queued.is_empty()
        {
            return Err("目前無法確認分析範圍，未送出".into());
        }
        let text = Text::parse(raw)?;
        let sources = cases
            .iter()
            .map(|id| Source::snapshot(b, id, t))
            .collect::<Option<_>>()
            .ok_or("請重新確認案件狀態與來源")?;
        Ok(Self {
            text,
            scope: scope.map(str::to_owned),
            sources,
            company: b.model.company,
            reset: b.model.reset_at,
        })
    }
    pub(super) fn remember(mut self, b: &mut Board) {
        // Reserving an explicit Ticket advances exactly one generation.
        if let ([source], Some((_, generation))) =
            (self.sources.as_mut_slice(), ticket::executing(b))
        {
            source.generation = Some(generation);
        }
        let inputs = &mut b.model.local_analysis;
        inputs.insert(b.model.chat_id, Arc::new(self));
        while inputs.len() > 8 {
            inputs.pop_first();
        }
    }
    fn visible(&self, b: &Board, t: u64) -> bool {
        b.config.onboarded
            && b.model.enabled
            && ticket::native_mode(b)
            && b.model.company == self.company
            && b.model.reset_at == self.reset
            && self
                .sources
                .iter()
                .all(|source| Source::snapshot(b, &source.id, t).as_ref() == Some(source))
    }
    fn current(&self, b: &Board, chat: u64, t: u64) -> bool {
        b.model.chat_id == chat
            && b.model.scope == self.scope
            && self.visible(b, t)
            && b.model.sent.as_ref().is_some_and(|s| {
                s.cases
                    .iter()
                    .eq(self.sources.iter().map(|source| &source.id))
            })
    }
}

pub(super) fn current_text(b: &Board) -> Option<&str> {
    b.model
        .local_analysis
        .get(&b.model.chat_id)
        .map(|v| v.text.as_str())
}

pub(crate) fn for_prompt<'a>(
    b: &'a Board,
    id: &str,
    chat: u64,
) -> Result<Option<&'a Text>, String> {
    let Some(input) = b.model.local_analysis.get(&chat) else {
        return Ok(None);
    };
    if !input.current(b, chat, now()) || !ticket::reserved(b, id) || !ticket::current(b, now()) {
        return Err("暫存分析綁定已失效，未送出".into());
    }
    Ok(Some(&input.text))
}

pub(super) fn for_job(b: &Board, j: &Job, t: u64) -> Result<Option<Text>, String> {
    let Target::Chat(chat) = j.target else {
        monitor_source::validate_job(b, j, t)?;
        return Ok(None);
    };
    let Some(input) = b.model.local_analysis.get(&chat) else {
        return Ok(None);
    };
    let invalid = "分析來源或案件綁定已失效，未送出";
    if !input.current(b, chat, t) || j.input["question"] != b.model.question {
        return Err(invalid.into());
    }
    // A bound Ticket uses its reserved source and generation. Independent
    // analysis must still own exactly the readings selected by the host.
    if !ticket::explicit(b) {
        let cases = b.model.sent.as_ref().ok_or(invalid)?.cases.clone();
        let (ids, mut readings) = if j.manual.is_some() || cases.is_empty() {
            (cases, Default::default())
        } else {
            incident_sources(b, cases)
        };
        for value in readings.values_mut() {
            *value = json!(short(value.as_str().ok_or(invalid)?, 320));
        }
        if j.topics != ids || j.input["sources"].as_object() != Some(&readings) {
            return Err(invalid.into());
        }
    }
    Ok(Some(input.text.clone()))
}

// Called only on the export copy. Never write text into the persisted Board.
pub(super) fn project(b: &mut Board) -> Vec<String> {
    let t = now();
    let inputs: std::collections::BTreeMap<_, _> = b
        .model
        .local_analysis
        .iter()
        .filter(|(_, input)| input.visible(b, t))
        .map(|(chat, input)| (*chat, input.as_ref()))
        .collect();
    let mut labels = Vec::new();
    for m in &mut b.agent.messages {
        if let Some(input) = b
            .model
            .chat_replies
            .get(&m.number)
            .and_then(|chat| inputs.get(chat))
        {
            m.question = input.text.as_str().to_owned();
            labels.push(format!("agent-{}-q", m.number));
            // A completed Ticket is also rendered from its latest Turn. Both
            // views must refer to the same chat, case and current generation.
            let [source] = input.sources.as_slice() else {
                continue;
            };
            let Some(session) = b
                .cases
                .get_mut(&source.id)
                .and_then(|case| case.sessions.get_mut("standard"))
                .filter(|session| session.agent_dispatch && session.state == "done")
            else {
                continue;
            };
            if let Some(turn) = session
                .turns
                .last_mut()
                .filter(|turn| turn.chat_message == Some(m.number))
            {
                turn.question.clone_from(&m.question);
                session.question.clone_from(&m.question);
            }
        }
    }
    if !b.model.question.is_empty() {
        if let Some(input) = inputs.get(&b.model.chat_id) {
            b.model.question = input.text.as_str().to_owned();
            labels.push("asking".into());
        }
    }
    labels
}

#[cfg(test)]
#[path = "local_analysis_tests.rs"]
mod tests;
