//! Decode tool receipts without silently accepting the last of two fields.
//! A malformed tool output must not discard a separately bound final reply.
use serde::de::{Deserialize, DeserializeSeed, Deserializer, MapAccess, SeqAccess, Visitor};
use serde_json::{json, Map, Value};
use std::fmt;

pub(super) struct Messages(pub Value);

impl<'de> Deserialize<'de> for Messages {
    fn deserialize<D: Deserializer<'de>>(input: D) -> Result<Self, D::Error> {
        Layer::Messages
            .deserialize(input)
            .map(|node| Self(node.value))
    }
}

// Only whole JSON payloads count. Examples in ordinary prose remain text.
pub(super) fn parse(raw: &str) -> Result<Option<Value>, ()> {
    if !raw.trim_start().starts_with(['{', '[', '"']) {
        return Ok(None);
    }
    let mut reader = serde_json::Deserializer::from_str(raw);
    let Ok(parsed) = Layer::Output.deserialize(&mut reader) else {
        return Ok(None);
    };
    if reader.end().is_err() {
        return Ok(None);
    }
    if parsed.duplicate {
        return Err(());
    }
    Ok(Some(parsed.value))
}

// The OpenCode transport can also carry a stringified JSON result. Check
// every supported wrapper before discarding its raw representation.
pub(super) fn output(raw: &str) -> Result<Option<Value>, ()> {
    let mut value = parse(raw)?;
    for _ in 0..2 {
        let Some(Value::String(text)) = &value else {
            break;
        };
        let Some(inner) = parse(text)? else { break };
        value = Some(inner);
    }
    Ok(value)
}

// Use normal serde_json decoding for all fields outside the tool path.
// Duplicate input or output fields invalidate only that tool.
#[derive(Clone, Copy, PartialEq)]
enum Layer {
    Messages,
    Message,
    Parts,
    Part,
    State,
    Output,
    Other,
}

struct Node {
    value: Value,
    duplicate: bool,
}

impl Node {
    fn plain(value: impl Into<Value>) -> Self {
        Self {
            value: value.into(),
            duplicate: false,
        }
    }
}

impl<'de> DeserializeSeed<'de> for Layer {
    type Value = Node;
    fn deserialize<D: Deserializer<'de>>(self, input: D) -> Result<Node, D::Error> {
        if self == Self::Other {
            Value::deserialize(input).map(Node::plain)
        } else {
            input.deserialize_any(self)
        }
    }
}

impl<'de> Visitor<'de> for Layer {
    type Value = Node;

    fn expecting(&self, fmt: &mut fmt::Formatter) -> fmt::Result {
        fmt.write_str("a JSON value")
    }

    fn visit_map<M: MapAccess<'de>>(self, mut map: M) -> Result<Node, M::Error> {
        let mut fields = Map::new();
        let mut duplicate = false;
        while let Some(key) = map.next_key::<String>()? {
            let layer = match (self, key.as_str()) {
                (Self::Message, "parts") => Self::Parts,
                (Self::Part, "state") => Self::State,
                (Self::State, "input" | "output") | (Self::Output, _) => Self::Output,
                _ => Self::Other,
            };
            let child = map.next_value_seed(layer)?;
            let repeated = fields.insert(key, child.value).is_some();
            duplicate |= child.duplicate
                || (repeated
                    && (matches!(self, Self::Output | Self::State) || layer == Self::State));
        }
        if self == Self::Part && duplicate && fields.get("type").is_some_and(|v| v == "tool") {
            if let Some(state) = fields.get_mut("state").and_then(Value::as_object_mut) {
                state.insert("output".into(), json!({"isError":true}));
            }
        }
        Ok(Node {
            value: Value::Object(fields),
            duplicate,
        })
    }

    fn visit_seq<S: SeqAccess<'de>>(self, mut seq: S) -> Result<Node, S::Error> {
        let item = match self {
            Self::Messages => Self::Message,
            Self::Parts => Self::Part,
            Self::Output => Self::Output,
            _ => Self::Other,
        };
        let mut duplicate = false;
        let mut values = Vec::new();
        while let Some(child) = seq.next_element_seed(item)? {
            duplicate |= child.duplicate;
            values.push(child.value);
        }
        Ok(Node {
            value: Value::Array(values),
            duplicate,
        })
    }

    fn visit_unit<E>(self) -> Result<Node, E> {
        Ok(Node::plain(Value::Null))
    }
    fn visit_bool<E>(self, v: bool) -> Result<Node, E> {
        Ok(Node::plain(v))
    }
    fn visit_i64<E>(self, v: i64) -> Result<Node, E> {
        Ok(Node::plain(v))
    }
    fn visit_u64<E>(self, v: u64) -> Result<Node, E> {
        Ok(Node::plain(v))
    }
    fn visit_f64<E>(self, v: f64) -> Result<Node, E> {
        Ok(Node::plain(v))
    }
    fn visit_str<E>(self, v: &str) -> Result<Node, E> {
        Ok(Node::plain(v))
    }
}
