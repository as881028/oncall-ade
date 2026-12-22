//! The only larger reference body: a registered SOP's root result string.
//! Never reads paths, fetches links, admits evidence or relaxes output limits.
use super::{
    observations::{self, History},
    reference_privacy,
};
use crate::diagnostics::{reject, Field, Rule};
use serde::Deserialize;
use serde_json::Value;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Envelope {
    result: String,
    kb: Option<Value>,
}

pub(super) fn matches(value: &Value) -> bool {
    value.as_object().is_some_and(|o| {
        o.get("result").is_some_and(Value::is_string)
            && o.keys().all(|k| matches!(k.as_str(), "result" | "kb"))
    })
}

pub(super) fn classify(
    value: &Value,
    envelope: &str,
    within: &dyn Fn(&str) -> bool,
    copies: &mut Vec<String>,
) -> Option<History> {
    if envelope.len() > 48 * 1024 {
        reject(Rule::P001);
        return Some(History::Restricted);
    }
    // The root has one body, not duplicate or ambiguous root fields.
    let envelope = match serde_json::from_str::<Envelope>(envelope) {
        Ok(v) => v,
        Err(_) => {
            reject(Rule::F003);
            return Some(History::Quarantined);
        }
    };
    debug_assert_eq!(value["result"].as_str(), Some(envelope.result.as_str()));
    debug_assert_eq!(
        value.get("kb").filter(|v| !v.is_null()),
        envelope.kb.as_ref()
    );
    if let Some(kb) = value.get("kb") {
        let _field = Field::child("kb");
        if kb.to_string().len() > 1024 {
            reject(Rule::P001);
            return Some(History::Restricted);
        }
        if reference_privacy::validate(kb).is_err() {
            return Some(History::Restricted);
        }
        if !reference_privacy::in_scope(kb, within) {
            reject(Rule::S001);
            return None;
        }
    }
    let _field = Field::child("result");
    let raw = value["result"].as_str()?;
    let decoded = match reference_privacy::decoded_sop_body(raw) {
        Ok(s) => s,
        Err(()) => return Some(History::Restricted),
    };
    // Both the original and decoded body must really be text, not another
    // serialized payload. No fallback to files or truncated-output pointers.
    if [raw, decoded.as_str()].iter().any(|s| {
        s.trim().is_empty()
            || s.trim_start().starts_with(['{', '[', '"'])
            || serde_json::from_str::<Value>(s).is_ok()
    }) {
        reject(Rule::F003);
        return Some(History::Quarantined);
    }
    if reference_privacy::check_prose(&decoded.replace("://", "/")).is_err() {
        return Some(History::Restricted);
    }
    if !observations::in_scope(raw, within) || !observations::in_scope(&decoded, within) {
        reject(Rule::S001);
        return None;
    }
    copies.push(observations::normalize(raw));
    copies.push(observations::normalize(&decoded));
    // Metadata is only checked and denied as copied text. It is never a
    // reading, source excerpt, prompt addition or displayed identifier.
    fn protect(value: &Value, copies: &mut Vec<String>) {
        match value {
            Value::Object(o) => {
                for v in o.values() {
                    protect(v, copies);
                }
            }
            Value::Array(a) => {
                for v in a {
                    protect(v, copies);
                }
            }
            Value::String(s) => {
                if !s.is_empty() {
                    copies.push(observations::normalize(s));
                    if let Ok(decoded) = reference_privacy::decoded(s) {
                        copies.push(observations::normalize(&decoded));
                    }
                }
            }
            Value::Null => (),
            v => copies.push(v.to_string()),
        }
    }
    if let Some(kb) = value.get("kb") {
        protect(kb, copies);
    }
    Some(History::References)
}

// Recognize the same prose in an already-supported short plain-text SOP.
// Returning false leaves classification to the existing strict fallback.
pub(super) fn plain(
    raw: &str,
    within: &dyn Fn(&str) -> bool,
    copies: &mut Vec<String>,
) -> bool {
    let Ok(decoded) = reference_privacy::decoded(raw) else { return false; };
    if decoded.len() > 4096
        || [raw, decoded.as_str()].iter().any(|s| s.trim().is_empty()
            || s.trim_start().starts_with(['{', '[', '"'])
            || serde_json::from_str::<Value>(s).is_ok())
        || reference_privacy::check_prose(&decoded.replace("://", "/")).is_err()
        || !observations::in_scope(raw, within)
        || !observations::in_scope(&decoded, within)
    {
        return false;
    }
    copies.push(observations::normalize(raw));
    copies.push(observations::normalize(&decoded));
    true
}
