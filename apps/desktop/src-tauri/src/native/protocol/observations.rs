//! Compare within a single observation, never across tools or JSON fields.
use crate::diagnostics::{reject, Field, Rule};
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

    // Keep the same restricted-value checks without exposing reference
    // text, field pairs or numbers to the evidence matcher.
    pub fn exclude(&mut self, raw: &str) {
        let (fields, pairs) = (self.fields.len(), self.pairs.len());
        self.add(raw);
        self.fields.truncate(fields);
        self.pairs.truncate(pairs);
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
                    if (k == "type" && v == "text") || k == "isError" {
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

// Recognize only the MCP result's own status, not a business field nested in data.
// Some runtimes serialize the result once more. Preserve the existing decode bound.
// Some(true) also failed the privacy gate; it must suppress model interpretation.
pub(super) fn failed_result(raw: &str) -> Option<bool> {
    let mut value = parse(raw)?;
    for _ in 0..2 {
        if let Value::String(s) = &value {
            if let Some(inner) = parse(s) {
                value = inner;
                continue;
            }
        }
        break;
    }
    let status = value.as_object()?.get("isError")?;
    if status == false {
        return None;
    }
    {
        let _field = Field::child("isError");
        reject(Rule::F007);
    }
    Some(crate::privacy::validate(&value).is_err())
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

// More restrictive results always win when several tools ran in a turn.
// Only the two summary paths permit provisional analysis beside a current read.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub(super) enum History {
    None,
    Summaries,
    References,
    Quarantined,
    Unclassified,
    Restricted,
    Mixed,
}

#[derive(Clone, Copy)]
pub(super) enum Reference {
    History,
    Sop,
}

// The operator identifies a read-only source, never an exception to the
// Ticket input check. A search result is not a direct read of another case.
// Only short summaries or a curated SOP may inform provisional model text.
pub(super) fn reference(
    role: Reference,
    raw: &str,
    input: Option<&Value>,
    within: &dyn Fn(&str) -> bool,
    summaries: &mut Vec<String>,
) -> Option<History> {
    let _args = {
        let _field = Field::root(super::reference_stage(Some(role)), "input");
        let args = input.and_then(Value::as_object).or_else(|| {
            reject(Rule::F003);
            None
        })?;
        let term = |v: &Value| v.as_str().is_some_and(|s| !s.trim().is_empty());
        if !args
            .values()
            .any(|v| term(v) || v.as_array().is_some_and(|a| a.iter().any(term)))
        {
            reject(Rule::F003);
            return None;
        }
        args
    };
    let mut value = parse(raw);
    for _ in 0..2 {
        if let Some(Value::String(s)) = &value {
            if let Some(inner) = parse(s) {
                value = Some(inner);
                continue;
            }
        }
        break;
    }
    if matches!(role, Reference::Sop) && raw.trim_start().starts_with('{') {
        if let Some(value) = value.as_ref().filter(|v| super::sop_body::matches(v)) {
            return super::sop_body::classify(value, raw, within, summaries);
        }
    }
    if matches!(role, Reference::Sop) {
        let plain = match &value {
            None => Some(raw),
            Some(Value::String(text)) => Some(text.as_str()),
            _ => None,
        };
        if plain.is_some_and(|text| super::sop_body::plain(text, within, summaries)) {
            return Some(History::References);
        }
    }
    // A complete, narrowly shaped registered history result is checked before
    // the generic fallback. No arbitrary JSON leaf gains the summary policy.
    if matches!(role, Reference::History) {
        if let Some(v) = &value {
            if history_concept_result(v, within, summaries) {
                return Some(History::References);
            }
        }
    }
    let fallback = unsupported_reference(value.as_ref(), raw, within);
    let mut text = |s: &str| {
        let allowed = matches!(role, Reference::Sop)
            && !s.trim().is_empty()
            && serde_json::from_str::<Value>(s).is_err()
            && !s.trim_start().starts_with(['{', '[', '"'])
            && super::reference_privacy::decoded(s).is_ok_and(|decoded|
                decoded.len() <= 4096 && super::reference_privacy::check_prose(&decoded.replace("://", "/")).is_ok());
        if allowed {
            reference_copy(summaries, s);
        }
        allowed
    };
    // Direct foreign reads remain a hard stop even if the response is also private.
    if let Some(v) = &value {
        for (i, obj) in [v, &v["result"]].into_iter().enumerate() {
            let _parent = if i == 1 {
                Some(Field::child("result"))
            } else {
                None
            };
            for k in IDENTIFIERS {
                let _field = Field::child(k);
                if obj
                    .get(k)
                    .is_some_and(|id| !super::reference_privacy::in_scope(id, within))
                {
                    return None;
                }
            }
        }
    }
    // Privacy failure is never just a format mismatch, including envelope metadata.
    if fallback == History::Restricted {
        return Some(fallback);
    }
    let allowed = match value {
        None => text(raw),
        Some(Value::String(s)) => text(&s),
        Some(mut v) => {
            let array = v.is_array();
            let nested = v["result"].is_object();
            let hits = if v.is_array() {
                v.take()
            } else if v["result"].is_object() {
                v["result"]["results"].take()
            } else if v["results"].is_array() {
                v["results"].take()
            } else {
                Value::Null
            };
            let allowed = {
                let _parent = if !array && nested {
                    Some(Field::child("result"))
                } else {
                    None
                };
                let _results = if !array {
                    Some(Field::child("results"))
                } else {
                    None
                };
                if !hits.is_array() {
                    reject(Rule::F003);
                }
                hits.as_array().is_some_and(|items| match role {
                    Reference::History => history_hits(items, within, summaries),
                    Reference::Sop => {
                        if items.len() > 64 {
                            reject(Rule::F004);
                            return false;
                        }
                        if !items.iter().all(|hit| {
                            let _item = Field::child("[*]");
                            summary_only(hit, within, true)
                        }) {
                            return false;
                        }
                        for text in items.iter().filter_map(|hit| hit["summary"].as_str()) {
                            reference_copy(summaries, text);
                        }
                        true
                    }
                })
            };
            allowed
                && super::reference_privacy::in_scope(&v, within)
                && super::reference_privacy::validate(&v).is_ok()
        }
    };
    Some(if allowed {
        History::References
    } else {
        reject(if fallback == History::Quarantined {
            Rule::F001
        } else {
            Rule::F002
        });
        fallback
    })
}

// Classify only; no value from this path enters observations or supports a draft.
// Nested/encoded/foreign content is deliberately not treated as a safe flat result.
fn unsupported_reference(
    value: Option<&Value>,
    raw: &str,
    within: &dyn Fn(&str) -> bool,
) -> History {
    let safe_scalar = |v: &Value| match v {
        Value::String(s) => parse(s).is_none() && !s.trim_start().starts_with(['{', '[', '"']),
        v => !v.is_array() && !v.is_object(),
    };
    let private = match value {
        Some(v) => super::reference_privacy::validate(v).is_err(),
        None => super::reference_privacy::check_text(raw).is_err(),
    };
    if private {
        return History::Restricted;
    }
    let flat = match value {
        Some(Value::Object(o)) => o.iter().all(|(k, v)| {
            !matches!(
                k.to_ascii_lowercase().as_str(),
                "description"
                    | "body"
                    | "content"
                    | "comment"
                    | "comments"
                    | "changelog"
                    | "fields"
                    | "history"
                    | "attachment"
                    | "attachments"
                    | "worklog"
            ) && safe_scalar(v)
        }),
        Some(v) => safe_scalar(v),
        None => !raw.trim_start().starts_with(['{', '[', '"']),
    };
    if flat && in_scope(raw, within) {
        History::Quarantined
    } else {
        History::Unclassified
    }
}

pub(super) fn reference_note(role: Reference, state: History) -> Option<String> {
    let role = match role {
        Reference::History => "history",
        Reference::Sop => "sop",
    };
    let (code, reason) = match state {
        History::Quarantined => (
            "REF_FORMAT_UNSUPPORTED",
            "不支援的參考格式已隔離，未採用為證據或草稿依據",
        ),
        History::Unclassified => (
            "REF_FORMAT_UNCLASSIFIED",
            "參考格式或內容範圍尚未確認，已隔離來源及模型草稿",
        ),
        History::Restricted => (
            "REF_RESTRICTED",
            "參考資料未通過隱私或安全限制，已排除模型推論與草稿",
        ),
        _ => return None,
    };
    Some(format!("[{code}/{role}] {reason}"))
}

const IDENTIFIERS: [&str; 5] = ["key", "ticketId", "ticket_id", "issueKey", "id"];
const RELATED_FIELDS: [&str; 6] = [
    "history",
    "changelog",
    "issuelinks",
    "issueLinks",
    "related",
    "relatedTickets",
];

fn targets(obj: &serde_json::Map<String, Value>, id: &str) -> bool {
    IDENTIFIERS
        .iter()
        .any(|k| obj.get(*k).and_then(Value::as_str) == Some(id))
}

// A completed call can return just an identifier or an empty MCP envelope.
// For an unquoted answer alongside history we also need a positive link
// to this Ticket, not just the absence of a different Ticket identifier.
pub(super) fn ticket_reading(raw: &str, input: Option<&Value>, id: &str) -> (bool, bool) {
    fn content(value: &Value, id: &str, depth: usize) -> bool {
        match value {
            Value::String(s) => match parse(s) {
                Some(inner) => depth < 3 && content(&inner, id, depth + 1),
                None => {
                    let s = s.trim();
                    !matches!(s, "" | "null") && s != id && s.chars().any(char::is_alphanumeric)
                }
            },
            Value::Array(items) => items.iter().any(|item| content(item, id, depth)),
            Value::Object(obj) => obj.iter().any(|(k, v)| {
                !IDENTIFIERS.contains(&k.as_str())
                    && !RELATED_FIELDS.contains(&k.as_str())
                    && !matches!(k.as_str(), "type" | "meta" | "isError" | "ok" | "success")
                    && crate::privacy::check_text(&format!("{k}:")).is_ok()
                    && content(v, id, depth)
            }),
            Value::Number(_) => true,
            _ => false,
        }
    }
    let value = parse(raw).unwrap_or_else(|| Value::String(raw.into()));
    let bound = [input, Some(&value)]
        .into_iter()
        .flatten()
        .any(|v| v.as_object().is_some_and(|obj| targets(obj, id)));
    let usable = content(&value, id, 1);
    (usable, bound && usable)
}

// Only the explicitly configured history search gets the lenient row format.
fn reference_copy(copies: &mut Vec<String>, text: &str) {
    copies.push(normalize(text));
    if let Ok(decoded) = super::reference_privacy::decoded(text) {
        let decoded = normalize(&decoded);
        if decoded != normalize(text) {
            copies.push(decoded);
        }
    }
}

// This alternate contract admits only an identifier + summary (including the
// existing ticket_id/title aliases), with the original
// supported results envelope. Every other byte retains the existing policy.
// The temporary metadata copy is for validation only, never a source/evidence.
fn history_concept_result(value: &Value, within: &dyn Fn(&str) -> bool, copies: &mut Vec<String>) -> bool {
    let mut metadata = value.clone();
    let hits = if value.is_array() {
        metadata.take()
    } else if value.as_object().is_some_and(|o| o.keys().all(|k| k == "results" || k == "kb")) {
        metadata["results"].take()
    } else if value.as_object().is_some_and(|o| o.keys().all(|k| k == "result" || k == "kb"))
        && value["result"].as_object().is_some_and(|o| o.len() == 1 && o.contains_key("results")) {
        metadata["result"]["results"].take()
    } else { return false; };
    let Some(items) = hits.as_array() else { return false; };
    if items.is_empty() || items.len() > 64
        || super::reference_privacy::validate(&metadata).is_err()
        || !super::reference_privacy::in_scope(&metadata, within) { return false; }
    let mut accepted = Vec::new();
    for item in items {
        let Some(row) = item.as_object() else { return false; };
        if row.len() != 2 { return false; }
        // Select aliases exactly as history_hits/history_labels do. Requiring
        // two fields excludes conflicting aliases and unvalidated metadata.
        let id = row.get("key").or_else(|| row.get("ticket_id"));
        let text = row.get("summary").or_else(|| row.get("title"));
        let (Some(id), Some(text)) = (id.and_then(Value::as_str), text.and_then(Value::as_str)) else { return false; };
        if !crate::model::company::assigned::valid_id(id)
            || super::reference_privacy::check_text(id).is_err()
            || !history_summary(text, id, within) { return false; }
        reference_copy(&mut accepted, id);
        reference_copy(&mut accepted, text);
    }
    copies.extend(accepted);
    true
}

fn history_hits(items: &[Value], within: &dyn Fn(&str) -> bool, copies: &mut Vec<String>) -> bool {
    if items.len() > 64 {
        reject(Rule::F004);
        return false;
    }
    let mut usable = false;
    for item in items {
        let _item = Field::child("[*]");
        let Some(row) = item.as_object() else {
            reject(Rule::F003);
            return false;
        };
        // The upstream model has already seen the raw result. Keep the
        // existing failure behavior for sensitive or full-detail responses.
        if super::reference_privacy::validate(item).is_err()
            || row.iter().any(|(field, value)| {
                let _field = Field::child(field);
                let invalid = matches!(
                    field.to_ascii_lowercase().as_str(),
                    "description"
                        | "body"
                        | "content"
                        | "comment"
                        | "comments"
                        | "changelog"
                        | "fields"
                        | "history"
                        | "attachment"
                        | "attachments"
                        | "worklog"
                ) || value.is_object()
                    || value.is_array();
                if invalid {
                    reject(Rule::F006);
                }
                invalid
            })
        {
            return false;
        }
        // None of these values become evidence. Keep text from discarded
        // metadata and malformed rows in the copy guard as well.
        for text in row
            .values()
            .filter_map(Value::as_str)
            .filter(|s| !s.is_empty())
        {
            reference_copy(copies, text);
        }
        let key = row.get("key").or_else(|| row.get("ticket_id"));
        if row
            .get("key")
            .zip(row.get("ticket_id"))
            .is_some_and(|(a, b)| a != b)
            || !key
                .and_then(Value::as_str)
                .is_some_and(crate::model::company::assigned::valid_id)
        {
            let _key = Field::child(if row.contains_key("key") {
                "key"
            } else {
                "ticket_id"
            });
            reject(Rule::F003);
            continue;
        }
        let _summary = Field::child(if row.contains_key("summary") {
            "summary"
        } else {
            "title"
        });
        let summary = row.get("summary").or_else(|| row.get("title"));
        let id = key.and_then(Value::as_str).unwrap();
        usable |= summary
            .and_then(Value::as_str)
            .is_some_and(|s| history_summary(s, id, within));
    }
    usable || items.is_empty()
}

// Only the exact ID owned by this structured search row may occur in its
// summary. This local projection never changes a tool query or model scope.
fn history_summary(text: &str, id: &str, within: &dyn Fn(&str) -> bool) -> bool {
    summary_text_checked(
        text,
        &|value| {
            let mut projected = String::with_capacity(value.len());
            let mut token = String::new();
            for c in value.chars().chain(std::iter::once(' ')) {
                if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                    token.push(c);
                } else {
                    if token != id {
                        projected.push_str(&token);
                    }
                    token.clear();
                    projected.push(c);
                }
            }
            within(&projected)
        },
        true,
        true,
    )
}

// Called only for this round's registered history tool after the complete
// reference contract has passed. Return IDs only, never summary text/URLs.
pub(super) fn history_labels(
    raw: &str,
    input: Option<&Value>,
    within: &dyn Fn(&str) -> bool,
) -> Vec<String> {
    if !input.is_some_and(|v| in_scope(&v.to_string(), within))
        || reference(Reference::History, raw, input, within, &mut Vec::new())
            != Some(History::References)
    {
        return Vec::new();
    }
    let mut value = match parse(raw) {
        Some(v) => v,
        None => return Vec::new(),
    };
    for _ in 0..2 {
        if let Value::String(s) = &value {
            if let Some(v) = parse(s) {
                value = v;
                continue;
            }
        }
        break;
    }
    // Match the classifier's envelope precedence exactly; never choose an
    // alternate metadata array after the classifier validated another one.
    let items = if value.is_array() {
        value.as_array()
    } else if value["result"].is_object() {
        value["result"]["results"].as_array()
    } else {
        value["results"].as_array()
    };
    let mut labels = Vec::new();
    for item in items.into_iter().flatten() {
        let key = item
            .get("key")
            .or_else(|| item.get("ticket_id"))
            .and_then(Value::as_str);
        let summary = item
            .get("summary")
            .or_else(|| item.get("title"))
            .and_then(Value::as_str);
        if let (Some(id), Some(summary)) = (key, summary) {
            if crate::model::company::assigned::valid_id(id)
                && !item
                    .get("key")
                    .zip(item.get("ticket_id"))
                    .is_some_and(|(a, b)| a != b)
                && history_summary(summary, id, within)
                && !labels.iter().any(|s| s == id)
            {
                labels.push(id.to_owned());
                if labels.len() == 8 {
                    break;
                }
            }
        }
    }
    labels
}

fn summary_text(s: &str, within: &dyn Fn(&str) -> bool, reference: bool) -> bool {
    summary_text_checked(s, within, reference, false)
}
fn summary_text_checked(s: &str, within: &dyn Fn(&str) -> bool, reference: bool, history: bool) -> bool {
    if s.trim().is_empty() {
        reject(Rule::F003);
        return false;
    }
    if s.len() > 1024 {
        reject(Rule::P001);
        return false;
    }
    if reference {
        let safe = if history {
            super::reference_privacy::decoded(s).is_ok_and(|text| {
                let text = text.replace("://", "/");
                if text.len() > 1024 { reject(Rule::P001); return false; }
                super::reference_privacy::check_prose(&text).is_ok()
            })
        } else {
            super::reference_privacy::check_text(s).is_ok()
        };
        if !safe { return false; }
        if !super::reference_privacy::decoded(s).is_ok_and(|s| within(&s)) {
            reject(Rule::S001);
            return false;
        }
    } else if crate::privacy::check_text(s).is_err() {
        return false;
    }
    if parse(s).is_some() {
        reject(Rule::F003);
        return false;
    }
    if !within(s) {
        reject(Rule::S001);
        return false;
    }
    true
}

fn summary_only(v: &Value, within: &dyn Fn(&str) -> bool, ranked: bool) -> bool {
    let Some(row) = v.as_object() else {
        reject(Rule::F003);
        return false;
    };
    for (field, value) in row {
        if !(matches!(field.as_str(), "key" | "summary")
            || (ranked && matches!(field.as_str(), "rank" | "score") && value.is_number()))
        {
            let _field = Field::child(field);
            reject(Rule::F006);
            return false;
        }
    }
    {
        let _key = Field::child("key");
        if !row
            .get("key")
            .and_then(Value::as_str)
            .is_some_and(crate::model::company::assigned::valid_id)
        {
            reject(Rule::F003);
            return false;
        }
    }
    let _summary = Field::child("summary");
    let Some(text) = row.get("summary").and_then(Value::as_str) else {
        reject(Rule::F003);
        return false;
    };
    summary_text(text, within, ranked)
}

pub(super) fn current_only(
    raw: &str,
    input: Option<&Value>,
    id: &str,
    within: &dyn Fn(&str) -> bool,
    reference_summaries: &mut Vec<String>,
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
        for key in RELATED_FIELDS {
            if let Some(field) = obj.remove(key) {
                let _field = Field::child(key);
                stripped = true;
                summaries &= key == "history"
                    && field.as_array().is_some_and(|items| {
                        if items.is_empty()
                            || !items.iter().all(|v| {
                                let _item = Field::child("[*]");
                                summary_only(v, within, false)
                            })
                        {
                            return false;
                        }
                        reference_summaries.extend(
                            items
                                .iter()
                                .filter_map(|v| v["summary"].as_str())
                                .map(normalize),
                        );
                        true
                    });
            }
        }
    };
    strip(root);
    if let Some(fields) = root.get_mut("fields").and_then(Value::as_object_mut) {
        let _field = Field::child("fields");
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

#[cfg(test)]
mod citation_format_audit {
    use super::*;

    #[test]
    fn parsed_json_crlf_tabs_and_equivalent_whitespace_match() {
        let source = r#"{"description":"Queue\r\n  delay\t231 ms; \u7248\u672c v2"}"#;
        for quote in [
            "Queue delay 231 ms; 版本 v2",
            "Queue\n delay\t231 ms; 版本 v2",
        ] {
            assert!(source_contains(source, quote));
        }
    }

    #[test]
    fn rewrites_and_cross_field_joins_do_not_become_quotes() {
        let source = r#"{"first":"Queue delay 231 ms","second":"Version v2"}"#;
        assert!(source_contains(source, "Queue delay 231 ms"));
        for quote in [
            "Queue delay 232 ms",
            "Queue latency 231 ms",
            "Queue delay 231 ms Version v2",
        ] {
            assert!(!source_contains(source, quote));
        }
    }

    #[test]
    fn one_unmatched_quote_does_not_change_independent_matches() {
        let source = r#"{"description":"Queue\r\n delay 231 ms"}"#;
        let quotes = ["Queue delay 999 ms", "Queue delay 231 ms"];
        let matches: Vec<_> = quotes.iter().map(|q| source_contains(source, q)).collect();
        assert_eq!(matches, [false, true]);
    }

    #[test]
    fn excluded_reference_and_credential_values_are_not_evidence() {
        let mut observations = Observations::default();
        observations
            .add(r#"{"description":"Current delay 231 ms","token":"SYNTHETIC_CREDENTIAL"}"#);
        observations.exclude(r#"{"summary":"Historical delay 999 ms"}"#);
        assert!(observations.matches("Current delay 231 ms"));
        assert!(!observations.matches("Historical delay 999 ms"));
        assert!(!observations.matches("SYNTHETIC_CREDENTIAL"));
    }
}
