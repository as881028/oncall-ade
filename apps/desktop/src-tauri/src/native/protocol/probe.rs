//! Replay completed OpenCode tool states at the validation boundary. No
//! credentials, model calls, runtime handles or live receipts are constructed.
use super::*;
use crate::model::company::assigned;
use std::result::Result as Checked;

const FORMAT: &str =
    "需要 JSON 物件，含 tools 陣列與選填的 answer。工具需含 tool、input、output 或 error。";

pub(crate) fn isolated(id: &str, t: u64) -> Checked<Board, String> {
    if !assigned::valid_id(id) {
        return Err("請提供完整 Jira 單號".into());
    }
    let mut b = Board::default();
    b.config.onboarded = true;
    b.config.jira = "company".into();
    b.config.auto = false;
    b.model.enabled = true;
    b.model.company = true;
    b.model.cloud_chat = true;
    b.model.analysis_engine = "opencode".into();
    assigned::fixture_poll(
        &mut b,
        json!({"structuredContent":{"workspace":"probe","complete":true,"total":1,
        "issues":[{"id":id,"title":"本機測試","service":"probe","severity":3,"opened":t,"updated":t,
                    "assigned_to_me":true,"open":true}]}}),
        "probe",
        t,
    );
    if !b.cases.contains_key(id) {
        return Err("無法建立合成本案".into());
    }
    Ok(b)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Input {
    tools: Vec<Tool>,
    #[serde(default)]
    answer: Option<Value>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Tool {
    tool: String,
    input: Value,
    output: Option<Value>,
    error: Option<String>,
}

pub(crate) fn replay(
    b: &mut Board,
    id: &str,
    t: u64,
    raw: &str,
    role: Option<&str>,
    live: bool,
) -> Checked<Value, String> {
    let mut env = Environment::default();
    let input = if let Some(role) = role {
        // Keep the original bytes including duplicate fields and escaped text.
        let args = match role {
            "current" => json!({"id":id}),
            "sop" | "history" => {
                env.reference_tools.insert("probe".into(), role.into());
                json!({"keywords":"服務延遲"})
            }
            _ => return Err("工具用途為 current、sop 或 history".into()),
        };
        Input {
            tools: vec![Tool {
                tool: "probe".into(),
                input: args,
                output: Some(Value::String(raw.into())),
                error: None,
            }],
            answer: None,
        }
    } else {
        env.reference_tools = references::configured()?.clone();
        let value = source_json::parse(raw)
            .map_err(|_| "輸入含重複欄位，請用字串保留工具原始輸出")?
            .ok_or(FORMAT)?;
        serde_json::from_value(value).map_err(|_| FORMAT)?
    };
    let answer = match input.answer {
        Some(Value::String(s)) if !s.trim().is_empty() => Some(s),
        Some(v @ Value::Object(_)) => Some(v.to_string()),
        None if !live => None,
        _ => return Err("請提供本輪完整 answer 字串或物件".into()),
    };
    if input.tools.len() > 64 || (answer.is_none() && input.tools.is_empty()) {
        return Err(FORMAT.into());
    }
    let mut parts = Vec::new();
    for tool in input.tools {
        if !tool.input.is_object() {
            return Err(FORMAT.into());
        }
        let state = match (tool.output, tool.error) {
            (Some(output @ (Value::String(_) | Value::Array(_) | Value::Object(_))), None) => {
                json!({"status":"completed","input":tool.input,"output":output})
            }
            (None, Some(error)) => json!({"status":"error","input":tool.input,"error":error}),
            _ => return Err(FORMAT.into()),
        };
        parts.push(json!({"tool":tool.tool,"state":state}));
    }
    let full = answer.is_some();
    let mut report = json!({"version":env!("CARGO_PKG_VERSION"),"scope":if live {"live_copy"} else {"isolated_company"},
                          "validation":"passed","tool_count":parts.len()});
    let within = |text: &str| model::dispatch::within_ticket(b, id, text, t);
    let (result, rules) = crate::diagnostics::probe_rules(|| -> Result<Option<Analysis>> {
        let calls: Vec<_> = parts.iter().map(|p| Call::new(p, &env)).collect();
        report["roles"] = json!(calls
            .iter()
            .map(|c| reference_stage(c.reference))
            .collect::<Vec<_>>());
        report["tool_failed"] = json!(calls.iter().any(Call::failed));
        let poll = Poll {
            calls,
            model: Some("local/probe".into()),
            agent: "probe",
            ..Default::default()
        };
        // For a tool-only check there is no model result to adopt. Stop
        // before parsing the answer or asking the evidence gate to decide.
        let mut received = poll
            .inspect(Some(answer.unwrap_or_else(|| "probe".into())))?
            .0
            .ok_or(Unknown)?;
        let scope = Scope {
            text: &within,
            target: &|key| model::control::case_id(b, key).is_ok_and(|actual| actual == id),
        };
        if !full {
            let eligible = received.constrain_observed(scope, Some(id), None);
            report["reference"] = json!(received.history);
            return eligible
                .map(|_| None)
                .map_err(|_| Stop("工具來源無法核對".into()));
        }
        let assessment = received.assessment("", 1, None, Some(id), scope, None);
        report["reference"] = json!(assessment.history);
        report["source_eligible"] = json!(assessment.source_eligible);
        let turn = assessment.turn;
        report["evidence_count"] = json!(turn.as_ref().map_or(0, |t| t.evidence.len()));
        Ok(turn.map(Analysis::from_turn))
    });
    report["rules"] = json!(rules);
    if let Err(error) = &result {
        report["validation"] = json!("stopped");
        report["reason"] = match error {
            Stop(msg) | Unavailable(msg) => json!(msg),
            Unknown => return Err("資料不足，無法判定".into()),
        };
    }
    if full {
        let response = match &result {
            Ok(v) => Ok(v.as_ref()),
            Err(Stop(s) | Unavailable(s)) => Err(s.as_str()),
            _ => return Err("缺少可核對的模型回覆".into()),
        };
        report["adoption"] = json!(model::preview_ticket(b, id, response, t)?);
    }
    Ok(report)
}
