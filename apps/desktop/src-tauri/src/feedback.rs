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
pub(crate) fn validate(row: &Value) -> Result<(), String> {
    match row {
        Value::String(s) if s == "mock@1" => Ok(()),
        Value::String(s) => crate::adapters::check_text(s),
        Value::Object(fields) => {
            for (k, v) in fields {
                crate::adapters::check_text(k)?;
                validate(v)?
            }
            Ok(())
        }
        Value::Array(values) => values.iter().try_for_each(validate),
        _ => Ok(()),
    }
}
pub fn exchange(pending: &[Value]) -> Result<Value, String> {
    pending.iter().try_for_each(validate)?;
    let token = format!("Bearer {}", key().ok_or("缺少本機演練金鑰")?);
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
        .get(URL)
        .header("Authorization", &token)
        .call()
        .map_err(|_| "歷史查詢失敗")?
        .body_mut()
        .read_json()
        .map_err(|_| "歷史格式錯誤".into())
}
impl Board {
    pub fn clear_closed(&mut self, id: &str) -> Result<(), String> {
        if !self.cases.get(id).is_some_and(|c| {
            !c.alert && c.closed && c.sessions.values().all(|s| s.state != "running")
        }) || self.pending.iter().any(|r| r["id"] == id)
            || !self
                .history
                .iter()
                .any(|r| r["id"] == id && r["kind"] == "closed")
        {
            return Err("須已結案、調查結束且完整回傳".into());
        }
        self.cases.remove(id);
        self.cleared.push(id.into());
        self.history.retain(|r| r["id"] != id);
        Ok(())
    }
}
