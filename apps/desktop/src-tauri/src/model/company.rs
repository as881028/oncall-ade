//! The only direct company transport is the read-only assignment inventory.
use super::*;
use serde::Serialize;
use std::{collections::BTreeSet, path::PathBuf};
pub(crate) mod assigned;
use assigned::Failure;
const VERSION: &str = "2025-06-18";
#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Config {
    // Accept old settings on upgrade. No gateway setting is used for AI or Skill selection.
    #[serde(default)]
    pub model_port: u16,
    #[serde(default)]
    pub model: String,
    #[serde(default = "default_analysis_engine")]
    pub analysis_engine: String,
    #[serde(default)]
    pub skill_path: Option<PathBuf>,
    #[serde(default)]
    pub mcp_port: Option<u16>,
    #[serde(default)]
    pub read_tools: BTreeSet<String>,
    // A host-only inventory tool. It never appears in the model's tool list.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub assigned: Option<assigned::Config>,
}
fn default_analysis_engine() -> String {
    "opencode".into()
}
fn tool_name(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 64
        && s.bytes()
            .all(|v| v.is_ascii_alphanumeric() || b"._-".contains(&v))
}
impl Config {
    pub fn validate(&self) -> Result<(), String> {
        if self
            .assigned
            .as_ref()
            .and_then(|a| a.jira_browse_url.as_deref())
            .is_some_and(|url| !crate::jira::valid_base(url))
        {
            return Err("請核對公司設定的 jira_browse_url，使用 HTTPS 並以 /browse 結尾".into());
        }
        let native_only =
            self.analysis_engine == "opencode" && self.model_port == 0 && self.model.is_empty();
        if !matches!(self.analysis_engine.as_str(), "opencode" | "gateway")
            || (!native_only && (self.model_port == 0 || self.model.trim().is_empty()))
            || self.model.len() > 128
            || self
                .skill_path
                .as_ref()
                .is_some_and(|p| !p.is_absolute() || p.extension().is_none_or(|x| x != "md"))
            || self.mcp_port == Some(0)
            || self.mcp_port.is_some() != (!self.read_tools.is_empty() || self.assigned.is_some())
            || self.read_tools.len() > 8
            || self.read_tools.iter().any(|k| !tool_name(k))
            || self.assigned.as_ref().is_some_and(|a| {
                !a.valid()
                    || self
                        .read_tools
                        .iter()
                        .any(|name| name.eq_ignore_ascii_case(&a.tool))
            })
        {
            return Err(
                "公司設定無效，請核對分析方式、模型、連接埠、手冊路徑及唯讀工具清單".into(),
            );
        }
        check_text(&self.model)
    }
}

struct Inventory<'a> {
    cfg: &'a Config,
    http: ureq::Agent,
}
impl<'a> Inventory<'a> {
    fn with_timeout(cfg: &'a Config, timeout: Duration) -> Self {
        Self {
            cfg,
            http: ureq::Agent::config_builder()
                .proxy(None)
                .max_redirects(0)
                .http_status_as_error(false)
                .timeout_global(Some(timeout))
                .build()
                .into(),
        }
    }
    fn request(&self, body: Value) -> Result<Value, Failure> {
        use Failure::*;
        let port = self.cfg.mcp_port.ok_or(Unavailable)?;
        let token = if cfg!(test) {
            "stub".to_string()
        } else {
            std::env::var("ADE_COMPANY_MCP_TOKEN").map_err(|_| Denied)?
        };
        if token.is_empty() || !token.bytes().all(|c| c.is_ascii_graphic()) {
            return Err(Denied);
        }
        let req = self
            .http
            .post(format!("http://127.0.0.1:{port}/mcp"))
            .header("Authorization", format!("Bearer {token}"))
            .header("Accept", "application/json, text/event-stream")
            .header("MCP-Protocol-Version", VERSION);
        let mut res = req.send_json(&body).map_err(|_| Unavailable)?;
        if matches!(res.status().as_u16(), 401 | 403) {
            return Err(Denied);
        }
        if res.headers().contains_key("mcp-session-id") {
            return Err(Unavailable);
        }
        if body.get("id").is_none() {
            return (res.status() == 202)
                .then_some(Value::Null)
                .ok_or(Unavailable);
        }
        if res.status() != 200 {
            return Err(Unavailable);
        }
        let value: Value = res
            .body_mut()
            .with_config()
            .limit(128 * 1024)
            .read_json()
            .map_err(|_| Partial)?;
        if value["jsonrpc"] != "2.0" || value["id"] != body["id"] || value.get("error").is_some() {
            return Err(Unavailable);
        }
        value.get("result").cloned().ok_or(Partial)
    }
    fn read_tool(&self, name: &str) -> Result<Value, Failure> {
        use Failure::*;
        let init=self.request(json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":VERSION,"capabilities":{},"clientInfo":{"name":"oncall-ade","version":env!("CARGO_PKG_VERSION")}}}))?;
        if init["protocolVersion"] != VERSION || !init["capabilities"]["tools"].is_object() {
            return Err(Unavailable);
        }
        self.request(json!({"jsonrpc":"2.0","method":"notifications/initialized"}))?;
        let list =
            self.request(json!({"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}))?;
        if !list["nextCursor"].is_null() {
            return Err(Partial);
        }
        let mut matches = list["tools"]
            .as_array()
            .ok_or(Partial)?
            .iter()
            .filter(|t| t["name"] == name);
        let tool = matches.next().ok_or(Denied)?;
        if matches.next().is_some()
            || tool["annotations"]["readOnlyHint"] != true
            || tool["annotations"]
                .get("destructiveHint")
                .is_some_and(|v| v != false)
        {
            return Err(Denied);
        }
        Ok(tool["inputSchema"].clone())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn legacy_gateway_is_configuration_only_and_cannot_replace_the_inventory() {
        let mut cfg: Config = serde_json::from_value(json!({
            "analysis_engine":"gateway", "model_port":8123, "model":"old/provider",
            "mcp_port":8124, "read_tools":["status"], "assigned":{"workspace":"demo","tool":"my_tickets"}
        })).unwrap();
        cfg.validate().unwrap();
        cfg.read_tools.insert("MY_TICKETS".into());
        assert!(cfg.validate().is_err());
        cfg.read_tools.clear();
        cfg.skill_path = Some("relative.md".into());
        assert!(cfg.validate().is_err());
        cfg.skill_path = None;
        cfg.mcp_port = None;
        assert!(cfg.validate().is_err());
    }

    #[test]
    fn model_port_is_never_an_assignment_endpoint() {
        let cfg: Config = serde_json::from_value(json!({
            "analysis_engine":"gateway","model_port":1234,"model":"old"
        }))
        .unwrap();
        cfg.validate().unwrap();
        assert!(matches!(
            Inventory::with_timeout(&cfg, Duration::from_secs(1)).request(json!({})),
            Err(Failure::Unavailable)
        ));
    }
}
