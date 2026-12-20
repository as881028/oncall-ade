//! Compare within a single observation, never across tools or JSON fields.
use serde_json::Value;

pub(super) fn normalize(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut space = false;
    for c in text.chars() {
        if c.is_whitespace() {
            space = !out.is_empty();
            continue;
        }
        if space {
            out.push(' ');
            space = false;
        }
        out.push(match c {
            '！'..='～' => char::from_u32(c as u32 - 0xfee0).unwrap(),
            _ => c,
        });
    }
    out
}

fn contains(text: &str, quote: &str) -> bool {
    // A partial measurement (e.g. 231 in 1231) is not a matching reading.
    let digit = |c: char| c.is_ascii_digit();
    let fractional = |s: &str| {
        s.strip_suffix(['.', ','])
            .is_some_and(|prefix| prefix.ends_with(digit))
    };
    quote.chars().any(char::is_alphanumeric)
        && text.match_indices(quote).any(|(i, _)| {
            let before = &text[..i];
            let after = &text[i + quote.len()..];
            !(quote.starts_with(digit)
                && (before.ends_with(digit)
                    || before.ends_with(['-', '+', '−'])
                    || fractional(before))
                || quote.ends_with(digit)
                    && (after.starts_with(digit)
                        || after
                            .strip_prefix(['.', ','])
                            .is_some_and(|s| s.starts_with(digit))))
        })
}

#[derive(Default)]
pub(super) struct Observations {
    fields: Vec<String>,
    restricted: Vec<String>,
    pairs: Vec<String>,
}

impl Observations {
    pub fn add(&mut self, raw: &str) {
        self.text(raw, 0, false);
    }

    fn text(&mut self, raw: &str, depth: usize, private: bool) {
        if let Some(value) = parse(raw) {
            if depth < 3 {
                self.collect(&value, depth + 1, private);
            }
        } else if private {
            if !raw.trim().is_empty() {
                self.restricted.push(normalize(raw));
            }
        } else {
            self.fields.push(normalize(raw));
        }
    }

    fn collect(&mut self, value: &Value, depth: usize, private: bool) {
        match value {
            Value::String(s) => self.text(s, depth, private),
            Value::Array(a) => a.iter().for_each(|v| self.collect(v, depth, private)),
            Value::Object(o) => {
                for (k, v) in o {
                    if k == "type" && v == "text" {
                        continue;
                    }
                    // Never index credentials by their bare values or flatten
                    // the entire JSON envelope into another searchable source.
                    let sensitive =
                        private || crate::privacy::check_text(&format!("{k}:")).is_err();
                    if !sensitive
                        && (v.is_number()
                            || v.is_boolean()
                            || v.as_str().is_some_and(|s| parse(s).is_none()))
                    {
                        self.pairs
                            .push(normalize(&format!("{}:{v}", Value::String(k.clone()))));
                    }
                    self.collect(v, depth, sensitive);
                }
            }
            Value::Number(n) => self.text(&n.to_string(), depth, private),
            _ => {}
        }
    }
    pub fn allows(&self, text: &str) -> bool {
        self.restricted.is_empty() || {
            let text = normalize(text);
            !self.restricted.iter().any(|s| text.contains(s))
        }
    }
    pub fn matches(&self, quote: &str) -> bool {
        let q = normalize(quote);
        self.allows(&q) && (self.fields.iter().any(|s| contains(s, &q)) || self.pairs.contains(&q))
    }
}

fn parse(raw: &str) -> Option<Value> {
    raw.trim_start()
        .starts_with(['{', '[', '"'])
        .then(|| serde_json::from_str(raw).ok())
        .flatten()
}

pub(crate) fn source_contains(source: &str, quote: &str) -> bool {
    let mut lines = Observations::default();
    lines.add(source);
    if let Ok(display) = crate::privacy::answer_text(source) {
        if display != source {
            lines.add(&display);
        }
    }
    lines.matches(quote)
}

// A summary can inform an unverified answer only if the same call
// explicitly requested this Ticket and returned this Ticket. Full records,
// unscoped search results and unknown history shapes stay quarantined.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub(super) enum History {
    None,
    Summaries,
    Mixed,
}

fn targets(obj: &serde_json::Map<String, Value>, id: &str) -> bool {
    ["key", "ticketId", "ticket_id", "issueKey", "id"]
        .iter()
        .any(|k| obj.get(*k).and_then(Value::as_str) == Some(id))
}

fn summary_only(v: &Value, within: &dyn Fn(&str) -> bool) -> bool {
    v.as_object().is_some_and(|row| {
        row.len() == 2
            && row
                .get("key")
                .and_then(Value::as_str)
                .is_some_and(crate::model::company::assigned::valid_id)
            && row.get("summary").and_then(Value::as_str).is_some_and(|s| {
                !s.trim().is_empty()
                    && s.len() <= 1024
                    && crate::privacy::check_text(s).is_ok()
                    && parse(s).is_none()
                    && within(s)
            })
    })
}

pub(super) fn current_only(
    raw: &str,
    input: Option<&Value>,
    id: &str,
    within: &dyn Fn(&str) -> bool,
) -> Option<(String, History)> {
    let mut value = parse(raw)?;
    let root = value.as_object_mut()?;
    if !targets(root, id) {
        return None;
    }
    let mut summaries = input
        .and_then(Value::as_object)
        .is_some_and(|o| o.len() == 1 && targets(o, id));
    let mut stripped = false;
    let mut strip = |obj: &mut serde_json::Map<String, Value>| {
        for key in [
            "history",
            "changelog",
            "issuelinks",
            "issueLinks",
            "related",
            "relatedTickets",
        ] {
            if let Some(field) = obj.remove(key) {
                stripped = true;
                summaries &= key == "history"
                    && field.as_array().is_some_and(|items| {
                        !items.is_empty() && items.iter().all(|v| summary_only(v, within))
                    });
            }
        }
    };
    strip(root);
    if let Some(fields) = root.get_mut("fields").and_then(Value::as_object_mut) {
        strip(fields);
    }
    let current = value.to_string();
    (stripped && in_scope(&current, within)).then_some((
        current,
        if summaries {
            History::Summaries
        } else {
            History::Mixed
        },
    ))
}

// Check decoded text too, since JSON escapes can hide a Ticket identifier.
pub(super) fn in_scope(raw: &str, within: &dyn Fn(&str) -> bool) -> bool {
    if raw.contains('\\') {
        fn decode(value: &Value, depth: usize, out: &mut String) -> bool {
            match value {
                Value::String(s) => {
                    if let Some(inner) = parse(s) {
                        return depth < 3 && decode(&inner, depth + 1, out);
                    }
                    out.push('\n');
                    out.push_str(s);
                    true
                }
                Value::Array(a) => a.iter().all(|v| decode(v, depth, out)),
                Value::Object(o) => o.iter().all(|(key, v)| {
                    out.push('\n');
                    out.push_str(key);
                    decode(v, depth, out)
                }),
                _ => true,
            }
        }
        if let Some(value) = parse(raw) {
            let mut decoded = String::new();
            return decode(&value, 1, &mut decoded) && within(&decoded);
        }
    }
    within(raw)
}
