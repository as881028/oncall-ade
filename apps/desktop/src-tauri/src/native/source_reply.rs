//! Ephemeral delivery qualification for registered references and live monitors.
//! This is never ticket evidence, an authorization grant, or a durable receipt.
use serde_json::Value;

#[derive(Clone, PartialEq)]
pub(crate) struct QualifiedReply {
    origin: Origin,
    fields: [String; 3],
    evidence: Vec<String>,
}
#[derive(Clone, PartialEq)]
enum Origin {
    Reference(String),
    Monitor(crate::model::monitor_source::Snapshot),
}
impl QualifiedReply {
    pub(super) fn reference(id: &str, fields: [&str; 3]) -> Self {
        Self {
            origin: Origin::Reference(id.into()),
            fields: fields.map(str::to_owned),
            evidence: vec![],
        }
    }
    pub(super) fn monitor(
        snapshot: &crate::model::monitor_source::Snapshot,
        fields: [&str; 3],
        evidence: &[String],
    ) -> Option<Self> {
        (!evidence.is_empty() && evidence.iter().all(|q| snapshot.matches_quote(q))).then(|| Self {
            origin: Origin::Monitor(snapshot.clone()),
            fields: fields.map(str::to_owned),
            evidence: evidence.to_vec(),
        })
    }
    pub(crate) fn exact(&self, fields: [&str; 3], evidence: &[String]) -> bool {
        self.fields.iter().map(String::as_str).eq(fields) && self.evidence == evidence
    }
    pub(crate) fn reference_for(&self, id: &str, fields: [&str; 3], evidence: &[String]) -> bool {
        matches!(&self.origin, Origin::Reference(bound) if bound == id)
            && evidence.is_empty()
            && self.exact(fields, evidence)
    }
    pub(crate) fn is_reference(&self) -> bool {
        matches!(self.origin, Origin::Reference(_))
    }
    pub(crate) fn monitor_for(
        &self,
        input: &Value,
        fields: [&str; 3],
        evidence: &[String],
    ) -> bool {
        matches!(&self.origin, Origin::Monitor(snapshot) if snapshot.matches_input(input))
            && self.exact(fields, evidence)
    }
}
