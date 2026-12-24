//! Bounded decoding for registered references and explicit tool identifiers.
//! The original values remain unchanged for display and evidence matching.
use crate::diagnostics::{reject, Field, Rule};
use serde_json::Value;
use unicode_normalization::UnicodeNormalization;

// Only an explicit target has an encoding contract. For prose, a decoded
// spelling is an additional comparison key and never replaces the original.
pub(super) fn identifier(raw: &str) -> Result<String, ()> {
    let _field = Field::child("$decoded");
    crate::privacy::check_text(raw).map_err(|_| ())?;
    decode(raw, true).ok_or_else(|| reject(Rule::P006))
}

pub(super) fn comparison(raw: &str) -> String {
    decode(raw, false).unwrap_or_else(|| raw.to_owned())
}

fn decode(raw: &str, strict: bool) -> Option<String> {
    let mut text: String = raw.nfkc().collect();
    for _ in 0..3 {
        let mut changed = false;
        if text.contains("\\u") {
            match serde_json::from_str::<String>(&format!("\"{text}\"")) {
                Ok(value) => {
                    text = value;
                    changed = true;
                }
                Err(_) if strict => return None,
                Err(_) => (),
            }
        }
        if text.contains('%') {
            let bytes = text.as_bytes();
            let mut out = Vec::with_capacity(bytes.len());
            let mut i = 0;
            while i < bytes.len() {
                if bytes[i] == b'%' && i + 2 < bytes.len() {
                    let high = (bytes[i + 1] as char).to_digit(16);
                    let low = (bytes[i + 2] as char).to_digit(16);
                    if let (Some(h), Some(l)) = (high, low) {
                        out.push((h * 16 + l) as u8);
                        i += 3;
                        changed = true;
                        continue;
                    }
                }
                out.push(bytes[i]);
                i += 1;
            }
            text = if strict {
                String::from_utf8(out).ok()?
            } else {
                String::from_utf8_lossy(&out).into_owned()
            };
        }
        if !changed {
            return Some(text);
        }
        text = text.nfkc().collect();
    }
    if strict
        && (text.contains("\\u")
            || text
                .as_bytes()
                .windows(3)
                .any(|b| b[0] == b'%' && b[1].is_ascii_hexdigit() && b[2].is_ascii_hexdigit()))
    {
        return None;
    }
    Some(text)
}

pub(super) fn in_scope(value: &Value, within: &dyn Fn(&str) -> bool) -> bool {
    match value {
        Value::String(s) => {
            let decoded = comparison(s);
            let ok = super::observations::in_scope(s, within)
                && (*s == decoded || super::observations::in_scope(&decoded, within));
            if !ok {
                reject(Rule::S001);
            }
            ok
        }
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
