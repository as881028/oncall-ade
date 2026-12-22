use crate::domain::Board;
use serde_json::Value;
use std::time::Duration;
const URL: &str = "http://127.0.0.1:47831/v1/records";

fn key() -> Option<String> {
    let k = std::env::var("ADE_DEMO_KEY").ok();
    #[cfg(target_os = "macos")]
    let k = k.or_else(|| {
        security_framework::passwords::get_generic_password("local.oncall.ade.demo", "demo")
            .ok()
            .and_then(|b| String::from_utf8(b).ok())
    });
    k.filter(|s| s.len() >= 32)
}
const INVALID: &str = "本機回饋事件格式不符";
pub(crate) fn validate(row: &Value) -> Result<(), String> {
    crate::privacy::validate(row)?;
    let data = &row["data"];
    let valid = row.as_object().is_some_and(|o| o.len() == 5)
        && row["key"].is_string()
        && row["time"].is_u64()
        && row["id"].as_str().is_some_and(|id| {
            !id.is_empty() && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
        && match row["kind"].as_str() {
            Some("analysis") => {
                data["turn"]["answer"].is_string()
                    && data["turn"].get("question").is_none()
                    && data["runtime"] == "mock@1"
                    && data["model"] == "template-1"
            }
            Some("reply") => {
                data.as_object().is_some_and(|o| o.len() == 3)
                    && data["public"] == true
                    && data["substantive"] == true
                    && data["samePlan"].is_boolean()
            }
            Some("closed") => data == true,
            Some("correction") => {
                matches!(data["rating"].as_str(), Some("Adopt" | "Modify" | "Reject"))
            }
            Some("proof") => matches!(
                data["result"].as_str(),
                Some("effective" | "missingStep" | "unknown")
            ),
            Some("failure") => data["state"].is_string() && data["runtime"] == "mock@1",
            Some("comparison") => data["review"].is_string(),
            _ => false,
        };
    valid.then_some(()).ok_or_else(|| INVALID.into())
}

pub fn exchange(pending: &[Value], cursor: i64) -> Result<Value, String> {
    pending.iter().try_for_each(validate)?;
    let token = format!("Bearer {}", key().ok_or("缺少本機回饋金鑰")?);
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .proxy(None)
        .max_redirects(0)
        .timeout_global(Some(Duration::from_secs(2)))
        .build()
        .into();
    for row in pending {
        let ack: Value = agent
            .post(URL)
            .header("Authorization", &token)
            .send_json(row)
            .map_err(|_| "本機服務無法接收，已保留待傳紀錄")?
            .body_mut()
            .read_json()
            .map_err(|_| "回應格式錯誤")?;
        if ack["ack"] != row["key"] {
            return Err("回傳確認不符".into());
        }
    }
    agent
        .get(format!("{URL}?after={cursor}"))
        .header("Authorization", &token)
        .call()
        .map_err(|_| "歷史查詢失敗")?
        .body_mut()
        .read_json()
        .map_err(|_| "歷史格式錯誤".into())
}
impl Board {
    // Compute the synthetic adoption flag locally. No user question or
    // reply text is needed by the demo ratings service.
    pub(crate) fn demo_reply(&self, id: &str, value: &str) -> Value {
        fn normalized(s: &str) -> impl Iterator<Item = char> + '_ {
            s.chars()
                .filter(|c| !c.is_whitespace() && !matches!(c, '，' | '。' | '！' | '\u{feff}'))
        }
        let same = self
            .cases
            .get(id)
            .and_then(|c| c.sessions.get("standard"))
            .and_then(|s| s.turns.first())
            .is_some_and(|t| normalized(value).eq(normalized(&t.answer)));
        serde_json::json!({"samePlan":same,"public":true,"substantive":true})
    }

    // Older demo profiles may still have pending events with text.
    pub(crate) fn feedback_event(&self, row: &Value) -> Value {
        let mut event = row.clone();
        if row["kind"] == "reply" {
            if let (Some(id), Some(text)) = (row["id"].as_str(), row["data"]["text"].as_str()) {
                event["data"] = self.demo_reply(id, text);
            }
        } else if row["kind"] == "analysis" {
            if let Some(turn) = event
                .get_mut("data")
                .and_then(|d| d.get_mut("turn"))
                .and_then(Value::as_object_mut)
            {
                turn.remove("question");
            }
        }
        event
    }

    pub fn clear_closed(&mut self, id: &str) -> Result<(), String> {
        if !self.cases.get(id).is_some_and(|c| {
            !c.alert && c.closed && c.sessions.values().all(|s| s.state != "running")
        }) || self.pending.iter().any(|r| r["id"] == id)
            || !self.acknowledged.iter().any(|k| k == id)
                && !self
                    .history
                    .iter()
                    .any(|r| r["id"] == id && r["kind"] == "closed")
        {
            return Err("須已結案、調查結束且完整回傳".into());
        }
        self.cases.remove(id);
        self.agent.forget(id);
        self.cleared.push(id.into());
        self.history.retain(|r| r["id"] != id);
        Ok(())
    }
}

#[cfg(test)]
mod boundary_audit {
    #[test]
    fn unrecognized_record_fails_before_key_lookup_or_http() {
        // exchange validates all records before constructing an authenticated
        // HTTP client. No environment/config/credential changes for this test.
        let record = serde_json::json!({"id":"OPS-401","note":"token=SYNTHETIC_EGRESS_SENTINEL"});
        assert!(super::validate(&record).is_err());
        let result = super::exchange(&[record], 0);
        assert_eq!(result.unwrap_err(), super::INVALID);
    }
}
