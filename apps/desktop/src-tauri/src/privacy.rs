//! Size, encoding and shape only. Text is never rewritten or classified
//! by vocabulary. Callers own source authorization and output destinations.
use crate::diagnostics::{reject, Field, Rule};
use serde_json::Value;

const DENIED: &str = "欄位超出大小或結構限制，或包含不支援的控制字元";

pub fn check_text(value: &str) -> Result<(), String> {
    check_text_limit(value, 4096)
}

pub(crate) fn check_reference_prose(value: &str) -> Result<(), String> {
    check_text_limit(value, 32 * 1024)
}
pub(crate) fn check_history_summary(value: &str) -> Result<(), String> {
    check_text_limit(value, 1024)
}
fn check_text_limit(value: &str, limit: usize) -> Result<(), String> {
    if value.len() > limit {
        reject(Rule::P001);
        return Err(DENIED.into());
    }
    if value
        .chars()
        .any(|c| c.is_control() && !matches!(c, '\t' | '\r' | '\n'))
    {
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

#[cfg(test)]
mod diagnostic_parity;
