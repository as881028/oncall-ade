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

// A heading, quoted example or escape sequence is ordinary document text.
// A complete second structured payload cannot be used as a document.
fn document_text(raw: &str, limit: usize) -> Result<(), History> {
    if raw.len() > limit {
        reject(Rule::P001);
        return Err(History::Restricted);
    }
    crate::privacy::check_reference_prose(raw).map_err(|_| History::Restricted)?;
    let structured = |s: &str| {
        matches!(
            crate::native::source_json::output(s),
            Ok(Some(Value::Array(_) | Value::Object(_))) | Err(())
        )
    };
    if raw.trim().is_empty() || structured(raw) || structured(&reference_privacy::comparison(raw)) {
        reject(Rule::F003);
        return Err(History::Quarantined);
    }
    Ok(())
}

pub(super) fn classify(
    value: &Value,
    envelope: &str,
    scope: super::Scope<'_>,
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
        if crate::privacy::validate(kb).is_err() {
            return Some(History::Restricted);
        }
        if !observations::targets_allowed(kb, scope.target)
            || !reference_privacy::in_scope(kb, scope.text)
        {
            reject(Rule::S001);
            return None;
        }
    }
    let _field = Field::child("result");
    let raw = value["result"].as_str()?;
    if let Err(reason) = document_text(raw, 32 * 1024) {
        return Some(reason);
    }
    observations::reference_copy(copies, raw);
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
                    observations::reference_copy(copies, s);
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
pub(super) fn short_text(raw: &str, limit: usize) -> bool {
    document_text(raw, limit).is_ok()
}
