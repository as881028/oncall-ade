//! Construction is private to the validated native protocol. No deserializer.
use super::{observations, ToolOutput};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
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
    pub(crate) fn covers(&self, id: &str, quote: &str) -> bool {
        self.case_id == id && self.text == quote && safe(quote)
    }
    pub(crate) fn historical(&self, generation: u64, observed_at: u64) -> HistoricalEvidence {
        HistoricalEvidence {
            case_id: self.case_id.clone(),
            generation,
            observed_at,
            source_order: self.source_order,
            source_hash: self.source_hash.clone(),
            quote: self.text.clone(),
        }
    }
    #[cfg(test)]
    pub(crate) fn fixture_quote(id: &str, text: &str) -> Option<Self> {
        let input = serde_json::json!({"id":id});
        collect(
            &[ToolOutput {
                projected: false,
                raw: text.into(),
                input: Some(&input),
                reference: None,
                failure: None,
            }],
            &[text.into()],
            Some(id),
            &|_| true,
        )
        .into_iter()
        .next()
    }
    #[cfg(test)]
    pub(crate) fn fixture(id: &str) -> Self {
        let input = serde_json::json!({"id":id});
        collect(
            &[ToolOutput {
                projected: false,
                raw: "正常".into(),
                input: Some(&input),
                reference: None,
                failure: None,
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
#[derive(Clone, PartialEq, Serialize, Deserialize)]
pub(crate) struct HistoricalEvidence {
    case_id: String,
    generation: u64,
    observed_at: u64,
    source_order: usize,
    source_hash: String,
    quote: String,
}
pub(crate) fn historical_records<'de, D: serde::Deserializer<'de>>(
    d: D,
) -> Result<Vec<HistoricalEvidence>, D::Error> {
    let rows = Vec::<serde_json::Value>::deserialize(d)?;
    Ok(rows
        .into_iter()
        .take(8)
        .filter_map(|v| serde_json::from_value::<HistoricalEvidence>(v).ok())
        .filter(|v| {
            v.generation > 0
                && v.observed_at > 0
                && (1..=64).contains(&v.source_order)
                && v.source_hash.len() == 64
                && v.source_hash.bytes().all(|b| b.is_ascii_hexdigit())
                && crate::model::company::assigned::valid_id(&v.case_id)
                && safe(&v.quote)
                && same_case_mentions(&v.quote, &v.case_id)
        })
        .collect())
}

fn safe(text: &str) -> bool {
    !text.trim().is_empty()
        && crate::privacy::check_history_summary(text).is_ok()
        && !text.chars().any(|c| {
            matches!(c, '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' |
            '\u{2060}'..='\u{206f}' | '\u{feff}')
        })
}

pub(crate) fn same_case_mentions(text: &str, id: &str) -> bool {
    text.nfkc()
        .collect::<String>()
        .split(|c: char| !c.is_ascii_alphanumeric() && c != '-' && c != '_')
        .all(|v| {
            !crate::model::company::assigned::valid_id(&v.to_ascii_uppercase())
                || v.eq_ignore_ascii_case(id)
        })
}
// Local proofs have a narrower source contract than display matching.
// IDs establish scope and never supply a quote. The matched text must be
// both literal and a valid contiguous observation (including digit bounds).
fn literal_source(raw: &str, id: &str, quote: &str) -> bool {
    if raw.len() > 8192 || !same_case_mentions(quote, id) {
        return false;
    }
    let valid = |s: &str| safe(s) && same_case_mentions(s, id);
    match crate::native::source_json::parse(raw) {
        Ok(Some(Value::Object(o))) => {
            let mut matched = false;
            for (key, value) in &o {
                let Some(text) = value.as_str() else {
                    return false;
                };
                match key.as_str() {
                    "key" | "ticketId" | "ticket_id" | "issueKey" | "id" if text == id => (),
                    "status" | "summary" | "description" if valid(text) => {
                        matched |=
                            text.contains(quote) && observations::source_contains(text, quote);
                    }
                    _ => return false,
                }
            }
            matched
        }
        Ok(None) => {
            !raw.trim_start().starts_with(['{', '[', '"'])
                && valid(raw)
                && raw.contains(quote)
                && observations::source_contains(raw, quote)
        }
        _ => false,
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
            if output.projected
                || output.reference.is_some()
                || output.failure.is_some()
                || !literal_source(&output.raw, id, quote)
                || !observations::ticket_reading(&output.raw, output.input, id).bound
                || !observations::in_scope(&output.raw, within)
                || output
                    .input
                    .is_some_and(|v| !observations::in_scope(&v.to_string(), within))
            {
                continue;
            }
            verified.push(VerifiedQuote {
                case_id: id.into(),
                source_order: index + 1,
                text: quote.clone(),
                source_hash: format!("{:x}", Sha256::digest(output.raw.as_bytes())),
            });
            break;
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
                projected: false,
                raw: Cow::Owned(text.into()),
                input: Some(input),
                reference: reference.then_some(super::super::Reference::History),
                failure: unavailable.then_some(observations::SourceFailure::Unavailable),
            }],
            &[quote.into()],
            Some("OPS-401"),
            &|s| !s.contains("OPS-402"),
        )
    }
    #[test]
    fn historical_record_retains_safe_provenance_but_never_a_live_proof() {
        #[derive(Deserialize)]
        struct Stored {
            #[serde(deserialize_with = "historical_records")]
            rows: Vec<HistoricalEvidence>,
        }
        let input = serde_json::json!({"id":"OPS-401"});
        for text in [
            "Azure token 更新失敗",
            "API key 輪替",
            "authorization 設定錯誤",
            "Kubernetes Secret 已過期",
        ] {
            let proof = verify(text, text, false, false, &input).remove(0);
            let record = proof.historical(7, 123);
            let value = serde_json::to_value(&record).unwrap();
            assert_eq!(value["quote"], text);
            assert_eq!(value["case_id"], "OPS-401");
            assert_eq!(value["source_hash"].as_str().unwrap().len(), 64);
            let parsed: Stored =
                serde_json::from_value(serde_json::json!({"rows":[value.clone()]})).unwrap();
            assert_eq!(parsed.rows.len(), 1);
            assert!(crate::privacy::validate(&value).is_ok());
            for bad in [
                "",
                "bad\u{0001}",
                "bad\u{200b}",
                "OTHER-999 Azure token 更新失敗",
            ] {
                let mut v = value.clone();
                v["quote"] = serde_json::json!(bad);
                let parsed: Stored =
                    serde_json::from_value(serde_json::json!({"rows":[v]})).unwrap();
                assert!(parsed.rows.is_empty());
            }
        }
    }
    #[test]
    fn unknown_foreign_source_does_not_fall_back_to_durable_evidence() {
        for quote in ["OTHER-999 Azure token 更新失敗", "正常"] {
            let rows = super::super::reference_tests::receipt(
                "desk_ticket",
                serde_json::json!({"id":"OPS-401"}),
                serde_json::json!({"id":"OPS-401","description":"OTHER-999 Azure token 更新失敗，正常"}),
                false,
                serde_json::json!({"conclusion":"需要核對來源","evidence":[quote],"next":"請核對資料"}),
            );
            let result = super::super::reference_tests::check(&rows, Some("OPS-401"));
            assert!(result.map_or(true, |t| t.evidence.is_empty() && t.proofs.is_empty()));
        }
    }
    #[test]
    fn unknown_foreign_identifier_cannot_become_current_quote() {
        let input = serde_json::json!({"id":"OPS-401"});
        let raw = "OTHER-999 Azure token 更新失敗";
        assert!(verify(raw, raw, false, false, &input).is_empty());
        let raw = serde_json::json!({"id":"OPS-401","description":raw}).to_string();
        assert!(verify(&raw, "Azure token 更新失敗", false, false, &input).is_empty());
    }
    #[test]
    fn retained_evidence_accepts_literal_text_but_rejects_untrusted_sources() {
        let input = serde_json::json!({"id":"OPS-401"});
        for text in [
            "token=a",
            "token abc",
            "token 機密短語",
            "secret 私人片語",
            "API key 輪替，值=短值",
            "authorization: Bearer a",
            "Bearer a",
            "credential=正常",
            "api_key: a",
            "%74oken=a",
            r"\u0074oken=a",
            "Azure token 更新失敗。user@example.invalid",
            "glpat-syntheticValue",
            "https://user:fixture@example.invalid",
        ] {
            assert!(verify(text, text, false, false, &input)[0].covers("OPS-401", text));
            let raw = serde_json::json!({"id":"OPS-401","description":text}).to_string();
            assert!(verify(&raw, text, false, false, &input)[0].covers("OPS-401", text));
        }
        for text in ["OPS-402 正常", "token 更新失敗\u{0001}"] {
            assert!(verify(text, text, false, false, &input).is_empty());
            let raw = serde_json::json!({"id":"OPS-401","description":text}).to_string();
            assert!(verify(&raw, text, false, false, &input).is_empty());
        }
        let text = "Azure token 更新失敗";
        for raw in [
            serde_json::json!({"id":"OPS-402","description":text}),
            serde_json::json!({"id":"OPS-401","description":text,"private":"synthetic"}),
            serde_json::json!({"id":"OPS-401","description":text,"credentials":"a"}),
        ] {
            assert!(verify(&raw.to_string(), text, false, false, &input).is_empty());
        }
        assert!(verify(text, text, true, false, &input).is_empty());
        assert!(verify(text, text, false, true, &input).is_empty());
        assert!(verify(
            text,
            text,
            false,
            false,
            &serde_json::json!({"query":"arbitrary"})
        )
        .is_empty());
        // Serialized historical data cannot supply the skipped live capability.
        let mut turn = serde_json::json!({"question":"正常","conclusion":"正常","evidence":[],"gaps":[],"next":"核對","tools":[],"at":1,"round":1,"model":"fixture","agent":"fixture"});
        turn["proofs"] = serde_json::json!([{"case_id":"OPS-401","text":text,"source_order":1}]);
        let parsed: super::super::Turn = serde_json::from_value(turn).unwrap();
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
            assert!(verify(
                &raw,
                text,
                false,
                false,
                &serde_json::json!({"id":"OPS-402"})
            )
            .is_empty());
            assert!(verify(text, text, false, false, &serde_json::json!({})).is_empty());
            assert!(crate::privacy::check_text(text).is_ok());
        }
        for text in [
            "password=SYNTHETIC_VALUE",
            "password reset completed SYNTHETIC_VALUE",
            "token 機密短語",
            "api_key rotation completed; value=SYNTHETIC_VALUE",
            "authorization configuration needs review。token=fixture",
            "password reset completed; user@example.invalid",
            "password reset completed; glpat-syntheticValue",
            "passwordreset completed",
            "auth_authorization configuration needs review",
            "password reset completed; token 機密短語",
        ] {
            let proof = verify(text, text, false, false, &input).remove(0);
            assert!(proof.covers("OPS-401", text));
            assert!(!proof.covers("OPS-402", text));
            assert!(!proof.covers("OPS-401", &format!("prefix {text}")));
        }
    }

    #[test]
    fn composed_operations_need_exact_provenance_independent_of_wording() {
        let id = "OPS-401";
        let input = serde_json::json!({"id":id});
        for body in [
            "OAuth access token 自動更新失敗",
            "database password 輪替作業需要核對",
            "Authorization header 設定需要檢查",
            "Kubernetes Secret 掛載更新未生效",
            "API key 到期通知未觸發",
            // Independent compositions, not alternate product-name samples.
            "password 批次重設工作尚未完成",
            "access token 例行換發排程尚未完成",
            "authorization 背景同步工作需要重新驗證",
            "Secret 自動載入流程仍需人工確認",
            "API key periodic renewal task has been delayed",
            "token automatic refresh job failed",
        ] {
            let quote = format!("{id} {body}");
            let proof =
                VerifiedQuote::fixture_quote(id, &quote).expect("composed maintenance proof");
            assert!(proof.covers(id, &quote));
            assert!(!proof.covers("OPS-402", &quote));
            assert!(!proof.covers(id, body));
            assert!(verify(&quote, &quote, true, false, &input).is_empty());
            assert!(verify(&quote, &quote, false, true, &input).is_empty());
            assert!(verify(body, body, false, false, &serde_json::json!({})).is_empty());
            assert!(
                verify(&quote, &(quote.clone() + " 私有尾碼"), false, false, &input).is_empty()
            );
            for tail in [
                "機密短語",
                " SYNTHETIC_VALUE",
                "，值=短值",
                "，value opaque",
                "，token 機密短語",
                "，glpat-syntheticValue",
            ] {
                let exact = format!("{quote}{tail}");
                assert!(VerifiedQuote::fixture_quote(id, &exact)
                    .unwrap()
                    .covers(id, &exact));
            }
            for tail in ["，OPS-402 狀態", "\u{200b}"] {
                assert!(VerifiedQuote::fixture_quote(id, &(quote.clone() + tail)).is_none());
            }
        }
    }

    #[test]
    fn field_shape_and_case_binding_govern_local_proof() {
        let input = serde_json::json!({"id":"OPS-401"});
        for raw in [
            "token=正常",
            "credential=正常",
            "auth: 正常",
            r#"{"status":"api_key=正常"}"#,
        ] {
            assert!(verify(raw, "正常", false, false, &input)[0].covers("OPS-401", "正常"));
        }
        for raw in [
            r#"{"status":"unknown","status":"正常"}"#,
            r#"{"status":"正常","unused":"正常"}"#,
            r#"{"id":"OPS-401","status":"正常","key":"OPS-402"}"#,
        ] {
            assert!(verify(raw, "正常", false, false, &input).is_empty());
        }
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
