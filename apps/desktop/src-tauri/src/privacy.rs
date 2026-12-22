// Same policy for free text, nested evidence and queued rows. Never echo a rejected value.
use crate::diagnostics::{reject, Field, Rule};
use regex::Regex;
use serde_json::Value;
use std::sync::LazyLock;
use unicode_normalization::UnicodeNormalization;

const DENIED: &str = "欄位可能含憑證、個資或無法安全判讀的內容，已停止處理";
static SENSITIVE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(include_str!("sensitive.regex").trim()).unwrap());

fn normalized(value: &str) -> String {
    value
        .nfkc()
        .filter(|c| {
            !matches!(*c,
                '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' |
                '\u{2060}'..='\u{206f}' | '\u{feff}'
            )
        })
        .collect::<String>()
        .to_lowercase()
}

pub fn check_text(value: &str) -> Result<(), String> {
    check_text_limit(value, 4096)
}
// Called only after the registered SOP result-envelope contract is checked.
// Recognize narrow reference status prose, then scan the entire bounded body.
pub(crate) fn check_sop_body(value: &str) -> Result<(), String> {
    let established = {
        let _mute = crate::diagnostics::Mute::new();
        check_reference_limit(value, 32 * 1024)
    };
    if established.is_ok() {
        return Ok(());
    }
    sop_concepts::check(value)
}
// Only a registered history row's bounded summary; never model input or evidence.
pub(crate) fn check_history_summary(value: &str) -> Result<(), String> {
    if value.len() > 1024 {
        reject(Rule::P001);
        return Err(DENIED.into());
    }
    let established = {
        let _mute = crate::diagnostics::Mute::new();
        check_reference_limit(value, 1024)
    };
    established.or_else(|_| sop_concepts::check(value))
}
pub(crate) fn check_reference_text(value: &str) -> Result<(), String> {
    check_reference_limit(value, 4096)
}
fn check_reference_limit(value: &str, limit: usize) -> Result<(), String> {
    if value.len() > limit {
        reject(Rule::P001);
        return Err(DENIED.into());
    }
    let prose = {
        let _mute = crate::diagnostics::Mute::new();
        answer::operational_prose(value, false)
    }
    .map_err(|_| {
        diagnostic::reject(value, crate::diagnostics::PrivacyOrigin::ReferenceProse);
        DENIED.to_owned()
    })?;
    // Input/decoded bytes were bounded above. Recognition may expand a term
    // into Chinese; scan all of that bounded temporary copy without charging
    // the display expansion against the source input budget a second time.
    check_text_limit(&prose, prose.len())
}
fn check_text_limit(value: &str, limit: usize) -> Result<(), String> {
    if value.len() > limit {
        reject(Rule::P001);
        return Err(DENIED.into());
    }
    let text = normalized(value);
    if SENSITIVE.is_match(&text) {
        diagnostic::reject(value, crate::diagnostics::PrivacyOrigin::SensitiveScan);
        return Err(DENIED.into());
    }
    if text.chars().any(|c| c.is_control() && !c.is_whitespace()) {
        reject(Rule::P003);
        return Err(DENIED.into());
    }
    Ok(())
}
pub fn validate(v: &Value) -> Result<(), String> {
    fn walk(v: &Value, depth: usize) -> Result<(), String> {
        if depth > 12 {
            reject(Rule::P004);
            return Err(DENIED.into());
        }
        match v {
            Value::String(s) if s == "mock@1" => Ok(()),
            Value::String(s) => check_text(s),
            Value::Object(o) => {
                for (k, val) in o {
                    let _field = Field::child(k);
                    {
                        let _key = Field::child("$key");
                        check_text(k)?;
                    }
                    walk(val, depth + 1)?
                }
                Ok(())
            }
            Value::Array(a) => a.iter().try_for_each(|item| {
                let _field = Field::child("[*]");
                walk(item, depth + 1)
            }),
            Value::Number(n) if n.as_u64().is_some_and(|n| n >= 100_000_000_000) => {
                reject(Rule::P005);
                Err(DENIED.into())
            }
            _ => Ok(()),
        }
    }
    walk(v, 0)
}

mod diagnostic;
mod answer;
mod sop_concepts;
pub(crate) use answer::answer_text;

#[cfg(test)]
mod diagnostic_parity;
