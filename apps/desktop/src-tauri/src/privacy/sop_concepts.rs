//! Additional strict reference prose recognition. Never returns a cleaned source.
//! The caller has already enforced registered role, schema and decoding.
use super::{check_text_limit, normalized, LazyLock, Regex, DENIED};
use crate::diagnostics::{reject, Rule};

static CONCEPT: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)(?:access[ _-])?token|secret|authorization(?: header)?|api[ _-]?key").unwrap()
});
// A closed operation/status predicate, not an arbitrary Han value. Product
// names and complete sentences are not allowlisted. A value or continuation
// after the predicate prevents recognition.
static CLAUSE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r"^((?:已|未|正在|無法|需要|重新)?",
        r"(?:更新|輪替|設定|配置|換發|驗證|撤銷|啟用|停用|同步|載入|讀取|寫入|部署|重啟|建立|刪除|檢查|到期|過期|失效|遺失|缺少)",
        r"(?:失敗|成功|錯誤|異常|完成|逾時|中)?)(?:$|[，。！？、；,;!?])"
    )).unwrap()
});
static ASSIGNED_VALUE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)(?:^|[，。；;,\n])\s*(?:value|值|內容)\s*[:=：＝]").unwrap());
static VALUE_SYNTAX: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"[是為值]|等於|如下|內容").unwrap());

pub(super) fn check(value: &str) -> Result<(), String> {
    if value.len() > 32 * 1024 {
        reject(Rule::P001);
        return Err(DENIED.into());
    }
    if value.chars().any(|c| {
        (c.is_control() && !c.is_whitespace())
            || matches!(c, '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' |
                '\u{2060}'..='\u{206f}' | '\u{feff}')
    }) {
        reject(Rule::P003);
        return Err(DENIED.into());
    }
    // Reuse the established value/header/credential-family checks. The
    // generated prose copy is discarded; it is never an adopted source.
    let value_checks = {
        let _mute = crate::diagnostics::Mute::new();
        super::answer::operational_prose(value, true).is_ok()
    };
    if !value_checks {
        reject(Rule::P002);
        return Err(DENIED.into());
    }
    let text = normalized(value);
    if ASSIGNED_VALUE.is_match(&text) {
        reject(Rule::P002);
        return Err(DENIED.into());
    }
    let mut scan = String::with_capacity(text.len());
    let mut cursor = 0;
    for term in CONCEPT.find_iter(&text) {
        let before = text[..term.start()].chars().next_back();
        let after = text[term.end()..].trim_start_matches([' ', '\t']);
        let clause = CLAUSE.captures(after).map(|c| c[1].to_owned());
        if before.is_some_and(|c| c.is_ascii_alphanumeric() || "_-./+=".contains(c))
            || clause.as_ref().is_none_or(|c| VALUE_SYNTAX.is_match(c))
        {
            reject(Rule::P002);
            return Err(DENIED.into());
        }
        scan.push_str(&text[cursor..term.start()]);
        // Omit only the recognized lexeme from this temporary detector input.
        // Values, surrounding text and all later matches stay in the scan.
        scan.push(' ');
        cursor = term.end();
    }
    scan.push_str(&text[cursor..]);
    check_text_limit(&scan, scan.len())
}

#[cfg(test)]
mod tests {
    #[test]
    fn sop_concepts_do_not_change_other_boundaries() {
        for text in [
            "Azure token 更新失敗",
            "API key 輪替",
            "authorization 設定錯誤",
            "Kubernetes Secret 已過期",
            "SyntheticService token 載入異常",
            "Example API key 同步完成",
            "authorization 更新中",
        ] {
            super::super::check_reference_prose(text).unwrap();
            assert!(super::super::check_text(text).is_err());
        }
        assert!(super::super::check_reference_text("Azure token 更新失敗").is_err());
    }
    #[test]
    fn values_identifiers_headers_controls_and_sensitive_tail_stay_rejected() {
        for (index, text) in [
            "token=a",
            "token ：a",
            "token value",
            "token abc123",
            "token短值",
            "token 是測試",
            "token 的值是測試",
            "token 內容如下",
            "token值更新失敗",
            "auth_token 更新失敗",
            "token_fixture 更新失敗",
            "mysecret 更新失敗",
            "authorization: Bearer a",
            "Bearer a",
            "api_key: a",
            "token\nfixture",
            "Azure token 更新失敗。token=a",
            "Azure token 更新失敗。user@example.invalid",
            "Azure token 更新失敗。glpat-syntheticValue",
            "%74oken=a",
            r"\u0074oken=a",
            "token 更新失敗\u{0001}",
            "to\u{200b}ken 更新失敗",
            "token 更新失敗=a",
            "token 機密短語",
            "secret 私人片語",
            "api_key 範例代碼",
            "token 更新失敗，值=測試短值",
            "token 更新失敗。value: synthetic",
            "token 更新失敗；內容：測試短值",
            "token 更新失敗。https://user:fixture@example.invalid",
        ]
        .into_iter()
        .enumerate()
        {
            assert!(
                super::super::check_reference_prose(text).is_err(),
                "synthetic negative {index} accepted"
            );
        }
        assert!(super::super::check_reference_prose(
            &("Review current status. ".repeat(1000) + "token=a")
        )
        .is_err());
        assert!(super::super::check_reference_prose(&"字".repeat(12000)).is_err());
    }
}
