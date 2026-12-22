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
    pub(crate) fn supports_narrative(proofs: &[Self], id: &str, text: &str) -> bool {
        bound_narrative(proofs, id, text).is_some()
    }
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

// A current observation capability may support its complete literal body in a
// narrative. Never construct proof from the narrative, or treat an arbitrary
// substring/rewritten quote as source evidence. Callers still enforce reference
// isolation, excluded values, field budget and the original case/session scope.
pub(super) fn bound_narrative(proofs: &[VerifiedQuote], id: &str, text: &str) -> Option<String> {
    if text.len() > 4096 || text.contains(['=', '＝'])
        || !same_case_mentions(text, id) { return None; }
    // A narrative heading is punctuation, not a key/value source field. Keep
    // all other colons rejected, including unknown and credential assignments.
    static HEADING: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(||
        regex::Regex::new(r"(?:分析|結論|摘要|說明|建議|下一步)[ \t　]*$").unwrap());
    if text.char_indices().any(|(index, c)| matches!(c, ':' | '：')
        && !HEADING.is_match(&text[..index])) { return None; }
    let mut scan = text.to_owned();
    let mut matched = false;
    for proof in proofs {
        if !proof.covers(id, &proof.text) { continue; }
        let body = proof.text.strip_prefix(id)
            .and_then(|rest| rest.strip_prefix(' ')).unwrap_or(&proof.text);
        // Only the complete observed body is reusable. Short bodies must themselves
        // be complete operation descriptions, never arbitrary word fragments.
        if (body.chars().count() < 12 && !maintenance_prose(body)) || !scan.contains(body) { continue; }
        let boundary = |c: char| c.is_whitespace() || "，。！？、；,;!?.()（）「」『』—–:：".contains(c);
        if scan.match_indices(body).any(|(start, _)| {
            scan[..start].chars().next_back().is_some_and(|c| !boundary(c))
                || scan[start + body.len()..].chars().next().is_some_and(|c| !boundary(c))
        }) { return None; }
        scan = scan.replace(body, "〔本輪已核對引文〕");
        matched = true;
    }
    if !matched { return None; }
    let checked = crate::privacy::answer_text(&scan).ok()?;
    (checked == scan).then(|| text.to_owned())
}

// Lexical display eligibility only. This never creates a live source proof.
pub(super) fn transient_field(text: &str) -> bool {
    if text.len()>4096 || text.contains(['=', '＝'])
        || text.chars().any(|c| (c.is_control() && !c.is_whitespace())
            || matches!(c, '\u{200b}'..='\u{200f}'|'\u{202a}'..='\u{202e}'|'\u{2060}'..='\u{206f}'|'\u{feff}')) { return false; }
    static HEADING: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(||
        regex::Regex::new(r"(?:分析|結論|摘要|說明|建議|下一步)[ \t　]*$").unwrap());
    if text.char_indices().any(|(i,c)|matches!(c, ':'|'：') && !HEADING.is_match(&text[..i])) {return false;}
    let _mute=crate::diagnostics::Mute::new();
    crate::privacy::answer_text(text).is_ok_and(|s|s==text) || maintenance_prose(text)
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
// An output-only fallback for literal, current-case maintenance quotations.
// It creates no authority: collect still requires the unchanged exact source,
// case binding, input scope, source schema and successful-observation checks.
// Do not reuse it for ingress, references, tool arguments or egress.
mod maintenance;
fn maintenance_prose(text: &str) -> bool {
    maintenance::recognized(text)
}

fn safe(text: &str) -> bool {
    !text.trim().is_empty() && text.len() <= 1024
        // Unknown key/value and header syntax is not operational prose.
        && !text.chars().any(|c| matches!(c, ':' | '=' | '：' | '＝'))
        && !text.chars().any(|c| (c.is_control() && !c.is_whitespace())
            || matches!(c, '\u{200b}'..='\u{200f}'|'\u{202a}'..='\u{202e}'|'\u{2060}'..='\u{206f}'|'\u{feff}'))
        // Same bounded operation/value distinction, without reference URL or
        // decoding tolerance. A value is never sanitized into an accepted quote.
        && (crate::privacy::check_history_summary(text).is_ok() || maintenance_prose(text))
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
    fn output_maintenance_quotes_require_exact_current_provenance() {
        let input = serde_json::json!({"id":"OPS-401"});
        for text in [
            "Password reset completed; 請核對登入恢復時間。",
            "OAuth authorization configuration needs review（請核對設定變更）。",
            "API key rotation completed — 檢查部署、重試與服務狀態！",
            "Service password reset was completed, verify sign-in recovery.",
            "API key renewal is scheduled; check rollout readiness.",
            "OAuth authorization configuration requires review; verify deployment order.",
        ] {
            let raw = serde_json::json!({"key":"OPS-401","status":text}).to_string();
            assert_eq!(verify(&raw, text, false, false, &input).len(), 1);
            assert!(verify(&raw, &format!("{text} 已確認"), false, false, &input).is_empty());
            assert!(verify(&raw, text, true, false, &input).is_empty());
            assert!(verify(&raw, text, false, true, &input).is_empty());
            assert!(verify(&raw, text, false, false, &serde_json::json!({"id":"OPS-402"})).is_empty());
            assert!(verify(text, text, false, false, &serde_json::json!({})).is_empty());
            assert!(crate::privacy::check_text(text).is_err());
        }
        for text in [
            "password=SYNTHETIC_VALUE", "password reset completed SYNTHETIC_VALUE",
            "token 機密短語", "api_key rotation completed; value=SYNTHETIC_VALUE",
            "authorization configuration needs review。token=fixture",
            "password reset completed; user@example.invalid",
            "password reset completed; glpat-syntheticValue",
            "passwordreset completed", "auth_authorization configuration needs review",
            "password reset completed; token 機密短語",
        ] {
            assert!(verify(text, text, false, false, &input).is_empty());
        }
    }

    #[test]
    fn bound_narrative_requires_complete_live_quote_and_safe_remainder() {
        let id = "OPS-401";
        for body in [
            "Password reset completed; 請核對登入恢復時間。",
            "OAuth authorization configuration needs review（請核對設定變更）。",
            "API key rotation completed — 檢查部署、重試與服務狀態！",
        ] {
            let quote = format!("{id} {body}");
            let proof = VerifiedQuote::fixture_quote(id, &quote).unwrap();
            let text = format!("{id} ENTRY分析；{body}");
            assert_eq!(bound_narrative(&[proof.clone()], id, &text), Some(text.clone()));
            assert!(bound_narrative(&[], id, &text).is_none());
            assert!(bound_narrative(&[proof.clone()], "OPS-402", &text).is_none());
            assert!(bound_narrative(&[proof.clone()], id, &text.replace("completed", "finished").replace("review", "checking")).is_none());
            for tail in [" token 機密短語", " token=a", " authorization: Bearer a", " user@example.invalid", " OTHER-999 狀態", " %74oken=a", r" \u0074oken=a", " glpat-syntheticValue", "SYNTHETIC_VALUE"] {
                assert!(bound_narrative(&[proof.clone()], id, &(text.clone()+tail)).is_none(), "{tail}");
            }
            assert!(bound_narrative(&[proof], id, &format!("credential={body}")).is_none());
        }
    }

    #[test]
    fn composed_operations_keep_exact_proof_and_bound_narrative() {
        let id="OPS-401";
        let input=serde_json::json!({"id":id});
        for body in [
            "OAuth access token 自動更新失敗", "database password 輪替作業需要核對",
            "Authorization header 設定需要檢查", "Kubernetes Secret 掛載更新未生效",
            "API key 到期通知未觸發",
            // Independent compositions, not alternate product-name samples.
            "password 批次重設工作尚未完成", "access token 例行換發排程尚未完成",
            "authorization 背景同步工作需要重新驗證", "Secret 自動載入流程仍需人工確認",
            "API key periodic renewal task has been delayed", "token automatic refresh job failed",
        ] {
            let quote=format!("{id} {body}");
            let proof=VerifiedQuote::fixture_quote(id,&quote).expect("composed maintenance proof");
            let narrative=format!("{id} ENTRY分析：核對「{body}」的變更時序");
            assert_eq!(bound_narrative(&[proof.clone()],id,&narrative),Some(narrative.clone()));
            for heading in ["結論:","摘要 ：","說明　："] {
                let headed=format!("{heading}{body}");
                assert_eq!(bound_narrative(&[proof.clone()],id,&headed),Some(headed));
            }
            assert!(bound_narrative(&[],id,&narrative).is_none());
            assert!(bound_narrative(&[proof.clone()],"OPS-402",&narrative).is_none());
            for label in ["credential:","value：","unknown:","password="] {
                assert!(bound_narrative(&[proof.clone()],id,&format!("{label} 「{body}」")).is_none());
            }
            assert!(verify(&quote,&quote,true,false,&input).is_empty());
            assert!(verify(&quote,&quote,false,true,&input).is_empty());
            assert!(verify(body,body,false,false,&serde_json::json!({})).is_empty());
            assert!(verify(&quote,&(quote.clone()+" 私有尾碼"),false,false,&input).is_empty());
            assert!(crate::privacy::check_text(&quote).is_err());
            for tail in ["機密短語", " SYNTHETIC_VALUE", "，值=短值", "，value opaque", "，token 機密短語", "，glpat-syntheticValue", "，OPS-402 狀態", "\u{200b}"] {
                assert!(VerifiedQuote::fixture_quote(id,&(quote.clone()+tail)).is_none(),"unsafe suffix accepted");
            }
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
