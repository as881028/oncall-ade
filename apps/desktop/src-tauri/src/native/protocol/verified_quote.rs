//! Construction is private to the validated native protocol. No deserializer.
use super::{observations, ToolOutput};
use serde::{Serialize, Deserialize};
use sha2::{Digest,Sha256};
use serde_json::Value;
use unicode_normalization::UnicodeNormalization;

#[derive(Clone, PartialEq, Serialize)]
pub(crate) struct VerifiedQuote {
    #[serde(skip)]
    case_id: String,
    source_order: usize,
    text: String,
    #[serde(skip)]
    source_hash: String,
}
impl VerifiedQuote {
    pub(crate) fn belongs_to(&self, id: &str) -> bool {
        self.case_id == id
    }
    pub(crate) fn covers(&self,id:&str,quote:&str)->bool {self.case_id==id && self.text==quote && safe(quote)}
    pub(crate) fn historical(&self,generation:u64,observed_at:u64)->HistoricalEvidence {
        HistoricalEvidence{case_id:self.case_id.clone(),generation,observed_at,source_order:self.source_order,source_hash:self.source_hash.clone(),quote:self.text.clone()}
    }
    #[cfg(test)]
    pub(crate) fn fixture_quote(id:&str,text:&str)->Option<Self> {
        let input=serde_json::json!({"id":id});
        collect(&[ToolOutput{raw:text.into(),input:Some(&input),reference:None,unavailable:false}],&[text.into()],Some(id),&|_|true).into_iter().next()
    }
    #[cfg(test)]
    pub(crate) fn fixture(id: &str) -> Self {
        let input = serde_json::json!({"id":id});
        collect(
            &[ToolOutput {
                raw: "正常".into(),
                input: Some(&input),
                reference: None,
                unavailable: false,
            }],
            &["正常".into()],
            Some(id),
            &|_| true,
        )
        .remove(0)
    }
}

// A historical local record is not a VerifiedQuote and cannot grant runtime
// authority. Its deserializer never constructs a live proof.
#[derive(Clone,PartialEq,Serialize,Deserialize)]
pub(crate) struct HistoricalEvidence {
    case_id:String, generation:u64, observed_at:u64, source_order:usize, source_hash:String, quote:String,
}
pub(crate) fn historical_records<'de,D:serde::Deserializer<'de>>(d:D)->Result<Vec<HistoricalEvidence>,D::Error> {
    let rows=Vec::<serde_json::Value>::deserialize(d)?;
    Ok(rows.into_iter().take(8).filter_map(|v|serde_json::from_value::<HistoricalEvidence>(v).ok())
      .filter(|v|v.generation>0 && v.observed_at>0 && (1..=64).contains(&v.source_order)
       && v.source_hash.len()==64 && v.source_hash.bytes().all(|b|b.is_ascii_hexdigit())
       && crate::model::company::assigned::valid_id(&v.case_id) && safe(&v.quote) && same_case_mentions(&v.quote,&v.case_id)).collect())
}

// Exact literal field text only, never a reconstructed JSON field/value pair,
// serialized envelope, related-case field, sensitive key or concatenated fields.
fn literal(raw: &str, quote: &str, depth: usize) -> bool {
    if depth > 3 {
        return false;
    }
    match serde_json::from_str::<Value>(raw) {
        Ok(value) => leaf(&value, quote, depth + 1),
        Err(_) => {
            !raw.trim_start().starts_with(['{', '[', '"']) && safe(raw) && raw.contains(quote)
        }
    }
}
fn leaf(value: &Value, quote: &str, depth: usize) -> bool {
    if depth > 3 {
        return false;
    }
    match value {
        Value::String(s) => literal(s, quote, depth),
        Value::Array(a) => a.iter().any(|v| leaf(v, quote, depth + 1)),
        Value::Object(o) => o.iter().any(|(k, v)| {
            !matches!(
                k.as_str(),
                "key"
                    | "ticketId"
                    | "ticket_id"
                    | "issueKey"
                    | "id"
                    | "history"
                    | "related"
                    | "relatedIssues"
                    | "relatedTickets"
                    | "changelog"
                    | "issues"
                    | "links"
                    | "issuelinks"
                    | "issueLinks"
                    | "meta"
                    | "type"
            ) && crate::privacy::check_text(&format!("{k}:")).is_ok()
                && leaf(v, quote, depth + 1)
        }),
        _ => false,
    }
}
fn safe(text: &str) -> bool {
    !text.trim().is_empty() && text.len() <= 1024
        // Unknown key/value and header syntax is not operational prose.
        && !text.chars().any(|c| matches!(c, ':' | '=' | '：' | '＝'))
        && !text.chars().any(|c| (c.is_control() && !c.is_whitespace())
            || matches!(c, '\u{200b}'..='\u{200f}'|'\u{202a}'..='\u{202e}'|'\u{2060}'..='\u{206f}'|'\u{feff}'))
        // Same bounded operation/value distinction, without reference URL or
        // decoding tolerance. A value is never sanitized into an accepted quote.
        && crate::privacy::check_history_summary(text).is_ok()
}
// A source with unknown metadata must not turn a benign-looking credential
// value into proof. First slice supports bound plaintext and known flat case
// text fields only; other source schemas keep the ordinary existing behavior.
pub(crate) fn same_case_mentions(text:&str,id:&str)->bool {
    text.nfkc().collect::<String>().split(|c:char|!c.is_ascii_alphanumeric() && c!='-' && c!='_')
        .all(|v|!crate::model::company::assigned::valid_id(&v.to_ascii_uppercase()) || v.eq_ignore_ascii_case(id))
}
fn source_safe(raw: &str, id: &str) -> bool {
    if raw.len() > 8192 {
        return false;
    }
    match serde_json::from_str::<Value>(raw) {
        Ok(Value::Object(o)) => {
            !o.is_empty()
                && o.iter().all(|(k, v)| {
                    let Some(text) = v.as_str() else {
                        return false;
                    };
                    match k.as_str() {
                        "key" | "ticketId" | "ticket_id" | "issueKey" | "id" => text == id,
                        "status" | "summary" | "description" => safe(text) && same_case_mentions(text,id),
                        _ => false,
                    }
                })
        }
        Ok(_) => false,
        Err(_) => !raw.trim_start().starts_with(['{', '[', '"']) && safe(raw) && same_case_mentions(raw,id),
    }
}

pub(super) fn collect(
    outputs: &[ToolOutput<'_>],
    claims: &[String],
    ticket: Option<&str>,
    within: &dyn Fn(&str) -> bool,
) -> Vec<VerifiedQuote> {
    // Optional local proof eligibility must not change the legacy run status.
    let _mute = crate::diagnostics::Mute::new();
    let Some(id) = ticket else {
        return Vec::new();
    };
    let mut verified = Vec::new();
    for quote in claims.iter().take(64) {
        if quote == id
            || !safe(quote)
            || !within(quote)
            || verified.iter().any(|v: &VerifiedQuote| v.text == *quote)
        {
            continue;
        }
        for (index, output) in outputs.iter().enumerate() {
            if output.reference.is_some()
                || output.unavailable
                || !source_safe(&output.raw, id)
                || !observations::ticket_reading(&output.raw, output.input, id).1
                || !observations::in_scope(&output.raw, within)
                || output
                    .input
                    .is_some_and(|v| !observations::in_scope(&v.to_string(), within))
            {
                continue;
            }
            let mut observed = observations::Observations::default();
            observed.add(&output.raw);
            if observed.matches(quote) && literal(&output.raw, quote, 0) {
                verified.push(VerifiedQuote {
                    case_id: id.into(),
                    source_order: index + 1,
                    text: quote.clone(),
                    source_hash:format!("{:x}",Sha256::digest(output.raw.as_bytes())),
                });
                break;
            }
        }
        if verified.len() == 8 {
            break;
        }
    }
    verified
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::borrow::Cow;
    fn verify(
        text: &str,
        quote: &str,
        reference: bool,
        unavailable: bool,
        input: &Value,
    ) -> Vec<VerifiedQuote> {
        collect(
            &[ToolOutput {
                raw: Cow::Owned(text.into()),
                input: Some(input),
                reference: reference.then_some(super::super::Reference::History),
                unavailable,
            }],
            &[quote.into()],
            Some("OPS-401"),
            &|s| !s.contains("OPS-402"),
        )
    }
    #[test]
    fn historical_record_retains_safe_provenance_but_never_a_live_proof() {
        #[derive(Deserialize)] struct Stored {#[serde(deserialize_with="historical_records")] rows:Vec<HistoricalEvidence>}
        let input=serde_json::json!({"id":"OPS-401"});
        for text in ["Azure token 更新失敗","API key 輪替","authorization 設定錯誤","Kubernetes Secret 已過期"] {
            let proof=verify(text,text,false,false,&input).remove(0);
            let record=proof.historical(7,123);
            let value=serde_json::to_value(&record).unwrap();
            assert_eq!(value["quote"],text);assert_eq!(value["case_id"],"OPS-401");assert_eq!(value["source_hash"].as_str().unwrap().len(),64);
            let parsed:Stored=serde_json::from_value(serde_json::json!({"rows":[value.clone()]})).unwrap();assert_eq!(parsed.rows.len(),1);
            assert!(crate::privacy::validate(&value).is_err());assert!(crate::feedback::validate(&value).is_err());
            for bad in ["token=a", "authorization: Bearer a", "%74oken=a", "token 機密短語", "OTHER-999 Azure token 更新失敗"] {
                let mut v=value.clone();v["quote"]=serde_json::json!(bad);
                let parsed:Stored=serde_json::from_value(serde_json::json!({"rows":[v]})).unwrap();assert!(parsed.rows.is_empty());
            }
        }
    }
    #[test]
    fn unknown_foreign_source_does_not_fall_back_to_durable_evidence() {
        for quote in ["OTHER-999 Azure token 更新失敗", "正常"] {
            let rows=super::super::reference_tests::receipt("desk_ticket",serde_json::json!({"id":"OPS-401"}),serde_json::json!({"id":"OPS-401","description":"OTHER-999 Azure token 更新失敗，正常"}),false,serde_json::json!({"conclusion":"需要核對來源","evidence":[quote],"next":"請核對資料"}));
            let result=super::super::reference_tests::check(&rows,Some("OPS-401"));
            assert!(result.map_or(true,|t|t.evidence.is_empty() && t.proofs.is_empty()));
        }
    }
    #[test]
    fn unknown_foreign_identifier_cannot_become_current_quote() {
        let input=serde_json::json!({"id":"OPS-401"});
        let raw="OTHER-999 Azure token 更新失敗";
        assert!(verify(raw,raw,false,false,&input).is_empty());
        let raw=serde_json::json!({"id":"OPS-401","description":raw}).to_string();
        assert!(verify(&raw,"Azure token 更新失敗",false,false,&input).is_empty());
    }
    #[test]
    fn retained_evidence_rejects_values_private_data_and_untrusted_sources() {
        let input=serde_json::json!({"id":"OPS-401"});
        for text in ["token=a", "token abc", "token 機密短語", "secret 私人片語",
            "API key 輪替，值=短值", "authorization: Bearer a", "Bearer a",
            "credential=正常", "api_key: a", "%74oken=a", r"\u0074oken=a",
            "Azure token 更新失敗。user@example.invalid", "glpat-syntheticValue",
            "https://user:fixture@example.invalid", "OPS-402 正常", "token 更新失敗\u{0001}"] {
            assert!(verify(text,text,false,false,&input).is_empty());
            let raw=serde_json::json!({"id":"OPS-401","description":text}).to_string();
            assert!(verify(&raw,text,false,false,&input).is_empty());
        }
        let text="Azure token 更新失敗";
        for raw in [serde_json::json!({"id":"OPS-402","description":text}),
            serde_json::json!({"id":"OPS-401","description":text,"private":"synthetic"}),
            serde_json::json!({"id":"OPS-401","description":text,"credentials":"a"})] {
            assert!(verify(&raw.to_string(),text,false,false,&input).is_empty());
        }
        assert!(verify(text,text,true,false,&input).is_empty());
        assert!(verify(text,text,false,true,&input).is_empty());
        assert!(verify(text,text,false,false,&serde_json::json!({"query":"arbitrary"})).is_empty());
        // Serialized historical data cannot supply the skipped live capability.
        let mut turn=serde_json::json!({"question":"正常","conclusion":"正常","evidence":[],"gaps":[],"next":"核對","tools":[],"at":1,"round":1,"model":"fixture","agent":"fixture"});
        turn["proofs"]=serde_json::json!([{"case_id":"OPS-401","text":text,"source_order":1}]);
        let parsed:super::super::Turn=serde_json::from_value(turn).unwrap();
        assert!(parsed.proofs.is_empty());
    }
    #[test]
    fn exact_current_concepts_keep_original_bytes_only() {
        let input = serde_json::json!({"id":"OPS-401"});
        for text in [
            "正常",
            "Azure token 更新失敗",
            "API key 輪替",
            "authorization 設定錯誤",
            "Kubernetes Secret 已過期",
        ] {
            let raw = serde_json::json!({"key":"OPS-401","status":text}).to_string();
            let q = verify(&raw, text, false, false, &input);
            assert_eq!(q.len(), 1);
            assert_eq!(q[0].text, text);
            assert!(q[0].belongs_to("OPS-401"));
            assert!(verify(&raw, &format!("{text} 已確認"), false, false, &input).is_empty());
            assert!(verify(&raw, text, true, false, &input).is_empty());
            assert!(verify(&raw, text, false, true, &input).is_empty());
            assert!(verify(
                &raw,
                text,
                false,
                false,
                &serde_json::json!({"id":"OPS-402"})
            )
            .is_empty());
        }
    }
    #[test]
    fn values_private_fields_and_unbound_sources_never_form_local_proof() {
        let input = serde_json::json!({"id":"OPS-401"});
        for text in [
            "token=a",
            "token abc",
            "token 機密短語",
            "token 更新失敗，值=短值",
            "Authorization: Bearer a",
            "api_key: a",
            "glpat-syntheticValue",
            "%74oken=a",
            r"\u0074oken=a",
            "user@example.invalid",
            "https://user:fixture@example.invalid",
            "OPS-402 正常",
            "token 更新失敗\u{0001}",
        ] {
            assert!(verify(text, text, false, false, &input).is_empty());
        }
        // A benign-looking substring of a plaintext credential is still a value.
        assert!(verify("token=正常", "正常", false, false, &input).is_empty());
        assert!(verify("credential=正常", "正常", false, false, &input).is_empty());
        assert!(verify("auth: 正常", "正常", false, false, &input).is_empty());
        assert!(verify(r#"{"status":"api_key=正常"}"#, "正常", false, false, &input).is_empty());
        assert!(verify(
            r#"{"name":"token","value":"正常"}"#,
            "正常",
            false,
            false,
            &input
        )
        .is_empty());
        assert!(verify(
            r#"{"status":"正常","credentials":"opaque"}"#,
            "正常",
            false,
            false,
            &input
        )
        .is_empty());
        assert!(verify(r#"{"token":"正常"}"#, "正常", false, false, &input).is_empty());
        assert!(verify(
            "正常",
            "正常",
            false,
            false,
            &serde_json::json!({"query":"status"})
        )
        .is_empty());
        assert!(verify(
            r#"{"status":"正常","history":"Azure token 更新失敗"}"#,
            "Azure token 更新失敗",
            false,
            false,
            &input
        )
        .is_empty());
    }
}
