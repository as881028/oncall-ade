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

// A title in brackets can start any registered text field. Check the
// entire value for JSON before distinguishing a heading from a broken array.
fn document_text(s: &str) -> bool {
    let s = s.trim();
    if s.is_empty() || s.starts_with(['{', '"']) {
        return false;
    }
    if let Ok(value) = serde_json::from_str::<Value>(s) {
        return value.is_number();
    }
    if let Some(rest) = s.strip_prefix('[') {
        return rest.split_once(']').is_some_and(|(title, _)| {
            !title.trim().is_empty() && !title.contains(['[', '{', '"'])
        });
    }
    true
}

// A registered SOP only supplies context. Its text is never admitted as
// evidence or sent to the UI. Validate encoding and scope, not vocabulary.
fn decoded_text(raw: &str, limit: usize) -> Result<String, History> {
    let text = reference_privacy::decoded_limit(raw, limit).map_err(|_| History::Restricted)?;
    if text.len() > limit {
        reject(Rule::P001);
        return Err(History::Restricted);
    }
    crate::privacy::check_reference_prose(&text).map_err(|_| History::Restricted)?;
    let invalid = text.chars().any(|c| {
        matches!(c, '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' |
                '\u{2060}'..='\u{206f}' | '\u{feff}')
    });
    if invalid {
        reject(Rule::P003);
        return Err(History::Restricted);
    }
    // Check the original form and its decoded counterpart. Neither may
    // smuggle a second serialized payload in place of a document.
    if !document_text(raw) || !document_text(&text) {
        reject(Rule::F003);
        return Err(History::Quarantined);
    }
    Ok(text)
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
    let decoded = match decoded_text(raw, 32 * 1024) {
        Ok(text) => text,
        Err(reason) => return Some(reason),
    };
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

// Only registered plain text and the summary field of a validated SOP
// result row can use these smaller budgets. Metadata stays independent.
pub(super) fn short_text(raw: &str, limit: usize, within: &dyn Fn(&str) -> bool) -> bool {
    let Ok(decoded) = decoded_text(raw, limit) else {
        return false;
    };
    if !observations::in_scope(raw, within) || !observations::in_scope(&decoded, within) {
        reject(Rule::S001);
        return false;
    }
    true
}
