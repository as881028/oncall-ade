//! Local classification of tool receipts only. These names never grant permissions.
use serde::de::{Deserializer, Error, MapAccess, Visitor};
use std::{collections::BTreeMap, env, ffi::OsStr, fmt, sync::LazyLock};

const INVALID: &str = "ADE_OPENCODE_REFERENCE_TOOLS 設定無效，請核對工具名稱及用途後重新啟動";
type Roles = BTreeMap<String, String>;

pub(super) fn configured() -> Result<&'static Roles, &'static str> {
    // Pin the operator's map across all probes and process restarts of OpenCode.
    static ROLES: LazyLock<Result<Roles, &'static str>> =
        LazyLock::new(|| parse(env::var_os("ADE_OPENCODE_REFERENCE_TOOLS").as_deref()));
    ROLES.as_ref().map_err(|&e| e)
}

fn parse(raw: Option<&OsStr>) -> Result<Roles, &'static str> {
    let Some(raw) = raw else {
        return Ok(Roles::new());
    };
    if raw.len() > 4096 {
        return Err(INVALID);
    }
    let mut json = serde_json::Deserializer::from_str(raw.to_str().ok_or(INVALID)?);
    let roles = json.deserialize_map(UniqueTools).map_err(|_| INVALID)?;
    json.end().map_err(|_| INVALID)?;
    Ok(roles)
}

// Deserializing directly into a map would silently overwrite duplicate keys.
struct UniqueTools;

impl<'de> Visitor<'de> for UniqueTools {
    type Value = Roles;

    fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("a map of exact MCP tool names to reference roles")
    }

    fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Roles, A::Error> {
        let mut roles = Roles::new();
        let denied = super::protocol::deny_rules();
        while let Some((name, role)) = map.next_entry::<String, String>()? {
            let lower = name.to_ascii_lowercase();
            if roles.len() >= 32
                || name.is_empty()
                || name.len() > 96
                || !name
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.'))
                || matches!(
                    lower.as_str(),
                    "skill"
                        | "todoread"
                        | "invalid"
                        | "batch"
                        | "multiedit"
                        | "patch"
                        | "structuredoutput"
                        | "tool_search"
                )
                || denied
                    .as_array()
                    .is_none_or(|rules| rules.iter().any(|r| r["permission"] == lower))
                || !matches!(role.as_str(), "history" | "sop")
                || roles.insert(name, role).is_some()
            {
                return Err(A::Error::custom(INVALID));
            }
        }
        Ok(roles)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exact_reference_tools_are_local_and_opt_in() {
        assert!(parse(None).unwrap().is_empty());
        assert!(parse(Some("{}".as_ref())).unwrap().is_empty());
        let roles = parse(Some(
            r#"{"desk_v1.HISTORY":"history","docs-SOP":"sop"}"#.as_ref(),
        ))
        .unwrap();
        assert_eq!(roles["desk_v1.HISTORY"], "history");
        assert_eq!(roles["docs-SOP"], "sop");
        assert!(!roles.contains_key("desk_v1.history"));
        let environment = super::super::Environment {
            reference_tools: roles,
            ..Default::default()
        };
        assert_eq!(environment.reference_tools.len(), 2);
        let view = serde_json::to_string(&environment).unwrap();
        assert!(!view.contains("reference_tools") && !view.contains("desk_v1.HISTORY"));
    }

    #[test]
    fn malformed_reference_tools_fail_closed_without_echoing_configuration() {
        for raw in [
            "",
            "null",
            "[]",
            "{}{}",
            r#"{"":"history"}"#,
            r#"{"*":"sop"}"#,
            r#"{"desk search":"history"}"#,
            r#"{"desk_*":"sop"}"#,
            r#"{"skill":"history"}"#,
            r#"{"BASH":"sop"}"#,
            r#"{"apply_patch":"history"}"#,
            r#"{"desk_search":"history","desk_search":"sop"}"#,
            r#"{"desk_search":"history","desk_\u0073earch":"history"}"#,
            r#"{"desk_search":"history","docs":"invalid_value"}"#,
            r#"{"desk_search":["history"]}"#,
        ] {
            assert_eq!(parse(Some(raw.as_ref())).unwrap_err(), INVALID);
        }
    }

    #[test]
    fn reference_tool_limits_apply_before_dispatch() {
        let mut roles: Roles = (0..32)
            .map(|n| (format!("docs_{n}"), "sop".into()))
            .collect();
        let check = |settings: &Roles| {
            parse(Some(serde_json::to_string(settings).unwrap().as_ref())).is_ok()
        };
        assert!(check(&roles));
        roles.insert("desk_search".into(), "history".into());
        assert!(!check(&roles));
        assert!(check(&Roles::from([("a".repeat(96), "history".into())])));
        assert!(!check(&Roles::from([("a".repeat(97), "history".into())])));
        assert!(parse(Some(format!("{{}}{}", " ".repeat(4095)).as_ref())).is_err());
    }
}
