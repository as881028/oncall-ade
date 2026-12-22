//! Representation tolerance only for explicitly registered reference sources.
//! Never used for model output, current evidence, tool inputs or authorization.
use crate::diagnostics::{reject, Field, Rule};
use serde_json::Value;
use unicode_normalization::UnicodeNormalization;

pub(super) fn decoded(raw: &str) -> Result<String, ()> {
    decoded_limit(raw, 4096)
}
pub(super) fn decoded_sop_body(raw: &str) -> Result<String, ()> {
    let text = decoded_limit(raw, 32 * 1024)?;
    if text.len() > 32 * 1024 {
        reject(Rule::P001);
        return Err(());
    }
    Ok(text)
}
fn decoded_limit(raw: &str, limit: usize) -> Result<String, ()> {
    let _decoded = Field::child("$decoded");
    if raw.len() > limit {
        reject(Rule::P001);
        return Err(());
    }
    let mut text: String = raw.nfkc().collect();
    for _ in 0..3 {
        let mut changed = false;
        if text.contains("\\u") {
            text = serde_json::from_str::<String>(&format!("\"{text}\"")).map_err(|_| {
                reject(Rule::P006);
                ()
            })?;
            changed = true;
        }
        let bytes = text.as_bytes();
        let mut out = Vec::with_capacity(bytes.len());
        let mut i = 0;
        while i < bytes.len() {
            if bytes[i] == b'%'
                && i + 2 < bytes.len()
                && bytes[i + 1].is_ascii_hexdigit()
                && bytes[i + 2].is_ascii_hexdigit()
            {
                let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).map_err(|_| {
                    reject(Rule::P006);
                    ()
                })?;
                out.push(u8::from_str_radix(hex, 16).map_err(|_| {
                    reject(Rule::P006);
                    ()
                })?);
                i += 3;
                changed = true;
            } else {
                out.push(bytes[i]);
                i += 1;
            }
        }
        text = String::from_utf8(out)
            .map_err(|_| {
                reject(Rule::P006);
                ()
            })?
            .nfkc()
            .collect();
        if !changed {
            return Ok(text);
        }
    }
    // No unbounded decoding and no acceptance of unresolved encodings.
    if text.contains("\\u")
        || text
            .as_bytes()
            .windows(3)
            .any(|b| b[0] == b'%' && b[1].is_ascii_hexdigit() && b[2].is_ascii_hexdigit())
    {
        reject(Rule::P006);
        return Err(());
    }
    Ok(text)
}

pub(super) fn check_text(raw: &str) -> Result<(), ()> {
    // Removing only the scheme delimiter leaves userinfo, credential names,
    // personal data and decoded sensitive content subject to the global gate.
    crate::privacy::check_reference_text(&decoded(raw)?.replace("://", "/")).map_err(|_| ())
}

pub(super) fn validate(value: &Value) -> Result<(), ()> {
    fn walk(value: &Value, depth: usize) -> Result<(), ()> {
        if depth > 12 {
            reject(Rule::P004);
            return Err(());
        }
        match value {
            Value::String(s) => check_text(s),
            Value::Object(o) => {
                for (key, value) in o {
                    let _field = Field::child(key);
                    {
                        let _key = Field::child("$key");
                        // Keys remain strict: never translate a credential field name.
                        crate::privacy::check_text(&decoded(key)?.replace("://", "/"))
                            .map_err(|_| ())?;
                    }
                    walk(value, depth + 1)?;
                }
                Ok(())
            }
            Value::Array(a) => a.iter().try_for_each(|v| {
                let _field = Field::child("[*]");
                walk(v, depth + 1)
            }),
            _ => crate::privacy::validate(value).map_err(|_| ()),
        }
    }
    walk(value, 0)
}

pub(super) fn in_scope(value: &Value, within: &dyn Fn(&str) -> bool) -> bool {
    match value {
        Value::String(s) => decoded(s).is_ok_and(|s| {
            let ok = super::observations::in_scope(&s, within);
            if !ok {
                reject(Rule::S001);
            }
            ok
        }),
        Value::Object(o) => o.iter().all(|(k, v)| {
            let _field = Field::child(k);
            let key_ok = {
                let _key = Field::child("$key");
                in_scope(&Value::String(k.clone()), within)
            };
            key_ok && in_scope(v, within)
        }),
        Value::Array(a) => a.iter().all(|v| {
            let _field = Field::child("[*]");
            in_scope(v, within)
        }),
        _ => true,
    }
}
