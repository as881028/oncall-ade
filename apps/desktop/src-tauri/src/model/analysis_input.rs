//! Validation for explicitly submitted, volatile analysis text only.
//! Never used to adopt source data, authorize a destination, or clean output.
use regex::Regex;
use std::sync::LazyLock;
use unicode_normalization::UnicodeNormalization;

static TERM: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
    r"(?i)(?:access[ _-]+)?tokens?|pass[ _-]*(?:words?|wds?|phrases?)|api[ _-]+keys?|apiKeys?|secrets?|authorization(?:[ ]+header)?|密碼|權杖"
).unwrap()
});
static ENGLISH: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
    r"(?i)^(?:(?:(?:is|are|has|have|was|were)[ ]+)?(?:expired|invalid|missing|revoked|required|unavailable)|",
    r"(?:rotation|renewal|refresh|reset|validation|configuration|replacement|loading|deployment)[ ]+",
    r"(?:(?:has|have|is|are)[ ]+)?(?:failed|fails|fail|failure|failures|failing|succeeded|successful|pending|completed|timed[ ]+out))",
    r"(?:[ ]+(?:again|after[ ]+(?:deployment|restart)|during[ ]+(?:deployment|startup)))?$"
)).unwrap()
});
// Operations can form a short compound, optionally naming the work product
// and a required check or observed outcome. Every component is grammatical;
// arbitrary Han text after an operation is not a value-safe continuation.
static CHINESE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r"^(?:已|未|正在|無法|需要|重新|自動|定期)?",
        r"(?:更新|輪替|設定|配置|換發|驗證|撤銷|啟用|停用|同步|載入|讀取|寫入|部署|重啟|建立|刪除|檢查|到期|過期|失效|遺失|缺少|重設|重置|續期|掛載){1,3}",
        r"(?:作業|流程|任務|通知|機制|狀態|結果|策略|排程)?",
        r"(?:失敗|成功|錯誤|異常|完成|逾時|中|",
        r"(?:尚未|仍未|未|沒有)(?:生效|觸發|完成|同步|送達|更新)|",
        r"(?:需要|仍需|尚待|待|必須)(?:核對|檢查|確認|調查|驗證|修復|重試))?",
        r"(?:的原因|的影響|原因|是否正常)?$"
    )).unwrap()
});
static QUESTION: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
    r"(?i)(?:please[ ]+)?(?:explain|investigate|describe|diagnose|check|troubleshoot)[ ]+(?:the[ ]+)?$|(?:請)?(?:解釋|說明|分析|調查|檢查)$"
).unwrap()
});
static OPERATION: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
    r"(?i)^(?:rotation|renewal|refresh|reset|validation|configuration|replacement|loading|deployment)$"
).unwrap()
});
static GITLAB: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)gl(?:pat|dt|rt|ft|cbt|soat|ptt)-[a-z0-9_-]+").unwrap());

fn invalid() -> String {
    "分析文字格式或值無法安全確認，未送出".into()
}
fn delimiter(c: char) -> bool {
    "，。！？、；,;!?.\n\r".contains(c)
}

pub(super) fn check(raw: &str) -> Result<(), String> {
    if raw.trim().is_empty() || raw.len() > 1024 || raw.chars().count() > 900
        || raw.chars().any(|c| (c.is_control() && !c.is_whitespace())
            || matches!(c, '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}')) {
        return Err(invalid());
    }
    // Normalize only a private detector copy. The caller retains the exact input.
    let text = raw.nfkc().collect::<String>();
    if text.contains('=') || GITLAB.is_match(&text) {
        return Err(invalid());
    }
    let mut scan = String::with_capacity(text.len());
    let mut cursor = 0;
    let mut clause_offset = 0;
    for clause in text.split_inclusive(delimiter) {
        let content = clause.trim_end_matches(delimiter);
        let mut body_offset = content.len() - content.trim_start().len();
        let mut body = content.trim();
        // A label is syntax only at the start of a clause, never after a term.
        // Its complete body must contain a recognized maintenance description.
        let labeled = if let Some((label, rest)) = body.split_once(':') {
            if !["狀態", "症狀", "問題", "status", "symptom", "issue"]
                .iter()
                .any(|v| label.trim().eq_ignore_ascii_case(v))
                || rest.contains(':')
            {
                return Err(invalid());
            }
            body_offset += label.len() + 1 + rest.len() - rest.trim_start().len();
            body = rest.trim();
            true
        } else {
            false
        };
        let mut found = false;
        for term in TERM.find_iter(body) {
            found = true;
            let prefix = &body[..term.start()];
            if prefix
                .chars()
                .next_back()
                .is_some_and(|c| c.is_ascii_alphanumeric() || "_-./+=".contains(c))
            {
                return Err(invalid());
            }
            let after = body[term.end()..].trim();
            if !(CHINESE.is_match(after)
                || ENGLISH.is_match(after)
                || (QUESTION.is_match(prefix) && OPERATION.is_match(after)))
            {
                return Err(invalid());
            }
            // Only a recognized mention is replaced in the detector copy. Every
            // other byte is still checked, including encoded values and tails.
            let start = clause_offset + body_offset + term.start();
            scan.push_str(&text[cursor..start]);
            scan.push(' ');
            cursor = clause_offset + body_offset + term.end();
        }
        if labeled && !found {
            return Err(invalid());
        }
        clause_offset += clause.len();
    }
    // Preserve every other byte, including labels and JWT punctuation.
    scan.push_str(&text[cursor..]);
    crate::privacy::check_text(&scan)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn operation_complements_require_complete_maintenance_structure() {
        for text in [
            "OAuth access token 自動更新失敗",
            "database password 輪替作業需要核對",
            "Authorization header 設定需要檢查",
            "Kubernetes Secret 掛載更新未生效",
            "API key 到期通知未觸發",
            // Independent combinations: different products, operations and complements.
            "worker token 續期排程尚待確認",
            "備援 password 重置通知未送達",
            "Secret 同步流程尚未完成",
            "Authorization header 驗證結果仍需調查",
            "API keys 定期部署任務需要重試",
            "狀態：密碼輪替機制需要驗證；請核對影響範圍",
        ] {
            check(text).unwrap_or_else(|e| panic!("{text}: {e}"));
        }
        for text in [
            "password 輪替作業需要核對 abc", "Secret 掛載更新未生效 fixture",
            "API key 到期通知未觸發=fixture", "Authorization header 設定需要檢查：fixture",
            "token 續期排程尚待私人片語", "password 輪替作業需要核對。credential=正常",
            "token 自動更新失敗。eyJhbGciOiJub25lIn0.synthetic.signature",
            "password 是輪替作業需要核對", "secret 的值是掛載更新未生效",
            "token abc", "password 私人片語", "Authorization header: Bearer a",
        ] {
            assert!(check(text).is_err(), "unexpected admission: {text}");
        }
    }
    #[test]
    fn recognition_does_not_change_source_or_generic_input_contracts() {
        for q in [
            "password reset failed",
            "API keys 輪替",
            "secrets 已過期",
            "token rotation failed",
        ] {
            check(q).unwrap();
            assert!(crate::privacy::check_text(q).is_err());
            assert!(crate::privacy::check_history_summary(q).is_err());
            assert!(crate::privacy::check_reference_prose(q).is_err());
        }
    }
    #[test]
    fn maintenance_mentions_require_complete_context_and_never_values() {
        for q in [
            "token 更新失敗.",
            "狀態：token 更新失敗",
            "password reset failed",
            "password 已過期",
            "API keys 輪替",
            "API  key 輪替",
            "secrets 已過期",
            "token rotation failed",
            "please explain token rotation",
            "Why did TOKEN renewal fail?",
            "症狀:密碼重設失敗的原因",
            "Please investigate password reset failures",
            "API keys are missing",
            "Secret 自動輪替失敗",
            "狀態：TOKEN 更新失敗；請核對部署時間",
            "authorization configuration failed after restart",
            "password reset failed, token refresh failed.",
        ] {
            check(q).unwrap_or_else(|e| panic!("{q}: {e}"));
        }
        for q in [
            "token=a",
            "token abc",
            "token 機密短語",
            "password reset",
            "password reset failed abc",
            "password is fixture",
            "password 是正常",
            "secret 私人片語",
            "api_key 範例代碼",
            "credential=正常",
            "authorization: Bearer a",
            "Bearer a",
            "token 更新失敗。glpat-syntheticValue",
            "token 更新失敗。user@example.invalid",
            "%74oken=a",
            r"\u0074oken=a",
            "token 更新失敗。https://user:fixture@example.invalid",
            "token 更新失敗，值=正常",
            "token 更新失敗=正常",
            "token 更新失敗\u{0001}",
            "to\u{200b}ken 更新失敗",
            "status:token abc",
            "status:password reset failed:fixture",
            "token 更新失敗：a",
            "token 更新失敗。ｓｅｃｒｅｔ＝fixture",
            "token 更新失敗。token abc",
            "token 更新失敗。password is fixture",
            "token 更新失敗。credential=正常",
            "token 更新失敗。eyJhbGciOiJub25lIn0.synthetic.signature",
            "token 更新失敗。github_pat_syntheticValue",
            "token 更新失敗。sk-syntheticValue123456789",
            "token 更新失敗。https://example.invalid",
            "token 更新失敗。0912-345-678",
        ] {
            assert!(check(q).is_err(), "unexpected admission: {q}");
        }
    }
}
