//! Post-rejection explanation only. Never used to decide allow/reject, clean a
//! value, issue a proof, or return text. A candidate is not a safety verdict.
use super::{normalized, LazyLock, Regex};
use crate::diagnostics::{PrivacyCause as Cause, PrivacyDetail, PrivacyOrigin};

static ENCODED: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"%[0-9a-f]{2}|\\u[0-9a-f]{4}").unwrap());
static CREDENTIAL: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r"gl(?:pat|dt|rt|ft|cbt|soat|ptt)-[a-z0-9_-]+|gh[pousr]_[a-z0-9]{16,}|github_pat_|",
        r"(?:akia|asia)[a-z0-9]{16}|(?:sk-|xox[baprs]-)[a-z0-9_-]{12,}|",
        r"eyj[a-z0-9_-]{5,}\.[a-z0-9_-]+\.[a-z0-9_-]+|[a-z0-9+/=_]{48,}"
    ))
    .unwrap()
});
static PERSONAL: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r"@|身分證|身份證|住址|手機號碼|信用卡|",
        r"(?:^|[^a-z0-9])[a-z][12][0-9]{8}(?:$|[^0-9])|",
        r"(?:^|[^0-9])(?:09|\+?886[ -]?9)[0-9]{2}[ -]?[0-9]{3}[ -]?[0-9]{3}(?:$|[^0-9])|",
        r"(?:^|[^0-9])(?:[0-9] ?){12,18}[0-9](?:$|[^0-9])"
    ))
    .unwrap()
});
static TERM: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
    r"(?:access[ _-]+)?tokens?|pass[ _-]*(?:words?|wds?|phrases?)|api[ _-]*keys?|secrets?|authorization(?: header)?|bearer|credential|private[ _-]*key|密碼|權杖|私鑰|pwd"
).unwrap()
});
static ASSIGNMENT: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"^[\s"']*(?:[:=]|(?:的)?(?:值|是|為)|value\b)"#).unwrap());
static OPERATION: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
    r"^(?:(?:已|未|正在|無法|需要|重新|自動|定期)?",
    r"(?:更新|輪替|設定|配置|換發|驗證|撤銷|啟用|停用|同步|載入|讀取|寫入|部署|重啟|建立|刪除|檢查|到期|過期|失效|遺失|缺少|重設|重置|續期|掛載){1,3}",
    r"(?:作業|流程|任務|通知|機制|狀態|結果|策略|排程)?",
    r"(?:失敗|成功|錯誤|異常|完成|逾時|中|(?:尚未|仍未|未|沒有)(?:生效|觸發|完成|同步|送達|更新)|(?:需要|仍需|尚待|待|必須)(?:核對|檢查|確認|調查|驗證|修復|重試))?",
    r"|(?:(?:is|has|are|have) )?(?:expired|invalid|missing|revoked|required)",
    r"|(?:rotation|reset|renewal|validation|configuration) (?:failed|fails|pending|completed))",
    r#"(?:$|[，。！？、；,;!?.「」『』"'])"#
)).unwrap()
});

fn classify(value: &str) -> Cause {
    // A bounded diagnostic scan never decodes or emits payloads. Priority keeps
    // obvious value/PII/encoding tails from being called maintenance candidates.
    if value.len() > 32 * 1024 {
        return Cause::RestrictedOrUnknown;
    }
    let text = normalized(value);
    if ENCODED.is_match(&text) {
        return Cause::EncodedContent;
    }
    if CREDENTIAL.is_match(&text) {
        return Cause::CredentialPattern;
    }
    if PERSONAL.is_match(&text) {
        return Cause::PersonalDataPattern;
    }
    let terms: Vec<_> = TERM.find_iter(&text).collect();
    if terms.iter().any(|t| ASSIGNMENT.is_match(&text[t.end()..]))
        || (!terms.is_empty() && text.contains('='))
    {
        return Cause::CredentialAssignment;
    }
    if text.contains("://") || text.chars().any(|c| c.is_control() && !c.is_whitespace()) {
        return Cause::RestrictedOrUnknown;
    }
    if !terms.is_empty() {
        let maintenance = terms.iter().all(|t| {
            !text[..t.start()]
                .chars()
                .next_back()
                .is_some_and(|c| c.is_ascii_alphanumeric() || "_-./+=".contains(c))
                && OPERATION.is_match(text[t.end()..].trim_start())
        });
        return if maintenance {
            Cause::MaintenanceWordingCandidate
        } else {
            Cause::AmbiguousCredentialContext
        };
    }
    Cause::RestrictedOrUnknown
}

pub(super) fn reject(value: &str, origin: PrivacyOrigin) {
    if crate::diagnostics::rejection_recording() {
        crate::diagnostics::reject_privacy(PrivacyDetail {
            cause: classify(value),
            origin,
        });
    } else {
        crate::diagnostics::reject(crate::diagnostics::Rule::P002);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::diagnostics::{self, Field, Run, Stage};
    const TERMS: [&str; 5] = [
        "OAuth access token 自動更新失敗",
        "database password 輪替作業需要核對",
        "Authorization header 設定需要檢查",
        "Kubernetes Secret 掛載更新未生效",
        "API key 到期通知未觸發",
    ];

    #[test]
    fn bounded_candidates_and_value_precedence() {
        for term in TERMS.into_iter().chain([
            "TOKEN 定期輪替流程尚待確認",
            "password renewal pending",
            "API KEY 配置任務尚未完成",
        ]) {
            assert_eq!(classify(term), Cause::MaintenanceWordingCandidate, "{term}");
        }
        for (text, cause) in [
            ("token=synthetic-only", Cause::CredentialAssignment),
            (
                "Authorization: Bearer synthetic-only",
                Cause::CredentialAssignment,
            ),
            ("password 私人片語", Cause::AmbiguousCredentialContext),
            ("token abc", Cause::AmbiguousCredentialContext),
            (
                "token 更新失敗 extra-value",
                Cause::AmbiguousCredentialContext,
            ),
            (
                "token 更新失敗。glpat-syntheticValue",
                Cause::CredentialPattern,
            ),
            (
                "token 更新失敗。user@example.invalid",
                Cause::PersonalDataPattern,
            ),
            ("token 更新失敗。%74oken=fixture", Cause::EncodedContent),
            (r"\u0074oken=fixture", Cause::EncodedContent),
            ("0912-345-678", Cause::PersonalDataPattern),
            ("unknown wording", Cause::RestrictedOrUnknown),
        ] {
            assert_eq!(classify(text), cause, "{text}");
        }
        assert_eq!(classify(&"x".repeat(32769)), Cause::RestrictedOrUnknown);
    }

    #[test]
    fn ten_reply_failures_are_enum_only_and_do_not_change_rejection() {
        let _lock = diagnostics::TEST_LOCK.lock().unwrap();
        diagnostics::safe_diagnostics(Some(true));
        let run = Run::new();
        let _context = run.context();
        let _field = Field::root(Stage::Output, "output");
        let _child = Field::child("conclusion");
        for suffix in ["", "；依手冊先核對變更時序"] {
            for term in TERMS {
                let text = format!("ENTRY分析：核對「{term}」的變更時序{suffix}");
                assert!(super::super::answer_text(&text).is_err());
            }
        }
        let record = run.test_record();
        let events = record["events"].as_array().unwrap();
        assert_eq!(events.len(), 10);
        for (i, e) in events.iter().enumerate() {
            assert_eq!(e["rule_id"], "P002");
            assert_eq!(e["field_path"], "output.conclusion");
            assert_eq!(
                e["privacy_detail"]["cause"],
                "maintenance_wording_candidate"
            );
            assert_eq!(
                e["privacy_detail"]["origin"],
                if i % 5 == 1 {
                    "sensitive_scan"
                } else {
                    "output_status"
                }
            );
            assert_eq!(e["privacy_detail"].as_object().unwrap().len(), 2);
        }
        let serialized = record.to_string();
        assert!(!serialized.contains("ENTRY"));
        for term in TERMS {
            assert!(!serialized.contains(term));
        }
        diagnostics::safe_diagnostics(Some(false));
    }

    #[test]
    fn reference_origin_and_muted_diagnostics_are_distinct() {
        let _lock = diagnostics::TEST_LOCK.lock().unwrap();
        diagnostics::safe_diagnostics(Some(true));
        let run = Run::new();
        let _context = run.context();
        let _field = Field::root(Stage::Output, "output");
        assert!(super::super::check_reference_text("token 更新失敗").is_err());
        let record = run.test_record();
        assert_eq!(
            record["events"][0]["privacy_detail"]["origin"],
            "reference_prose"
        );
        {
            let _mute = diagnostics::Mute::new();
            assert!(super::super::answer_text("token=never-record-this-synthetic").is_err());
        }
        assert_eq!(run.test_record(), record);
        diagnostics::reject(diagnostics::Rule::P002);
        assert_eq!(
            run.test_record()["events"][1]["privacy_detail"]["origin"],
            "unclassified"
        );
        assert!(!run.test_record().to_string().contains("never-record"));
        diagnostics::safe_diagnostics(Some(false));
    }
}

#[cfg(test)]
mod output_status_audit {
    use super::super::{answer, answer_text, check_text};

    // This isolates existing predicates using synthetic literals only. It does
    // not add an accepting path or replace the production output validator.
    #[test]
    fn four_operation_complements_fail_after_prose_but_before_final_scan() {
        for text in [
            "OAuth access token 自動更新失敗",
            "Authorization header 設定需要檢查",
            "Kubernetes Secret 掛載更新未生效",
            "API key 到期通知未觸發",
        ] {
            let translated = answer::operational_prose(text, true).unwrap();
            assert_ne!(translated, text);
            assert!(check_text(&translated).is_ok());
            assert!(answer_text(text).is_err());
            // source_contains conditionally adds answer_text's translated copy.
            // Expanding answer_text therefore also expands a source-match path.
            assert!(!crate::native::source_contains(text, &translated));
            assert!(crate::native::source_contains(&translated, &translated));
        }
        // These are existing accepted short statuses, not newly admitted cases.
        for text in ["token 更新失敗", "authorization 設定錯誤", "secret 更新失敗", "API key 到期"] {
            assert!(answer_text(text).is_ok());
        }
        // Password is outside TERM; the final sensitive scan remains separate.
        let password = "database password 輪替作業需要核對";
        assert_eq!(answer::operational_prose(password, true).unwrap(), password);
        assert!(check_text(password).is_err());
        assert!(answer_text(password).is_err());
    }

    #[test]
    fn output_status_audit_retains_ambiguous_and_mixed_rejections() {
        for text in [
            "token=synthetic-only", "token 是機密短值", "token 私人片語",
            "token 更新失敗機密短語", "token expired SYNTHETIC_VALUE",
            "token 更新失敗。user@example.invalid",
            "token 更新失敗。glpat-syntheticValue",
            "token 更新失敗。%74oken=fixture",
            "authorization: Bearer synthetic-only",
        ] { assert!(answer_text(text).is_err()); }
    }
}
