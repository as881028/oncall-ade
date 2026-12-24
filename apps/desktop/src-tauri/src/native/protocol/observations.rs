//! Compare within a single observation, never across tools or JSON fields.
use crate::diagnostics::{reject, Field, Rule};
use crate::native::source_json;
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

// Only documented readings can supply citations. An arbitrary metadata leaf
// is never evidence, even if its value also occurs in the assistant's text.
fn reading_field(key: &str, value: &Value) -> bool {
    match key {
        "content" | "structuredContent" | "fields" | "data" | "result" => {
            value.is_array() || value.is_object()
        }
        "summary" | "description" | "title" | "status" | "text" | "message" | "policy"
        | "service" | "environment" | "severity" | "priority" | "resolution" | "version"
        | "latency" | "duration" | "uptime" | "responseTime" | "errorRate" | "reading" => {
            value.is_string() || value.is_number() || value.is_boolean()
        }
        _ => false,
    }
}

#[derive(Default)]
pub(super) struct Observations {
    fields: Vec<String>,
    pairs: Vec<String>,
    pub has_related: bool,
}

impl Observations {
    pub fn add(&mut self, raw: &str) {
        self.text(raw, 0);
    }

    pub fn extend(&mut self, other: Self) {
        self.fields.extend(other.fields);
        self.pairs.extend(other.pairs);
        self.has_related |= other.has_related;
    }

    fn text(&mut self, raw: &str, depth: usize) {
        match source_json::parse(raw) {
            Ok(Some(value)) if depth < 3 => self.collect(&value, depth + 1),
            Ok(None) if !raw.trim_start().starts_with('{') => self.fields.push(normalize(raw)),
            _ => (),
        }
    }

    fn collect(&mut self, value: &Value, depth: usize) {
        match value {
            Value::String(s) => self.text(s, depth),
            Value::Array(a) => a.iter().for_each(|v| self.collect(v, depth)),
            Value::Object(o) => {
                for (k, v) in o {
                    if related_field(k, v) {
                        self.has_related = true;
                    }
                    if !reading_field(k, v) {
                        continue;
                    }
                    if v.is_number()
                        || v.is_boolean()
                        || v.as_str()
                            .is_some_and(|s| matches!(source_json::parse(s), Ok(None)))
                    {
                        self.pairs
                            .push(normalize(&format!("{}:{v}", Value::String(k.clone()))));
                    }
                    self.collect(v, depth);
                }
            }
            Value::Number(n) => self.fields.push(n.to_string()),
            _ => {}
        }
    }

    pub fn matches(&self, quote: &str) -> bool {
        let q = normalize(quote);
        self.fields.iter().any(|s| contains(s, &q)) || self.pairs.contains(&q)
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
#[derive(Clone, Copy)]
pub(super) enum SourceFailure {
    Transport,
    Duplicate,
    Unavailable,
    Malformed,
}

impl SourceFailure {
    pub fn report(self) {
        match self {
            Self::Transport => (), // reported at the call, no MCP result to inspect
            Self::Duplicate => reject(Rule::F003),
            _ => {
                let _field = Field::child("isError");
                reject(Rule::F007);
            }
        }
    }
}

pub(super) fn failed_result(raw: &str) -> Option<SourceFailure> {
    let value = match source_json::output(raw) {
        Ok(value) => value?,
        Err(()) => return Some(SourceFailure::Duplicate),
    };
    if value.as_object()?.get("isError")? == false {
        return None;
    }
    let _mute = crate::diagnostics::Mute::new();
    Some(if crate::privacy::validate(&value).is_ok() {
        SourceFailure::Unavailable
    } else {
        SourceFailure::Malformed
    })
}

pub(crate) fn source_contains(source: &str, quote: &str) -> bool {
    let mut lines = Observations::default();
    lines.add(source);
    lines.matches(quote)
}

// More restrictive results always win when several tools ran in a turn.
// Only the two summary paths permit provisional analysis beside a current read.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, serde::Serialize)]
#[serde(rename_all = "snake_case")]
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
    scope: super::Scope<'_>,
    summaries: &mut Vec<String>,
    labels: &mut Vec<String>,
) -> Option<History> {
    let within = scope.text;
    let has_query = {
        let _field = Field::root(super::reference_stage(Some(role)), "input");
        let args = input.and_then(Value::as_object).or_else(|| {
            reject(Rule::F003);
            None
        })?;
        let term = |v: &Value| v.as_str().is_some_and(|s| !s.trim().is_empty());
        let present = args
            .values()
            .any(|v| term(v) || v.as_array().is_some_and(|a| a.iter().any(term)));
        if !present {
            reject(Rule::F003);
        }
        present
    };
    let value = match source_json::output(raw) {
        Ok(value) => value,
        Err(()) => {
            reject(Rule::F003);
            return Some(History::Quarantined);
        }
    };
    if let Some(v) = &value {
        for (i, obj) in [v, &v["result"]].into_iter().enumerate() {
            let _parent = if i == 1 {
                Some(Field::child("result"))
            } else {
                None
            };
            for k in IDENTIFIERS {
                let _field = Field::child(k);
                if let Some(value) = obj.get(k) {
                    if !identifier_allowed(k, value, scope.target)
                        || !super::reference_privacy::in_scope(value, within)
                    {
                        reject(Rule::S001);
                        return None;
                    }
                }
            }
        }
    }
    // Even a malformed query must pass explicit case checks. Quarantine
    // the reference itself without invalidating other successful reads.
    if !has_query {
        return Some(History::Quarantined);
    }
    if matches!(role, Reference::Sop) && raw.trim_start().starts_with('{') {
        if let Some(value) = value.as_ref().filter(|v| super::sop_body::matches(v)) {
            return super::sop_body::classify(value, raw, scope, summaries);
        }
    }
    if matches!(role, Reference::Sop) {
        let plain = match &value {
            None => Some(raw),
            Some(Value::String(text)) => Some(text.as_str()),
            _ => None,
        };
        if let Some(text) = plain.filter(|s| super::sop_body::short_text(s, 4096)) {
            reference_copy(summaries, text);
            return Some(History::References);
        }
    }
    let previous_labels = labels.len();
    let allowed = match value.as_ref() {
        None | Some(Value::String(_)) => false,
        Some(original) => {
            let mut v = original.clone();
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
                    Reference::History => history_hits(items, within, summaries, labels),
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
                && targets_allowed(&v, scope.target)
                && super::reference_privacy::in_scope(&v, within)
                && super::reference_privacy::validate(&v).is_ok()
        }
    };
    Some(if allowed {
        History::References
    } else {
        // A label belongs to a validated result, never to a partial row
        // scan or to a competing metadata array in another envelope.
        labels.truncate(previous_labels);
        let fallback = unsupported_reference(value.as_ref(), raw, within);
        if fallback == History::Restricted {
            return Some(fallback);
        }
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
    let malformed = match value {
        Some(v) => super::reference_privacy::validate(v).is_err(),
        None => super::reference_privacy::check_text(raw).is_err(),
    };
    if malformed {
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
            "參考資料超出大小、編碼或結構限制，已排除模型推論與草稿",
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

fn related_field(key: &str, value: &Value) -> bool {
    RELATED_FIELDS.contains(&key)
        && !value.is_null()
        && !value.as_array().is_some_and(Vec::is_empty)
}

// Only identifier fields designate a target. Generic id/key fields may
// also hold non-ticket resource IDs. Never scan a description for their shape.
fn identifier_allowed(key: &str, value: &Value, allowed: &dyn Fn(&str) -> bool) -> bool {
    let generic = matches!(key, "id" | "key");
    let Some(raw) = value.as_str() else {
        return generic && value.is_number();
    };
    let Ok(decoded) = super::reference_privacy::decoded(raw) else {
        return false;
    };
    let id = decoded.trim();
    allowed(id)
        || (generic && !crate::model::company::assigned::valid_case_id(&id.to_ascii_uppercase()))
}

pub(super) fn targets_allowed(value: &Value, allowed: &dyn Fn(&str) -> bool) -> bool {
    check_targets(value, allowed, false, 1)
}

// Related rows in a response are isolated by Observations. They are never
// the target of the read. Request parameters have no such reference rows.
fn check_targets(v: &Value, allowed: &dyn Fn(&str) -> bool, output: bool, depth: usize) -> bool {
    match v {
        Value::Object(o) => o.iter().all(|(key, value)| {
            if output && related_field(key, value) {
                true
            } else if IDENTIFIERS.contains(&key.as_str()) {
                identifier_allowed(key, value, allowed)
            } else {
                check_targets(value, allowed, output, depth)
            }
        }),
        Value::Array(a) => a
            .iter()
            .all(|item| check_targets(item, allowed, output, depth)),
        Value::String(s) => match source_json::parse(s) {
            Ok(Some(inner)) => depth < 3 && check_targets(&inner, allowed, output, depth + 1),
            Ok(None) => true,
            Err(()) => false,
        },
        _ => true,
    }
}

pub(super) fn source_in_scope(raw: &str, scope: super::Scope<'_>) -> bool {
    in_scope(raw, scope.text)
        && match source_json::parse(raw) {
            Ok(Some(value)) => check_targets(&value, scope.target, true, 1),
            // failed_result already quarantines duplicate fields. A malformed
            // tool contributes no observations and cannot name a new target.
            Ok(None) | Err(()) => true,
        }
}

fn targets(obj: &serde_json::Map<String, Value>, id: &str) -> bool {
    IDENTIFIERS
        .iter()
        .any(|k| obj.get(*k).and_then(Value::as_str) == Some(id))
}

// A completed call can return just an identifier or an empty MCP envelope.
// For an unquoted answer alongside history we also need a positive link
// to this Ticket, not just the absence of a different Ticket identifier.
pub(super) struct TicketReading {
    pub usable: bool,
    pub bound: bool,
    pub related: bool,
}

pub(super) fn ticket_reading(raw: &str, input: Option<&Value>, id: &str) -> TicketReading {
    fn content(value: &Value, id: &str, depth: usize, related: &mut bool) -> bool {
        match value {
            Value::String(s) => match parse(s) {
                Some(inner) => depth < 3 && content(&inner, id, depth + 1, related),
                None => {
                    let s = s.trim();
                    !matches!(s, "" | "null") && s != id && s.chars().any(char::is_alphanumeric)
                }
            },
            Value::Array(items) => items.iter().any(|item| content(item, id, depth, related)),
            Value::Object(obj) => {
                // A related-only result may have no usable current field. Record
                // its role before the caller skips that result as evidence.
                *related |= obj.iter().any(|(k, v)| related_field(k, v));
                obj.iter()
                    .any(|(k, v)| reading_field(k, v) && content(v, id, depth, related))
            }
            Value::Number(_) => true,
            _ => false,
        }
    }
    let value = parse(raw).unwrap_or_else(|| Value::String(raw.into()));
    let bound = [input, Some(&value)]
        .into_iter()
        .flatten()
        .any(|v| v.as_object().is_some_and(|obj| targets(obj, id)));
    let mut related = false;
    let usable = content(&value, id, 1, &mut related);
    TicketReading {
        usable,
        bound: bound && usable,
        related,
    }
}

// Keep both representations for the copy guard, never as source evidence.
fn reference_copy(copies: &mut Vec<String>, text: &str) {
    copies.push(normalize(text));
    if let Ok(decoded) = super::reference_privacy::decoded(text) {
        let decoded = normalize(&decoded);
        if decoded != normalize(text) {
            copies.push(decoded);
        }
    }
}

fn history_hits(
    items: &[Value],
    within: &dyn Fn(&str) -> bool,
    copies: &mut Vec<String>,
    labels: &mut Vec<String>,
) -> bool {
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
        // existing structure and size limits for full-detail responses.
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
        if summary
            .and_then(Value::as_str)
            .is_some_and(|s| history_summary(s, id, within))
        {
            usable = true;
            if labels.len() < 8 && !labels.iter().any(|s| s == id) {
                labels.push(id.to_owned());
            }
        }
    }
    usable || items.is_empty()
}

// Only the exact ID owned by this structured search row may occur in its
// summary. This local projection never changes a tool query or model scope.
fn history_summary(text: &str, id: &str, within: &dyn Fn(&str) -> bool) -> bool {
    summary_text(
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
    )
}

#[cfg(test)]
pub(super) fn history_labels(
    raw: &str,
    input: Option<&Value>,
    within: &dyn Fn(&str) -> bool,
) -> Vec<String> {
    let mut labels = Vec::new();
    if input.is_some_and(|v| in_scope(&v.to_string(), within)) {
        reference(
            Reference::History,
            raw,
            input,
            super::Scope {
                text: within,
                target: within,
            },
            &mut Vec::new(),
            &mut labels,
        );
    }
    labels
}

fn summary_text(s: &str, within: &dyn Fn(&str) -> bool, history: bool) -> bool {
    if s.trim().is_empty() {
        reject(Rule::F003);
        return false;
    }
    if s.len() > 1024 {
        reject(Rule::P001);
        return false;
    }
    if history {
        let Ok(decoded) = super::reference_privacy::decoded(s) else {
            return false;
        };
        if decoded.len() > 1024 {
            reject(Rule::P001);
            return false;
        }
        if crate::privacy::check_history_summary(&decoded).is_err() {
            return false;
        }
        if !within(&decoded) {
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
        let _field = Field::child(field);
        match field.as_str() {
            "key" | "summary" => (),
            "rank" | "score" if ranked && value.is_number() => {
                if super::reference_privacy::validate(value).is_err() {
                    return false;
                }
            }
            _ => {
                reject(Rule::F006);
                return false;
            }
        }
    }
    {
        let _key = Field::child("key");
        if !row.get("key").and_then(Value::as_str).is_some_and(|id| {
            crate::model::company::assigned::valid_id(id)
                && (!ranked || super::reference_privacy::check_text(id).is_ok())
        }) {
            reject(Rule::F003);
            return false;
        }
    }
    let _summary = Field::child("summary");
    let Some(text) = row.get("summary").and_then(Value::as_str) else {
        reject(Rule::F003);
        return false;
    };
    if ranked {
        super::sop_body::short_text(text, 1024)
    } else {
        summary_text(text, within, false)
    }
}

pub(super) fn current_only(
    raw: &str,
    input: Option<&Value>,
    id: &str,
    scope: super::Scope<'_>,
    reference_summaries: &mut Vec<String>,
) -> Option<(String, History)> {
    let within = scope.text;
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
    (stripped && targets_allowed(&value, scope.target) && in_scope(&current, within)).then_some((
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
                    let Ok(parsed) = source_json::parse(s) else {
                        reject(Rule::F003);
                        return false;
                    };
                    if let Some(inner) = parsed {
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
        let Ok(parsed) = source_json::parse(raw) else {
            reject(Rule::F003);
            return false;
        };
        if let Some(value) = parsed {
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
        let source = r#"{"description":"Queue delay 231 ms","status":"Version v2"}"#;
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
    fn unregistered_fields_never_supply_quotes_but_do_not_censor_authorized_readings() {
        let mut observations = Observations::default();
        observations
            .add(r#"{"description":"Current delay 231 ms","token":"SYNTHETIC_CREDENTIAL"}"#);
        observations.add(r#"{"history":[{"summary":"Historical delay 999 ms"}],"unknown":"Arbitrary","metadata":{"status":"untrusted"}}"#);
        assert!(!observations.matches("Arbitrary"));
        assert!(!observations.matches("untrusted"));
        assert!(observations.matches("Current delay 231 ms"));
        assert!(!observations.matches("Historical delay 999 ms"));
        assert!(!observations.matches("SYNTHETIC_CREDENTIAL"));
        observations.add(r#"{"status":"SYNTHETIC_CREDENTIAL"}"#);
        assert!(observations.matches("SYNTHETIC_CREDENTIAL"));
    }
}
